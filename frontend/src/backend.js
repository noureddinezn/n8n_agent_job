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
  'job_url', 'match_reasoning', 'recruiter_email', 'email_body', 'created_at', 'sent_at', 'followup_count',
].join(',')

const leadFields = 'id,user_id,company_name,company_website,recruiter_email,region,source,status,sent_at,created_at,job_title,job_url,job_description'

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

export async function fetchApplications(userId, { statuses, sort, page }, signal) {
  function read(fields) {
    let query = supabase.schema('public').from('job_applications').select(fields).eq('user_id', userId)

    if (statuses.length === 1) query = query.eq('status', statuses[0])
    if (statuses.length > 1) query = query.in('status', statuses)
    if (sort === 'score') query = query.order('match_score', { ascending: false, nullsFirst: false })

    const offset = page * pageSize
    return query.order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + pageSize).abortSignal(signal)
  }

  let { data, error } = await read(applicationFields + ',follow_up_count')
  if (error?.code === '42703' && error.message?.includes('follow_up_count')) {
    ({ data, error } = await read(applicationFields))
  }
  if (error) throw error
  return { jobs: data.slice(0, pageSize), hasNext: data.length > pageSize }
}

export async function fetchLeads(userId, signal) {
  let query = supabase.schema('public').from('job_applications').select(leadFields)
    .eq('user_id', userId).order('created_at', { ascending: false }).order('id', { ascending: false })
  if (signal) query = query.abortSignal(signal)
  const { data, error } = await query
  if (error) throw error
  return data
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
  if (error) throw error
  return data.length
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
  if (error) throw error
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
