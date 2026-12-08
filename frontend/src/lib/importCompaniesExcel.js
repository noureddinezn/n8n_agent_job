import { read, utils, writeFileXLSX } from 'xlsx'

const headers = ['name', 'email', 'website', 'city', 'country', 'industry']
const aliases = new Map([
  ['name', 'name'], ['company', 'name'], ['company name', 'name'], ['startup', 'name'],
  ['email', 'email'], ['email address', 'email'], ['company email', 'email'], ['recruiter email', 'email'],
  ['website', 'website'], ['url', 'website'], ['company website', 'website'],
  ['ville', 'city'], ['nom', 'name'], ['societe', 'name'], ['nom de la societe', 'name'], ['nom de l entreprise', 'name'], ['entreprise', 'name'], ['nom entreprise', 'name'], ['secteur', 'industry'], ['pays', 'country'],
  ['city', 'city'], ['country', 'country'], ['industry', 'industry'], ['sector', 'industry'],
])
const historyAliases = new Map([
  ['status', 'deliveryStatus'], ['statut', 'deliveryStatus'],
  ['date sent', 'sentAt'], ['sent at', 'sentAt'], ['date d envoi', 'sentAt'],
])

export function downloadCompaniesTemplate({ outreach = false } = {}) {
  const sheet = utils.aoa_to_sheet([
    outreach ? ['company', 'city', 'industry', 'country', 'website', 'email'] : headers,
    outreach ? ['Example Company', 'Rabat', 'Informatique', 'Morocco', '', ''] : ['Example Company', 'contact@example.com', 'https://example.com', 'Rabat', 'Morocco', 'Software'],
  ])
  sheet['!cols'] = [28, 30, 32, 18, 18, 22].map((wch) => ({ wch }))
  const book = utils.book_new()
  utils.book_append_sheet(book, sheet, 'Companies')
  writeFileXLSX(book, outreach ? 'outreach-company-list-template.xlsx' : 'companies-import-template.xlsx', { compression: true })
}

export async function parseCompaniesFile(file, { requireEmail = true, includeDeliveryHistory = false } = {}) {
  const extension = file.name.split('.').at(-1)?.toLowerCase()
  if (extension !== 'csv' && extension !== 'xlsx') throw new Error('Choose an Excel (.xlsx) or CSV (.csv) file.')

  let worksheet
  try {
    const workbook = extension === 'csv'
      ? read(await file.text(), { type: 'string', raw: true })
      : read(await file.arrayBuffer(), { type: 'array' })
    worksheet = workbook.Sheets[workbook.SheetNames[0]]
  } catch {
    throw new Error('Could not read this file. Check that it is a valid Excel or CSV file.')
  }

  const [header = [], ...data] = worksheet
    ? utils.sheet_to_json(worksheet, { header: 1, raw: false, defval: '', blankrows: includeDeliveryHistory })
    : []
  const columns = new Map()
  for (const [index, label] of header.entries()) {
    const normalized = String(label).normalize('NFKD').replace(/\p{M}/gu, '').trim().toLowerCase().replace(/[_'’-]+/g, ' ').replace(/\s+/g, ' ')
    const field = aliases.get(normalized) ?? (includeDeliveryHistory ? historyAliases.get(normalized) : undefined)
    if (field && !columns.has(field)) columns.set(field, index)
  }
  if (!columns.has('name')) throw new Error('Include a Company (or Name) column.')
  if (requireEmail && !columns.has('email')) throw new Error('Include an Email column.')

  const rows = data.flatMap((cells, index) => {
    const values = Object.fromEntries(headers.map((field) => [
      field, String(cells[columns.get(field)] ?? '').trim(),
    ]))
    if (!Object.values(values).some(Boolean)) return []
    if (includeDeliveryHistory) {
      values.rowNumber = index + 2
      values.deliveryStatus = String(cells[columns.get('deliveryStatus')] ?? '').trim()
      values.sentAt = String(cells[columns.get('sentAt')] ?? '').trim()
    }
    return [values]
  })
  if (!rows.length) throw new Error('The file has no company data rows.')
  return rows
}
