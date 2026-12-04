import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, FileUp, LoaderCircle, RefreshCw } from 'lucide-react'
import { fetchLeads, importLeads } from './backend.js'

const regions = ['Morocco', 'Europe', 'Asia', 'Global']
const statuses = ['All', 'Pending', 'Approved', 'Sent']
function statusLabel(value) {
  if (value === 'sent' || value === 'applied') return 'Sent'
  if (value === 'approved') return 'Approved'
  if (value === 'replied') return 'Replied'
  if (value === 'failed') return 'Failed'
  return 'New / Pending'
}
function csvCell(value) {
  return '"' + String(value ?? '').replaceAll('"', '""') + '"'
}
function parseCsv(source) {
  const rows = []
  let row = [], cell = '', quoted = false
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]
    if (quoted && ch === '"' && source[i + 1] === '"') { cell += '"'; i++ }
    else if (ch === '"') quoted = !quoted
    else if (ch === ',' && !quoted) { row.push(cell); cell = '' }
    else if ((ch === '\n' || ch === '\r') && !quoted) {
      if (ch === '\r' && source[i + 1] === '\n') i++
      row.push(cell); if (row.some((part) => part.trim())) rows.push(row)
      row = []; cell = ''
    } else cell += ch
  }
  if (quoted) throw new Error('The CSV contains an unclosed quoted field.')
  row.push(cell); if (row.some((part) => part.trim())) rows.push(row)
  if (rows.length < 2) throw new Error('Include a header and at least one company.')
  const headers = rows[0].map((value) => value.trim().toLowerCase())
  const column = (key) => headers.indexOf(key)
  for (const key of ['company_name', 'recruiter_email', 'region', 'company_website']) {
    if (column(key) < 0) throw new Error('Missing CSV column: ' + key)
  }
  const emails = new Set()
  return rows.slice(1).map((parts) => ({
    company_name: parts[column('company_name')]?.trim(),
    recruiter_email: parts[column('recruiter_email')]?.trim().toLowerCase(),
    region: parts[column('region')]?.trim(),
    company_website: parts[column('company_website')]?.trim(),
  })).filter((item) => {
    const email = item.recruiter_email
    if (!item.company_name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || emails.has(email)) return false
    if (item.region && !regions.includes(item.region)) return false
    emails.add(email)
    return true
  })
}
export default function CompaniesLeads({ userId, profile }) {
  const [rows, setRows] = useState([])
  const [region, setRegion] = useState('All')
  const [status, setStatus] = useState('All')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const input = useRef(null)
  async function refresh(signal) {
    setBusy(true); setError('')
    try { setRows(await fetchLeads(userId, signal)) }
    catch (failure) { if (!signal?.aborted) setError(failure.message || 'Could not load companies.') }
    finally { if (!signal?.aborted) setBusy(false) }
  }
  useEffect(() => { const controller = new AbortController(); void refresh(controller.signal); return () => controller.abort() }, [userId])
  const visible = useMemo(() => rows.filter((row) =>
    (region === 'All' || row.region === region) &&
    (status === 'All' || (status === 'Pending' ? ['pending_approval', 'skipped_low_score'].includes(row.status) : status === 'Sent' ? ['sent', 'applied'].includes(row.status) : row.status === status.toLowerCase())),
  ), [rows, region, status])
  const sentToday = rows.filter((row) => ['sent', 'applied'].includes(row.status) && row.sent_at &&
    new Date(row.sent_at).toDateString() === new Date().toDateString()).length
  const sentTotal = rows.filter((row) => ['sent', 'applied'].includes(row.status)).length
  async function onImport(file) {
    setError(''); setNotice('')
    try {
      const leads = parseCsv(await file.text())
      const inserted = await importLeads(userId, leads)
      await refresh()
      setNotice(`Imported ${inserted} new leads. ${leads.length - inserted} duplicate or invalid rows skipped.`)
    } catch (failure) { setError(failure.message || 'CSV import failed.') }
  }
  function onExport() {
    const columns = ['company_name','company_website','recruiter_email','region','source','status','sent_at']
    const csv = [columns.join(','), ...visible.map((row) => columns.map((key) => csvCell(row[key])).join(','))].join('\r\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'companies-leads.csv'; anchor.click()
    URL.revokeObjectURL(url)
  }
  return <section className="card companies-leads">
    <header className="card-heading"><div><h2>Companies &amp; Leads</h2><p className="muted">Collected contacts and daily sending progress.</p></div>
      <button className="button button-secondary" type="button" onClick={() => void refresh()} disabled={busy}><RefreshCw size={16}/>Refresh</button></header>
    <div className="lead-summary">
      <div><strong>Sent Today: {sentToday} / {profile?.daily_email_limit ?? 50}</strong><progress max={profile?.daily_email_limit || 50} value={Math.min(sentToday, profile?.daily_email_limit || 50)} /></div>
      <div><strong>{rows.length}</strong><span>Total Collected Companies</span></div><div><strong>{sentTotal}</strong><span>Total Sent All-Time</span></div>
    </div>
    <div className="lead-toolbar"><label>Region <select value={region} onChange={(e) => setRegion(e.target.value)}>{['All',...regions.slice(0,3)].map(x=><option key={x}>{x}</option>)}</select></label>
      <label>Status <select value={status} onChange={(e) => setStatus(e.target.value)}>{statuses.map(x=><option key={x}>{x}</option>)}</select></label>
      <input ref={input} hidden type="file" accept=".csv,text/csv" onChange={e=>{if(e.target.files?.[0])void onImport(e.target.files[0]);e.target.value=''}}/>
      <button className="button button-secondary" onClick={()=>input.current?.click()}><FileUp size={16}/>Import CSV</button>
      <button className="button button-secondary" onClick={onExport}><Download size={16}/>Export CSV</button>
    </div>
    {error && <p role="alert" className="notice notice-error">{error}</p>}{notice && <p role="status" className="notice notice-success">{notice}</p>}
    {busy && !rows.length ? <p className="muted"><LoaderCircle className="animate-spin"/>Loading leads…</p> : <div className="lead-table-wrap"><table className="lead-table"><thead><tr>{['Company','Recruiter / Contact Email','Region','Source','Status','Sent At'].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>
      {visible.map(row=><tr key={row.id}><td><strong>{row.company_name}</strong>{row.company_website&&<a href={row.company_website} target="_blank" rel="noreferrer">{row.company_website}</a>}</td><td>{row.recruiter_email||'—'}</td><td>{row.region||'Global'}</td><td>{row.source==='google_maps'?'Google Maps':row.source==='remotive'?'Remotive':row.source==='csv_import'?'CSV Import':row.source}</td><td><span className="status">{statusLabel(row.status)}</span></td><td>{row.sent_at?new Date(row.sent_at).toLocaleString():'—'}</td></tr>)}
      {!visible.length&&!busy&&<tr><td colSpan="6" className="muted">No companies match these filters.</td></tr>}
    </tbody></table></div>}
  </section>
}
