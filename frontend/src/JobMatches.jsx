import { useEffect, useId, useRef, useState } from 'react'
import { BriefcaseBusiness, Check, ChevronDown, Download, ExternalLink, LoaderCircle, Mail, RefreshCw, Search } from './Icons.jsx'
import { fetchApplications, fetchApplicationsForExport, supabase, updateApplication } from './backend.js'
import { DashboardStats, InitialsAvatar } from './WorkspaceDisplay.jsx'
import { findCompanies } from './CompanyDiscovery.jsx'
import { StatusBadge } from './DashboardDisplay.jsx'

const filters = [
  { key: 'all', label: 'All', statuses: [] },
  { key: 'pending', label: 'Pending Approval', statuses: ['pending_approval'] },
  { key: 'approved', label: 'Approved', statuses: ['approved'] },
  { key: 'skipped', label: 'Skipped', statuses: ['skipped_low_score'] },
  { key: 'applied', label: 'Applied', statuses: ['applied', 'sent'] },
]

const reviewable = new Set(['pending_approval', 'approved', 'skipped_low_score', 'rejected'])
const feedback = {
  draft: 'Draft saved.',
  approved: 'Application approved. The sender picks up approved applications with a recipient email on its next scheduled run.',
  skipped_low_score: 'Application skipped.',
}

