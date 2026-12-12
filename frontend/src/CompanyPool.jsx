import { useEffect, useRef, useState } from 'react'
import { Download, FileUp, LoaderCircle, RefreshCw } from './Icons.jsx'
import { fetchRecentCompanies, importCompanies } from './backend.js'

export default function CompanyPool() {
  const fileInput = useRef(null)
  const [companies, setCompanies] = useState([])
  const [revision, setRevision] = useState(0)
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [operation, setOperation] = useState('')
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setListLoading(true)
    setListError('')
    fetchRecentCompanies(controller.signal)
      .then((rows) => { if (!controller.signal.aborted) setCompanies(rows) })
      .catch(() => { if (!controller.signal.aborted) setListError('Could not load the shared company pool.') })
      .finally(() => { if (!controller.signal.aborted) setListLoading(false) })
    return () => controller.abort()
  }, [revision])

  async function downloadTemplate() {
    setOperation('template')
    setError('')
    try {
      const { downloadCompaniesTemplate } = await import('./lib/importCompaniesExcel.js')
      downloadCompaniesTemplate()
    } catch {
      setError('Could not download the company template. Try again.')
    } finally {
      setOperation('')
    }
  }

  async function importFile(file) {
    setOperation('import')
    setError('')
    setResult(null)
    try {
      const { parseCompaniesFile } = await import('./lib/importCompaniesExcel.js')
      const rows = await parseCompaniesFile(file)
      const summary = await importCompanies(rows)
      setResult(summary)
    } catch (failure) {
      if (failure.partialResult?.received) setResult(failure.partialResult)
      setError(failure.message || 'Could not import companies.')
    } finally {
      setOperation('')
      setRevision((value) => value + 1)
    }
  }

  return (
    <section className="card mt-4" aria-labelledby="company-pool-title" aria-busy={operation === 'import'}>
      <div className="view-heading">
        <div>
          <h2 id="company-pool-title">Shared Company Pool</h2>
          <p className="muted">Upload company contacts for outreach. Company names and emails are required.</p>
        </div>
        <div className="job-card-links">
          <input ref={fileInput} type="file" hidden aria-label="Company import file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            disabled={Boolean(operation)} onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file) void importFile(file)
            }} />
          <button className="button button-secondary" type="button" disabled={Boolean(operation)}
            onClick={() => void downloadTemplate()}>
            <Download size={16} aria-hidden="true" />{operation === 'template' ? 'Preparing…' : 'Download Template (.xlsx)'}
          </button>
          <button className="button button-primary" type="button" disabled={Boolean(operation)}
            onClick={() => fileInput.current?.click()}>
            {operation === 'import'
              ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />
              : <FileUp size={16} aria-hidden="true" />}
            {operation === 'import' ? 'Importing companies…' : 'Import Companies (.xlsx / .csv)'}
          </button>
        </div>
      </div>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {result && (
        <div className="notice notice-success">
          <p role="status">
            <strong>Received</strong> {result.received} · <strong>Imported</strong> {result.imported} · <strong>Skipped</strong> {result.skipped}
          </p>
          {result.errors.length > 0 && <details className="mt-2">
            <summary>{result.errors.length} row {result.errors.length === 1 ? 'error' : 'errors'}</summary>
            <ul>
              {result.errors.map(({ row, reason }) => <li key={row}>Data row {row} · {reason}</li>)}
            </ul>
          </details>}
        </div>
      )}
      <div className="view-heading mt-4">
        <h3>Recent companies</h3>
        <button className="button button-secondary" type="button" disabled={listLoading || Boolean(operation)}
          onClick={() => setRevision((value) => value + 1)}>
          <RefreshCw size={16} className={listLoading ? 'animate-spin' : ''} aria-hidden="true" />Refresh pool
        </button>
      </div>
      {listError && <p className="notice notice-error" role="alert">{listError}</p>}
      {listLoading && !companies.length && <p className="muted" role="status">Loading companies…</p>}
      {!listLoading && !listError && !companies.length && <p className="muted">No companies in the shared pool yet.</p>}
      {companies.length > 0 && <div className="run-table-wrap" role="region" aria-label="Recent shared companies" tabIndex={0}>
        <table className="run-table">
          <thead><tr><th scope="col">Company</th><th scope="col">Email</th><th scope="col">Location</th><th scope="col">Industry</th></tr></thead>
          <tbody>{companies.map((company) => (
            <tr key={company.id}>
              <td>{company.name}</td><td>{company.email}</td><td>{company.location || company.city || '—'}</td>
              <td>{company.industry || '—'}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>}
    </section>
  )
}
