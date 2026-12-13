import { ArrowUpRight, LogOut, RotateCw } from 'lucide-react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Link, Navigate, Route, Routes, useLocation } from 'react-router'
import { AccountForm } from './AccountForm'
import { Customer } from './customer/Customer'
import { createSession, type Session } from './api/session'
import { useServiceHealth } from './api/useServiceHealth'

const pages: Record<string, string> = {
  '/events': 'Explore events', '/bookings': 'My bookings', '/waitlist': 'My waitlist',
  '/admin/events': 'Manage events', '/admin/events/new': 'Create event',
  '/admin/check-in': 'Check-in', '/admin/analytics': 'Analytics',
}

function destination(from: unknown) {
  return typeof from === 'string' && Object.hasOwn(pages, from.split(/[?#]/)[0]) ? from : '/events'
}

function PrivatePage({ auth, path }: { auth: Session, path: string }) {
  const user = auth.snapshot()
  const { pathname, search, hash } = useLocation()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!user) return <Navigate to="/login" replace state={{ from: pathname + search + hash }} />
  const denied = path.startsWith('/admin/') && user.role !== 'admin'
  const title = denied ? 'Admin access required' : pages[path]
  async function signOut() {
    setBusy(true)
    setFailed(false)
    try { await auth.logout() }
    catch { setFailed(true) }
    finally { setBusy(false) }
  }
  return <>
    <title>{title + ' · eventmaxx'}</title>
    <h1>{title}</h1>
    <p className="intro">{denied ? 'This page is for administrators only.' : 'You’re signed in as'}</p>
    <p className="mt-1 text-center font-bold wrap-anywhere">{user.email}</p>
    {path !== '/events' && <Link className="block text-center mt-4" to="/events">Back to events</Link>}
    {failed && <p className="notice" role="alert">Couldn’t sign out. Please try again.</p>}
    <button className="primary" type="button" disabled={busy} onClick={signOut}>
      {busy ? 'Signing out…' : 'Sign out'} <LogOut size={21} />
    </button>
  </>
}

function Connection({ service }: { service: ReturnType<typeof useServiceHealth> }) {
  const { health, retry, verifiedAt } = service
  const checking = health === 'checking'
  const labels = { checking: 'Checking API', connected: 'API connected', unavailable: 'API unavailable' }
  const label = checking ? 'Checking' : health === 'connected' ? 'Check connection' : 'Retry connection'
  return <div className="service">
    <span role="status" data-health={health}>{labels[health]}</span>
    <button aria-label={label} title={label} type="button" onClick={retry} disabled={checking}>
      <RotateCw size={16} className={checking ? 'motion-safe:animate-spin' : ''} />
    </button>
    {health === 'connected' && verifiedAt &&
      <small aria-live="polite" key={verifiedAt.getTime()}>Connection verified at {verifiedAt.toLocaleTimeString()}</small>}
  </div>
}

export function App() {
  const service = useServiceHealth()
  const [auth] = useState(createSession)
  const user = useSyncExternalStore(auth.subscribe, auth.snapshot)
  const { state, pathname } = useLocation()
  useEffect(() => auth.connect(), [auth])
  const home = user ? '/events' : '/login'
  const path = pathname.toLowerCase().replace(/\/$/, '')
  const management = user?.role === 'admin' && path.startsWith('/admin/') && Object.hasOwn(pages, path)
  if (user && (path === '/events' || path === '/bookings' || path === '/waitlist' || management)) {
    return <Customer key={user.id} auth={auth} path={path} />
  }
  return <div className="layout">
    <header>
      <Link to="/" className="brand" aria-label="eventmaxx home">
        <img src="/mark.svg" width="45" height="36" alt="" />
        <span>event<span className="text-brand">maxx</span></span>
      </Link>
      <Connection service={service} />
    </header>
    <main>
      <section className="ticket">
        <div className="ticket-icon" aria-hidden="true"><img src="/mark.svg" width="54" height="44" alt="" /></div>
        {user === undefined ? <p className="text-center">Checking session…</p> :
          <Routes>
            <Route path="/" element={<Navigate to={home} replace />} />
            {['/login', '/register'].map(path => <Route key={path} path={path} element={user
              ? <Navigate to={destination(state?.from)} replace />
              : <AccountForm key={path} signup={path === '/register'} auth={auth} />} />)}
            {Object.keys(pages).map(path => <Route key={path} path={path}
              element={<PrivatePage auth={auth} path={path} />} />)}
            <Route path="*" element={<>
              <title>Page not found · eventmaxx</title>
              <h1>Page not found</h1>
              <Link className="primary" to="/">Back to home</Link>
            </>} />
          </Routes>}
      </section>
    </main>
    <footer>
      <span>© 2026 eventmaxx</span>
      <span className="hearts" aria-hidden="true"><i /><i /><i /></span>
      {service.health !== 'unavailable' && <a href="/api-docs" target="_blank" rel="noreferrer">
        API docs <ArrowUpRight size={16} />
      </a>}
    </footer>
  </div>
}
