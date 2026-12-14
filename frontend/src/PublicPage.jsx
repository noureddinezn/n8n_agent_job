import { Link } from 'react-router-dom'
import Brand from './Brand.jsx'

const supportEmail = import.meta.env.VITE_SUPPORT_EMAIL?.trim()

export default function PublicPage({ privacy, signedIn }) {
  return (
    <main className="auth-shell">
      <Link to="/" aria-label="Job Application AI Agent home"><Brand /></Link>
      <section className="card mx-auto mt-8 max-w-3xl space-y-5 p-6 sm:p-9" aria-labelledby="public-title">
        {privacy ? <>
          <h1 id="public-title" className="text-3xl font-bold">Privacy Policy</h1>
          <section className="space-y-2">
            <h2 className="text-lg font-semibold">Information you provide</h2>
            <p className="muted">We store your account details, CV, preferences, application drafts, and send history to provide your job-search workspace. CV text and job preferences may be processed by the AI providers that match listings and draft applications.</p>
          </section>
          <section className="space-y-2">
            <h2 className="text-lg font-semibold">Gmail connection</h2>
            <p className="muted">When you connect Gmail, we use your Google account email to identify the mailbox and Gmail send permission to send applications you authorize. Your OAuth tokens are encrypted in server-side storage and used to send messages and renew the connection. We store message and thread identifiers when available to track delivery activity.</p>
            <p className="muted">You can disconnect Gmail from your dashboard or revoke access in your Google Account. For account deletion or data requests, contact support.</p>
            <p className="muted">Our use and transfer of information received from Google APIs is subject to the Google API Services User Data Policy, including its Limited Use requirements.</p>
            <a className="text-violet-300 underline" href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>
          </section>
          {supportEmail && <p><a className="text-violet-300 underline" href={`mailto:${supportEmail}`}>Contact support</a></p>}
        </> : <>
          <h1 id="public-title" className="text-4xl font-bold">Find roles and manage your applications</h1>
          <p className="muted">Upload your CV, review matching jobs, and draft applications to employers. Connect your own Gmail account to send applications from your mailbox after your account is approved.</p>
          <div className="flex flex-wrap gap-3">
            {signedIn ? <Link className="button button-primary" to="/dashboard">Open dashboard</Link> : <>
              <Link className="button button-primary" to="/signup">Create account</Link>
              <Link className="button button-secondary" to="/login">Log in</Link>
            </>}
          </div>
          <Link className="text-violet-300 underline" to="/privacy">Privacy Policy</Link>
        </>}
      </section>
    </main>
  )
}
