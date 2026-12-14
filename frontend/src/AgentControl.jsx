import { useEffect, useState } from 'react'
import { History, LoaderCircle, Pause, Play, RefreshCw, SlidersHorizontal } from './Icons.jsx'
import { fetchAgentRuns, supportsAutopilot, supportsOutreach, updateAgentSettings } from './backend.js'
import { DateTime, StatusBadge } from './DashboardDisplay.jsx'

function AgentSettings({ profile, profilePending, profileError, refreshProfile, onProfileSaved }) {
  const [edits, setEdits] = useState({})
  const [saving, setSaving] = useState(false)
  const [savingAgent, setSavingAgent] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const phase1 = supportsAutopilot(profile)
  const phase2 = supportsOutreach(profile)
  const autoSendAvailable = Boolean(profile && Object.hasOwn(profile, 'auto_send'))
  const agentRunning = profile?.is_active === true
  const accountRestricted = ['unpaid', 'suspended'].includes(profile?.account_status)
  const activationBlocked = accountRestricted || profile?.account_status === 'pending_approval' || profile?.agent_activation_pending
  const original = profile && {
    min_match_score: profile.min_match_score ?? 30,
    daily_email_limit: profile.daily_email_limit ?? 15,
    ...(autoSendAvailable && { auto_send: profile.auto_send === true }),
    ...(phase1 && {
      auto_apply_enabled: profile.auto_apply_enabled === true,
      auto_apply_min_score: profile.auto_apply_min_score ?? 75,
    }),
    ...(phase2 && {
      spontaneous_search_queries: (profile.spontaneous_search_queries ?? []).join('\n'),
      follow_up_enabled: profile.follow_up_enabled !== false,
      follow_up_delay_days: profile.follow_up_delay_days ?? 4,
      max_follow_ups: profile.max_follow_ups ?? 1,
    }),
  }
  const values = { ...original, ...edits }
  const dirty = Object.keys(edits).some((key) => edits[key] !== original?.[key])

  function change(key, value) {
    setEdits((current) => ({ ...current, [key]: value }))
    setNotice('')
    setError('')
  }

  async function toggleAgent() {
    if (!profile || profilePending || saving || savingAgent || activationBlocked) return
    const next = !agentRunning
    setSavingAgent(true)
    setNotice('')
    setError('')
    try {
      const saved = await updateAgentSettings(profile.id, { is_active: next })
      onProfileSaved(saved)
      setNotice(next ? 'Agent started.' : 'Agent paused.')
    } catch (failure) {
      setError(failure.message || 'Could not update your agent. Please try again.')
    } finally {
      setSavingAgent(false)
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (!profile || saving || savingAgent || !dirty) return
    const score = Number(values.min_match_score)
    const limit = Number(values.daily_email_limit)
    if (values.min_match_score === '' || !Number.isInteger(score) || score < 0 || score > 100 ||
        values.daily_email_limit === '' || !Number.isInteger(limit) || limit < 0 || limit > 2147483647) {
      setError('Enter a whole match score from 0 to 100 and a valid daily email limit.')
      return
    }

    const normalized = { ...values, min_match_score: score, daily_email_limit: limit }
    const changes = Object.fromEntries(Object.entries(normalized).filter(([key, value]) => value !== original[key]))
    if (phase1 && (!Number.isInteger(values.auto_apply_min_score) ||
        values.auto_apply_min_score < 0 || values.auto_apply_min_score > 100)) {
      setError('Enter a whole auto-apply score from 0 to 100.')
      return
    }
    if (phase2 && [values.follow_up_delay_days, values.max_follow_ups].some(
      (value) => !Number.isInteger(value) || value < 0 || value > 2147483647,
    )) {
      setError('Enter whole, non-negative numbers for the follow-up delay and limit.')
      return
    }
    if (Object.hasOwn(changes, 'spontaneous_search_queries')) {
      const seen = new Set()
      changes.spontaneous_search_queries = changes.spontaneous_search_queries.split(/\r?\n/)
        .map((query) => query.trim()).filter((query) => {
          const key = query.toLowerCase()
          if (!key || seen.has(key)) return false
          seen.add(key)
          return true
        })
    }
    if (!Object.keys(changes).length) {
      setEdits({})
      return
    }

    setSaving(true)
    setError('')
    setNotice('')
    try {
      const saved = await updateAgentSettings(profile.id, changes)
      onProfileSaved(saved)
      setEdits({})
      setNotice('Agent settings saved.')
    } catch (failure) {
      setError(failure.message || 'Could not save your settings. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="card" aria-labelledby="settings-title">
      <header className="card-heading">
        <span className="card-icon"><SlidersHorizontal size={20} aria-hidden="true" /></span>
        <div>
          <h3 id="settings-title">Agent Settings</h3>
          <p className="muted">Set when matches qualify and how they’re approved.</p>
        </div>
      </header>
      {profileError && <div className="card-state">
        <p className="notice notice-error" role="alert">{profileError}</p>
        <button className="button button-secondary mt-3" type="button" onClick={() => void refreshProfile()} disabled={profilePending}>Retry profile</button>
      </div>}
      {profilePending && !profile && <p className="loading-state muted" role="status"><LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> Loading settings…</p>}
      {profile && (
        <form className="settings-form" onSubmit={submit} aria-busy={saving || savingAgent}>
          <div className="switch-row">
            <div>
              <span className="switch-title">AI Agent</span>
              <span className="switch-current">{agentRunning ? 'Running' : 'Paused'}</span>
            </div>
            <button className={agentRunning ? 'button button-secondary' : 'button button-primary'}
              type="button" disabled={saving || savingAgent || profilePending || activationBlocked}
              onClick={() => void toggleAgent()}>
              {savingAgent ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />
                : agentRunning ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
              {savingAgent ? (agentRunning ? 'Pausing…' : 'Starting…') : (agentRunning ? 'Pause Agent' : 'Start Agent')}
            </button>
          </div>
          <div className="settings-numbers">
            <label className="field">
              <span>Minimum score for review</span>
              <input type="number" name="min_match_score" min="0" max="100" step="1" required value={values.min_match_score}
                disabled={saving} onChange={(event) => change('min_match_score', event.target.value === '' ? '' : event.target.valueAsNumber)} />
            </label>
            <label className="field">
              <span>Daily email limit</span>
              <input type="number" name="daily_email_limit" min="0" max="2147483647" step="1" required value={values.daily_email_limit}
                disabled={saving} onChange={(event) => change('daily_email_limit', event.target.value === '' ? '' : event.target.valueAsNumber)} />
            </label>
          </div>
          {phase1 ? (
            <>
              <div className="switch-row">
                <div>
                  <span className="switch-title">Full Autopilot (Auto-Apply)</span>
                  <span className="switch-current">{values.auto_apply_enabled ? 'Enabled' : 'Off'}</span>
                </div>
                <button className="agent-switch" type="button" role="switch" aria-label="Full Autopilot (Auto-Apply)"
                  aria-checked={values.auto_apply_enabled} disabled={saving || profilePending}
                  onClick={() => change('auto_apply_enabled', !values.auto_apply_enabled)}><span /></button>
              </div>
              <label className="field">
                <span>Minimum Auto-Apply Score</span>
                <input type="number" name="auto_apply_min_score" min="0" max="100" step="1" required
                  value={values.auto_apply_min_score} disabled={saving}
                  onChange={(event) => change('auto_apply_min_score', event.target.value === '' ? '' : event.target.valueAsNumber)} />
              </label>
            </>
          ) : <p className="muted text-sm">Apply the Phase 1 database migration to enable Full Autopilot.</p>}
          <div className="switch-row">
            <div>
              <span className="switch-title">Auto-Send (Skip manual approval)</span>
              <span className="switch-current">{autoSendAvailable ? values.auto_send ? 'Enabled' : 'Off' : 'Unavailable'}</span>
              <p className="muted text-sm">Queues new matches that meet your minimum score and have a contact email from the listing. Listings that need review stay pending.</p>
            </div>
            <button className="agent-switch" type="button" role="switch" aria-label="Auto-Send (Skip manual approval)"
              aria-checked={values.auto_send === true} disabled={saving || profilePending || !autoSendAvailable}
              onClick={() => change('auto_send', !values.auto_send)}><span /></button>
          </div>
          {phase2 ? (
            <>
              <fieldset className="settings-form outreach-settings">
                <legend>Spontaneous Outreach (Google Maps)</legend>
                <label className="field">
                  <span>Company searches</span>
                  <textarea name="spontaneous_search_queries" rows={3} disabled={saving}
                    value={values.spontaneous_search_queries}
                    placeholder={'Agence Web Casablanca\nESN Rabat\nIT Consulting Paris'}
                    onChange={(event) => change('spontaneous_search_queries', event.target.value)} />
                </label>
                <p className="muted text-sm">Enter one search per line. Leave blank to pause company discovery.</p>
              </fieldset>
              <fieldset className="settings-form outreach-settings">
                <legend>Auto Follow-up Settings</legend>
                <div className="switch-row">
                  <div>
                    <span className="switch-title">Auto follow-up</span>
                    <span className="switch-current">{values.follow_up_enabled ? 'Enabled' : 'Off'}</span>
                  </div>
                  <button className="agent-switch" type="button" role="switch" aria-label="Auto follow-up"
                    aria-checked={values.follow_up_enabled} disabled={saving || profilePending}
                    onClick={() => change('follow_up_enabled', !values.follow_up_enabled)}><span /></button>
                </div>
                <div className="settings-numbers">
                  <label className="field">
                    <span>Follow-up delay (days)</span>
                    <input name="follow_up_delay_days" type="number" min="0" max="2147483647" step="1" required
                      disabled={saving} value={values.follow_up_delay_days}
                      onChange={(event) => change('follow_up_delay_days', event.target.value === '' ? '' : event.target.valueAsNumber)} />
                  </label>
                  <label className="field">
                    <span>Maximum follow-ups</span>
                    <input name="max_follow_ups" type="number" min="0" max="2147483647" step="1" required
                      disabled={saving} value={values.max_follow_ups}
                      onChange={(event) => change('max_follow_ups', event.target.value === '' ? '' : event.target.valueAsNumber)} />
                  </label>
                </div>
              </fieldset>
            </>
          ) : <p className="muted text-sm">Apply the Phase 2 database migration to enable outreach and follow-up settings.</p>}
          {error && <p className="notice notice-error" role="alert">{error}</p>}
          {notice && <p className="notice notice-success" role="status">{notice}</p>}
          <button className="button button-primary" type="submit" disabled={!dirty || saving || savingAgent || profilePending}>
            {saving ? 'Saving settings…' : 'Save settings'}
          </button>
        </form>
      )}
    </section>
  )
}

function runDuration({ started_at, finished_at, status }) {
  const elapsed = Date.parse(finished_at) - Date.parse(started_at)
  if (!Number.isFinite(elapsed) || elapsed < 0) return status === 'running' ? 'In progress' : '—'
  const seconds = Math.floor(elapsed / 1000)
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  if (hours) return `${hours}h ${minutes % 60}m`
  if (minutes) return `${minutes}m ${seconds % 60}s`
  return seconds ? `${seconds}s` : '<1s'
}

function RunHistory({ userId }) {
  const [runs, setRuns] = useState(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const loading = runs === null && !error

  useEffect(() => {
    const controller = new AbortController()
    fetchAgentRuns(userId, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setRuns(data) })
      .catch(() => { if (!controller.signal.aborted) setError('Could not load the run history. Try refreshing.') })
    return () => controller.abort()
  }, [userId, revision])

  return (
    <section className="card run-card" aria-labelledby="runs-title">
      <div className="run-heading">
        <header className="card-heading">
          <span className="card-icon"><History size={21} aria-hidden="true" /></span>
          <div>
            <h3 id="runs-title">Run History</h3>
            <p className="muted">Your latest 10 agent runs.</p>
          </div>
        </header>
        <button className="button button-secondary run-refresh" type="button" aria-label="Refresh run history"
          disabled={loading} onClick={() => { setRuns(null); setError(''); setRevision((value) => value + 1) }}>
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
        </button>
      </div>
      {loading && <p className="loading-state muted" role="status"><LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> Loading run history…</p>}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {runs?.length === 0 && <p className="muted">Run history will appear when your agent executes.</p>}
      {runs?.length > 0 && (
        <div className="run-table-wrap" role="region" aria-label="Agent run history" tabIndex={0}>
          <table className="run-table">
            <thead>
              <tr>
                <th scope="col">Status</th>
                <th scope="col">Jobs scraped</th>
                <th scope="col">Emails sent</th>
                <th scope="col">Started at</th>
                <th scope="col">Duration</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.id}>
                  <td><StatusBadge value={run.status} /></td>
                  <td>{run.jobs_scraped}</td>
                  <td>{run.emails_sent}</td>
                  <td><DateTime value={run.started_at} /></td>
                  <td>{runDuration(run)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export default function AgentControl({ userId, profile, profilePending, profileError, refreshProfile, onProfileSaved }) {
  return (
    <section className="dashboard-view" aria-labelledby="agent-control-title">
      <div className="view-heading">
        <div>
          <h2 id="agent-control-title">Agent Settings &amp; Runs</h2>
          <p className="muted">Manage automation and review recent activity.</p>
        </div>
      </div>
      <div className="agent-control-grid">
        <AgentSettings profile={profile} profilePending={profilePending} profileError={profileError}
          refreshProfile={refreshProfile} onProfileSaved={onProfileSaved} />
        <RunHistory userId={userId} />
      </div>
    </section>
  )
}
