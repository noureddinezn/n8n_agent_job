import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check, ChevronDown, CircleAlert, CircleInfo, CircleMinus, Clock, Download, Ellipsis,
  ExternalLink, FileUp, LoaderCircle, Mail, MapPin, RefreshCw, Search, Send, UserRound, X,
} from './Icons.jsx'
import { fetchLeads, importLeads } from './backend.js'
import CompanyPool from './CompanyPool.jsx'
import OutreachCampaigns from './OutreachCampaigns.jsx'
import './companies-leads.css'

const regions = ['Morocco', 'Europe', 'Asia', 'Global']
const leadsPerPage = 15
const statuses = new Map([
  ['All', []],
  ['Pending approval', ['pending_approval']],
  ['Approved', ['approved']],
  ['Skipped', ['skipped_low_score', 'rejected']],
  ['Sent', ['sent', 'applied']],
  ['Replied', ['replied']],
  ['Failed', ['failed']],
])
const statusLabels = new Map([
  ...[...statuses].flatMap(([label, values]) => values.map((value) => [value, label])),
  ['skipped_low_score', 'Below match threshold'],
  ['rejected', 'Rejected'],
])
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const leadStates = {
  pending_approval: ['Pending approval', 'pending', Clock],
  approved: ['Ready to apply', 'ready', Check],
  sent: ['Sent', 'sent', Send],
  applied: ['Sent', 'sent', Send],
  replied: ['Replied', 'ready', Check],
  skipped_low_score: ['Low match', 'neutral', CircleMinus],
  rejected: ['Rejected', 'neutral', CircleMinus],
  failed: ['Failed', 'failed', CircleAlert],
}

function LeadState({ status, hasEmail }) {
  const needsContact = !hasEmail && ['pending_approval', 'approved'].includes(status)
  const [label, tone, Icon] = needsContact
    ? ['Needs contact', 'neutral', UserRound]
    : leadStates[status] ?? ['Unknown', 'neutral', CircleInfo]
  return <span className={`lead-state lead-state--${tone}`} title={needsContact ? statusLabels.get(status) : undefined}>
    <Icon size={12} />{label}
  </span>
}

function LeadFilter({ label, value, onChange, options }) {
  return <div className="lead-select">
    <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="All">{label}</option>
      {options.map((option) => <option key={option}>{option}</option>)}
    </select>
    <ChevronDown size={10} />
  </div>
}

const sourceNames = { google_maps: 'Google Maps', remotive: 'Remotive', csv_import: 'CSV Import', arbeitnow: 'Arbeitnow' }

function LeadDetails({ dialog, row, onClose }) {
  const website = externalUrl(row?.company_website)
  const listing = externalUrl(row?.job_url)
  const email = row?.recruiter_email?.trim()
  return <dialog ref={dialog} className="lead-details" aria-labelledby="lead-details-title" onClose={onClose}>
    {row && <>
      <header><div>
        <h3 id="lead-details-title">{row.company_name}</h3>
        {row.job_title && <p>{row.job_title}</p>}
      </div><form method="dialog"><button type="submit" className="lead-menu-button" aria-label="Close lead details"><X size={16} /></button></form></header>
      <dl>
        <dt>Status</dt><dd>{statusLabels.get(row.status) ?? row.status ?? 'Unknown'}</dd>
        <dt>Source</dt><dd>{sourceNames[row.source] ?? row.source ?? '—'}</dd>
        <dt>Sent at</dt><dd>{row.sent_at ? new Date(row.sent_at).toLocaleString() : '—'}</dd>
      </dl>
      <div className="lead-details-links">
        {emailPattern.test(email ?? '') && <a href={`mailto:${encodeURIComponent(email)}`}><Mail size={14} />Email contact</a>}
        {listing && <a href={listing} target="_blank" rel="noreferrer">View job listing<ExternalLink size={12} /></a>}
        {website && website !== listing && <a href={website} target="_blank" rel="noreferrer">Company website<ExternalLink size={12} /></a>}
      </div>
    </>}
  </dialog>
}

