import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'

export default function Login() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setBusy(true); setError('')
    const { data, error } = await supabase!.functions.invoke('account-auth', { body: { action: 'sign-in', identifier: String(f.get('identifier')).trim(), password: String(f.get('password')) } })
    if (error || !data?.access_token || !data?.refresh_token) setError(error?.message ?? data?.error ?? 'Sign in failed. Check your credentials or account status.')
    else {
      const result = await supabase!.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token })
      if (result.error) setError(result.error.message)
    }
    setBusy(false)
  }
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 p-4">
      <div className="tile relative overflow-hidden bg-lavender py-10">
        <img src="/nss-logo.png" alt="National Service Scheme logo" className="mb-4 size-24" />
        <h1 className="text-5xl font-bold leading-none">NSS<br />LAB</h1>
        <p className="mt-3 max-w-52 font-medium">National Service Scheme Management System</p>
        <div className="absolute -right-6 top-6 size-28 rounded-full border-[26px] border-sun" />
        <div className="absolute bottom-4 right-16 size-14 rounded-2xl bg-rose" />
      </div>
      <form onSubmit={submit} className="card flex flex-col gap-3">
        <h2 className="text-2xl font-bold">Welcome back</h2>
        <p className="text-sm text-muted">Sign in with your assigned username or full name.</p>
        <label className="font-semibold">Username or full name<input name="identifier" required autoComplete="username" className="input mt-1 font-normal" /></label>
        <label className="font-semibold">Password<input name="password" type="password" required autoComplete="current-password" className="input mt-1 font-normal" /></label>
        {error && <p role="alert" className="text-sm font-semibold text-red-600">{error}</p>}
        <button className="btn mt-2" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <p className="text-center text-sm text-muted">Accounts are created by your NSS admin.</p>
      </form>
    </div>
  )
}
