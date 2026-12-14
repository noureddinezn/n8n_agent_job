import { useEffect, useRef, useState } from 'react'
import { ExternalLink, LoaderCircle, Search } from './Icons.jsx'
import { supabase } from './backend.js'

const searchLimit = 20
const maxContacts = 200

export async function findCompanies(query, signal) {
  const { data, error } = await supabase.functions.invoke('outreach-discovery', {
    body: { query },
    signal,
  })
  if (!error && Array.isArray(data?.rows)) return data

  let reason
  try {
    reason = (await error?.context?.json())?.error
  } catch {
    // The provider or gateway can return a non-JSON error.
  }
  throw new Error(reason ?? 'discovery_unavailable')
}

export default function CompanyDiscovery({ existingSearches, disabled, onSearchState, onFound }) {
  const [searchText, setSearchText] = useState(() => (Array.isArray(existingSearches) ? existingSearches : []).join('\n'))
  const [target, setTarget] = useState(200)
  const [rows, setRows] = useState([])
  const [applicationRows, setApplicationRows] = useState([])
  const [progress, setProgress] = useState(null)
  const [running, setRunning] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const activeSearch = useRef(null)

  useEffect(() => () => activeSearch.current?.abort(), [])

  async function search(event) {
    event.preventDefault()
    if (activeSearch.current || disabled) return

    const byQuery = new Map()
    for (const line of searchText.split(/\r?\n/).map((value) => value.trim()).filter(Boolean)) {
      if (!byQuery.has(line.toLowerCase())) byQuery.set(line.toLowerCase(), line)
    }
    const queries = [...byQuery.values()]
    if (!queries.length || queries.length > searchLimit || queries.some((query) => query.length > 160)) {
      setError('Enter 1–20 search lines of up to 160 characters each.')
      return
    }
    if (!Number.isInteger(target) || target < 1 || target > maxContacts) return

    const controller = new AbortController()
    activeSearch.current = controller
    onSearchState(true)
    setRunning(true)
    setError('')
    setNotice('')
    setRows([])
    setApplicationRows([])
    setShowAll(false)
    onFound([])
    setProgress({ completed: 0, planned: queries.length, places: 0, companyCount: 0, pagesRead: 0 })

    const contacts = new Map()
    const applications = new Map()
    const domains = new Set()
    let completed = 0
    let places = 0
    const companiesFound = new Set()
    const websitesRead = new Set()
    let failures = 0
    let enrichmentFailures = 0
    let blocked = ''
    try {
      for (let offset = 0; offset < queries.length && contacts.size < target && !controller.signal.aborted; offset += 2) {
        const batch = queries.slice(offset, offset + 2)
        const results = await Promise.allSettled(batch.map((query) => findCompanies(query, controller.signal)))
        if (controller.signal.aborted) break
        completed += batch.length
        for (const result of results) {
          if (result.status === 'rejected') {
            const reason = result.reason.message
            if (reason === 'daily_search_limit' || reason === 'account_not_approved' || reason === 'unauthorized') blocked = reason
            else failures++
            continue
          }
          places += result.value.places_found ?? 0
          for (const domain of result.value.company_domains ?? []) companiesFound.add(domain)
          for (const domain of result.value.direct_domains_read ?? []) websitesRead.add(domain)
          enrichmentFailures += result.value.enrichment_failures ?? 0
          for (const item of result.value.application_rows ?? []) {
            try {
              const url = new URL(item.application_url)
              const domain = new URL(item.website).hostname.toLowerCase().replace(/^www\./, '')
              if (url.protocol === 'https:' && !domains.has(domain)) applications.set(domain, item)
            } catch {
              // Skip entries without a usable official link.
            }
          }
          for (const item of result.value.rows) {
            if (contacts.size === target) break
            const email = item.email.trim().toLowerCase()
            let domain = ''
            try { domain = new URL(item.website).hostname.toLowerCase().replace(/^www\./, '') } catch {}
            if (!contacts.has(email) && (!domain || !domains.has(domain))) {
              contacts.set(email, item)
              if (domain) {
                domains.add(domain)
                applications.delete(domain)
              }
            }
          }
        }
        const found = [...contacts.values()]
        setRows(found)
        setApplicationRows([...applications.values()].slice(0, maxContacts))
        onFound(found)
        setProgress({ completed, planned: queries.length, places, companyCount: companiesFound.size, pagesRead: websitesRead.size })
        if (blocked) break
      }

      if (controller.signal.aborted) setNotice('Search stopped. Results already found are still available.')
      else if (blocked === 'daily_search_limit') setNotice('Daily search limit reached. You can use the results found so far.')
      else if (blocked === 'account_not_approved') setError('Company discovery is available after account approval.')
      else if (blocked === 'unauthorized') setError('Sign in again to search for companies.')
      else if (failures === completed) setError('Company search is unavailable. Try again later.')
      else if (failures || enrichmentFailures) setNotice('Some company lookups did not finish. Results from completed lookups are available.')
      else if (!contacts.size && !applications.size) setNotice('No published recruiting emails or application links found.')
    } catch {
      setError('Could not read the company search results.')
    } finally {
      activeSearch.current = null
      setRunning(false)
      onSearchState(false)
    }
  }

  return (
    <div className="grid gap-4">
      <form className="grid gap-3" onSubmit={search} aria-busy={running}>
        <label className="field">
          <span>Company searches</span>
          <textarea value={searchText} rows={4} disabled={running || disabled} onChange={(event) => setSearchText(event.target.value)}
            placeholder={'Agences développement web Casablanca\nEntreprises logiciels Rabat\nCliniques privées Tanger'} required />
          <span className="muted">Enter one industry and city per line. Submit up to 20 searches at a time, with a daily limit of 50.</span>
        </label>
        <label className="field max-w-xs">
          <span>Maximum recipients to find</span>
          <input type="number" min="1" max={maxContacts} value={target} required disabled={running || disabled}
            onChange={(event) => setTarget(event.target.value === '' ? '' : event.target.valueAsNumber)} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button className="button button-secondary" type="submit" disabled={running || disabled}>
            {running ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <Search size={16} aria-hidden="true" />}
            {running ? 'Searching…' : 'Find companies'}
          </button>
          {running && <button className="button button-plain" type="button" onClick={() => activeSearch.current?.abort()}>Stop search</button>}
        </div>
      </form>

      {progress && <div className="grid grid-cols-3 gap-3 rounded-xl border border-white/10 px-4 py-3" role="status">
        <div><span className="muted block text-sm">Searches</span><strong>{progress.completed}/{progress.planned}</strong></div>
        <div><span className="muted block text-sm">Listings found</span><strong>{progress.places}</strong></div>
        <div><span className="muted block text-sm">Unique company websites</span><strong>{progress.companyCount}</strong></div>
        <div><span className="muted block text-sm">Company websites read</span><strong>{progress.pagesRead}</strong></div>
        <div><span className="muted block text-sm">Unique recruiting inboxes</span><strong>{rows.length}</strong></div>
        <div><span className="muted block text-sm">Application links</span><strong>{applicationRows.length}</strong></div>
      </div>}
      {notice && <p className="muted" role="status">{notice}</p>}
      {error && <p className="notice notice-error" role="alert">{error}</p>}

      {rows.length > 0 && <>
        <div className="run-table-wrap">
          <table className="run-table">
            <thead><tr><th scope="col">Company</th><th scope="col">Recruiting email</th><th scope="col">Source</th></tr></thead>
            <tbody>{(showAll ? rows : rows.slice(0, 8)).map((company) =>
              <tr key={company.email}>
                <td><strong>{company.name}</strong><br /><span className="muted">{company.location}</span></td>
                <td>{company.email}{company.application_evidence && <p className="muted text-sm">{company.application_evidence}</p>}</td>
                <td><a className="button button-plain" href={company.source_url} target="_blank" rel="noopener noreferrer">
                  <ExternalLink size={14} aria-hidden="true" /> Contact page
                </a></td>
              </tr>)}</tbody>
          </table>
        </div>
        {rows.length > 8 && <button className="button button-plain justify-self-start" type="button"
          onClick={() => setShowAll((value) => !value)}>{showAll ? 'Show fewer' : 'Show all ' + rows.length + ' contacts'}</button>}
      </>}
      {applicationRows.length > 0 && <section className="grid gap-2">
        <h3>Apply on the company website</h3>
        <div className="run-table-wrap">
          <table className="run-table">
            <thead><tr><th scope="col">Company</th><th scope="col">Application</th></tr></thead>
            <tbody>{applicationRows.map((company) => <tr key={company.website}>
              <td><strong>{company.name}</strong><br /><span className="muted">{company.location}</span></td>
              <td><a className="button button-plain" href={company.application_url} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={14} aria-hidden="true" /> Apply online
              </a></td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>}
    </div>
  )
}

