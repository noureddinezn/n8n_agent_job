import { useEffect, useRef, useState } from 'react'
import { ContactRound, Mail, Upload } from 'lucide-react'
import { avatarMediaType, profileStorageOrigin, updateAgentSettings, uploadProfileAvatar } from './backend.js'
import { renderEmailSignature, signaturePhone, signatureWebUrl } from './emailSignature.js'

const fields = [
  { key: 'job_title', label: 'Job Title', placeholder: 'Frontend Developer', maxLength: 120 },
  { key: 'whatsapp_number', label: 'WhatsApp Number', placeholder: '+212 6 12 34 56 78', type: 'tel', maxLength: 32 },
  { key: 'instagram_url', label: 'Instagram URL', placeholder: 'https://www.instagram.com/your-name', type: 'url' },
  { key: 'github_url', label: 'GitHub URL', placeholder: 'https://github.com/your-name', type: 'url' },
  { key: 'linkedin_url', label: 'LinkedIn URL', placeholder: 'https://www.linkedin.com/in/your-name', type: 'url' },
  { key: 'portfolio_url', label: 'Portfolio URL', placeholder: 'https://your-portfolio.com', type: 'url' },
]

function normalizeSignatureField(field, raw) {
  const value = raw.trim()
  if (!value) return null
  if (field.type === 'tel') {
    const phone = signaturePhone(value)
    if (!phone) throw new Error('Enter WhatsApp in international format, including the country code.')
    return '+' + phone
  }
  if (field.type === 'url') {
    const safe = signatureWebUrl(value)
    if (!safe) throw new Error(`Enter a valid HTTP or HTTPS ${field.label}.`)
    return safe
  }
  return value
}

export default function ProfileSettings({ profile, onProfileSaved }) {
  const [edits, setEdits] = useState({})
  const [photo, setPhoto] = useState(null)
  const [previewAvatar, setPreviewAvatar] = useState('')
  const [checking, setChecking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const photoSelection = useRef(0)
  const availableFields = fields.filter(({ key }) => Object.hasOwn(profile, key))
  const canUpload = Object.hasOwn(profile, 'avatar_url')
  const dirty = Boolean(photo) || availableFields.some(({ key }) =>
    Object.hasOwn(edits, key) && edits[key] !== (profile[key] ?? ''))
  const preview = renderEmailSignature({ ...profile, ...edits }, { storageOrigin: profileStorageOrigin, previewAvatar })

  useEffect(() => {
    if (!photo) {
      setPreviewAvatar('')
      return undefined
    }
    const nextUrl = URL.createObjectURL(photo.file)
    setPreviewAvatar(nextUrl)
    return () => URL.revokeObjectURL(nextUrl)
  }, [photo])

  async function choosePhoto(file) {
    if (!file) return
    const selection = ++photoSelection.current
    setChecking(true)
    setError('')
    setNotice('')
    try {
      const contentType = await avatarMediaType(file)
      if (selection === photoSelection.current) setPhoto({ file, contentType })
    } catch (failure) {
      if (selection === photoSelection.current) setError(failure.message)
    } finally {
      if (selection === photoSelection.current) setChecking(false)
    }
  }

  function edit(key, value) {
    setEdits((current) => ({ ...current, [key]: value }))
    setError('')
    setNotice('')
  }

  async function save(event) {
    event.preventDefault()
    if (!dirty || saving || checking) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const changes = {}
      for (const field of availableFields) {
        if (!Object.hasOwn(edits, field.key)) continue
        const value = normalizeSignatureField(field, edits[field.key])
        if (value !== (profile[field.key] || null)) changes[field.key] = value
      }
      if (photo) changes.avatar_url = await uploadProfileAvatar(profile.id, photo.file, photo.contentType)
      if (Object.keys(changes).length) {
        const saved = await updateAgentSettings(profile.id, changes)
        onProfileSaved(saved)
        setNotice('Profile settings saved.')
      }
      setEdits({})
      setPhoto(null)
    } catch (failure) {
      setError(failure.message || 'Could not save your profile settings.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="dashboard-grid signature-settings-grid">
      <section className="card" aria-labelledby="profile-settings-title">
        <header className="card-heading">
          <span className="card-icon"><ContactRound size={20} aria-hidden="true" /></span>
          <div>
            <h2 id="profile-settings-title">Profile Settings</h2>
            <p className="muted">Details included in your application email signature.</p>
          </div>
        </header>
        <form className="settings-form" onSubmit={save} aria-busy={saving}>
          {canUpload && (
            <div className="signature-photo-field">
              <span className="field">Profile Photo</span>
              <p className="muted">{photo ? photo.file.name : profile.avatar_url ? 'Photo saved' : 'No photo saved'} · Public JPEG or PNG, up to 2 MB</p>
              <label className="button button-secondary signature-photo-button">
                <Upload size={16} aria-hidden="true" />
                <span>{checking ? 'Checking photo…' : 'Choose photo'}</span>
                <input className="sr-only" type="file" name="avatar" aria-label="Profile Photo"
                  accept="image/jpeg,image/png" disabled={saving || checking}
                  onChange={(event) => {
                    void choosePhoto(event.currentTarget.files[0])
                    event.currentTarget.value = ''
                  }} />
              </label>
            </div>
          )}
          <div className="signature-field-grid">
            {availableFields.map(({ key, label, placeholder, type = 'text', maxLength = 2048 }) => (
              <label className="field" key={key}>
                <span>{label}</span>
                <input name={key} type={type} value={edits[key] ?? profile[key] ?? ''} placeholder={placeholder}
                  maxLength={maxLength} disabled={saving} onChange={(event) => edit(key, event.target.value)} />
              </label>
            ))}
          </div>
          {(!canUpload || availableFields.length < fields.length) && (
            <p className="muted text-sm">Apply the email signature migration to enable the remaining fields and photo upload.</p>
          )}
          {error && <p className="notice notice-error" role="alert">{error}</p>}
          {notice && <p className="notice notice-success" role="status">{notice}</p>}
          <button className="button button-primary" type="submit" disabled={!dirty || saving || checking}>
            {saving ? 'Saving profile…' : 'Save profile settings'}
          </button>
        </form>
      </section>
      <section className="card" aria-labelledby="signature-preview-title">
        <header className="card-heading">
          <span className="card-icon"><Mail size={20} aria-hidden="true" /></span>
          <div>
            <h2 id="signature-preview-title">Email Signature Preview</h2>
            <p className="muted">Updates as you edit your profile.</p>
          </div>
        </header>
        <div className="signature-preview" dangerouslySetInnerHTML={{ __html: preview }} />
      </section>
    </div>
  )
}
