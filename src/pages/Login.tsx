import { useState, type FormEvent } from 'react'
import { ArrowLeft, ShieldCheck, Users } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { getFunctionError } from '../lib/functionError'

export default function Login() {
  const [loginType, setLoginType] = useState<'main' | 'admin' | 'volunteer' | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setBusy(true); setError('')
    const { data, error } = await supabase!.functions.invoke('account-auth', { body: { action: 'sign-in', login_type: loginType, identifier: String(f.get('identifier')).trim(), password: String(f.get('password')) } })
    if (error || !data?.access_token || !data?.refresh_token) setError(await getFunctionError(error, data))
    else {
      const result = await supabase!.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token })
      if (result.error) setError(result.error.message)
    }
    setBusy(false)
  }
  if (!loginType) return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-4">
      <div className="tile relative overflow-hidden bg-lavender py-10">
        <img src="/nss-logo.png" alt="National Service Scheme logo" className="mb-4 size-24" />
        <h1 className="text-5xl font-bold leading-none">NSS<br />LAB</h1>
        <p className="mt-3 max-w-52 font-medium">National Service Scheme Management System</p>
      </div>
      <section className="card">
        <h2 className="text-2xl font-bold">Choose your login section</h2>
        <div className="mt-4 grid gap-3">
          <div className="rounded-xl border border-line p-4">
            <h3 className="font-bold">MAIN</h3>
            <p className="mb-3 mt-1 text-sm text-muted">The existing authorized Admin account.</p>
            <button className="btn flex w-full items-center justify-center gap-2" onClick={() => setLoginType('main')}>
              <ShieldCheck size={19} /> Main Admin Login
            </button>
          </div>
          <div className="rounded-xl border border-line p-4">
            <h3 className="font-bold">ADMIN</h3>
            <p className="mb-3 mt-1 text-sm text-muted">Admin-created PO, APO and VS accounts.</p>
            <button className="btn flex w-full items-center justify-center gap-2 bg-lavender text-ink" onClick={() => setLoginType('admin')}>
              <Users size={19} /> Staff Login
            </button>
          </div>
          <div className="rounded-xl border border-line p-4">
            <h3 className="font-bold">VOLUNTEER</h3>
            <p className="mb-3 mt-1 text-sm text-muted">Individual NSS volunteer accounts.</p>
            <button className="btn flex w-full items-center justify-center gap-2 bg-lavender text-ink" onClick={() => setLoginType('volunteer')}>
              <Users size={19} /> Volunteer Login
            </button>
          </div>
        </div>
        <p className="mt-4 text-center text-sm text-muted">Accounts are created by NSS administrators.</p>
      </section>
    </div>
  )
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-4">
      <div className="tile relative overflow-hidden bg-lavender py-10">
        <button type="button" onClick={() => { setLoginType(null); setError('') }} className="mb-4 flex items-center gap-2 font-semibold">
          <ArrowLeft size={18} /> Choose login
        </button>
        <img src="/nss-logo.png" alt="National Service Scheme logo" className="mb-4 size-24" />
        <h1 className="text-5xl font-bold leading-none">NSS<br />LAB</h1>
        <p className="mt-3 max-w-52 font-medium">National Service Scheme Management System</p>
        <div className="absolute -right-6 top-6 size-28 rounded-full border-[26px] border-sun" />
        <div className="absolute bottom-4 right-16 size-14 rounded-2xl bg-rose" />
      </div>
      <form onSubmit={submit} className="card flex flex-col gap-3">
        <h2 className="text-2xl font-bold">{loginType === 'main' ? 'Main Admin Login' : loginType === 'admin' ? 'Staff Login' : 'Volunteer Login'}</h2>
        <p className="text-sm text-muted">{loginType === 'main' ? 'For the existing authorized Admin account only.' : loginType === 'admin' ? 'For Admin-created PO, APO and VS accounts.' : 'For individual NSS volunteer accounts.'} Sign in with your email, mobile number, username or full name.</p>
        <label className="font-semibold">Email, mobile number, username or full name<input name="identifier" required autoComplete="username" className="input mt-1 font-normal" /></label>
        <label className="font-semibold">Password<input name="password" type="password" required autoComplete="current-password" className="input mt-1 font-normal" /></label>
        {error && <p role="alert" className="text-sm font-semibold text-red-600">{error}</p>}
        <button className="btn mt-2" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  )
}
