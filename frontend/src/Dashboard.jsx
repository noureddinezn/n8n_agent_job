import { useCallback, useEffect, useState } from 'react'
import {
  BriefcaseBusiness, Check, ChevronRight, Clock3, FileCheck2, FileUp, Languages, LoaderCircle,
  LogOut, MapPin, Pause, Search, SlidersHorizontal, Sparkles, UserRound, WandSparkles, X, Building2,
} from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import AgentControl from './AgentControl.jsx'
import Brand from './Brand.jsx'
import JobMatches from './JobMatches.jsx'
import CompaniesLeads from './CompaniesLeads.jsx'
import ProfileSettings from './ProfileSettings.jsx'
import { analyzeCv, fetchProfile, MAX_CV_BYTES, saveCvPdf, supabase, supportsAutopilot } from './backend.js'

const sections = [
  { id: 'profile', label: 'Profile & CV', icon: FileUp, to: '/dashboard' },
  { id: 'matches', label: 'Job Matches', icon: BriefcaseBusiness, to: '/dashboard?tab=matches' },
  { id: 'agent', label: 'Agent Settings & Runs', icon: SlidersHorizontal, to: '/dashboard?tab=agent' },
  { id: 'leads', label: 'Companies & Leads', icon: Building2, to: '/dashboard?tab=leads' },
]

function CardHeading({ icon: Icon, title, description, id }) {
  return (
    <header className="card-heading">
      <span className="card-icon"><Icon size={21} aria-hidden="true" /></span>
      <div>
        <h2 id={id}>{title}</h2>
        <p className="muted">{description}</p>
      </div>
    </header>
  )
}

