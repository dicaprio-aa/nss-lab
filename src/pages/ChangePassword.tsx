import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { getFunctionError } from '../lib/functionError'
import { confirmLocalSignOut } from '../lib/logout'

export default function ChangePassword() {
  const { reload } = useAuth()
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    const current = String(data.get('current') ?? '')
    const next = String(data.get('next') ?? '')
    const confirm = String(data.get('confirm') ?? '')
    if (next.length < 12 || !/[A-Z]/.test(next) || !/[a-z]/.test(next) || !/[0-9]/.test(next) || !/[^A-Za-z0-9]/.test(next)) return setError('Use at least 12 characters with uppercase, lowercase, a number and a symbol.')
    if (next !== confirm) return setError('The new passwords do not match.')
    if (next === current) return setError('Choose a password different from your current password.')
    setBusy(true); setError('')
    const completed = await supabase!.functions.invoke('complete-password', { body: { current_password: current, new_password: next, confirm_password: confirm } })
    if (completed.error || completed.data?.error) { setError(await getFunctionError(completed.error, completed.data)); setBusy(false); return }
    await reload()
    setBusy(false)
  }
  async function signOut() {
    const result = await confirmLocalSignOut()
    if (result.status === 'error') setError(`Could not log out: ${result.message}`)
    else if (result.status === 'signed-out') navigate('/login', { replace: true })
  }
  return <div className="mx-auto flex min-h-dvh max-w-lg items-center p-4"><form onSubmit={submit} className="card flex w-full flex-col gap-4">
    <div><img src="/nss-logo.png" alt="National Service Scheme logo" className="mb-4 size-20" /><p className="text-sm font-bold uppercase tracking-wider text-muted">Account security</p><h1 className="mt-1 text-3xl font-bold">Change your password</h1><p className="mt-2 text-muted">Set a new password to continue to NSS LAB.</p></div>
    <label className="font-semibold">Current password<input name="current" type="password" required autoComplete="current-password" className="input mt-1 font-normal" /></label>
    <label className="font-semibold">New password<input name="next" type="password" required minLength={12} autoComplete="new-password" className="input mt-1 font-normal" /><span className="mt-1 block text-xs font-normal text-muted">At least 12 characters with uppercase, lowercase, a number and a symbol.</span></label>
    <label className="font-semibold">Confirm new password<input name="confirm" type="password" required minLength={12} autoComplete="new-password" className="input mt-1 font-normal" /></label>
    {error && <p role="alert" className="text-sm font-semibold text-red-600">{error}</p>}
    <button className="btn" disabled={busy}>{busy ? 'Updating…' : 'Update password'}</button>
    <button type="button" className="min-h-11 text-sm text-muted" onClick={() => void signOut()}>Log out</button>
  </form></div>
}
