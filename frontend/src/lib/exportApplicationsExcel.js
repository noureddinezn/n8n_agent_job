import { utils, writeFileXLSX } from 'xlsx'

const statusLabels = new Map([
  ['draft', 'Draft'],
  ['pending_approval', 'Pending Approval'],
  ['approved', 'Approved'],
  ['applied', 'Applied'],
  ['sent', 'Sent'],
  ['replied', 'Replied'],
  ['rejected', 'Rejected'],
  ['skipped_low_score', 'Skipped'],
  ['failed', 'Failed'],
])

const sentStatuses = new Set(['applied', 'sent', 'replied'])
const sourceLabels = new Map([
  ['google_maps', 'Google Maps'],
  ['csv_import', 'CSV Import'],
  ['remotive', 'Remotive'],
  ['arbeitnow', 'Arbeitnow'],
  ['adzuna', 'Adzuna'],
  ['remoteok', 'Remote OK'],
])

function localDate(date) {
  const pad = (value) => String(value).padStart(2, '0')
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-')
}

function applicationDate(application) {
  const applied = sentStatuses.has(application.status) ? application.sent_at : undefined
  const timestamp = Number.isFinite(Date.parse(applied)) ? applied : application.created_at
  if (!Number.isFinite(Date.parse(timestamp))) return ''
  const date = new Date(timestamp)
  // Excel dates are timezone-independent. Store the browser's local wall time.
  const localTime = date.getTime() - date.getTimezoneOffset() * 60_000
  return { t: 'n', v: localTime / 86_400_000 + 25569, z: 'yyyy-mm-dd hh:mm' }
}

function subject(application) {
  const draft = application.email_body?.trim() ?? ''
  const currentSubject = draft.match(/^(?:Objet|Subject)\s*:[^\S\r\n]*([^\r\n]+)/i)?.[1].trim()
  return currentSubject || application.email_subject?.trim() || ''
}

export function buildApplicationsWorkbook(applications) {
  const counts = new Map(Array.from(statusLabels.values(), (label) => [label, 0]))
  const rows = applications.map((application) => {
    const status = statusLabels.get(application.status) ?? (application.status?.replaceAll('_', ' ') || 'Unknown')
    counts.set(status, (counts.get(status) ?? 0) + 1)
    return [
      application.company_name ?? '',
      application.job_title ?? '',
      status,
      application.recruiter_email ?? '',
      sourceLabels.get(application.source) ?? (application.source?.replaceAll('_', ' ') || ''),
      Number.isFinite(application.match_score) ? application.match_score : null,
      applicationDate(application),
      subject(application),
    ]
  })

  const applicationsSheet = utils.aoa_to_sheet([
    ['Company', 'Role / Position', 'Status', 'Recipient Email', 'Source', 'Match Score', 'Applied / Created Date', 'Subject'],
    ...rows,
  ])
  applicationsSheet['!cols'] = [28, 34, 20, 34, 20, 14, 24, 48].map((wch) => ({ wch }))
  applicationsSheet['!autofilter'] = { ref: applicationsSheet['!ref'] }

  const summary = utils.aoa_to_sheet([['Status', 'Count'], ['Total', applications.length], ...counts])
  summary['!cols'] = [{ wch: 22 }, { wch: 12 }]

  const workbook = utils.book_new()
  utils.book_append_sheet(workbook, applicationsSheet, 'Applications')
  utils.book_append_sheet(workbook, summary, 'Summary')
  return workbook
}

export function exportApplicationsExcel(applications) {
  writeFileXLSX(buildApplicationsWorkbook(applications), 'job-applications-' + localDate(new Date()) + '.xlsx', {
    compression: true,
  })
}
