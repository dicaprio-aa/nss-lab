import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { getFunctionError } from '../lib/functionError'
import { confirmLocalSignOut } from '../lib/logout'
import { supabase } from '../lib/supabase'

const strongPassword = (value: string) =>
  value.length >= 12 && /[A-Z]/.test(value) && /[a-z]/.test(value) && /[0-9]/.test(value) && /[^A-Za-z0-9]/.test(value)

export default function AccountSettings() {
  const { profile, reload } = useAuth()
  const navigate = useNavigate()
  const [username, setUsername] = useState(profile?.username ?? '')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  async function saveUsername(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    const result = await supabase!.functions.invoke('account-settings', {
      body: { action: 'update-username', username },
    })
    if (result.error || result.data?.error) {
      setMessage(await getFunctionError(result.error, result.data))
    } else {
      setUsername(result.data.username)
      await reload()
      setMessage('Username updated.')
    }
    setBusy(false)
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const current = String(data.get('current') ?? '')
    const next = String(data.get('next') ?? '')
    const confirm = String(data.get('confirm') ?? '')
    if (!strongPassword(next)) {
      setMessage('Use at least 12 characters with uppercase, lowercase, a number and a symbol.')
      return
    }
    if (next !== confirm) {
      setMessage('The new passwords do not match.')
      return
    }
    if (current === next) {
      setMessage('Choose a password different from your current password.')
      return
    }
    setBusy(true)
    setMessage('')
    const result = await supabase!.functions.invoke('complete-password', {
      body: { current_password: current, new_password: next, confirm_password: confirm },
    })
    if (result.error || result.data?.error) {
      setMessage(await getFunctionError(result.error, result.data))
    } else {
      form.reset()
      await reload()
      setMessage('Password updated.')
    }
    setBusy(false)
  }

  async function signOut() {
    setBusy(true)
    const result = await confirmLocalSignOut()
    if (result.status === 'error') setMessage(`Could not log out: ${result.message}`)
    else if (result.status === 'signed-out') navigate('/login', { replace: true })
    setBusy(false)
  }

  return <div className="flex flex-col gap-4">
    <section className="card max-w-lg">
      <h1 className="text-2xl font-bold">Account settings</h1>
      <p className="mt-1 text-muted">Manage your volunteer login credentials.</p>
      <form onSubmit={saveUsername} className="mt-4 flex flex-col gap-3">
        <label className="font-semibold">Username
          <input value={username} onChange={event => setUsername(event.target.value)} required minLength={3} maxLength={40} pattern="[A-Za-z0-9._-]+" autoComplete="username" className="input mt-1 font-normal" />
          <span className="mt-1 block text-xs font-normal text-muted">3–40 letters, numbers, dots, underscores or hyphens. Usernames must be unique.</span>
        </label>
        <button className="btn" disabled={busy}>Update username</button>
      </form>
    </section>
    <form onSubmit={changePassword} className="card flex max-w-lg flex-col gap-3">
      <h2 className="text-xl font-bold">Change password</h2>
      <label className="font-semibold">Current password<input name="current" type="password" required autoComplete="current-password" className="input mt-1 font-normal" /></label>
      <label className="font-semibold">New password<input name="next" type="password" required minLength={12} autoComplete="new-password" className="input mt-1 font-normal" />
        <span className="mt-1 block text-xs font-normal text-muted">At least 12 characters, including uppercase, lowercase, a number and a symbol.</span>
      </label>
      <label className="font-semibold">Confirm new password<input name="confirm" type="password" required minLength={12} autoComplete="new-password" className="input mt-1 font-normal" /></label>
      <button className="btn" disabled={busy}>Update password</button>
    </form>
    {message && <p role="status" className="max-w-lg font-semibold">{message}</p>}
    <button type="button" className="btn w-fit" disabled={busy} onClick={signOut}>Log out securely</button>
  </div>
}
