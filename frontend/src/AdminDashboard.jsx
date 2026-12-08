import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, Mail, Pencil, RefreshCw, Trash2 } from './Icons.jsx'
import { deleteAdminUser, fetchAdminUsers, supabase, updateAdminUser } from './backend.js'
import { DateTime } from './DashboardDisplay.jsx'
import { DashboardStats, InitialsAvatar, WeeklyActivity } from './WorkspaceDisplay.jsx'
import { OutreachAdminControls } from './OutreachCampaigns.jsx'

const statuses = [
  { key: 'pending_approval', label: 'Pending Approval', tone: 'amber' },
  { key: 'active', label: 'Active', tone: 'green' },
  { key: 'unpaid', label: 'Unpaid', tone: 'amber' },
  { key: 'suspended', label: 'Suspended', tone: 'red' },
]
const plans = ['free', 'pro', 'enterprise']
const roles = ['user', 'admin']

function UserDialog({ action, user, pending, error, onClose, onSubmit }) {
  const dialog = useRef(null)
  const [confirmation, setConfirmation] = useState('')
  const deleting = action === 'delete'

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  function submit(event) {
    event.preventDefault()
    if (pending || (deleting && confirmation !== 'DELETE')) return
    const form = new FormData(event.currentTarget)
    onSubmit(deleting ? null : Object.fromEntries(form))
  }

  return (
    <dialog ref={dialog} className="card admin-dialog" aria-labelledby="admin-dialog-title" onCancel={(event) => {
      event.preventDefault()
      if (!pending) onClose()
    }}>
      <form onSubmit={submit} className="grid gap-4" aria-busy={pending}>
        <header>
          <h3 id="admin-dialog-title">{deleting ? 'Delete user' : 'Edit user'}</h3>
          <p className="muted">{user.email || user.full_name || user.id}</p>
          {!deleting && <p className="muted">{user.applications_count ?? 0} applications · Joined <DateTime value={user.created_at} /></p>}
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
              <input autoFocus name="full_name" defaultValue={user.full_name ?? ''} maxLength={200} disabled={pending} />
            </label>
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
          </>
        )}
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        <div className="job-editor-actions">
          <button className="button button-secondary" type="button" disabled={pending} onClick={onClose}>Cancel</button>
          <button className={deleting ? 'button button-secondary admin-delete' : 'button button-primary'}
            type="submit" disabled={pending || (deleting && confirmation !== 'DELETE')}>
            {pending ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : null}
            {deleting ? 'Delete user' : 'Save changes'}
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
  const [actionError, setActionError] = useState('')
  const [pending, setPending] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    const timer = setTimeout(() => {
      fetchAdminUsers({ search, status, offset, includeSummary: true }, controller.signal)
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
    if (page === 'settings') return
    const controller = new AbortController()
    supabase.rpc('admin_workspace_metrics').abortSignal(controller.signal).then(({ data, error }) => {
      if (controller.signal.aborted) return
      setMetrics(error ? null : data)
      setMetricsError(error ? 'Activity metrics are unavailable.' : '')
    })
    return () => controller.abort()
  }, [page, revision, userId])

  function refresh() {
    setLoading(true)
    setRevision((value) => value + 1)
  }

  async function mutate(user, changes, deleting = false) {
    if (pending || user.id === userId) return
    setPending(true)
    setActionError('')
    setError('')
    setNotice('')
    try {
      const result = deleting ? await deleteAdminUser(user.id) : await updateAdminUser(user.id, changes)
      setDialog(null)
      if (user.account_status !== 'active' && changes?.account_status === 'active') {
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
    <section className="dashboard-view" aria-label={page === 'settings' ? 'Outreach settings' : 'Admin dashboard'} aria-busy={loading || pending}>
      {page === 'settings' && result && <OutreachAdminControls />}
      {page !== 'settings' && page !== 'pending' && <>
        <DashboardStats label="Platform overview" items={[
          { label: 'Total Users', value: result?.summary?.total },
          { label: 'Active Agents', value: metrics?.active_agents },
          { label: 'Pending Approvals', value: result?.summary?.pending_approval },
          { label: 'Emails Sent Today', value: metrics?.emails_sent_today },
        ]} />
        <WeeklyActivity days={metrics?.days ?? []} pending={!metrics && !metricsError} error={metricsError} />
      </>}
      <div className={page === 'settings' ? undefined : 'card workspace-admin-records'}>
      {page !== 'settings' && <>
      <div className="workspace-table-heading">
        <h2 id="admin-title">{page === 'pending' ? 'Pending Activations' : 'User Management'}</h2>
        <div className="admin-filters">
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
            <thead><tr>{['User', 'Email', 'Status', 'Gmail Connected', 'Actions'].map((column) =>
              <th key={column} scope="col">{column}</th>)}</tr></thead>
            <tbody>{result.users.map((user) => {
              const ownAccount = user.id === userId
              const disabled = ownAccount || loading || pending
              const accountStatus = statuses.find(({ key }) => key === user.account_status)
              return (
                <tr key={user.id}>
                  <td><div className="workspace-user-cell"><InitialsAvatar name={user.full_name || user.email} />
                    <div><strong>{user.full_name || 'Unnamed user'}</strong>{ownAccount && <span className="muted"> (you)</span>}
                    <p className="muted">{user.plan} · {user.role}</p></div></div></td>
                  <td>{user.email || '—'}</td>
                  <td><span className={'data-badge badge-' + (accountStatus?.tone ?? 'neutral')}>{accountStatus?.label ?? 'Unknown'}</span></td>
                  <td>{user.gmail_connected ? <span className="workspace-connected"><Mail size={16} aria-hidden="true" />Connected</span> : 'Not Connected'}</td>
                  <td>
                    <div className="job-card-links" title={ownAccount ? 'Actions are disabled for your account.' : undefined}>
                      <button className={'button ' + (user.account_status === 'active' ? 'button-secondary' : 'button-primary')} type="button" disabled={disabled}
                        onClick={() => void mutate(user, { account_status: user.account_status === 'active' ? 'unpaid' : 'active' })}>
                        {user.account_status === 'active' ? 'Mark Unpaid'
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
    </section>
  )
}
