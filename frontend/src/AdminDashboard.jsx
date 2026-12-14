import { useEffect, useRef, useState } from 'react'
import { BriefcaseBusiness, ChartNoAxesColumnIncreasing, CircleAlert, LoaderCircle, Mail, Pause, Pencil, RefreshCw, Send, Sparkles, Trash2, UserRound, Users, X } from './Icons.jsx'
import { createAdminUser, deleteAdminUser, fetchAdminUserDetails, fetchAdminUsers, supabase, updateAdminUser } from './backend.js'
import { DateTime } from './DashboardDisplay.jsx'
import { InitialsAvatar, WeeklyActivity } from './WorkspaceDisplay.jsx'
import { OutreachAdminControls } from './OutreachCampaigns.jsx'
import './admin-dashboard.css'

const statuses = [
  { key: 'pending_approval', label: 'Pending Approval', tone: 'amber' },
  { key: 'active', label: 'Active', tone: 'green' },
  { key: 'unpaid', label: 'Unpaid', tone: 'amber' },
  { key: 'suspended', label: 'Suspended', tone: 'red' },
]
const plans = ['free', 'pro', 'enterprise']
const roles = ['user', 'admin']
const count = (value) => value == null ? '—' : new Intl.NumberFormat().format(value)

function UserDetails({ user, onClose }) {
  const dialog = useRef(null)
  const [details, setDetails] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const element = dialog.current
    element.showModal()
    const controller = new AbortController()
    fetchAdminUserDetails(user.id, controller.signal).then(({ details }) => setDetails(details))
      .catch((failure) => { if (!controller.signal.aborted) setError(failure.message) })
    return () => { controller.abort(); element.close() }
  }, [user.id])

  const profile = details?.profile
  const show = (value) => Array.isArray(value) ? value.join(', ') || '—' : value || '—'
  return (
    <dialog className="card admin-drawer" ref={dialog} aria-labelledby="admin-user-details-title" onCancel={(event) => { event.preventDefault(); onClose() }}>
      <header className="admin-drawer-heading">
        <div><h2 id="admin-user-details-title">{user.full_name || user.email || 'User details'}</h2><p className="muted">{user.email}</p></div>
        <button type="button" className="button button-secondary" onClick={onClose} aria-label="Close user details" autoFocus><X size={18} /></button>
      </header>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {!error && !details && <p role="status">Loading user details…</p>}
      {details && <div className="admin-drawer-body">
        <section><h3>Profile and preferences</h3>
          <dl className="admin-detail-fields">
            <div><dt>Target role</dt><dd>{show(profile.job_title)}</dd></div>
            <div><dt>Search queries</dt><dd>{show(profile.ai_search_queries)}</dd></div>
            <div><dt>Locations</dt><dd>{show(profile.target_locations)}</dd></div>
            <div><dt>Tech stack</dt><dd>{show(profile.top_skills)}</dd></div>
            <div><dt>Signature</dt><dd>{[profile.full_name, profile.job_title, profile.github_url, profile.linkedin_url, profile.portfolio_url].filter(Boolean).join(' · ') || '—'}</dd></div>
            <div><dt>Gmail</dt><dd>{details.gmail?.length ? details.gmail.map((account) => account.status).join(', ') : 'Disconnected'}</dd></div>
          </dl>
        </section>
        <section><h3>Recent offers and companies</h3>
          {details.applications?.length ? <ul>{details.applications.map((job) => <li key={job.id}>
            <strong>{job.company_name}</strong><span>{[job.job_title, job.region, job.recruiter_email].filter(Boolean).join(' · ')}</span>
            <small>{job.status.replaceAll('_', ' ')}{job.sent_at && <> · <DateTime value={job.sent_at} /></>}</small>
          </li>)}</ul> : <p className="muted">No offers or leads yet.</p>}
        </section>
        <section><h3>Recent campaigns</h3>
          {details.campaigns?.length ? <ul>{details.campaigns.map((campaign) => <li key={campaign.id}>
            <strong>{campaign.name}</strong><span>{campaign.status} · {campaign.queued} queued · {campaign.sent} sent · {campaign.failed} failed</span>
          </li>)}</ul> : <p className="muted">No campaigns yet.</p>}
        </section>
        <section><h3>Recent agent runs</h3>
          {details.runs?.length ? <ul>{details.runs.map((run, index) => <li key={index}>
            <strong><DateTime value={run.started_at} /></strong><span>{run.status} · {run.jobs_scraped} offers · {run.emails_sent} sent</span>
          </li>)}</ul> : <p className="muted">No runs yet.</p>}
        </section>
      </div>}
    </dialog>
  )
}

