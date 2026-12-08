import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { FileSpreadsheet, MailPlus, Search } from './Icons.jsx'
import CompanyDiscovery, { findCompanies } from './CompanyDiscovery.jsx'
import { resolveCampaignContacts, splitOutreachDeliveryHistory } from './lib/outreachSpreadsheet.js'
import SingleCompanyOutreach from './SingleCompanyOutreach.jsx'
import { supabase } from './backend.js'
import { draftCampaignMessages } from './lib/draftCampaignMessages.js'

async function call(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw error
  return data
}

export default function OutreachCampaigns({ profile, onQueued }) {
  const [rows, setRows] = useState([])
  const [inputMode, setInputMode] = useState('single')
  const [discovering, setDiscovering] = useState(false)
  const [discoveryRevision, setDiscoveryRevision] = useState(0)
  const [draftMode, setDraftMode] = useState('personalized')
  const [role, setRole] = useState(null)
  const [profileLine, setProfileLine] = useState('')
  const [previewIndex, setPreviewIndex] = useState(0)
  const [campaigns, setCampaigns] = useState([])
  const [fileName, setFileName] = useState('')
  const [fileProgress, setFileProgress] = useState(null)
  const [unresolved, setUnresolved] = useState([])
  const fileLookup = useRef(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const ready = profile?.account_status === 'active' && profile?.is_active
  const personalized = draftMode === 'personalized'
  const selectedRole = role ?? profile?.job_title ?? ''
  const generated = personalized ? draftCampaignMessages(rows, { role: selectedRole, profileLine, skills: profile?.top_skills }) : []
  const selectedPreview = Math.min(previewIndex, Math.max(0, generated.length - 1))
  const preview = generated[selectedPreview]

  async function refresh() {
    try {
      setCampaigns(await call('my_outreach_campaigns'))
    } catch (failure) {
      setError(failure.message || 'Could not load campaigns.')
    }
  }

  useEffect(() => { void refresh(); return () => fileLookup.current?.abort() }, [])

  async function loadFile(file) {
    if (fileLookup.current) return
    const controller = new AbortController()
    fileLookup.current = controller
    setBusy(true)
    setError('')
    setMessage('')
    setRows([])
    setPreviewIndex(0)
    setUnresolved([])
    setFileProgress(null)
    setFileName('')
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('Choose a file up to 5 MB.')
      const { parseCompaniesFile } = await import('./lib/importCompaniesExcel.js')
      const imported = await parseCompaniesFile(file, { requireEmail: false, includeDeliveryHistory: true })
      const { eligible, skipped, sentEmails } = splitOutreachDeliveryHistory(imported)
      if (eligible.length > 500) throw new Error('Use a file with at most 500 companies eligible for this campaign.')
      if (controller.signal.aborted) return
      setFileName(file.name)
      setFileProgress({ done: skipped.length, total: imported.length })
      const { contacts, unresolved } = await resolveCampaignContacts(eligible, findCompanies, {
        signal: controller.signal,
        sentEmails,
        onProgress: ({ done }) => setFileProgress({ done: skipped.length + done, total: imported.length }),
      })
      if (controller.signal.aborted) return
      setRows(contacts)
      setUnresolved([...skipped, ...unresolved].sort((a, b) => a.rowNumber - b.rowNumber))
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message || 'Could not read the spreadsheet.')
    } finally {
      fileLookup.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (!ready || busy || discovering || !rows.length) return
    const form = event.currentTarget
    const values = new FormData(form)
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await call('start_outreach_campaign', {
        p_name: values.get('name'),
        p_subject: personalized ? generated[0].subject : values.get('subject'),
        p_message: personalized ? generated[0].message : values.get('message'),
        p_interval: Number(values.get('interval')),
        p_rows: personalized ? generated : rows,
        p_confirmed: values.has('confirmed'),
      })
      setMessage(`${result.imported} queued · ${result.skipped} duplicate or invalid rows skipped.`)
      form.reset()
      setPreviewIndex(0)
      setRows([])
      setFileName('')
      setFileProgress(null)
      setUnresolved([])
      if (result.imported) void onQueued?.()
      if (inputMode === 'discovery') setDiscoveryRevision((value) => value + 1)
      await refresh()
    } catch (failure) {
      setError(failure.message || 'Could not start the campaign.')
    } finally {
      setBusy(false)
    }
  }

  async function queueSingle(draft) {
    setBusy(true)
    try {
      const result = await call('start_outreach_campaign', {
        p_name: draft.name,
        p_subject: draft.subject,
        p_message: draft.message,
        p_interval: 2,
        p_rows: [draft],
        p_confirmed: true,
      })
      if (result?.imported) {
        void refresh()
        void onQueued?.()
      }
      return result
    } finally {
      setBusy(false)
    }
  }

  async function toggle(campaign) {
    setBusy(true)
    setError('')
    try {
      if (!await call('set_outreach_campaign_paused', { p_id: campaign.id, p_paused: campaign.status === 'running' })) {
        throw new Error('Campaign not found.')
      }
      await refresh()
    } catch (failure) {
      setError(failure.message || 'Could not update the campaign.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card grid gap-4" aria-labelledby="spreadsheet-outreach-title">
      <header className="card-heading">
        <span className="card-icon"><Search size={20} aria-hidden="true" /></span>
        <div>
          <h2 id="spreadsheet-outreach-title">Private outreach campaigns</h2>
          <p className="muted">Find companies by industry and city, review your messages, and schedule delivery from your Gmail.</p>
        </div>
      </header>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Where to find recipients">
        {[['single', 'Email one company', MailPlus], ['discovery', 'Find companies', Search], ['upload', 'Upload Excel or CSV', FileSpreadsheet]].map(([mode, label, Icon]) =>
          <button key={mode} type="button" className={'button ' + (mode === inputMode ? 'button-primary' : 'button-secondary')}
            aria-pressed={mode === inputMode} disabled={busy || discovering} onClick={() => {
              if (mode === inputMode) return
              setInputMode(mode); setRows([]); setFileName(''); setFileProgress(null); setUnresolved([]); setError(''); setMessage('')
            }}><Icon size={16} aria-hidden="true" />{label}</button>)}
      </div>
      {inputMode === 'single' ? <SingleCompanyOutreach profile={profile} busy={busy} queue={queueSingle} /> : <>
        {inputMode === 'discovery'
          ? <CompanyDiscovery key={discoveryRevision} existingSearches={profile?.spontaneous_search_queries}
              disabled={busy} onSearchState={setDiscovering} onFound={setRows} />
          : <div className="grid gap-3">
              <button type="button" className="button button-secondary justify-self-start" onClick={async () => {
                const { downloadCompaniesTemplate } = await import('./lib/importCompaniesExcel.js')
                downloadCompaniesTemplate({ outreach: true })
              }}>Download outreach template (.xlsx)</button>
              <label className="field"><span>Company spreadsheet (.xlsx or .csv)</span>
                <input type="file" accept=".xlsx,.csv" disabled={busy} onChange={(event) => {
                  const file = event.target.files?.[0]
                  if (file) void loadFile(file)
                  event.target.value = ''
                }} />
              </label>
              <p className="muted">Use Company or Startup for the company name. Include Email if you have it. Rows marked sent or test are skipped. Searches for missing addresses use your daily search budget.</p>
              {fileProgress && <div className="grid gap-2" role="status">
                {busy ? <>
                  <span>Checking contacts in {fileName} · {fileProgress.done} of {fileProgress.total}</span>
                  <progress className="w-full" aria-label="Spreadsheet contacts checked" value={fileProgress.done} max={fileProgress.total} />
                </> : <span><strong>{rows.length} ready to queue</strong> · {unresolved.length} skipped from {fileName}</span>}
              </div>}
              {rows.some((row) => row.source_url) && <details>
                <summary className="font-semibold">View recruiting addresses found</summary>
                <ul className="mt-2 grid gap-2">
                  {rows.filter((row) => row.source_url).map((row) => <li key={row.email} className="break-all">
                    {row.name} · {row.email}{' '}
                    <a href={row.source_url} target="_blank" rel="noopener noreferrer" className="underline">View source</a>
                  </li>)}
                </ul>
              </details>}
              {unresolved.length > 0 && <details>
                <summary className="font-semibold">Why contacts were skipped</summary>
                <ul className="mt-2 grid gap-2 muted">
                  {unresolved.map(({ rowNumber, name, city, reason }) => <li key={rowNumber}>
                    Row {rowNumber} · {[name, city].filter(Boolean).join(', ') || 'Unnamed company'} · {reason}
                  </li>)}
                </ul>
              </details>}
            </div>}
        <form className="grid gap-4 rounded-xl border border-white/10 p-4" onSubmit={submit}>
          <div>
            <h3 className="font-semibold">Message and delivery</h3>
            <p className="muted">{rows.length ? rows.length + ' recipients selected. Already-saved addresses will be skipped.' : 'Find or upload recipients to start your campaign.'}</p>
          </div>
          <label className="field"><span>Campaign name</span><input name="name" maxLength={100} required /></label>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Campaign message style">
            {[['personalized', 'Personalized French messages'], ['custom', 'Use my own template']].map(([mode, label]) =>
              <button key={mode} type="button" disabled={busy} aria-pressed={draftMode === mode}
                className={'button ' + (draftMode === mode ? 'button-primary' : 'button-secondary')}
                onClick={() => setDraftMode(mode)}>{label}</button>)}
          </div>
          {personalized ? <>
            <label className="field"><span>Target role</span>
              <input value={selectedRole} maxLength={55} disabled={busy} placeholder="Développeur Full Stack Java / React"
                onChange={(event) => setRole(event.target.value)} />
            </label>
            <label className="field"><span>Profile detail (optional)</span>
              <textarea rows={2} value={profileLine} maxLength={350} disabled={busy}
                placeholder="Je termine ma formation à YouCode, spécialité Java."
                onChange={(event) => setProfileLine(event.target.value)} />
            </label>
            {preview && <div className="grid gap-3 rounded-xl border border-white/10 p-4">
              <label className="field"><span>Preview a recipient</span>
                <select value={selectedPreview} onChange={(event) => setPreviewIndex(Number(event.target.value))}>
                  {generated.map((draft, index) =>
                    <option key={index} value={index}>{draft.name || draft.email}</option>)}
                </select>
              </label>
              <p><strong>Subject</strong> {preview.subject}</p>
              <p className="whitespace-pre-wrap">{preview.message}</p>
            </div>}
          </> : <>
            <label className="field"><span>Subject</span><input name="subject" maxLength={170} required /></label>
            <label className="field"><span>Message</span><textarea name="message" maxLength={5000} rows={5} required
              placeholder="Bonjour {{company}}, je vous contacte au sujet d’une candidature spontanée…" /></label>
            <p className="muted">Use {'{{company}}'} for the company name and {'{{full_name}}'} for your name.</p>
          </>}
          <p className="muted">Your saved profile signature is added when the email is sent.</p>
          <label className="field"><span>Minimum minutes between campaign emails</span>
            <input name="interval" type="number" min="2" max="120" defaultValue="2" required /></label>
          <label className="flex items-start gap-2"><input type="checkbox" name="confirmed" required />
            <span>I confirm that my agent can email these recipients automatically.</span></label>
          {!ready && <p className="muted">Account approval, a connected Gmail, and a running agent are required. <Link to="/dashboard?tab=profile">Open Profile &amp; CV</Link></p>}
          <button type="submit" className="button button-primary justify-self-start" disabled={busy || discovering || !ready || !rows.length}>Start campaign</button>
        </form>
      </>}
      {message && <p className="notice notice-success" role="status">{message}</p>}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Campaign history</h3>
        <button type="button" className="button button-secondary" onClick={() => void refresh()} disabled={busy}>Refresh campaigns</button>
      </div>
      {campaigns.length === 0 && <p className="muted">No campaigns started yet.</p>}
      {campaigns.length > 0 && <div className="run-table-wrap"><table className="run-table">
        <thead><tr>{['Campaign', 'Status', 'Queued', 'Sent', 'Failed', 'Action'].map((x) => <th key={x} scope="col">{x}</th>)}</tr></thead>
        <tbody>{campaigns.map((campaign) => <tr key={campaign.id}>
          <td>{campaign.name}</td>
          <td>{campaign.status === 'paused' ? 'Paused' : campaign.queued ? 'Running' : 'Finished'}</td>
          <td>{campaign.queued}</td><td>{campaign.sent}</td><td>{campaign.failed}</td>
          <td><button className="button button-secondary" type="button" disabled={busy || !campaign.queued}
            onClick={() => void toggle(campaign)}>{campaign.status === 'paused' ? 'Resume' : 'Pause'}</button></td>
        </tr>)}</tbody>
      </table></div>}
    </section>
  )
}

export function OutreachAdminControls() {
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function update(settings) {
    setBusy(true)
    setError('')
    try {
      setData(await call('outreach_admin_dashboard', { p_settings: settings ?? null }))
    } catch (failure) {
      setError(failure.message || 'Could not load outreach controls.')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => { void update() }, [])

  function save(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void update({
      paused: form.has('paused'),
      minimum_interval_minutes: Number(form.get('minimum_interval_minutes')),
      daily_cap: Number(form.get('daily_cap')),
    })
  }

  return <section className="card grid gap-4" aria-labelledby="outreach-admin-title">
    <div><h3 id="outreach-admin-title">Outreach operations</h3>
      <p className="muted">Campaign totals and platform limits.</p></div>
    {error && <p className="notice notice-error" role="alert">{error}</p>}
    {data && <>
      <dl className="admin-summary">
        {Object.entries({ Running: data.running, Paused: data.paused_campaigns, Queued: data.queued, 'Sent today': data.sent_today, Failed: data.failed })
          .map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <form className="grid gap-3" onSubmit={save} key={JSON.stringify([data.paused, data.minimum_interval_minutes, data.daily_cap])}>
        <label className="flex items-center gap-2"><input name="paused" type="checkbox" defaultChecked={data.paused} disabled={busy} />Pause campaign dispatch for everyone</label>
        <label className="field"><span>Minimum gap in minutes</span>
          <input name="minimum_interval_minutes" type="number" min="2" max="120" defaultValue={data.minimum_interval_minutes} required disabled={busy} /></label>
        <label className="field"><span>Daily campaign cap per user</span>
          <input name="daily_cap" type="number" min="1" max="50" defaultValue={data.daily_cap} required disabled={busy} /></label>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="button button-primary" disabled={busy}>Save limits</button>
          <button type="button" className="button button-secondary" disabled={busy} onClick={() => void update()}>Refresh totals</button>
        </div>
      </form>
    </>}
  </section>
}
