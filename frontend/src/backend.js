import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim()
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim()
const webhookUrl = import.meta.env.VITE_N8N_ONBOARDING_WEBHOOK?.trim()

export const supabase = supabaseUrl && supabaseKey
  ? createClient(supabaseUrl, supabaseKey)
  : null

const profileFields = [
  'id',
  'full_name',
  'email',
  'is_active',
  'activated_at',
  'cv_file_url',
  'user_description',
  'ai_search_queries',
  'target_locations',
  'top_skills',
  'preferred_language',
  'approval_mode',
  'min_match_score',
  'daily_email_limit',
]

const phase1Fields = ['auto_apply_enabled', 'auto_apply_min_score']
const phase2Fields = ['spontaneous_search_queries', 'follow_up_enabled', 'follow_up_delay_days', 'max_follow_ups']
const optionalProfileFields = [
  ['role', 'account_status'],
  ['agent_activation_pending'],
  ['auto_send'],
  ['github_url', 'linkedin_url', 'portfolio_url'],
  phase1Fields,
  ['avatar_url', 'job_title', 'whatsapp_number', 'instagram_url'],
  phase2Fields,
]
const cvBucket = 'candidate-cvs'
const avatarBucket = 'profile-avatars'
export const profileStorageOrigin = supabaseUrl
export const MAX_CV_BYTES = 6 * 1024 * 1024

export function supportsAutopilot(profile) {
  return Boolean(profile && phase1Fields.every((field) => Object.hasOwn(profile, field)))
}

export function supportsOutreach(profile) {
  return Boolean(profile && phase2Fields.every((field) => Object.hasOwn(profile, field)))
}

const applicationFields = [
  'id', 'job_title', 'company_name', 'source', 'match_score', 'status',
  'job_url', 'company_website', 'match_reasoning', 'recruiter_email', 'email_body', 'created_at', 'sent_at', 'followup_count',
].join(',')
const applicationExportFields = 'id,company_name,job_title,status,recruiter_email,source,match_score,sent_at,created_at,email_subject,email_body'

const leadFields = 'id,user_id,company_name,company_website,recruiter_email,region,source,status,sent_at,created_at,job_title,job_url,job_description,match_score'

const pageSize = 12

export async function fetchProfile(userId, signal) {
  function read(fields) {
    const query = supabase.schema('public').from('profiles').select(fields.join(',')).eq('id', userId)
    return (signal ? query.abortSignal(signal) : query).maybeSingle()
  }

  let included = optionalProfileFields
  while (true) {
    const { data, error } = await read([...profileFields, ...included.flat()])
    if (!error) return data
    const missing = error.code === '42703'
      ? included.find((group) => group.some((field) => error.message?.includes(field)))
      : undefined
    if (!missing) throw error
    included = included.filter((group) => group !== missing)
  }
}

const adminErrors = {
  unauthorized: 'Sign in again to manage users.',
  forbidden_admin_only: 'Admin access required',
  user_not_found: 'This user no longer exists. Refresh the list and try again.',
  user_delete_failed: 'Supabase could not delete this user. If they own Storage objects, remove or reassign those objects before retrying.',
  user_upload_delete_failed: 'Some uploaded files could not be removed. Retry the deletion.',
  invalid_profile_field: 'One or more profile values are invalid.',
  invalid_new_user: 'Enter a name, a valid email and a password of 12 to 72 characters. Quotas must be between 0 and 50.',
  user_already_exists: 'This email is already registered.',
  user_create_failed: 'The account could not be created. Check the email and password and try again.',
  user_setup_incomplete: 'Account setup was incomplete. Review the user list before retrying.',
  cannot_restrict_own_admin_account: 'You cannot restrict your own admin account.',
  cannot_delete_own_admin_account: 'You cannot delete your own admin account.',
}

