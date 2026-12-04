import { useEffect, useId, useState } from 'react'
import { BriefcaseBusiness, Check, ChevronDown, ExternalLink, LoaderCircle, RefreshCw } from 'lucide-react'
import { fetchApplications, updateApplication } from './backend.js'
import { DateTime, StatusBadge } from './DashboardDisplay.jsx'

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
  approved: 'Application approved.',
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

function ScoreBadge({ score }) {
  if (!Number.isFinite(score)) return <span className="data-badge badge-neutral">Unscored</span>
  const tone = score >= 70 ? 'green' : score >= 40 ? 'amber' : 'red'
  return <span className={`data-badge score-badge badge-${tone}`}>{score}/100 match</span>
}

function JobEditor({ job, saving, onSave }) {
  const [email, setEmail] = useState(job.recruiter_email ?? '')
  const [body, setBody] = useState(job.email_body ?? '')
  const [error, setError] = useState('')

  async function save(action) {
    if (saving) return
    setError('')
    const changes = action === 'skipped_low_score'
      ? { status: action }
      : { recruiter_email: email.trim() || null, email_body: body, ...(action === 'approved' ? { status: action } : {}) }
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
          <input type="email" name="recruiter_email" value={email} placeholder="recruiter@example.com"
            onChange={(event) => setEmail(event.target.value)} disabled={saving} />
        </label>
        <label className="field">
          <span>Application email draft</span>
          <textarea rows={6} name="email_body" value={body} placeholder="Write or edit your application email."
            onChange={(event) => setBody(event.target.value)} disabled={saving} />
        </label>
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        <div className="job-editor-actions">
          <button className="button button-secondary" type="submit" value="draft" disabled={saving}>Save Draft</button>
          {reviewable.has(job.status) && job.status !== 'approved' && (
            <button className="button button-primary" type="submit" value="approved" disabled={saving}>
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

  return (
    <article className={`card job-card ${expanded ? 'job-card-open' : ''}`} aria-labelledby={titleId}>
      <div className="job-card-main">
        <div className="job-card-identity">
          <span className="card-icon job-icon"><BriefcaseBusiness size={19} aria-hidden="true" /></span>
          <div>
            <h3 id={titleId}>{job.job_title}</h3>
            <p className="muted">{job.company_name}</p>
          </div>
        </div>
        <div className="job-card-badges">
          {job.source && <span className="data-badge badge-source">{job.source === 'google_maps' ? 'Google Maps' : job.source}</span>}
          <ScoreBadge score={job.match_score} />
          <StatusBadge value={job.status} />
          {followUps > 0 && <span className="data-badge badge-neutral">Follow-up #{followUps}</span>}
        </div>
      </div>
      <footer className="job-card-footer">
        <span className="muted job-date">Added <DateTime value={job.created_at} /></span>
        <div className="job-card-links">
          {url && <a className="button button-plain" href={url} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={16} aria-hidden="true" />Open listing<span className="sr-only"> (new tab)</span>
          </a>}
          <button className="button button-secondary" type="button" aria-expanded={expanded} aria-controls={detailId}
            onClick={onToggle} disabled={waiting}>
            <ChevronDown size={17} className={expanded ? 'rotate-180' : ''} aria-hidden="true" />
            {expanded ? 'Hide details' : 'View details'}
          </button>
        </div>
      </footer>
      <div id={detailId} hidden={!expanded}>
        {expanded && <JobEditor job={job} saving={saving} onSave={onSave} />}
      </div>
    </article>
  )
}

export default function JobMatches({ userId }) {
  const [filter, setFilter] = useState(filters[0])
  const [sort, setSort] = useState('recent')
  const [page, setPage] = useState(0)
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [expandedId, setExpandedId] = useState(null)
  const [savingId, setSavingId] = useState(null)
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

  function clearList() {
    setResult(null)
    setError('')
    setNotice('')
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
    <section aria-labelledby="matches-title" className="dashboard-view">
      <div className="view-heading">
        <div>
          <h2 id="matches-title">Job Matches</h2>
          <p className="muted">Review matched roles and prepare your application drafts.</p>
        </div>
        <button className="button button-secondary" type="button" onClick={refresh} disabled={loading || Boolean(savingId)}>
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} aria-hidden="true" />Refresh
        </button>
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
              }}>{item.label}</button>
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
