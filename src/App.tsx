import { Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import { useState } from 'react'
import { AuthProvider, useAuth } from './lib/auth'
import { confirmLocalSignOut } from './lib/logout'
import { supabase } from './lib/supabase'
import { nav } from './lib/nav'
import Layout from './components/Layout'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import ProfilePage from './pages/Profile'
import Volunteers from './pages/Volunteers'
import Units from './pages/Units'
import Directory from './pages/Directory'
import Reports from './pages/Reports'
import ChangePassword from './pages/ChangePassword'
import AdminUsers from './pages/AdminUsers'
import Events from './pages/Events'
import Attendance from './pages/Attendance'
import Camps from './pages/Camps'
import Notifications from './pages/Notifications'
import RudhirSena from './pages/RudhirSena'
import VolunteerActivity from './pages/VolunteerActivity'
import AccountSettings from './pages/AccountSettings'
import Tasks from './pages/Tasks'
import Analytics from './pages/Analytics'
import About from './pages/About'

const built: Record<string, React.ReactNode> = { '/volunteers': <Volunteers />, '/units': <Units />, '/directory': <Directory />, '/reports': <Reports />, '/events': <Events />, '/attendance': <Attendance />, '/camps': <Camps />, '/notifications': <Notifications />, '/rudhir-sena': <RudhirSena />, '/my-activity': <VolunteerActivity />, '/account-settings': <AccountSettings />, '/tasks': <Tasks />, '/analytics': <Analytics />, '/about': <About /> }

const Notice = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="mx-auto mt-24 max-w-md p-4"><div className="card"><div className="flex items-center gap-3"><img src="/nss-logo.png" alt="National Service Scheme logo" className="size-12" /><h1 className="text-2xl font-bold">{title}</h1></div><div className="mt-2">{children}</div></div></div>
)

function Guarded() {
  const { loading, session, profile, error } = useAuth()
  const navigate = useNavigate()
  const [logoutError, setLogoutError] = useState('')
  async function signOut() {
    setLogoutError('')
    const result = await confirmLocalSignOut()
    if (result.status === 'error') setLogoutError(`Could not log out: ${result.message}`)
    else if (result.status === 'signed-out') navigate('/login', { replace: true })
  }
  if (loading) return <Notice title="NSS LAB">Loading…</Notice>
  if (!session) return <Routes><Route path="/login" element={<Login />} /><Route path="*" element={<Navigate to="/login" replace />} /></Routes>
  if (!profile?.is_active) return (
    <Notice title={error ? 'Could not load your account' : 'Account not active'}>
      <p>{error || 'Ask your NSS admin to activate this account.'}</p>
      {logoutError && <p role="alert" className="mt-3 font-semibold text-red-600">{logoutError}</p>}
      <button className="btn mt-4" onClick={() => void signOut()}>Log out</button>
    </Notice>
  )
  if (profile.must_change_password) return <ChangePassword />
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="admin/users" element={profile.role === 'admin' ? <AdminUsers /> : <Navigate to="/" replace />} />
        {nav.filter(n => n.path !== '/' && n.roles.includes(profile.role)).map(n => (
          <Route key={n.path} path={n.path} element={built[n.path] ??
            <div className="card"><h1 className="text-2xl font-bold">{n.label}</h1><p className="mt-2 text-muted">Not built yet. Planned for Phase {n.phase}.</p></div>} />
        ))}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  if (!supabase) return <Notice title="Connect Supabase">Copy <code>.env.example</code> to <code>.env.local</code>, add your project URL and anon key, then restart the dev server. See the README.</Notice>
  return <AuthProvider><Guarded /></AuthProvider>
}
