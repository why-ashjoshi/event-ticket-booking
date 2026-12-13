import { ArrowLeft, ArrowUpRight, RefreshCw } from 'lucide-react'
import { Link, Navigate, Route, Routes, useLocation } from 'react-router'
import { useServiceHealth } from './api/useServiceHealth'
import artwork from './assets/passes.svg'

const protectedPaths = [
  '/events', '/bookings', '/waitlist', '/admin/events', '/admin/events/new',
  '/admin/check-in', '/admin/analytics',
]

function GuestRedirect() {
  const { pathname, search, hash } = useLocation()
  return <Navigate to="/login" replace state={{ from: pathname + search + hash }} />
}

const statusLabels = {
  checking: 'Checking API',
  connected: 'API connected',
  unavailable: 'API unavailable',
}

function SignInPreview({ health, retry, verifiedAt }: ReturnType<typeof useServiceHealth>) {
  const checking = health === 'checking'
  const offline = health === 'unavailable'
  return (
    <>
      <title>Sign in · Frontrow</title>
      <p className="eyebrow">Event ticketing</p>
      <h1>The stage<br /><span className="text-brand">is set.</span></h1>
      <p className="description">
        Sign in and registration are coming soon.{' '}
        {offline
          ? 'We couldn’t reach the booking service. Start the backend and try again.'
          : 'You can check the booking service or explore the API.'}
      </p>
      <div className="actions">
        <button className="primary" type="button" onClick={retry} disabled={checking}>
          <RefreshCw aria-hidden="true" size={18} className={checking ? 'motion-safe:animate-spin' : ''} />
          {checking ? 'Checking…' : offline ? 'Retry connection' : 'Check connection'}
        </button>
        {!offline && (
          <a className="secondary" href="/api-docs" target="_blank" rel="noreferrer">
            API docs <ArrowUpRight aria-hidden="true" size={19} />
          </a>
        )}
      </div>
      <p aria-live="polite" className="mt-3 min-h-5 text-sm text-muted">
        {health === 'connected' && verifiedAt && `Connection verified at ${verifiedAt.toLocaleTimeString()}`}
      </p>
    </>
  )
}

function NotFound() {
  return (
    <>
      <title>Page not found · Frontrow</title>
      <p className="eyebrow">Error 404</p>
      <h1>Page not <span className="text-brand">found.</span></h1>
      <p className="description">This link doesn’t lead to a page on Frontrow.</p>
      <div className="actions">
        <Link className="primary" to="/"><ArrowLeft aria-hidden="true" size={18} /> Back to home</Link>
      </div>
    </>
  )
}

export function App() {
  const service = useServiceHealth()
  return (
    <div className="mx-auto flex min-h-svh max-w-[1440px] flex-col px-[6%]">
      <header className="flex items-center justify-between gap-4 border-b border-line py-5 sm:py-7">
        <Link to="/" aria-label="Frontrow home" className="flex items-center gap-2 font-display text-2xl font-extrabold tracking-tight sm:text-3xl">
          <img src="/mark.svg" width="44" height="44" className="size-9 sm:size-11" alt="" />
          Frontrow
        </Link>
        <div role="status" data-health={service.health} className="service-status">
          {statusLabels[service.health]}
        </div>
      </header>
      <main className="hero">
        <div className="intro">
          <Routes>
            <Route path="/" element={<Navigate to="/login" replace />} />
            <Route path="/login" element={<SignInPreview {...service} />} />
            {protectedPaths.map(path => <Route key={path} path={path} element={<GuestRedirect />} />)}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </div>
        <img src={artwork} alt="" width="640" height="630" className="artwork" />
      </main>
    </div>
  )
}