function CvForm({ session, profile, profilePending, refreshProfile, onProfileSaved }) {
  const [file, setFile] = useState(null)
  const [storedFile, setStoredFile] = useState(null)
  const [description, setDescription] = useState(profile.user_description ?? '')
  const [dragging, setDragging] = useState(false)
  const [working, setWorking] = useState(null)
  const storageReady = supportsAutopilot(profile)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  function selectFile(nextFile) {
    if (!nextFile || working) return
    setNotice('')
    if (!/\.pdf$/i.test(nextFile.name) || !nextFile.size || nextFile.size > MAX_CV_BYTES) {
      setFile(null)
      setError('Choose a non-empty PDF up to 6 MB.')
      return
    }
    setError('')
    setFile(nextFile)
  }

  async function persistSelectedCv() {
    const saved = await saveCvPdf(session.user.id, file)
    onProfileSaved(saved)
    setStoredFile(file)
  }

  async function uploadOnly() {
    if (working || profilePending || !storageReady || !file || file === storedFile) return
    setError('')
    setNotice('')
    setWorking('upload')
    try {
      await persistSelectedCv()
      setNotice('CV PDF saved for applications.')
    } catch (failure) {
      setError(failure.message)
    } finally {
      setWorking(null)
    }
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (working || profilePending) return
    setError('')
    setNotice('')
    if (!file || !description.trim()) {
      setError(file ? 'Describe the roles or locations you are looking for.' : 'Upload your CV as a PDF.')
      return
    }

    setWorking('analyze')
    try {
      if (storageReady && file !== storedFile) await persistSelectedCv()
      await analyzeCv({ file, description: description.trim(), session })
      const refreshed = await refreshProfile()
      setNotice(refreshed ? 'Profile updated successfully.' : 'CV analyzed. Use Retry to load the saved profile.')
    } catch (failure) {
      setError(failure.message)
    } finally {
      setWorking(null)
    }
  }

  return (
    <form className="cv-form" onSubmit={handleSubmit} aria-busy={Boolean(working)}>
      <div className="field">
        <label htmlFor="cv">Your CV</label>
        <div className={`upload-zone ${dragging ? 'is-dragging' : ''}`}
          onDragOver={(event) => {
            event.preventDefault()
            if (!working) setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault()
            setDragging(false)
            selectFile(event.dataTransfer.files[0])
          }}>
          <input id="cv" name="cv" className="sr-only" type="file" accept=".pdf,application/pdf" disabled={working}
            onChange={(event) => {
              selectFile(event.currentTarget.files[0])
              event.currentTarget.value = ''
            }} />
          <label className="upload-target" htmlFor="cv">
            <span className="upload-icon">
              {file ? <FileCheck2 size={24} aria-hidden="true" /> : <FileUp size={24} aria-hidden="true" />}
            </span>
            <strong>{file ? file.name : 'Choose a PDF'}</strong>
            <span className="muted">{file ? 'Select to replace' : 'or drag and drop your CV here'}</span>
          </label>
          {file && (
            <button className="icon-button remove-file" type="button" aria-label="Remove selected CV"
              disabled={working} onClick={() => { setFile(null); setNotice(''); setError('') }}>
              <X size={17} aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="cv-storage-row">
          <span className="muted">{profile.cv_file_url ? 'CV PDF saved' : 'No CV PDF saved'}</span>
          {storageReady && <button className="button button-secondary" type="button"
            disabled={Boolean(working) || profilePending || !file || file === storedFile} onClick={() => void uploadOnly()}>
            {working === 'upload' ? 'Saving PDF…' : 'Save CV PDF'}
          </button>}
        </div>
      </div>
      <label className="field">
        <span>Target roles and preferences</span>
        <textarea name="user_description" rows={4} required disabled={working} value={description}
          placeholder="For example, junior front-end roles in Casablanca or remote positions working with React."
          onChange={(event) => setDescription(event.target.value)} />
      </label>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {notice && <p className="notice notice-success" role="status">{notice}</p>}
      <button className="button button-primary" disabled={working || profilePending} type="submit">
        {working ? <LoaderCircle className="animate-spin" size={18} aria-hidden="true" /> : <Sparkles size={18} aria-hidden="true" />}
        {working === 'analyze' ? 'Analyzing CV…' : 'Analyze CV & Update Profile'}
      </button>
    </form>
  )
}

function ProfileSummary({ profile }) {
  const sections = [
    { label: 'Search queries', icon: Search, value: profile.ai_search_queries, empty: 'No search queries saved yet.' },
    { label: 'Target locations', icon: MapPin, value: profile.target_locations, empty: 'No locations saved yet.' },
    { label: 'Top skills', icon: WandSparkles, value: profile.top_skills, empty: 'No skills saved yet.' },
  ]

  return (
    <dl className="profile-sections">
      {sections.map(({ label, icon: Icon, value, empty }) => {
        const items = Array.isArray(value) ? [...new Set(value.filter((item) => typeof item === 'string' && item.trim()))] : []
        return (
          <div className="profile-section" key={label}>
            <dt><Icon size={17} aria-hidden="true" />{label}</dt>
            <dd>
              {items.length ? <ul className="chips">{items.map((item) => <li key={item}>{item}</li>)}</ul>
                : <span className="muted">{empty}</span>}
            </dd>
          </div>
        )
      })}
      <div className="profile-section">
        <dt><Languages size={17} aria-hidden="true" />Preferred language</dt>
        <dd>{profile.preferred_language?.trim()
          ? <span className="language-value">{profile.preferred_language}</span>
          : <span className="muted">No language saved yet.</span>}</dd>
      </div>
    </dl>
  )
}

export default function Dashboard({ session }) {
  const user = session.user
  const [searchParams] = useSearchParams()
  const section = sections.find(({ id }) => id === searchParams.get('tab')) ?? sections[0]
  const [profile, setProfile] = useState(null)
  const [profilePending, setProfilePending] = useState(true)
  const [profileError, setProfileError] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState('')

  const refreshProfile = useCallback(async (signal) => {
    setProfilePending(true)
    setProfileError('')
    try {
      const saved = await fetchProfile(user.id, signal)
      if (signal?.aborted) return false
      if (!saved) {
        setProfileError('Your profile is unavailable. Try again or contact your administrator.')
        return false
      }
      setProfile(saved)
      return true
    } catch {
      if (!signal?.aborted) setProfileError('Could not load your profile. Please try again.')
      return false
    } finally {
      if (!signal?.aborted) setProfilePending(false)
    }
  }, [user.id])

  useEffect(() => {
    const controller = new AbortController()
    void refreshProfile(controller.signal)
    return () => controller.abort()
  }, [refreshProfile])

  async function signOut() {
    setSigningOut(true)
    setSignOutError('')
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' })
      if (error) throw error
    } catch {
      setSignOutError('Could not sign out. Please try again.')
    } finally {
      setSigningOut(false)
    }
  }

  const displayName = profile?.full_name?.trim() || user.user_metadata?.full_name?.trim() || user.email
  const isActive = profile?.is_active
  const pendingActivation = isActive === false && !profile?.activated_at
  const mergeProfile = (saved) => setProfile((current) => ({ ...current, ...saved }))

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Brand />
          <div className="account">
            <span className="account-name"><UserRound size={16} aria-hidden="true" /><span>{displayName}</span></span>
            <button className="button button-secondary" type="button" onClick={signOut} disabled={signingOut}>
              <LogOut size={16} aria-hidden="true" />{signingOut ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
        </div>
      </header>
      <main className="dashboard">
        <div className="dashboard-heading">
          <div>
            <div className="page-path"><span>Workspace</span><ChevronRight size={15} aria-hidden="true" /><span>Dashboard</span></div>
            <h1>Your AI Agent</h1>
            <p className="muted">Build your profile, review job matches, and manage your agent.</p>
          </div>
          {isActive === true && <span className="status status-active"><Check size={16} aria-hidden="true" /> Account active</span>}
          {isActive === false && !pendingActivation && <span className="status status-paused"><Pause size={16} aria-hidden="true" /> Agent paused</span>}
        </div>
        {signOutError && <p className="notice notice-error mb-4" role="alert">{signOutError}</p>}
        {pendingActivation && (
          <section className="activation-banner" aria-label="Account status">
            <span className="activation-icon"><Clock3 size={20} aria-hidden="true" /></span>
            <p><strong>Account Pending Activation</strong><span className="banner-separator"> — </span><span>Contact admin to activate your AI Agent</span></p>
          </section>
        )}
        <nav className="dashboard-tabs" aria-label="Dashboard sections">
          {sections.map(({ id, label, icon: Icon, to }) => (
            <Link key={id} to={to} aria-current={section.id === id ? 'page' : undefined}>
              <Icon size={17} aria-hidden="true" />{label}
            </Link>
          ))}
        </nav>
        <div hidden={section.id !== 'profile'}>
          <div className="dashboard-grid">
            <section className="card" aria-labelledby="cv-title">
              <CardHeading id="cv-title" icon={FileUp} title="Onboarding & CV Analyzer" description="Upload your CV and describe your ideal next role." />
              {profile ? <CvForm session={session} profile={profile} profilePending={profilePending}
                refreshProfile={refreshProfile} onProfileSaved={mergeProfile} />
                : <p className="card-state muted">{profilePending ? 'Getting your workspace ready…' : 'Your profile must be available before you can analyze a CV.'}</p>}
            </section>
            <section className="card" aria-labelledby="profile-title">
              <CardHeading id="profile-title" icon={UserRound} title="Your Agent Profile" description="Saved insights from your CV and preferences." />
              {profilePending && <p className="card-state loading-state muted" role="status"><LoaderCircle className="animate-spin" size={17} aria-hidden="true" /> {profile ? 'Refreshing profile…' : 'Loading your profile…'}</p>}
              {profileError && <div className="card-state">
                <p className="notice notice-error" role="alert">{profileError}</p>
                <button className="button button-secondary mt-3" type="button" onClick={() => void refreshProfile()}>Retry</button>
              </div>}
              {profile && <ProfileSummary profile={profile} />}
            </section>
          </div>
          {profile && <ProfileSettings profile={profile} onProfileSaved={mergeProfile} />}
        </div>
        {section.id === 'matches' && <JobMatches userId={user.id} />}
        {section.id === 'leads' && <CompaniesLeads userId={user.id} profile={profile} />}
        {section.id === 'agent' && (
          <AgentControl userId={user.id} profile={profile} profilePending={profilePending}
            profileError={profileError} refreshProfile={refreshProfile} onProfileSaved={mergeProfile} />
        )}
      </main>
    </>
  )
}
