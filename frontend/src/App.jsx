import { lazy, Suspense, useEffect, useState } from 'react'
import { FileText, ScanText, Sparkles } from './Icons.jsx'
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { supabase } from './backend.js'
import Brand from './Brand.jsx'
import PublicPage from './PublicPage.jsx'

const Dashboard = lazy(() => import('./Dashboard.jsx'))

function AuthPage({ mode }) {
  const signingUp = mode === 'signup'
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function handleSubmit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const email = form.get('email').trim()
    const password = form.get('password')
    const fullName = signingUp ? form.get('full_name').trim() : ''
    if (signingUp && !fullName) {
      setError('Enter your full name.')
      return
    }

    setPending(true)
    setError('')
    setNotice('')
    try {
      const result = signingUp
        ? await supabase.auth.signUp({
          email,
          password,
          options: { data: { full_name: fullName } },
        })
        : await supabase.auth.signInWithPassword({ email, password })

      if (result.error) throw result.error
      if (signingUp && !result.data.session) {
        setNotice('Check your email for a confirmation link. Once confirmed, you can sign in.')
      }
    } catch (failure) {
      setError(failure.message || 'Authentication failed. Please try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <main className="auth-shell">
      <Brand />
      <div className="auth-layout">
        <section className="auth-intro" aria-labelledby="intro-title">
          <div className="auth-copy">
            <h1 id="intro-title">Give your job search a clearer direction.</h1>
            <p>Turn your CV and career goals into a profile your AI agent can work with.</p>
          </div>
          <div className="auth-illustration" aria-hidden="true">
            <span className="orbit orbit-outer" />
            <span className="orbit orbit-inner" />
            <span className="illustration-card illustration-doc"><FileText size={29} /></span>
            <span className="illustration-card illustration-center"><ScanText size={46} strokeWidth={1.55} /></span>
            <span className="illustration-card illustration-spark"><Sparkles size={24} /></span>
          </div>
        </section>
        <section className="auth-form-wrap" aria-labelledby="auth-title">
          <nav className="auth-tabs" aria-label="Authentication">
            <Link to="/login" aria-current={!signingUp ? 'page' : undefined}>Log in</Link>
            <Link to="/signup" aria-current={signingUp ? 'page' : undefined}>Sign up</Link>
          </nav>
          <h2 id="auth-title">{signingUp ? 'Create your account' : 'Welcome back'}</h2>
          <p className="muted">{signingUp ? 'Set up your job search workspace.' : 'Sign in to your job search workspace.'}</p>
          <form className="mt-7 grid gap-4" onSubmit={handleSubmit}>
            {signingUp && (
              <label className="field">
                <span>Full name</span>
                <input name="full_name" autoComplete="name" placeholder="Alex Morgan" required disabled={pending} />
              </label>
            )}
            <label className="field">
              <span>Email</span>
              <input name="email" type="email" autoComplete="email" placeholder="you@example.com" required disabled={pending} />
            </label>
            <label className="field">
              <span>Password</span>
              <input name="password" type="password" autoComplete={signingUp ? 'new-password' : 'current-password'}
                minLength={signingUp ? 6 : undefined} placeholder="Enter your password" required disabled={pending} />
            </label>
            {error && <p className="notice notice-error" role="alert">{error}</p>}
            {notice && <p className="notice notice-success" role="status">{notice}</p>}
            <button className="button button-primary mt-1" type="submit" disabled={pending}>
              {pending ? (signingUp ? 'Creating account…' : 'Signing in…') : (signingUp ? 'Create account' : 'Log in')}
            </button>
          </form>
        </section>
      </div>
    </main>
  )
}

export default function App() {
  const [session, setSession] = useState(undefined)
  const { pathname } = useLocation()

  useEffect(() => {
    if (!supabase) return undefined
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
    })
    return () => subscription.unsubscribe()
  }, [])

  if (pathname === '/' || pathname === '/privacy') {
    return <PublicPage privacy={pathname === '/privacy'} signedIn={Boolean(session)} />
  }

  if (!supabase) {
    return (
      <main className="standalone-state">
        <Brand />
        <h1>Project setup required</h1>
        <p>Add the Supabase URL and publishable key to the root environment file.</p>
      </main>
    )
  }

  if (session === undefined) {
    return <main className="standalone-state" role="status"><Brand /><p>Loading your session…</p></main>
  }

  return (
    <Routes>
      <Route path="/login" element={session ? <Navigate to="/dashboard" replace /> : <AuthPage key="login" mode="login" />} />
      <Route path="/signup" element={session ? <Navigate to="/dashboard" replace /> : <AuthPage key="signup" mode="signup" />} />
      {['/dashboard', '/settings'].map((path) => <Route key={path} path={path} element={session
        ? <Suspense fallback={<main className="standalone-state" role="status"><Brand /><p>Loading your dashboard…</p></main>}>
          <Dashboard key={session.user.id} session={session} />
        </Suspense>
        : <Navigate to="/login" replace />} />)}
      <Route path="*" element={<Navigate to={session ? '/dashboard' : '/login'} replace />} />
    </Routes>
  )
}
