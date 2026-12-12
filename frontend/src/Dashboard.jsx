import { useCallback, useEffect, useState } from 'react'
import {
  Bell, BriefcaseBusiness, ChartNoAxesColumnIncreasing, CircleAlert, Home, LayoutDashboard, Menu, Users, FileCheck2, FileUp, Languages, LoaderCircle,
  LogOut, MapPin, Pause, Search, ShieldCheck, SlidersHorizontal, Sparkles, UserRound, WandSparkles, X, Building2,
} from './Icons.jsx'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import AgentControl from './AgentControl.jsx'
import AdminDashboard from './AdminDashboard.jsx'
import { InitialsAvatar } from './WorkspaceDisplay.jsx'
import './workspace.css'
import JobMatches from './JobMatches.jsx'
import CompaniesLeads from './CompaniesLeads.jsx'
import ProfileSettings from './ProfileSettings.jsx'
import GmailAccount from './GmailAccount.jsx'
import { analyzeCv, fetchProfile, MAX_CV_BYTES, saveCvPdf, supabase, supportsAutopilot, updateAgentSettings } from './backend.js'

const sections = [
  { id: 'overview', label: 'Dashboard', icon: Home, to: '/dashboard' },
  { id: 'profile', label: 'Profile & CV', icon: UserRound, to: '/dashboard?tab=profile' },
  { id: 'matches', label: 'Job Matches', icon: BriefcaseBusiness, to: '/dashboard?tab=matches' },
  { id: 'agent', label: 'Agent Settings', icon: SlidersHorizontal, to: '/dashboard?tab=agent' },
  { id: 'leads', label: 'Companies & Leads', icon: Building2, to: '/dashboard?tab=leads' },
  { id: 'admin', label: 'Admin', icon: ShieldCheck, to: '/dashboard?tab=admin' },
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
  const [searchParams, setSearchParams] = useSearchParams()
  const { pathname } = useLocation()
  const selected = searchParams.get('tab') || (pathname === '/settings' || searchParams.has('gmail') ? 'profile' : 'overview')
  const section = sections.find(({ id }) => id === selected) ?? sections[0]
  const adminMode = section.id === 'admin'
  const adminPage = searchParams.get('admin') || 'users'
  const search = searchParams.get('q') || ''
  const [menuOpen, setMenuOpen] = useState(false)
  const [gmail, setGmail] = useState(null)
  const [autoPending, setAutoPending] = useState(false)
  const [autoError, setAutoError] = useState('')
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

  const gmailSetup = profile?.agent_activation_pending
  useEffect(() => {
    const controller = new AbortController()
    supabase.from('user_email_accounts').select('id').eq('user_id', user.id)
      .eq('provider', 'gmail').eq('status', 'connected').limit(1).abortSignal(controller.signal)
      .then(({ data, error }) => {
        if (!controller.signal.aborted) setGmail(error ? null : Boolean(data?.length))
      })
    return () => controller.abort()
  }, [user.id, gmailSetup, section.id])

  const displayName = profile?.full_name?.trim() || user.user_metadata?.full_name?.trim() || user.email
  const isActive = profile?.is_active
  const awaitingApproval = profile?.account_status === 'pending_approval'
  const awaitingGmail = profile?.account_status === 'active' && profile?.agent_activation_pending
  const accountRestricted = ['unpaid', 'suspended'].includes(profile?.account_status)
  const mergeProfile = (saved) => setProfile((current) => ({ ...current, ...saved }))

  async function toggleAutoApply() {
    setAutoPending(true)
    setAutoError('')
    try {
      const saved = await updateAgentSettings(user.id, { auto_apply_enabled: !profile.auto_apply_enabled })
      mergeProfile(saved)
    } catch (failure) {
      setAutoError(failure.message || 'Could not update Auto-Apply.')
    } finally {
      setAutoPending(false)
    }
  }

  const adminLinks = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard, to: '/dashboard?tab=admin&admin=overview' },
    { id: 'users', label: 'Users', icon: Users, to: '/dashboard?tab=admin' },
    { id: 'pending', label: 'Pending Activations', icon: CircleAlert, to: '/dashboard?tab=admin&admin=pending' },
    { id: 'settings', label: 'Outreach Settings', icon: SlidersHorizontal, to: '/dashboard?tab=admin&admin=settings' },
  ]
  const navItems = adminMode ? adminLinks : sections.filter(({ id }) => id !== 'admin' || (profile?.role === 'admin' && profile.account_status === 'active'))
  const pageTitle = adminMode ? 'User Management & Dashboard' : section.id === 'overview' ? 'Agent Dashboard' : section.label

  return (
    <div className={'workspace' + (adminMode ? ' workspace-admin' : '')}>
      <aside className={'workspace-sidebar' + (menuOpen ? ' workspace-sidebar-open' : '')} id="workspace-sidebar">
        <button type="button" className="workspace-icon-button workspace-sidebar-close" aria-label="Close navigation" onClick={() => setMenuOpen(false)}><X size={19} /></button>
        <Link className="workspace-brand" to={adminMode ? '/dashboard?tab=admin&admin=overview' : '/dashboard'} onClick={() => setMenuOpen(false)}>
          <span><ChartNoAxesColumnIncreasing size={18} aria-hidden="true" /></span>{adminMode ? 'SaaS Admin' : 'JobAgent SaaS'}
        </Link>
        <nav aria-label={adminMode ? 'Admin navigation' : 'Dashboard navigation'}>
          {navItems.map(({ id, label, icon: Icon, to }) =>
            <Link key={id} to={to} aria-current={(adminMode ? adminPage : section.id) === id ? 'page' : undefined}
              onClick={() => setMenuOpen(false)}><Icon size={19} aria-hidden="true" />{label}</Link>)}
        </nav>
        {adminMode && <Link className="workspace-back" to="/dashboard" onClick={() => setMenuOpen(false)}><Home size={17} aria-hidden="true" /> Agent Dashboard</Link>}
      </aside>
      <header className="workspace-topbar">
        <div className="workspace-title">
          <button type="button" className="workspace-menu workspace-icon-button" aria-label="Toggle navigation"
            aria-expanded={menuOpen} aria-controls="workspace-sidebar" onClick={() => setMenuOpen(!menuOpen)}><Menu size={22} /></button>
          <h1>{pageTitle}</h1>
        </div>
        <div className="workspace-tools">
          {adminMode ? <label className="workspace-search">
            <Search size={18} aria-hidden="true" />
            <input aria-label="Search users" type="search" value={search} maxLength={200} placeholder="Search user…"
              onChange={(event) => {
                const value = event.target.value
                setSearchParams((previous) => {
                  const next = new URLSearchParams(previous)
                  if (value) next.set('q', value)
                  else next.delete('q')
                  if (adminPage !== 'pending') next.delete('admin')
                  return next
                }, { replace: true })
              }} />
          </label> : <>
            <Link className={'workspace-gmail ' + (gmail ? 'workspace-gmail-connected' : '')} to="/dashboard?tab=profile">
              <i aria-hidden="true" />{gmail == null ? 'Gmail status' : gmail ? 'Gmail Connected' : 'Connect Gmail'}
            </Link>
            {supportsAutopilot(profile) && <label className="workspace-auto">
              <span>Auto-Apply</span><input role="switch" type="checkbox" checked={Boolean(profile.auto_apply_enabled)}
                disabled={autoPending || accountRestricted} onChange={() => void toggleAutoApply()} /><span className="workspace-switch" aria-hidden="true" />
            </label>}
          </>}
          <Link className="workspace-icon-button workspace-notifications"
            to={adminMode ? '/dashboard?tab=admin&admin=pending' : '/dashboard?tab=matches&status=pending'}
            aria-label={adminMode ? 'Pending account approvals' : 'Applications pending approval'}><Bell size={20} aria-hidden="true" /></Link>
          <details className="workspace-account">
            <summary><InitialsAvatar name={displayName} src={profile?.avatar_url} /><span>{displayName}</span></summary>
            <div className="workspace-account-menu"><button className="button button-secondary" type="button" onClick={signOut} disabled={signingOut}>
              <LogOut size={16} aria-hidden="true" />{signingOut ? 'Signing out…' : 'Sign out'}
            </button></div>
          </details>
        </div>
      </header>
      <main className="workspace-content" id="workspace-main">
        {autoError && <p className="notice notice-error" role="alert">{autoError}</p>}
        {!adminMode && !accountRestricted && !awaitingApproval && !awaitingGmail && isActive === false &&
          <Link className="status status-paused mb-3" to="/dashboard?tab=agent"><Pause size={16} aria-hidden="true" /> Agent paused · Open settings</Link>}
        {signOutError && <p className="notice notice-error mb-4" role="alert">{signOutError}</p>}
        {!adminMode && (awaitingApproval || awaitingGmail) && (
          <section className="activation-banner" aria-label="Agent activation">
            <span className="activation-icon"><Pause size={20} aria-hidden="true" /></span>
            <div>
              <strong>{awaitingApproval ? 'Pending approval' : 'Connect Gmail to activate your agent'}</strong>
              <p>{awaitingApproval ? 'Your agent starts after an admin approves your account and you connect Gmail.'
                : 'Your account is approved. Connect Gmail to start your agent.'}</p>
              {section.id !== 'profile' && <Link to="/dashboard?tab=profile">Open Profile & CV</Link>}
              <button type="button" className="button button-secondary mt-2" disabled={profilePending}
                onClick={() => void refreshProfile()}>Refresh status</button>
            </div>
          </section>
        )}
        {!adminMode && accountRestricted && (
          <section className="activation-banner" aria-label="Account status">
            <span className="activation-icon"><Pause size={20} aria-hidden="true" /></span>
            <p><strong>{profile.account_status === 'unpaid' ? 'Payment required' : 'Account suspended'}</strong>
              <span className="banner-separator"> — </span><span>Contact your administrator to restore agent access.</span></p>
          </section>
        )}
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
          {profile && <GmailAccount onConnectionChange={refreshProfile} />}
        </div>
        {['overview', 'matches'].includes(section.id) && <JobMatches key={section.id + searchParams.get('status')}
          userId={user.id} overview={section.id === 'overview'} initialFilter={searchParams.get('status')} />}
        {section.id === 'leads' && <CompaniesLeads userId={user.id} profile={profile} />}
        {adminMode && <AdminDashboard key={adminPage} userId={user.id} page={adminPage} search={search} />}
        {section.id === 'agent' && (
          <AgentControl userId={user.id} profile={profile} profilePending={profilePending}
            profileError={profileError} refreshProfile={refreshProfile} onProfileSaved={mergeProfile} />
        )}
      </main>
    </div>
  )
}
