import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { House, LayoutGrid, ChartColumn, ClipboardCheck, Activity, User, Search, LogOut, X, ShieldCheck, Bell } from 'lucide-react'
import { useAuth } from '../lib/auth'
import { confirmLocalSignOut } from '../lib/logout'
import { supabase } from '../lib/supabase'
import { nav, roleLabel } from '../lib/nav'

type AnnouncementSummaryRow = { id: string }
type AnnouncementReadRow = { announcement_id: string }

export default function Layout() {
  const { profile } = useAuth()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [unread, setUnread] = useState(0)
  const [unreadError, setUnreadError] = useState('')
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const [logoutBusy, setLogoutBusy] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const profileMenuRef = useRef<HTMLDivElement>(null)
  const profileButtonRef = useRef<HTMLButtonElement>(null)
  const { pathname } = useLocation()
  const navigate = useNavigate()
  useEffect(() => { setOpen(false); setQ(''); setProfileMenuOpen(false) }, [pathname])
  useEffect(() => {
    if (!profileMenuOpen) return
    function onPointerDown(event: PointerEvent) {
      if (!profileMenuRef.current?.contains(event.target as Node)) setProfileMenuOpen(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setProfileMenuOpen(false)
        profileButtonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [profileMenuOpen])
  useEffect(() => {
    let live=true
    async function loadUnread(){
      const [announcements,reads,appNotifications]=await Promise.all([
        supabase!.from('announcements').select('id').is('archived_at',null).lte('published_at',new Date().toISOString()),
        supabase!.from('announcement_reads').select('announcement_id'),
        supabase!.from('app_notifications').select('id').eq('is_read',false),
      ])
      if(!live)return
      if(announcements.error||reads.error||appNotifications.error){
        setUnreadError('Notification count unavailable. Open notifications to retry.')
        return
      }
      const announcementRows: AnnouncementSummaryRow[] = announcements.data ?? []
      const announcementReadRows: AnnouncementReadRow[] = reads.data ?? []
      const readIds=new Set(announcementReadRows.map(row=>row.announcement_id))
      setUnread(announcementRows.filter(row=>!readIds.has(row.id)).length+(appNotifications.data??[]).length)
      setUnreadError('')
    }
    void loadUnread()
    return()=>{live=false}
  },[profile?.id,pathname])
  const p = profile!
  const items = nav.filter(n => n.roles.includes(p.role))
  const name = p.full_name || p.email || 'User'
  const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

  const menu = (list: typeof items) => (
    <nav className="flex flex-col gap-1">
      {list.map(({ path, label, icon: Icon }) => (
        <NavLink key={path} to={path} end={path === '/'} className={({ isActive }) =>
          `flex items-center gap-3 rounded-full px-4 py-2.5 font-medium ${isActive ? 'bg-white text-ink' : 'text-white/70 hover:text-white'}`}>
          <Icon size={19} strokeWidth={1.8} />{label}
        </NavLink>
      ))}
    </nav>
  )
  async function signOut() {
    if (logoutBusy) return
    setLogoutBusy(true)
    setLogoutError('')
    const result = await confirmLocalSignOut()
    setLogoutBusy(false)
    if (result.status === 'error') setLogoutError(`Could not log out: ${result.message}`)
    else if (result.status === 'signed-out') {
      setOpen(false)
      setProfileMenuOpen(false)
      navigate('/login', { replace: true })
    }
  }
  const signOutButton = (
    <button onClick={() => void signOut()} disabled={logoutBusy} className="mt-4 flex min-h-11 items-center gap-3 rounded-full px-4 py-2.5 text-white/70 disabled:opacity-50">
      <LogOut size={19} />{logoutBusy ? 'Logging out…' : 'Log out'}
    </button>
  )
  const stats = p.role === 'volunteer' || p.role === 'vs'
    ? { path: '/my-activity', icon: Activity, label: 'My activity' }
    : { path: '/analytics', icon: ChartColumn, label: 'Analytics' }
  const tab = (active: boolean) => `grid size-14 place-items-center rounded-full ${active ? 'bg-white text-ink' : 'text-white'}`

  return (
    <div className="lg:flex">
      <aside className="sticky top-4 m-4 hidden h-[calc(100vh-2rem)] w-64 shrink-0 flex-col overflow-y-auto rounded-[2rem] bg-ink p-4 lg:flex">
        <div className="flex items-center gap-3 px-2 py-3 text-2xl font-bold text-white"><img src="/nss-logo.png" alt="National Service Scheme logo" className="size-12" />NSS LAB</div>
      {menu(items)}{p.role === 'admin' && <NavLink to="/admin/users" className="mt-2 flex items-center gap-3 rounded-full px-4 py-2.5 text-white/70"><ShieldCheck size={19} />User management</NavLink>}{signOutButton}
      </aside>

      <div className="mx-auto min-w-0 max-w-6xl flex-1 px-4 pb-32 lg:px-8 lg:pb-8">
        <header className="flex items-center justify-between py-5">
          <div className="relative z-30" ref={profileMenuRef}>
            <button ref={profileButtonRef} type="button" onClick={() => setProfileMenuOpen(value => !value)} aria-label="Open profile and account menu" aria-expanded={profileMenuOpen} aria-controls="profile-menu" className="grid size-11 place-items-center rounded-full bg-lavender text-lg font-bold">
              {name[0].toUpperCase()}
            </button>
            {profileMenuOpen && <div id="profile-menu" role="group" aria-label="Profile and account menu" className="absolute left-0 top-14 w-56 rounded-2xl border border-line bg-white p-2 shadow-xl">
              <p className="truncate px-3 py-2 text-sm font-semibold">{name}</p>
              <Link to="/profile" className="block min-h-11 rounded-xl px-3 py-3 text-sm hover:bg-lavender/40">My profile</Link>
              {(p.role === 'volunteer' || p.role === 'vs') && <Link to="/account-settings" className="block min-h-11 rounded-xl px-3 py-3 text-sm hover:bg-lavender/40">Account settings</Link>}
              <button type="button" onClick={() => void signOut()} disabled={logoutBusy} className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 py-3 text-left text-sm hover:bg-lavender/40 disabled:opacity-50">
                <LogOut size={17} />{logoutBusy ? 'Logging out…' : 'Log out'}
              </button>
              {logoutError && <p role="alert" className="px-3 py-2 text-sm font-semibold text-red-600">{logoutError}</p>}
            </div>}
          </div>
          <div className="flex items-center gap-3 text-center">
            <img src="/nss-logo.png" alt="National Service Scheme logo" className="size-10 lg:hidden" />
            <div>
            <div className="text-lg font-bold leading-tight">Hello, {name.split(/[ @]/)[0]}</div>
            <div className="text-sm text-muted">{roleLabel[p.role]} · Today {today}</div>
            </div>
          </div>
          <div className="flex gap-2">
            <Link to="/notifications" aria-label={unreadError || `${unread} unread notifications`} title={unreadError || undefined} className="relative grid size-11 place-items-center rounded-full border border-line/60 bg-white">
              <Bell size={20} strokeWidth={1.8} />
              {unread > 0 && <span className="absolute -right-1 -top-1 grid min-h-5 min-w-5 place-items-center rounded-full bg-rose px-1 text-xs font-bold">{unread > 99 ? '99+' : unread}</span>}
            </Link>
            {unreadError && <span role="status" className="sr-only">{unreadError}</span>}
            <button onClick={() => setOpen(true)} aria-label="Search modules" className="grid size-11 place-items-center rounded-full border border-line/60 bg-white">
              <Search size={20} strokeWidth={1.8} />
            </button>
          </div>
        </header>
        <main><Outlet /></main>
      </div>

      <nav className="fixed z-10 mx-auto flex max-w-sm justify-between rounded-full bg-ink p-1.5 lg:hidden" style={{ left: 'calc(1rem + env(safe-area-inset-left))', right: 'calc(1rem + env(safe-area-inset-right))', bottom: 'calc(1rem + env(safe-area-inset-bottom))' }}>
        <NavLink to="/" end aria-label="Home" className={({ isActive }) => tab(isActive && !open)}><House size={22} strokeWidth={1.8} /></NavLink>
        <button onClick={() => setOpen(true)} aria-label="All modules" className={tab(open)}><LayoutGrid size={22} strokeWidth={1.8} /></button>
        <NavLink to={stats.path} aria-label={stats.label} className={({ isActive }) => tab(isActive && !open)}><stats.icon size={22} strokeWidth={1.8} /></NavLink>
        <NavLink to="/profile" aria-label="Profile" className={({ isActive }) => tab(isActive && !open)}><User size={22} strokeWidth={1.8} /></NavLink>
      </nav>

      {open && (
        <div className="fixed inset-0 z-20 overflow-y-auto overscroll-contain bg-ink" style={{ paddingTop: 'calc(1.25rem + env(safe-area-inset-top))', paddingRight: 'calc(1.25rem + env(safe-area-inset-right))', paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom))', paddingLeft: 'calc(1.25rem + env(safe-area-inset-left))', WebkitOverflowScrolling: 'touch' }}>
          <div className="mx-auto max-w-sm">
            <div className="mb-4 flex gap-3">
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search modules" className="input" />
              <button onClick={() => setOpen(false)} aria-label="Close" className="grid size-11 shrink-0 place-items-center text-white"><X /></button>
            </div>
            {menu(items.filter(i => i.label.toLowerCase().includes(q.toLowerCase())))}{p.role === 'admin' && 'user management'.includes(q.toLowerCase()) && <NavLink to="/admin/users" className="mt-2 flex items-center gap-3 rounded-full px-4 py-2.5 text-white/70"><ShieldCheck size={19} />User management</NavLink>}{signOutButton}
            {logoutError && <p role="alert" className="mt-3 rounded-xl bg-white p-3 text-sm font-semibold text-red-600">{logoutError}</p>}
          </div>
        </div>
      )}
    </div>
  )
}
