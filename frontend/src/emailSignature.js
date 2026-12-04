const socialIconBase = 'https://cdn.jsdelivr.net/gh/dmhendricks/signature-social-icons@45dca9e714773b6b9da4bfa5e0b5f71f91fcc709/icons/round-flat-filled/50px/'
const table = 'role="presentation" cellpadding="0" cellspacing="0" border="0"'
const font = 'Arial,Helvetica,sans-serif'

function signatureEscape(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character])
}

export function signatureWebUrl(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  return /^https?:\/\/[a-z0-9.-]+(?::[0-9]+)?(?:[/?#][^\s<>"'\\\u0000-\u001f]*)?$/i.test(text) ? text : ''
}

export function signaturePhone(value) {
  if (typeof value !== 'string' || !/^[+\d\s().-]+$/.test(value)) return ''
  const compact = value.replace(/[\s().-]/g, '').replace(/^(?:\+|00)/, '')
  return /^[1-9]\d{7,14}$/.test(compact) ? compact : ''
}

function signatureAvatar(profile, { storageOrigin, previewAvatar }) {
  if (typeof previewAvatar === 'string' && /^blob:[^\s<>"']+$/.test(previewAvatar)) return previewAvatar
  const id = profile.id ?? profile.user_id
  if (!storageOrigin || typeof id !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) return ''
  const knownUrl = storageOrigin.replace(/\/$/, '') + '/storage/v1/object/public/profile-avatars/' + id.toLowerCase() + '/avatar'
  const url = signatureWebUrl(profile.avatar_url)
  return url === knownUrl || (url.startsWith(knownUrl + '?v=') && /^\d+$/.test(url.slice(knownUrl.length + 3))) ? url : ''
}

function signatureMailto(value) {
  const email = typeof value === 'string' ? value.trim() : ''
  if (!/^[A-Z0-9.!#$%&*+/=?^_{}|~-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+$/i.test(email)) return ''
  const split = email.lastIndexOf('@')
  return 'mailto:' + encodeURIComponent(email.slice(0, split)) + email.slice(split)
}

export function renderEmailSignature(profile = {}, options = {}) {
  const name = typeof profile.full_name === 'string' ? profile.full_name.trim() : ''
  const role = typeof profile.job_title === 'string' ? profile.job_title.trim() : ''
  const portfolio = signatureWebUrl(profile.portfolio_url)
  const mailto = signatureMailto(profile.email)
  const avatar = signatureAvatar(profile, options)
  const phone = signaturePhone(profile.whatsapp_number)
  const socials = [
    ['WhatsApp', 'whatsapp', phone ? 'https://wa.me/' + phone : ''],
    ['Instagram', 'instagram', signatureWebUrl(profile.instagram_url)],
    ['GitHub', 'github', signatureWebUrl(profile.github_url)],
    ['LinkedIn', 'linkedin', signatureWebUrl(profile.linkedin_url)],
  ].filter(([, , href]) => href)

  if (!name && !role && !mailto && !portfolio && !socials.length && !avatar) return ''

  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase()
  const photo = avatar
    ? `<img src="${signatureEscape(avatar)}" alt="${signatureEscape(name ? name + ' profile photo' : 'Profile photo')}" width="80" height="80" style="display:block;width:80px;height:80px;border:0;border-radius:50%;object-fit:cover;" />`
    : `<table ${table} width="80" height="80" style="width:80px;height:80px;border-radius:50%;background-color:#edf0f5;"><tr><td align="center" valign="middle" style="font-family:${font};font-size:22px;font-weight:bold;color:#4b5563;">${signatureEscape(initials)}</td></tr></table>`
  const contact = [
    mailto && `<a href="${signatureEscape(mailto)}" style="color:#1155cc;text-decoration:underline;">${signatureEscape(profile.email.trim())}</a>`,
    portfolio && `<a href="${signatureEscape(portfolio)}" style="color:#7c3f1d;font-weight:bold;text-decoration:none;">Portfolio &rarr;</a>`,
  ].filter(Boolean).join(' <span style="color:#6b7280;">|</span> ')
  const icons = socials.map(([label, icon, href]) =>
    `<td style="padding:0 8px 0 0;"><a href="${signatureEscape(href)}" style="display:block;text-decoration:none;"><img src="${socialIconBase}${icon}.png" alt="${label}" width="22" height="22" style="display:block;width:22px;height:22px;border:0;" /></a></td>`
  ).join('')

  return `<table ${table} style="border-collapse:collapse;font-family:${font};"><tr><td valign="middle" width="80" style="padding:0 14px 0 0;border-right:2px solid #d1d5db;">${photo}</td><td valign="middle" style="padding:0 0 0 14px;color:#000000;font-family:${font};">${[
    name && `<div style="margin:0 0 2px;color:#000000;font-size:16px;font-weight:bold;line-height:20px;">${signatureEscape(name)}</div>`,
    role && `<div style="margin:0 0 4px;color:#555555;font-size:14px;line-height:18px;">${signatureEscape(role)}</div>`,
    contact && `<div style="margin:0;color:#555555;font-size:13px;line-height:18px;overflow-wrap:anywhere;">${contact}</div>`,
    icons && `<table ${table} style="margin:8px 0 0;"><tr>${icons}</tr></table>`,
  ].filter(Boolean).join('')}</td></tr></table>`
}

function renderSignatureTextLine(line) {
  return line.split(/(https?:\/\/[^\s<>"']+)/gi).map((segment, index) => {
    if (index % 2 === 0) return signatureEscape(segment)
    const url = signatureWebUrl(segment)
    return url
      ? `<a href="${signatureEscape(url)}" style="color:#1155cc;text-decoration:underline;">${signatureEscape(segment)}</a>`
      : signatureEscape(segment)
  }).join('')
}

export function renderApplicationEmail(message, profile, options) {
  const body = String(message ?? '').trim().split(/\r?\n[ \t]*\r?\n+/).filter(Boolean).map((paragraph) =>
    `<p style="margin:0 0 14px;font-family:${font};font-size:14px;line-height:21px;">${paragraph.split(/\r?\n/).map(renderSignatureTextLine).join('<br />')}</p>`
  ).join('')
  const signature = renderEmailSignature(profile, options)
  return body + (signature ? `<div style="margin:16px 0 0;">${signature}</div>` : '')
}
