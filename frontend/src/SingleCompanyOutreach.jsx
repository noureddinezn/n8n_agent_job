import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Building2, Mail, Send, WandSparkles } from './Icons.jsx'
import { supabase } from './backend.js'
import { draftCampaignMessages } from './lib/draftCampaignMessages.js'

export default function SingleCompanyOutreach({ profile, busy, queue }) {
  const [company, setCompany] = useState('')
  const [email, setEmail] = useState('')
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [gmail, setGmail] = useState('checking')
  const [error, setError] = useState('')
  const [queued, setQueued] = useState('')
  const [connectionCheck, setConnectionCheck] = useState(0)
  const userId = profile?.id

  useEffect(() => {
    if (!userId) return
    const controller = new AbortController()
    async function checkGmail() {
      setGmail('checking')
      try {
        const { data, error } = await supabase.from('user_email_accounts').select('id')
          .eq('user_id', userId).eq('provider', 'gmail').eq('status', 'connected').limit(1)
          .abortSignal(controller.signal)
        if (!controller.signal.aborted) setGmail(error ? 'error' : data.length ? 'connected' : 'disconnected')
      } catch {
        if (!controller.signal.aborted) setGmail('error')
      }
    }
    void checkGmail()
    return () => controller.abort()
  }, [connectionCheck, userId])

  function fillDraft() {
    const [draft] = draftCampaignMessages([{ name: company.trim() }], {
      role: profile?.job_title,
      skills: profile?.top_skills,
    })
    setSubject(draft.subject)
    setMessage(draft.message)
  }

  async function submit(event) {
    event.preventDefault()
    if (!ready || busy) return

    const name = company.trim()
    const recipient = email.trim().toLowerCase()
    const draft = { name, email: recipient, subject: subject.trim(), message: message.trim() }
    setError('')
    setQueued('')
    if (!name || !draft.subject || !draft.message) {
      setError('Enter a company, subject, and message.')
      return
    }
    if (/[\u0000-\u001f\u007f]/.test(name + draft.subject)) {
      setError('Use a single line for the company name and subject.')
      return
    }
    if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(recipient)) {
      setError('Enter a valid company email address.')
      return
    }

    try {
      const result = await queue(draft)
      if (!result?.imported) {
        setError('You already applied to this email address.')
        return
      }
      setQueued(recipient)
      setCompany('')
      setEmail('')
      setSubject('')
      setMessage('')
    } catch (failure) {
      const duplicate = failure.code === '23505' || failure.message?.includes('job_applications_user_email_unique')
      setError(duplicate ? 'You already applied to this email address.' : failure.message || 'Could not queue the email. Try again.')
    }
  }

  const ready = profile?.account_status === 'active' && profile?.is_active && gmail === 'connected'
  const canDraft = Boolean(company.trim())
  return (
    <form className="grid gap-5 rounded-xl border border-white/10 p-4 sm:p-5" onSubmit={submit}
      aria-labelledby="single-company-title">
      <header className="card-heading">
        <span className="card-icon"><Building2 size={20} aria-hidden="true" /></span>
        <div>
          <h3 id="single-company-title" className="font-semibold">Email one company</h3>
          <p className="muted">Add a contact and send a personal message from your connected Gmail.</p>
        </div>
      </header>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="field"><span>Company name</span>
          <input required value={company} maxLength={100} placeholder="e.g. Smile" disabled={busy}
            onChange={(event) => setCompany(event.target.value)} />
        </label>
        <label className="field"><span>Company email</span>
          <input required type="email" value={email} maxLength={254} placeholder="recrutement@example.com"
            disabled={busy} onChange={(event) => setEmail(event.target.value)} />
        </label>
      </div>

      <div className="grid gap-4 rounded-xl border border-white/10 bg-white/[0.02] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="font-semibold">Your message</h4>
            <p className="muted">Write it yourself or start with a French draft.</p>
          </div>
          <button type="button" className="button button-secondary" disabled={!canDraft || busy}
            onClick={fillDraft}>
            <WandSparkles size={16} aria-hidden="true" /> {subject || message ? 'Replace with French draft' : 'Draft in French'}
          </button>
        </div>
        <label className="field"><span>Subject</span>
          <input required value={subject} maxLength={170} disabled={busy} placeholder="Candidature spontanée"
            onChange={(event) => setSubject(event.target.value)} />
        </label>
        <label className="field"><span>Message</span>
          <textarea required rows={7} value={message} maxLength={5000} disabled={busy}
            placeholder="Madame, Monsieur," onChange={(event) => setMessage(event.target.value)} />
        </label>
        <p className="muted">Your saved profile signature is added automatically.</p>
      </div>

      {profile && profile.account_status !== 'active' && <p className="notice notice-error">Your account needs admin approval before you can send.</p>}
      {profile?.account_status === 'active' && !profile.is_active && (
        <p className="muted">Your agent is paused. <Link to="/dashboard?tab=agent">Open Agent Settings</Link></p>
      )}
      {userId && gmail === 'checking' && <p className="muted" role="status">Checking Gmail connection…</p>}
      {gmail === 'disconnected' && <p className="muted"><Link to="/dashboard?tab=profile">Connect Gmail in Profile &amp; CV</Link> to send this message.</p>}
      {gmail === 'error' && <div className="flex flex-wrap items-center gap-2">
        <p role="alert" className="muted">Could not check your Gmail connection.</p>
        <button type="button" className="button button-secondary" onClick={() => setConnectionCheck((value) => value + 1)}>Retry</button>
      </div>}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {queued && <p className="notice notice-success" role="status"><Mail size={16} aria-hidden="true" /> Queued for {queued}. Track delivery in Campaign history below.</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="button button-primary" disabled={busy || !ready}>
          <Send size={16} aria-hidden="true" />{busy ? 'Queuing…' : 'Queue email'}
        </button>
        <p className="muted">Sends when your agent runs, within your daily limit.</p>
      </div>
    </form>
  )
}