async function adminRequest(method, { params, body, signal } = {}) {
  const { data, error } = await supabase.auth.getSession()
  if (error || !data.session?.access_token) throw new Error(adminErrors.unauthorized)
  const url = new URL('/functions/v1/admin-users', supabaseUrl)
  if (params) url.search = params.toString()
  const response = await fetch(url, {
    method, signal,
    headers: {
      Authorization: 'Bearer ' + data.session.access_token,
      apikey: supabaseKey,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  }).catch((error) => {
    if (signal?.aborted) throw error
    throw new Error('Could not reach the admin service. Check your connection and retry.')
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || result?.ok !== true) {
    const message = response.status === 403 ? adminErrors.forbidden_admin_only
      : response.status === 401 ? adminErrors.unauthorized
      : response.status === 404 && result?.error !== 'user_not_found' ? 'The admin service is unavailable.'
      : adminErrors[result?.error] ?? 'The admin request failed. Try again.'
    throw Object.assign(new Error(message), { status: response.status })
  }
  return result
}

export function fetchAdminUsers({ search = '', status = '', offset = 0, includeSummary = false, stats = false } = {}, signal) {
  const params = new URLSearchParams({ offset: String(offset) })
  if (search.trim()) params.set('search', search.trim())
  if (status) params.set('status', status)
  if (includeSummary) params.set('summary', 'true')
  if (stats) params.set('stats', 'true')
  return adminRequest('GET', { params, signal })
}

export function fetchAdminUserDetails(userId, signal) {
  return adminRequest('GET', { params: new URLSearchParams({ user_id: userId }), signal })
}

export function createAdminUser(payload) {
  return adminRequest('POST', { body: payload })
}

export function updateAdminUser(userId, payload) {
  return adminRequest('PATCH', { body: { ...payload, id: userId } })
}

export function deleteAdminUser(userId) {
  return adminRequest('DELETE', { body: { id: userId, remove_uploads: true } })
}

function applicationsQuery(userId, fields, { statuses, sort }) {
  let query = supabase.schema('public').from('job_applications').select(fields).eq('user_id', userId)

  if (statuses.length === 1) query = query.eq('status', statuses[0])
  if (statuses.length > 1) query = query.in('status', statuses)
  if (sort === 'score') query = query.order('match_score', { ascending: false, nullsFirst: false })

  return query.order('created_at', { ascending: false }).order('id', { ascending: false })
}

export async function fetchApplications(userId, { statuses, sort, page }, signal) {
  function read(fields) {
    const offset = page * pageSize
    return applicationsQuery(userId, fields, { statuses, sort })
      .range(offset, offset + pageSize).abortSignal(signal)
  }

  let { data, error } = await read(applicationFields + ',follow_up_count')
  if (error?.code === '42703' && error.message?.includes('follow_up_count')) {
    ({ data, error } = await read(applicationFields))
  }
  if (error) throw error
  return { jobs: data.slice(0, pageSize), hasNext: data.length > pageSize }
}

export async function fetchApplicationsForExport(userId, filters) {
  const jobs = []
  const batchSize = 250
  let fields = applicationExportFields
  for (let offset = 0; ; offset += batchSize) {
    const read = () => applicationsQuery(userId, fields, filters).range(offset, offset + batchSize - 1)
    let { data, error } = await read()
    if (error?.code === '42703' && error.message?.includes('email_subject') && fields.includes('email_subject')) {
      fields = fields.replace(',email_subject', '')
      const fallback = await read()
      data = fallback.data
      error = fallback.error
    }
    if (error) throw error
    jobs.push(...data)
    if (data.length < batchSize) return jobs
  }
}

export async function fetchLeads(userId, signal) {
  const leads = []
  const batchSize = 500
  for (let offset = 0; ; offset += batchSize) {
    let query = supabase.schema('public').from('job_applications').select(leadFields)
      .eq('user_id', userId).order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + batchSize - 1)
    if (signal) query = query.abortSignal(signal)
    const { data, error } = await query
    if (error) throw error
    leads.push(...data)
    if (data.length < batchSize) return leads
  }
}

export async function fetchRecentCompanies(signal) {
  let query = supabase.schema('public').from('companies')
    .select('id,name,email,city,location,industry')
    .order('created_at', { ascending: false, nullsFirst: false })
    .order('id', { ascending: false }).limit(20)
  if (signal) query = query.abortSignal(signal)
  const { data, error } = await query
  if (error) throw error
  return data
}

export async function importCompanies(rows) {
  const batchSize = 500
  const summary = { ok: true, received: 0, imported: 0, skipped: 0, errors: [] }
  let userId
  try {
    for (let offset = 0; offset < rows.length; offset += batchSize) {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession()
      if (sessionError || !session?.access_token || (userId && userId !== session.user.id)) {
        throw new Error('Sign in again to import companies.')
      }
      userId = session.user.id
      const batch = rows.slice(offset, offset + batchSize)
      const { data, error } = await supabase.functions.invoke('companies-import', {
        headers: { Authorization: 'Bearer ' + session.access_token },
        body: { rows: batch },
      })
      if (error?.context?.status === 401) throw new Error('Sign in again to import companies.')
      if (error || data?.ok !== true || data.received !== batch.length ||
          !Number.isInteger(data.imported) || data.imported < 0 || data.imported > batch.length ||
          data.skipped !== batch.length - data.imported || !Array.isArray(data.errors)) {
        throw new Error('The company import could not be completed. Try again.')
      }
      summary.received += data.received
      summary.imported += data.imported
      summary.skipped += data.skipped
      summary.errors.push(...data.errors.map(({ row, reason }) => ({ row: offset + row, reason })))
    }
  } catch (error) {
    error.partialResult = summary
    throw error
  }
  return summary
}

export async function importLeads(userId, leads) {
  const { data, error } = await supabase.schema('public').from('job_applications')
    .upsert(leads.map((lead) => ({
      user_id: userId,
      company_name: lead.company_name,
      recruiter_email: lead.recruiter_email,
      company_website: lead.company_website || null,
      region: lead.region || 'Global',
      source: 'csv_import',
      job_title: 'Spontaneous company outreach',
      job_url: lead.company_website || null,
      job_description: 'Imported from CSV',
      status: 'pending_approval',
    })), { onConflict: 'user_id,lower(recruiter_email)', ignoreDuplicates: true })
    .select('id')
  if (error) throw applicationWriteError(error)
  return data.length
}

function applicationWriteError(error) {
  const duplicateEmail = error.code === '23505' ||
    [error.constraint, error.message, error.details, error.hint]
      .some((value) => typeof value === 'string' && value.includes('job_applications_user_email_unique'))
  return duplicateEmail ? new Error('You already applied to this email address.', { cause: error }) : error
}

export async function updateApplication(userId, job, changes) {
  const { data, error } = await supabase.schema('public').from('job_applications')
    .update(changes)
    .eq('id', job.id)
    .eq('user_id', userId)
    .eq('status', job.status)
    .select(applicationFields)
    .maybeSingle()

  if (error?.code === '23514' && changes.status) {
    throw new Error('The database rejected this job status. Refresh the list and try again.')
  }
  if (error) throw applicationWriteError(error)
  if (!data) throw new Error('This application changed or is unavailable. Refresh Job Matches and try again.')
  return data
}

export async function updateAgentSettings(userId, changes) {
  const { data, error } = await supabase.schema('public').from('profiles')
    .update(changes)
    .eq('id', userId)
    .select([...new Set([...profileFields, ...Object.keys(changes)])].join(','))
    .maybeSingle()

  if (error) throw error
  if (!data) throw new Error('Your profile could not be updated with this account.')
  if (Object.entries(changes).some(([key, value]) => Array.isArray(value)
    ? JSON.stringify(data[key]) !== JSON.stringify(value)
    : data[key] !== value)) {
    throw new Error('The database did not apply all of your settings. Refresh your profile and try again.')
  }
  return data
}

export async function saveCvPdf(userId, file) {
  if (!/\.pdf$/i.test(file.name) || file.size < 5 || file.size > MAX_CV_BYTES ||
      await file.slice(0, 5).text() !== '%PDF-') {
    throw new Error('Choose a valid PDF up to 6 MB.')
  }
  const objectPath = `${userId}/cv.pdf`
  const { error } = await supabase.storage.from(cvBucket).upload(objectPath, file, {
    upsert: true,
    contentType: 'application/pdf',
    cacheControl: '0',
  })
  if (error) throw error
  return updateAgentSettings(userId, { cv_file_url: `${cvBucket}/${objectPath}` })
}

export async function avatarMediaType(file) {
  if (file.size < 8 || file.size > 2 * 1024 * 1024) throw new Error('Choose a JPEG or PNG up to 2 MB.')
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer())
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => header[index] === byte)) return 'image/png'
  if (header[0] === 255 && header[1] === 216 && header[2] === 255) return 'image/jpeg'
  throw new Error('Choose a valid JPEG or PNG image.')
}