function externalUrl(value) {
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function companyKey(name) {
  return String(name ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .replace(/ (?:gmbh|sarl|sas|ltd|limited|inc|llc|ag|corp|corporation|plc|bv|sa)$/u, '')
}

function LinkedInCompany({ company, website }) {
  const [page, setPage] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const pending = useRef(null)
  useEffect(() => () => pending.current?.abort(), [])

  const search = new URL('https://www.linkedin.com/search/results/companies/')
  search.searchParams.set('keywords', company)

  async function findPage() {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setLoading(true)
    setMessage('')
    try {
      const { data, error } = await supabase.functions.invoke('outreach-discovery', {
        body: { action: 'linkedin_company', query: company, website },
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      if (error || !data || !Object.hasOwn(data, 'linkedin_url')) throw Error('Lookup unavailable')
      if (/^https:\/\/www\.linkedin\.com\/company\/[a-z0-9-]+\/$/i.test(data.linkedin_url ?? '')) {
        setPage(data.linkedin_url)
      } else setMessage('Could not match a LinkedIn page to this company’s website.')
    } catch {
      if (!controller.signal.aborted) setMessage('Company lookup is unavailable.')
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  if (page) return <a className="button button-secondary justify-self-start" href={page} target="_blank" rel="noopener noreferrer">
    <ExternalLink size={16} aria-hidden="true" />View company on LinkedIn
  </a>
  return <div className="flex flex-wrap items-center gap-2">
    <button className="button button-secondary" type="button" onClick={() => void findPage()} disabled={loading}>
      {loading ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <Search size={16} aria-hidden="true" />}
      {loading ? 'Looking up company…' : 'Find company on LinkedIn'}
    </button>
    {message && <>
      <span className="muted" role="status">{message}</span>
      <a href={search.href} target="_blank" rel="noopener noreferrer" className="underline">Search LinkedIn yourself</a>
    </>}
  </div>
}

function ScoreBadge({ score }) {
  if (!Number.isFinite(score)) return <span className="data-badge badge-neutral">Unscored</span>
  const tone = score >= 70 ? 'green' : score >= 40 ? 'amber' : 'red'
  return <span className={`data-badge score-badge badge-${tone}`}>{score}/100 match</span>
}

function JobEditor({ job, saving, onSave, listingUrl }) {
  const [email, setEmail] = useState(job.recruiter_email ?? '')
  const [body, setBody] = useState(job.email_body ?? '')
  const [error, setError] = useState('')

  const [contacts, setContacts] = useState([])
  const [lookupStatus, setLookupStatus] = useState('')
  const [lookupPending, setLookupPending] = useState(false)
  const activeLookup = useRef(null)
  const recipient = email.trim()
  const hasRecipient = emailPattern.test(recipient)
  const recipientHelpId = useId()
  const company = job.company_name?.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
  const canLookup = Boolean(company && company.length <= 160 && reviewable.has(job.status))

  useEffect(() => () => activeLookup.current?.abort(), [])

  async function lookup() {
    if (!canLookup || activeLookup.current || saving) return
    const controller = new AbortController()
    activeLookup.current = controller
    setLookupPending(true)
    setLookupStatus('')
    setContacts([])
    try {
      const result = await findCompanies(company, controller.signal)
      if (controller.signal.aborted) return
      const byEmail = new Map()
      for (const row of result.rows) {
        const address = String(row.email ?? '').trim().toLowerCase()
        const source = externalUrl(row.source_url)
        if (companyKey(row.name) === companyKey(company) && emailPattern.test(address) && source && !byEmail.has(address)) {
          byEmail.set(address, { ...row, email: address, source })
        }
      }
      if (byEmail.size) setContacts([...byEmail.values()])
      else setLookupStatus('No published recruiting email matched this company. Check the listing for an application form.')
    } catch (failure) {
      if (controller.signal.aborted) return
      const messages = {
        daily_search_limit: 'Daily company search limit reached. Try again tomorrow.',
        account_not_approved: 'Company email search is available after account approval.',
        unauthorized: 'Sign in again to find a company email.',
      }
      setLookupStatus(messages[failure.message] || 'Company email search is temporarily unavailable. Try again later.')
    } finally {
      activeLookup.current = null
      if (!controller.signal.aborted) setLookupPending(false)
    }
  }

  async function save(action) {
    if (saving) return
    if (action === 'approved' && (!hasRecipient || !body.trim())) {
      setError('Add a valid recruiter email and a message before approving this email.')
      return
    }
    setError('')
    const changes = action === 'skipped_low_score'
      ? { status: action }
      : { recruiter_email: recipient || null, email_body: body, ...(action === 'approved' ? { status: action } : {}) }
    try {
      await onSave(job, changes, feedback[action])
    } catch (failure) {
      setError(failure.message || 'Could not save this application. Please try again.')
    }
  }

  return (
    <div className="job-editor">
      <div className="job-reason">
        <h4>Match reasoning</h4>
        <p className="muted">{job.match_reasoning || 'No reasoning was saved for this match.'}</p>
      </div>
      <form className="job-editor-form" aria-busy={saving} onSubmit={(event) => {
        event.preventDefault()
        void save(event.nativeEvent.submitter?.value === 'approved' ? 'approved' : 'draft')
      }}>
        <label className="field">
          <span>Recruiter email</span>
          <input type="email" name="recruiter_email" value={email} placeholder="Enter a published recruiter email"
            aria-describedby={!recipient ? recipientHelpId : undefined}
            onChange={(event) => setEmail(event.target.value)} disabled={saving} />
        </label>
        {!recipient && (
          <p id={recipientHelpId} className="muted text-sm">
            No recruiter email was found.{' '}
            {listingUrl ? <>
              <a href={listingUrl} target="_blank" rel="noopener noreferrer" className="underline">Apply on the listing</a>
              {' '}or look for a published recruiting email below.
            </> : 'Add a published recruiter email to send this draft.'}
          </p>
        )}
        {!hasRecipient && canLookup && (
          <button type="button" className="button button-secondary justify-self-start" onClick={() => void lookup()}
            disabled={lookupPending || saving}>
            {lookupPending ? <LoaderCircle className="animate-spin" size={16} aria-hidden="true" /> : <Search size={16} aria-hidden="true" />}
            {lookupPending ? 'Searching for a recruiting email…' : 'Find recruiter email'}
          </button>
        )}
        {!hasRecipient && canLookup && <LinkedInCompany company={company} website={job.company_website} />}
        {lookupStatus && <p className="muted" role="status">{lookupStatus}</p>}
        {contacts.length > 0 && <section className="grid gap-3 rounded-xl border border-white/10 p-3" aria-label="Recruiter email results">
          <p className="muted">Check the source, then select the address you want to use.</p>
          {contacts.map((contact) => <div key={contact.email} className="flex flex-wrap items-center gap-2">
            <strong className="break-all">{contact.email}</strong>
            {contact.location && <span className="muted">{contact.location}</span>}
            <a className="button button-plain" href={contact.source} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={15} aria-hidden="true" />View source
            </a>
            <button type="button" className="button button-secondary" disabled={saving || recipient === contact.email}
              onClick={() => setEmail(contact.email)}>{recipient === contact.email ? 'Selected' : 'Use this email'}</button>
          </div>)}
        </section>}
        <label className="field">
          <span>Application email draft</span>
          <textarea rows={6} name="email_body" value={body} placeholder="Write or edit your application email."
            onChange={(event) => setBody(event.target.value)} disabled={saving} />
        </label>
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        <div className="job-editor-actions">
          <button className="button button-secondary" type="submit" value="draft" disabled={saving}>Save Draft</button>
          {reviewable.has(job.status) && job.status !== 'approved' && (
            <button className="button button-primary" type="submit" value="approved" disabled={saving || !hasRecipient || !body.trim()}>
              <Check size={16} aria-hidden="true" />Approve
            </button>
          )}
          {reviewable.has(job.status) && job.status !== 'skipped_low_score' && (
            <button className="button button-plain" type="button" disabled={saving} onClick={() => void save('skipped_low_score')}>Skip</button>
          )}
          {saving && <span className="muted" role="status">Saving…</span>}
        </div>
      </form>
    </div>
  )
}

function JobCard({ job, expanded, onToggle, waiting, saving, onSave }) {
  const detailId = useId()
  const titleId = useId()
  const url = externalUrl(job.job_url)
  const followUps = job.follow_up_count ?? job.followup_count ?? 0
  const savedEmail = job.recruiter_email?.trim()
  const hasSavedEmail = emailPattern.test(savedEmail ?? '')

  return (
    <article className={`card job-card ${expanded ? 'job-card-open' : ''}`} aria-labelledby={titleId}>
      <div className="job-card-main">
        <div className="job-card-identity">
          <InitialsAvatar name={job.company_name} />
          <div>
            <h3 id={titleId}>{job.job_title}</h3>
            <p className="muted">{job.company_name}</p>
            {hasSavedEmail && <p className="muted flex items-center gap-1.5 break-all"><Mail size={14} className="shrink-0" aria-hidden="true" />{savedEmail}</p>}
            {!hasSavedEmail && ['pending_approval', 'approved'].includes(job.status) && (
              <p className="muted">{url ? 'No email found · Apply on listing or search in details' : 'No recruiter email found'}</p>
            )}
          </div>
        </div>
        <div className="job-card-badges">
          {job.source && <span className="data-badge badge-source">{job.source === 'google_maps' ? 'Google Maps' : job.source}</span>}
          <ScoreBadge score={job.match_score} />

          {followUps > 0 && <span className="data-badge badge-neutral">Follow-up #{followUps}</span>}
        </div>
      </div>
      <footer className="job-card-footer">
        <div className="job-card-links">
          {url && <a className="button button-plain" href={url} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={16} aria-hidden="true" />{hasSavedEmail || !reviewable.has(job.status) ? 'Open listing' : 'Apply on listing'}<span className="sr-only"> (new tab)</span>
          </a>}
          <button className="button button-secondary" type="button" aria-expanded={expanded} aria-controls={detailId}
            onClick={onToggle} disabled={waiting}>
            <ChevronDown size={17} className={expanded ? 'rotate-180' : ''} aria-hidden="true" />
            {expanded ? 'Hide details' : job.status === 'pending_approval' ? 'Review match' : 'Details'}
          </button>
          <StatusBadge value={job.status} />
        </div>
      </footer>
      <div id={detailId} hidden={!expanded}>
        {expanded && <JobEditor job={job} saving={saving} onSave={onSave} listingUrl={url} />}
      </div>
    </article>
  )
}

export default function JobMatches({ userId, overview, initialFilter }) {
  const [filter, setFilter] = useState(() => filters.find(({ key }) => key === initialFilter) ?? filters[0])
  const [stats, setStats] = useState(null)
  const [statsError, setStatsError] = useState(false)
  const [sort, setSort] = useState('recent')
  const [page, setPage] = useState(0)
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [expandedId, setExpandedId] = useState(null)
  const [savingId, setSavingId] = useState(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  const loading = result === null && !error

  useEffect(() => {
    const controller = new AbortController()
    fetchApplications(userId, { statuses: filter.statuses, sort, page }, controller.signal)
      .then((saved) => {
        if (controller.signal.aborted) return
        if (page > 0 && !saved.jobs.length) {
          setPage(page - 1)
          return
        }
        setResult(saved)
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Could not load your job matches. Try refreshing.')
      })
    return () => controller.abort()
  }, [userId, filter, sort, page, revision])

  useEffect(() => {
    if (!overview || savingId) return
    const controller = new AbortController()
    const count = () => supabase.from('job_applications').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).abortSignal(controller.signal)
    Promise.all([
      count().not('match_score', 'is', null),
      count().or('sent_at.not.is.null,status.in.(sent,applied,replied)'),
      count().eq('status', 'replied'),
      count().eq('status', 'pending_approval'),
    ]).then(([matched, sent, replied, pending]) => {
      if (controller.signal.aborted) return
      const failed = [matched, sent, replied, pending].some((item) => item.error)
      setStatsError(failed)
      if (!failed) setStats({ matched: matched.count, sent: sent.count, replied: replied.count, pending: pending.count })
    })
    return () => controller.abort()
  }, [overview, revision, savingId, userId])

  function clearList() {
    setResult(null)
    setError('')
    setNotice('')
    setExportError('')
  }

  async function exportExcel() {
    setExporting(true)
    setExportError('')
    try {
      const [{ exportApplicationsExcel }, jobs] = await Promise.all([
        import('./lib/exportApplicationsExcel.js'),
        fetchApplicationsForExport(userId, { statuses: filter.statuses, sort }),
      ])
      if (!jobs.length) {
        setExportError('No applications match this filter anymore. Refresh the list and try again.')
        return
      }
      exportApplicationsExcel(jobs)
    } catch {
      setExportError('Could not export your applications. Please try again.')
    } finally {
      setExporting(false)
    }
  }

  function refresh() {
    clearList()
    setRevision((value) => value + 1)
  }

  async function save(job, changes, message) {
    setSavingId(job.id)
    setNotice('')
    try {
      const saved = await updateApplication(userId, job, changes)
      if (filter.statuses.length && !filter.statuses.includes(saved.status)) {
        setExpandedId(null)
        setResult(null)
        setRevision((value) => value + 1)
      } else {
        setResult((current) => current && {
          ...current, jobs: current.jobs.map((item) => item.id === saved.id ? { ...item, ...saved } : item),
        })
      }
      setNotice(message)
    } finally {
      setSavingId(null)
    }
  }

  return (
    <section aria-labelledby="matches-title" className="dashboard-view workspace-matches">
      {overview && <>
        <DashboardStats label="Agent overview" items={[
          { label: 'Matched Jobs', value: stats?.matched },
          { label: 'Applications Sent', value: stats?.sent },
          { label: 'Response Rate', value: stats ? (stats.sent ? Math.round(stats.replied / stats.sent * 100) : 0) + '%' : null },
        ]} />
        {statsError && <p className="muted" role="status">Dashboard totals are unavailable.</p>}
      </>}
      <div className="view-heading">
        <div className={overview ? 'sr-only' : undefined}>
          <h2 id="matches-title">Job Matches</h2>
          <p className="muted">Review matched roles and prepare your application drafts.</p>
        </div>
        <div className="job-card-links">
          <button className="button button-secondary" type="button" onClick={refresh} disabled={loading || Boolean(savingId)}>
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} aria-hidden="true" />Refresh
          </button>
          <span title={result?.jobs.length === 0 ? 'No applications match the current filter.' : 'Export every page of the current filter.'}>
            <button className="button button-secondary" type="button" onClick={() => void exportExcel()}
              disabled={exporting || Boolean(savingId) || !result?.jobs.length}>
              {exporting ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
              {exporting ? 'Exporting…' : 'Export Excel (.xlsx)'}
            </button>
          </span>
        </div>
      </div>
      <div className="matches-toolbar">
        <div className="filter-pills" role="group" aria-label="Filter jobs by status">
          {filters.map((item) => (
            <button className="filter-pill" key={item.key} type="button" aria-pressed={filter === item}
              disabled={Boolean(savingId)} onClick={() => {
                if (filter === item) return
                clearList()
                setFilter(item)
                setPage(0)
                setExpandedId(null)
              }}>{item.label}{item.key === 'pending' && stats && <span>{stats.pending}</span>}</button>
          ))}
        </div>
        <label className="select-field sort-field">
          <span>Sort by</span>
          <select value={sort} disabled={Boolean(savingId)} onChange={(event) => {
            clearList()
            setSort(event.target.value)
            setPage(0)
          }}>
            <option value="recent">Newest first</option>
            <option value="score">Highest match</option>
          </select>
          <ChevronDown size={16} aria-hidden="true" />
        </label>
      </div>
      {notice && <p className="notice notice-success" role="status">{notice}</p>}
      {loading && <p className="card dashboard-empty loading-state muted" role="status"><LoaderCircle size={18} className="animate-spin" aria-hidden="true" /> Loading job matches…</p>}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {exportError && <p className="notice notice-error" role="alert">{exportError}</p>}
      {result?.jobs.length === 0 && (
        <div className="card dashboard-empty">
          <BriefcaseBusiness size={26} aria-hidden="true" />
          <h3>{filter.key === 'all' ? 'No job matches yet' : 'No jobs in this status'}</h3>
          <p className="muted">{filter.key === 'all' ? 'Matches will appear here after your agent finds and scores jobs.' : 'Choose another status to see more matches.'}</p>
        </div>
      )}
      {result?.jobs.length > 0 && (
        <div className="job-list">
          {result.jobs.map((job) => <JobCard key={job.id} job={job} expanded={expandedId === job.id}
            onToggle={() => setExpandedId((current) => current === job.id ? null : job.id)}
            saving={savingId === job.id} waiting={Boolean(savingId)} onSave={save} />)}
        </div>
      )}
      {result && (page > 0 || result.hasNext) && (
        <nav className="pagination" aria-label="Job matches pages">
          <button className="button button-secondary" type="button" disabled={page === 0 || Boolean(savingId)}
            onClick={() => { clearList(); setPage(page - 1) }}>Previous</button>
          <span className="muted">Page {page + 1}</span>
          <button className="button button-secondary" type="button" disabled={!result.hasNext || Boolean(savingId)}
            onClick={() => { clearList(); setPage(page + 1) }}>Next</button>
        </nav>
      )}
    </section>
  )
}