function Overview({ summary, metrics, metricsError, onRefresh, loading }) {
  const tokens = metrics?.providers?.filter((provider) => provider.tokens != null)
  const tokenTotal = tokens?.length ? tokens.reduce((sum, provider) => sum + Number(provider.tokens), 0) : null
  const success = Number(metrics?.emails_sent) + Number(metrics?.emails_failed)
  const cards = [
    { label: 'Total users', value: summary?.total, icon: Users, tone: 'blue', note: summary && `${count(summary.active)} active · ${count(summary.suspended)} suspended` },
    { label: 'Offers and leads', value: metrics?.offers, icon: BriefcaseBusiness, tone: 'teal', note: 'Saved across all users' },
    { label: 'Emails sent', value: metrics?.emails_sent, icon: Send, tone: 'blue', note: metrics?.emails_failed != null && `${count(metrics.emails_failed)} failed${success ? ' · ' + Math.round(metrics.emails_sent / success * 100) + '% sent' : ''}` },
    { label: 'Active campaigns', value: metrics?.active_campaigns, icon: ChartNoAxesColumnIncreasing, tone: 'teal', note: metrics?.outreach_paused ? 'Dispatch paused globally' : 'Campaigns with queued recipients' },
    { label: 'Reported AI tokens', value: tokenTotal, icon: Sparkles, tone: 'violet', note: tokenTotal == null ? 'Waiting for provider usage' : 'Across configured providers' },
  ]
  return <>
    <div className="admin-intro">
      <div><h2>Platform overview</h2><p className="muted">User activity, campaign delivery and AI usage.</p></div>
      <button type="button" className="button button-secondary" onClick={onRefresh} disabled={loading}><RefreshCw size={15} aria-hidden="true" /> Refresh overview</button>
    </div>
    <div className="admin-kpi-grid">
      {cards.map(({ label, value, icon: Icon, tone, note }) => <article className="card admin-kpi" key={label}>
        <div className="admin-kpi-label"><span className={`admin-kpi-icon tone-${tone}`}><Icon size={17} aria-hidden="true" /></span>{label}</div>
        <strong>{count(value)}</strong><small>{note || 'Awaiting data'}</small>
      </article>)}
    </div>
    <div className="admin-overview-grid">
      <WeeklyActivity days={metrics?.days ?? []} pending={!metrics && !metricsError} error={metricsError} />
      <section className="card admin-operations">
        <h3>System activity</h3>
        <p className="muted">Updates every 30 seconds while this page is open.</p>
        <dl className="admin-detail-fields">
          <div><dt>Emails sent today</dt><dd>{count(metrics?.emails_sent_today)}</dd></div>
          <div><dt>Bounces</dt><dd>Untracked</dd></div>
        </dl>
        <a className="button button-secondary" href="/dashboard?tab=admin&admin=settings"><Pause size={15} aria-hidden="true" /> Campaign controls</a>
      </section>
    </div>
    <div className="admin-overview-grid admin-logs-grid">
      <section className="card admin-operations">
        <h3>AI providers</h3>
        {metrics?.providers?.length ? <ul className="admin-log-list">{metrics.providers.map((provider) => <li key={provider.provider}>
          <strong>{provider.provider === 'openai' ? 'OpenAI' : provider.provider}</strong>
          <span>{count(provider.tokens)} tokens · {count(provider.attempts)} attempts · {count(provider.failures)} failed · {count(provider.rate_limits)} rate limited</span>
        </li>)}</ul> : <p className="muted">No provider usage recorded yet.</p>}
      </section>
      <section className="card admin-operations">
        <h3><CircleAlert size={16} aria-hidden="true" /> Recent failed runs</h3>
        {metrics?.failed_runs?.length ? <ul className="admin-log-list">{metrics.failed_runs.map((run, index) => <li key={index}>
          <strong>{run.category || run.status}</strong><span><DateTime value={run.started_at} /></span>
        </li>)}</ul> : <p className="muted">{metrics ? 'No failed runs recorded.' : 'Run history is unavailable.'}</p>}
      </section>
    </div>
  </>
}