function externalUrl(value) {
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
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
    if (!item.company_name || !emailPattern.test(email) || emails.has(email)) return false
    if (item.region && !regions.includes(item.region)) return false
    emails.add(email)
    return true
  })
}
export default function CompaniesLeads({ userId, profile }) {
  const [rows, setRows] = useState([])
  const [region, setRegion] = useState('All')
  const [status, setStatus] = useState('All')
  const [contact, setContact] = useState('All')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const input = useRef(null)
  const dialog = useRef(null)
  async function refresh(signal) {
    setBusy(true); setError('')
    try { setRows(await fetchLeads(userId, signal)) }
    catch (failure) { if (!signal?.aborted) setError(failure.message || 'Could not load companies.') }
    finally { if (!signal?.aborted) setBusy(false) }
  }
  useEffect(() => { const controller = new AbortController(); void refresh(controller.signal); return () => controller.abort() }, [userId])
  useEffect(() => {
    if (selected && !dialog.current.open) dialog.current.showModal()
  }, [selected])
  const visible = useMemo(() => rows.filter((row) =>
    (region === 'All' || (row.region || 'Global') === region) &&
    (status === 'All' || statuses.get(status).includes(row.status)) &&
    (contact === 'All' || emailPattern.test(row.recruiter_email?.trim() ?? '') === (contact === 'Has email')) &&
    `${row.company_name ?? ''} ${row.job_title ?? ''}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  ), [rows, region, status, contact, search])
  const pageCount = Math.max(1, Math.ceil(visible.length / leadsPerPage))
  const currentPage = Math.min(page, pageCount)
  const firstRow = (currentPage - 1) * leadsPerPage
  const lastRow = Math.min(firstRow + leadsPerPage, visible.length)
  const pageRows = visible.slice(firstRow, lastRow)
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
    const columns = ['company_name','company_website','recruiter_email','region','source','status','sent_at','job_title','job_url']
    const csv = [columns.join(','), ...visible.map((row) => columns.map((key) => csvCell(row[key])).join(','))].join('\r\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'companies-leads.csv'; anchor.click()
    URL.revokeObjectURL(url)
  }
  const dailyLimit = profile?.daily_email_limit ?? 50
  return <>
    <OutreachCampaigns profile={profile} onQueued={refresh} />
    <section className="companies-leads" aria-labelledby="companies-leads-title">
      <header className="leads-heading"><div>
        <h2 id="companies-leads-title">Companies &amp; Leads</h2>
        <p>Track contacts, matches and applications.</p>
      </div>
      <button className="lead-button" type="button" onClick={() => input.current?.click()}><FileUp size={14} />Import Leads CSV</button>
      <input ref={input} hidden type="file" accept=".csv,text/csv" onChange={(event) => {
        const file = event.target.files?.[0]
        if (file) void onImport(file)
        event.target.value = ''
      }} />
      </header>
      <div className="lead-summary">
        <div><span>Sent today</span><strong>{sentToday} / {dailyLimit}</strong>
          <progress aria-label="Daily sending progress" max={Math.max(dailyLimit, 1)} value={Math.min(sentToday, dailyLimit)} />
        </div>
        <div><span>Total collected leads</span><strong>{rows.length}</strong></div>
        <div><span>Total sent all-time</span><strong>{sentTotal}</strong></div>
      </div>
      <div className="lead-toolbar">
        <label className="lead-search">
          <Search size={15} />
          <span className="sr-only">Search companies or roles</span>
          <input type="search" placeholder="Search companies or roles…" value={search} onChange={(event) => {
            setSearch(event.target.value)
            setPage(1)
          }} />
        </label>
        <LeadFilter label="Region" value={region} onChange={(value) => { setRegion(value); setPage(1) }} options={regions} />
        <LeadFilter label="Status" value={status} onChange={(value) => { setStatus(value); setPage(1) }} options={[...statuses.keys()].slice(1)} />
        <LeadFilter label="Contact" value={contact} onChange={(value) => { setContact(value); setPage(1) }} options={['Has email', 'No email']} />
        <div className="lead-toolbar-actions">
          <button className="lead-button" type="button" onClick={onExport} disabled={!visible.length}><Download size={14} />Export CSV</button>
          <button className="lead-button" type="button" onClick={() => void refresh()} disabled={busy}><RefreshCw size={14} />Refresh</button>
        </div>
      </div>
      {error && <p role="alert" className="notice notice-error">{error}</p>}
      {notice && <p role="status" className="notice notice-success">{notice}</p>}
      <div className="lead-table-wrap" role="region" aria-label="Companies and leads table" tabIndex={0}>
        <table className="lead-table">
          <thead><tr>
            <th scope="col">Company &amp; role</th><th scope="col">Contact</th><th scope="col">Region</th>
            <th scope="col"><span className="lead-inline" title="AI match score based on the saved application">AI match <CircleInfo size={12} /></span></th>
            <th scope="col">Status</th><th scope="col" className="lead-actions-cell">Actions</th>
          </tr></thead>
          <tbody>{pageRows.map((row) => {
            const listing = externalUrl(row.job_url)
            const email = row.recruiter_email?.trim() ?? ''
            const hasEmail = emailPattern.test(email)
            const score = typeof row.match_score === 'number' && Number.isFinite(row.match_score) ? Math.min(100, Math.max(0, row.match_score)) : null
            const name = row.company_name || 'Unknown company'
            return <tr key={row.id}>
              <td><div className="lead-company">
                <span className={`lead-avatar lead-avatar--${name.codePointAt(0) % 4}`} aria-hidden="true">{[...name][0].toUpperCase()}</span>
                <div><strong>{name}</strong>{row.job_title && <div className="lead-role">{row.job_title}</div>}</div>
              </div></td>
              <td><div className="lead-contact">
                <Mail size={14} />
                <div>{hasEmail ? <a className="lead-email" href={`mailto:${encodeURIComponent(email)}`}>{email}</a> : <span>No email found</span>}
                  {!hasEmail && listing && <a className="lead-listing" href={listing} target="_blank" rel="noreferrer">View job listing <ExternalLink size={10} /></a>}
                </div>
              </div></td>
              <td><span className="lead-inline lead-region"><MapPin size={13} />{row.region || 'Global'}</span></td>
              <td>{score === null ? <span className="lead-role">Unscored</span> : <div className={`lead-score${score < 50 ? ' lead-score--low' : ''}`}>
                <strong>{score}%</strong><progress aria-label={`AI match for ${name}`} max="100" value={score} />
              </div>}</td>
              <td><LeadState status={row.status} hasEmail={hasEmail} /></td>
              <td className="lead-actions-cell"><button className="lead-menu-button" type="button" aria-label={`Actions for ${name}`} aria-haspopup="dialog" onClick={() => setSelected(row)}><Ellipsis size={17} /></button></td>
            </tr>
          })}
          {visible.length === 0 && <tr><td colSpan={6} className="lead-empty">
            {busy ? <span className="lead-inline"><LoaderCircle className="animate-spin" size={16} />Loading leads…</span> : 'No companies match these filters.'}
          </td></tr>}
          </tbody>
        </table>
      </div>
      {visible.length > 0 && <nav className="lead-pagination" aria-label="Leads pagination">
        <span aria-live="polite">Showing {firstRow + 1}–{lastRow} of {visible.length} leads</span>
        {pageCount > 1 && <div className="lead-pagination-controls">
          <button className="lead-button" type="button" onClick={() => setPage(currentPage - 1)} disabled={currentPage === 1}>Previous</button>
          <span>Page {currentPage} of {pageCount}</span>
          <button className="lead-button" type="button" onClick={() => setPage(currentPage + 1)} disabled={currentPage === pageCount}>Next</button>
        </div>}
      </nav>}
      <LeadDetails dialog={dialog} row={selected} onClose={() => setSelected(null)} />
    </section>
    <CompanyPool />
  </>
}