export async function uploadProfileAvatar(userId, file, contentType) {
  const bucket = supabase.storage.from(avatarBucket)
  const path = `${userId}/avatar`
  const { error } = await bucket.upload(path, file, { upsert: true, contentType, cacheControl: '0' })
  if (error) throw error
  return bucket.getPublicUrl(path).data.publicUrl + '?v=' + Date.now()
}

export async function fetchAgentRuns(userId, signal) {
  const { data, error } = await supabase.schema('public').from('agent_runs')
    .select('id,status,jobs_scraped,emails_sent,started_at,finished_at')
    .eq('user_id', userId)
    .order('started_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(10)
    .abortSignal(signal)

  if (error) throw error
  return data
}

export async function analyzeCv({ file, description, session }) {
  if (!webhookUrl) {
    throw new Error('The onboarding webhook URL is missing from the project environment.')
  }

  const body = new FormData()
  body.append('cv', file)
  body.append('user_id', session.user.id)
  body.append('user_description', description)

  let response
  try {
    response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.access_token}` },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(120_000),
    })
  } catch (error) {
    if (error.name === 'TimeoutError') {
      throw new Error('The CV analyzer took too long to respond. Refresh your profile before retrying.')
    }
    throw new Error('Could not reach the CV analyzer. Check that the n8n webhook is available and try again.')
  }

  if (response.status === 200) return
  if (response.status === 401) throw new Error('Your session expired. Sign in again and retry.')
  if (response.status === 403) throw new Error('Your account could not update this profile.')
  if (response.status === 404) throw new Error('The CV analyzer or your profile could not be found.')
  throw new Error(`The CV analyzer returned HTTP ${response.status}. Please try again.`)
}
