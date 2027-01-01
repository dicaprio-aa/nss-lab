import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { House, LayoutGrid, ChartColumn, ClipboardCheck, User, Search, LogOut, X, ShieldCheck, Bell } from 'lucide-react'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { nav, roleLabel } from '../lib/nav'

export default function Layout() {
  const { profile } = useAuth()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [unread, setUnread] = useState(0)
  const { pathname } = useLocation()
  useEffect(() => { setOpen(false); setQ('') }, [pathname])
  useEffect(() => {
    let live=true
    async function loadUnread(){
      const [announcements,reads,appNotifications]=await Promise.all([
        supabase!.from('announcements').select('id').is('archived_at',null).lte('published_at',new Date().toISOString()),
        supabase!.from('announcement_reads').select('announcement_id'),
        supabase!.from('app_notifications').select('id').eq('is_read',false),
      ])
      if(!live)return
      if(!announcements.error&&!reads.error){
        const readIds=new Set((reads.data??[]).map(r=>r.announcement_id))
        setUnread((announcements.data??[]).filter(a=>!readIds.has(a.id)).length+(appNotifications.error?0:(appNotifications.data??[]).length))
      }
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
  const signOut = (
    <button onClick={() => supabase!.auth.signOut()} className="mt-4 flex items-center gap-3 px-4 py-2.5 text-white/70">
      <LogOut size={19} />Sign out
    </button>
  )
  const stats = p.role === 'volunteer'
    ? { path: '/attendance', icon: ClipboardCheck, label: 'Attendance' }
    : { path: '/analytics', icon: ChartColumn, label: 'Analytics' }
  const tab = (active: boolean) => `grid size-14 place-items-center rounded-full ${active ? 'bg-white text-ink' : 'text-white'}`

  return (
    <div className="lg:flex">
      <aside className="sticky top-4 m-4 hidden h-[calc(100vh-2rem)] w-64 shrink-0 flex-col overflow-y-auto rounded-[2rem] bg-ink p-4 lg:flex">
        <div className="flex items-center gap-3 px-2 py-3 text-2xl font-bold text-white"><img src="/nss-logo.png" alt="National Service Scheme logo" className="size-12" />NSS LAB</div>
      {menu(items)}{p.role === 'admin' && <NavLink to="/admin/users" className="mt-2 flex items-center gap-3 rounded-full px-4 py-2.5 text-white/70"><ShieldCheck size={19} />User management</NavLink>}{signOut}
      </aside>

      <div className="mx-auto min-w-0 max-w-6xl flex-1 px-4 pb-32 lg:px-8 lg:pb-8">
        <header className="flex items-center justify-between py-5">
          <Link to="/profile" className="grid size-11 place-items-center rounded-full bg-lavender text-lg font-bold" aria-label="My profile">
            {name[0].toUpperCase()}
          </Link>
          <div className="flex items-center gap-3 text-center">
            <img src="/nss-logo.png" alt="National Service Scheme logo" className="size-10 lg:hidden" />
            <div>
            <div className="text-lg font-bold leading-tight">Hello, {name.split(/[ @]/)[0]}</div>
            <div className="text-sm text-muted">{roleLabel[p.role]} · Today {today}</div>
            </div>
          </div>
          <div className="flex gap-2">
            <Link to="/notifications" aria-label={`${unread} unread notifications`} className="relative grid size-11 place-items-center rounded-full border border-line/60 bg-white">
              <Bell size={20} strokeWidth={1.8} />
              {unread > 0 && <span className="absolute -right-1 -top-1 grid min-h-5 min-w-5 place-items-center rounded-full bg-rose px-1 text-xs font-bold">{unread > 99 ? '99+' : unread}</span>}
            </Link>
            <button onClick={() => setOpen(true)} aria-label="Search modules" className="grid size-11 place-items-center rounded-full border border-line/60 bg-white">
              <Search size={20} strokeWidth={1.8} />
            </button>
          </div>
        </header>
        <main><Outlet /></main>
      </div>

      <nav className="fixed inset-x-4 bottom-4 z-10 mx-auto flex max-w-sm justify-between rounded-full bg-ink p-1.5 lg:hidden">
        <NavLink to="/" end aria-label="Home" className={({ isActive }) => tab(isActive && !open)}><House size={22} strokeWidth={1.8} /></NavLink>
        <button onClick={() => setOpen(true)} aria-label="All modules" className={tab(open)}><LayoutGrid size={22} strokeWidth={1.8} /></button>
        <NavLink to={stats.path} aria-label={stats.label} className={({ isActive }) => tab(isActive && !open)}><stats.icon size={22} strokeWidth={1.8} /></NavLink>
        <NavLink to="/profile" aria-label="Profile" className={({ isActive }) => tab(isActive && !open)}><User size={22} strokeWidth={1.8} /></NavLink>
      </nav>

      {open && (
        <div className="fixed inset-0 z-20 overflow-y-auto bg-ink p-5">
          <div className="mx-auto max-w-sm">
            <div className="mb-4 flex gap-3">
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search modules" className="input" />
              <button onClick={() => setOpen(false)} aria-label="Close" className="text-white"><X /></button>
            </div>
            {menu(items.filter(i => i.label.toLowerCase().includes(q.toLowerCase())))}{p.role === 'admin' && 'user management'.includes(q.toLowerCase()) && <NavLink to="/admin/users" className="mt-2 flex items-center gap-3 rounded-full px-4 py-2.5 text-white/70"><ShieldCheck size={19} />User management</NavLink>}{signOut}
          </div>
        </div>
      )}
    </div>
  )
}
