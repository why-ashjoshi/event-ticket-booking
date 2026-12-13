import { useState } from 'react'
import { NavLink, Link } from 'react-router'
import { LogOut, Compass, Ticket, UserRound, Settings2, ListOrdered } from 'lucide-react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Session } from '../api/session'
import { Explore } from './Explore'
import { History } from './History'
import { Waitlist } from './Waitlist'
import './customer.css'
import { Admin } from '../admin/Admin'
import { Analytics } from '../admin/Analytics'
import { CheckIn } from '../admin/CheckIn'
import './advanced.css'

export function Customer({ auth, path }: { auth: Session, path: string }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0, gcTime: 0, networkMode: 'always' },
      mutations: { retry: false, networkMode: 'always' },
    },
  }))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const user = auth.snapshot()!
  const admin = user.role === 'admin' && path.startsWith('/admin/')
  async function signOut() {
    setBusy(true)
    setFailed(false)
    try { await auth.logout() }
    catch { setFailed(true) }
    finally { setBusy(false) }
  }
  return <QueryClientProvider client={client}>
    <div className="layout customer">
      <header>
        <Link to="/events" className="brand" aria-label="eventmaxx home">
          <img src="/mark.svg" width="45" height="36" alt="" />
          <span>event<span className="text-brand">maxx</span></span>
        </Link>
        <nav aria-label="Main">
          <NavLink to="/events"><Compass size={18} /> Explore</NavLink>
          <NavLink to="/bookings"><Ticket size={18} /> My bookings</NavLink>
          <NavLink to="/waitlist"><ListOrdered size={18} /> Waitlist</NavLink>
          {user.role === 'admin' && <NavLink className={admin ? 'active' : ''} to="/admin/events"><Settings2 size={18} /> Admin</NavLink>}
        </nav>
        <div className="identity"><UserRound size={18} /><span title={user.email}>{user.email}</span></div>
        <button type="button" aria-label="Sign out" onClick={signOut} disabled={busy}><LogOut size={18} /> Sign out</button>
      </header>
      <main>
        <div className="catalogue">
          {failed && <p role="alert">Couldn’t sign out. Please try again.</p>}
          {admin ? <>
            <nav className="admin-tabs" aria-label="Organizer">
              <NavLink to="/admin/events">Events</NavLink>
              <NavLink to="/admin/check-in">Check-in</NavLink>
              <NavLink to="/admin/analytics">Analytics</NavLink>
            </nav>
            {path === '/admin/analytics' ? <Analytics auth={auth} /> :
              path === '/admin/check-in' ? <CheckIn auth={auth} /> :
              <Admin auth={auth} creating={path === '/admin/events/new'} />}
          </> :
            path === '/bookings' ? <History auth={auth} /> :
            path === '/waitlist' ? <Waitlist auth={auth} /> : <Explore auth={auth} />}
        </div>
      </main>
      <footer><span>© 2026 eventmaxx</span><span className="hearts" aria-hidden><i /><i /><i /></span>
        <a href="#root">Back to top ↑</a>
      </footer>
    </div>
  </QueryClientProvider>
}