function UserDialog({ action, user, pending, error, onClose, onSubmit }) {
  const dialog = useRef(null)
  const [confirmation, setConfirmation] = useState('')
  const deleting = action === 'delete'
  const creating = action === 'create'

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  function submit(event) {
    event.preventDefault()
    if (pending || (deleting && confirmation !== 'DELETE')) return
    const form = new FormData(event.currentTarget)
    if (deleting) { onSubmit(null); return }
    const fields = Object.fromEntries(form)
    fields.admin_email_cap = Number(fields.admin_email_cap)
    fields.daily_search_limit = Number(fields.daily_search_limit)
    if (creating) fields.verified_email = form.has('verified_email')
    onSubmit(fields)
  }

  return (
    <dialog ref={dialog} className="card admin-dialog" aria-labelledby="admin-dialog-title" onCancel={(event) => {
      event.preventDefault()
      if (!pending) onClose()
    }}>
      <form onSubmit={submit} className="grid gap-4" aria-busy={pending}>
        <header>
          <h3 id="admin-dialog-title">{deleting ? 'Delete user' : creating ? 'Add user' : 'Edit user'}</h3>
          {user && <p className="muted">{user.email || user.full_name || user.id}</p>}
        </header>
        {deleting ? (
          <>
            <p>This permanently deletes the account and its linked application data.</p>
            <label className="field">
              <span>Type DELETE to confirm</span>
              <input autoFocus autoComplete="off" value={confirmation} disabled={pending}
                onChange={(event) => setConfirmation(event.target.value)} />
            </label>
          </>
        ) : (
          <>
            <label className="field">
              <span>Full name</span>
              <input autoFocus name="full_name" defaultValue={user?.full_name ?? ''} maxLength={200} required={creating} disabled={pending} />
            </label>
            {creating ? <>
              <label className="field"><span>Email</span><input name="email" type="email" maxLength={254} required disabled={pending} /></label>
              <label className="field"><span>Initial password</span><input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={72} required disabled={pending} /></label>
              <label><input name="verified_email" type="checkbox" disabled={pending} /> I verified that the user owns this email address</label>
              <p className="muted">New users start pending approval. An email address must be verified before sign-in.</p>
            </> : <>
            <label className="field">
              <span>Plan</span>
              <select name="plan" defaultValue={user.plan} disabled={pending}>
                {plans.map((plan) => <option key={plan} value={plan}>{plan}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Account status</span>
              <select name="account_status" defaultValue={user.account_status} disabled={pending}>
                {statuses.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Role</span>
              <select name="role" defaultValue={user.role} disabled={pending}>
                {roles.map((role) => <option key={role} value={role}>{role}</option>)}
              </select>
            </label>
            </>}
            <div className="admin-quota-fields">
              <label className="field"><span>Daily email cap</span><input name="admin_email_cap" type="number" min="0" max="50" required defaultValue={user?.admin_email_cap ?? 50} disabled={pending} /></label>
              <label className="field"><span>Daily searches</span><input name="daily_search_limit" type="number" min="0" max="50" required defaultValue={user?.daily_search_limit ?? 50} disabled={pending} /></label>
            </div>
          </>
        )}
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        <div className="job-editor-actions">
          <button className="button button-secondary" type="button" disabled={pending} onClick={onClose}>Cancel</button>
          <button className={deleting ? 'button button-secondary admin-delete' : 'button button-primary'}
            type="submit" disabled={pending || (deleting && confirmation !== 'DELETE')}>
            {pending ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : null}
            {deleting ? 'Delete user' : creating ? 'Create user' : 'Save changes'}
          </button>
        </div>
      </form>
    </dialog>
  )
}

export default function AdminDashboard({ userId, page, search }) {
  const [status, setStatus] = useState(page === 'pending' ? 'pending_approval' : '')
  const [metrics, setMetrics] = useState(null)
  const [metricsError, setMetricsError] = useState('')
  const [offset, setOffset] = useState(0)
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(true)
  const [forbidden, setForbidden] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dialog, setDialog] = useState(null)
  const [selectedUser, setSelectedUser] = useState(null)
  const [actionError, setActionError] = useState('')
  const [pending, setPending] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    const timer = setTimeout(() => {
      fetchAdminUsers({ search, status, offset, includeSummary: true, stats: true }, controller.signal)
        .then((data) => {
          if (controller.signal.aborted) return
          if (offset > 0 && data.users.length === 0) {
            setOffset(Math.max(0, offset - 50))
            return
          }
          setResult(data)
          setForbidden(false)
        })
        .catch((failure) => {
          if (controller.signal.aborted) return
          setResult(null)
          if (failure.status === 403) setForbidden(true)
          else setError(failure.message || 'Could not load users.')
        })
        .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }, search ? 250 : 0)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [userId, search, status, offset, revision])

  useEffect(() => { setOffset(0) }, [search])

  useEffect(() => {
    if (page !== 'overview') return
    const controller = new AbortController()
    let inFlight = false
    async function loadMetrics() {
      if (inFlight || controller.signal.aborted || document.hidden) return
      inFlight = true
      try {
        const { data, error } = await supabase.rpc('admin_workspace_metrics').abortSignal(controller.signal)
        if (controller.signal.aborted) return
        setMetrics(error ? null : data)
        setMetricsError(error ? 'Activity metrics are unavailable.' : '')
      } finally {
        inFlight = false
      }
    }
    void loadMetrics()
    const interval = setInterval(() => void loadMetrics(), 30_000)
    document.addEventListener('visibilitychange', loadMetrics)
    return () => {
      controller.abort()
      clearInterval(interval)
      document.removeEventListener('visibilitychange', loadMetrics)
    }
  }, [page, revision, userId])

  function refresh() {
    setLoading(true)
    setRevision((value) => value + 1)
  }

  async function mutate(user, changes, deleting = false) {
    if (pending || user?.id === userId) return
    setPending(true)
    setActionError('')
    setError('')
    setNotice('')
    try {
      const result = !user ? await createAdminUser(changes)
        : deleting ? await deleteAdminUser(user.id) : await updateAdminUser(user.id, changes)
      setDialog(null)
      if (!user) {
        setStatus('pending_approval')
        setOffset(0)
        setNotice('User created and pending approval.')
      } else if (user.account_status !== 'active' && changes?.account_status === 'active') {
        setNotice(result.user?.is_active ? 'Account approved. The agent is now running.'
          : 'Account approved. The agent will start when the user connects Gmail.')
      } else {
        setNotice(deleting ? 'User deleted.' : 'User updated.')
      }
      refresh()
    } catch (failure) {
      if (failure.status === 403) {
        setDialog(null)
        setForbidden(true)
        setResult(null)
      } else if (dialog) {
        setActionError(failure.message || 'Could not update this user.')
      } else {
        setError(failure.message || 'Could not update this user.')
      }
    } finally {
      setPending(false)
    }
  }

  if (forbidden) {
    return <section className="card dashboard-empty" role="alert">
      <h2>Admin access required</h2>
      <p className="muted">Your account does not have permission to manage users.</p>
    </section>
  }

  return (
    <section className="dashboard-view admin-workspace" aria-label={page === 'settings' ? 'Outreach settings' : 'Admin dashboard'} aria-busy={pending}>
      {page === 'settings' && result && <OutreachAdminControls />}
      {page === 'overview' && <Overview summary={result?.summary} metrics={metrics} metricsError={metricsError} onRefresh={refresh} loading={loading} />}
      <div className={page === 'settings' ? undefined : 'card workspace-admin-records'}>
      {page !== 'settings' && <>
      <div className="workspace-table-heading">
        <h2 id="admin-title">{page === 'pending' ? 'Pending Activations' : 'User Management'}</h2>
        <div className="admin-filters">
        <button className="button button-primary" type="button" disabled={loading || pending}
          onClick={() => { setActionError(''); setDialog({ action: 'create' }) }}><UserRound size={15} aria-hidden="true" /> Add user</button>
        <button className="button button-secondary" type="button" onClick={refresh} disabled={loading || pending} aria-label="Refresh users">
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
        </button>
        <label className="field">
          <span>Status</span>
          <select value={status} onChange={(event) => { setStatus(event.target.value); setOffset(0); setLoading(true) }}>
            <option value="">All</option>
            {statuses.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
      </div>
      </div></>}
      {notice && <p className="notice notice-success" role="status">{notice}</p>}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {loading && <p className="muted" role="status">Loading users…</p>}
      {page !== 'settings' && !loading && !error && result?.users.length === 0 && <p className="card dashboard-empty muted">No users match your filters.</p>}
      {page !== 'settings' && result?.users.length > 0 && (
        <div className="run-table-wrap" role="region" aria-label="User records" tabIndex={0}>
          <table className="run-table admin-table">
            <thead><tr>{['User', 'Joined', 'Status', 'Offers', 'Sent', 'Campaigns', 'Daily caps', 'Actions'].map((column) =>
              <th key={column} scope="col">{column}</th>)}</tr></thead>
            <tbody>{result.users.map((user) => {
              const ownAccount = user.id === userId
              const disabled = ownAccount || loading || pending
              const accountStatus = statuses.find(({ key }) => key === user.account_status)
              return (
                <tr key={user.id}>
                  <td><div className="workspace-user-cell"><InitialsAvatar name={user.full_name || user.email} />
                    <div><button className="admin-user-link" type="button" onClick={() => setSelectedUser(user)}>{user.full_name || 'Unnamed user'}</button>{ownAccount && <small className="muted"> (you)</small>}
                    <p className="muted admin-user-email">{user.email || '—'}</p><small className="muted">{user.plan} · {user.role}</small></div></div></td>
                  <td>{user.created_at ? <DateTime value={user.created_at} /> : '—'}</td>
                  <td><span className={'data-badge badge-' + (accountStatus?.tone ?? 'neutral')}>{accountStatus?.label ?? 'Unknown'}</span>
                    {user.gmail_connected && <small className="workspace-connected"><Mail size={13} aria-hidden="true" />Gmail connected</small>}</td>
                  <td>{count(user.applications_count)}</td>
                  <td>{count(user.emails_sent)}</td>
                  <td>{count(user.campaigns)}</td>
                  <td><span className="admin-caps">{count(user.admin_email_cap)} emails<br />{count(user.daily_search_limit)} searches</span></td>
                  <td>
                    <div className="job-card-links" title={ownAccount ? 'Actions are disabled for your account.' : undefined}>
                      <button className={'button ' + (user.account_status === 'active' ? 'button-secondary' : 'button-primary')} type="button" disabled={disabled}
                        onClick={() => void mutate(user, { account_status: user.account_status === 'active' ? 'suspended' : 'active' })}>
                        {user.account_status === 'active' ? 'Suspend'
                          : user.account_status === 'pending_approval' ? 'Approve & Activate' : 'Activate'}
                      </button>
                      <button className="button button-secondary" type="button" disabled={disabled}
                        onClick={() => { setActionError(''); setDialog({ action: 'edit', user }) }}>
                        <Pencil size={14} aria-hidden="true" />Manage
                      </button>
                      <button className="button button-secondary admin-delete" type="button" disabled={disabled}
                        onClick={() => { setActionError(''); setDialog({ action: 'delete', user }) }}>
                        <Trash2 size={14} aria-hidden="true" />Delete
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}</tbody>
          </table>
        </div>
      )}
      {page !== 'settings' && result && (offset > 0 || result.next_offset != null) && (
        <nav className="pagination" aria-label="Admin user list pages">
          <button className="button button-secondary" type="button" disabled={loading || pending || offset === 0}
            onClick={() => { setLoading(true); setOffset(Math.max(0, offset - 50)) }}>Previous</button>
          <span className="muted">Page {Math.floor(offset / 50) + 1}</span>
          <button className="button button-secondary" type="button" disabled={loading || pending || result.next_offset == null}
            onClick={() => { setLoading(true); setOffset(result.next_offset) }}>Next</button>
        </nav>
      )}
      </div>
      {dialog && <UserDialog {...dialog} pending={pending} error={actionError} onClose={() => setDialog(null)}
        onSubmit={(changes) => void mutate(dialog.user, changes, dialog.action === 'delete')} />}
      {selectedUser && <UserDetails user={selectedUser} onClose={() => setSelectedUser(null)} />}
    </section>
  )
}
