const emailPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i

function normalized(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

function companyName(value) {
  return normalized(value).replace(/ (?:gmbh|sarl|sas|ltd|limited|inc|llc|ag|corp|plc|bv|sa)$/u, '')
}

export function splitOutreachDeliveryHistory(rows) {
  const alreadySent = (row) => Boolean(row.sentAt) ||
    /^(sent|delivered|replied|envoye|livre|repondu)$/.test(normalized(row.deliveryStatus))
  const sentEmails = new Set(rows.filter(alreadySent).flatMap(({ email }) =>
    email.toLowerCase().match(/[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/g) ?? []))
  const sentCompanies = new Set(rows.filter(alreadySent).map(({ name }) => companyName(name)).filter(Boolean))
  const eligible = []
  const skipped = []
  for (const { rowNumber, deliveryStatus, sentAt, ...row } of rows) {
    const sent = alreadySent({ deliveryStatus, sentAt }) || sentEmails.has(row.email.toLowerCase()) ||
      sentCompanies.has(companyName(row.name))
    const test = /^(test|send test|sent test|test sent|envoi test)$/.test(normalized(deliveryStatus))
    if (sent || test) {
      skipped.push({ rowNumber, name: row.name, city: row.city, reason: sent ? 'Already sent in spreadsheet' : 'Test row in spreadsheet' })
    } else eligible.push({ ...row, rowNumber })
  }
  return { eligible, skipped, sentEmails }
}

function webUrl(value) {
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}

export function matchCompanyContact(row, suggestions) {
  const city = normalized(row.city)
  const suppliedDomain = webUrl(row.website)?.hostname.replace(/^www\./, '')
  const matches = suggestions.flatMap((suggestion) => {
    const site = webUrl(suggestion.website)
    const source = webUrl(suggestion.source_url)
    const email = String(suggestion.email ?? '').trim().toLowerCase()
    if (!site || !source || !emailPattern.test(email) || companyName(row.name) !== companyName(suggestion.name)) return []
    const domain = site.hostname.replace(/^www\./, '')
    const onDomain = (host) => host === domain || host.endsWith('.' + domain)
    if (!onDomain(source.hostname) || !onDomain(email.split('@')[1])) return []
    if (suppliedDomain && suppliedDomain !== domain) return []
    if (city && !(' ' + normalized(suggestion.location) + ' ').includes(' ' + city + ' ')) return []
    return [{ ...row, email, website: site.href, source_url: source.href, domain }]
  })
  return new Set(matches.map(({ domain }) => domain)).size === 1 ? matches[0] : null
}

export async function resolveCampaignContacts(rows, findCompanies, { signal, onProgress, sentEmails } = {}) {
  const contacts = new Map()
  const unresolved = []
  const searches = new Map()
  let remaining = Infinity
  let blocker = ''

  for (const [index, row] of rows.entries()) {
    signal?.throwIfAborted()
    const name = row.name.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
    const email = row.email.toLowerCase()
    const query = [name, row.city, row.country, row.industry].filter(Boolean).join(' ').slice(0, 160)
    let contact = null
    let reason = ''
    if (!name) reason = 'Missing company name'
    else if (emailPattern.test(email)) contact = { ...row, name, email }
    else if ((blocker || remaining <= 0) && !searches.has(query)) reason = blocker || 'Daily search limit reached'
    else {
      try {
        if (!searches.has(query)) searches.set(query, await findCompanies(query, signal))
        signal?.throwIfAborted()
        const result = searches.get(query)
        if (Number.isInteger(result.remaining_searches)) remaining = Math.min(remaining, result.remaining_searches)
        contact = matchCompanyContact({ ...row, name }, result.rows)
        if (!contact) reason = 'No matching published recruiting email'
      } catch (failure) {
        signal?.throwIfAborted()
        const messages = {
          daily_search_limit: 'Daily search limit reached',
          account_not_approved: 'Account approval required',
          unauthorized: 'Sign in again to search',
        }
        reason = messages[failure.message] || 'Company search unavailable'
        if (messages[failure.message]) blocker = reason
      }
    }
    if (contact && sentEmails?.has(contact.email)) {
      reason = 'Already sent in spreadsheet'
      contact = null
    }
    if (contact && !contacts.has(contact.email)) {
      const { rowNumber, ...recipient } = contact
      contacts.set(contact.email, recipient)
    } else unresolved.push({ rowNumber: row.rowNumber ?? index + 2, name, city: row.city, reason: reason || 'Duplicate email in file' })
    onProgress?.({ done: index + 1, total: rows.length })
  }
  return { contacts: [...contacts.values()], unresolved }
}
