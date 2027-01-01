import { useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { roleLabel } from '../lib/nav'

export default function ProfilePage() {
  const { profile, reload } = useAuth()
  const [msg, setMsg] = useState('')
  const [unit, setUnit] = useState('Unassigned')
  const p = profile!
  useEffect(() => { if (p.unit_id) void supabase!.from('units').select('unit_number').eq('id', p.unit_id).single().then(({ data }) => { if (data) setUnit(data.unit_number) }) }, [p.unit_id])
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const email = String(f.get('email')).trim()
    const { error } = await supabase!.from('profiles').update({ full_name: String(f.get('name')).trim(), phone: String(f.get('phone')).trim() || null }).eq('id', p.id)
    if (!error) await reload()
    let emailMessage = ''
    if (!error && email && email.toLowerCase() !== (p.email ?? '').toLowerCase()) {
      const result = await supabase!.auth.updateUser({ email })
      emailMessage = result.error ? ` Email change failed: ${result.error.message}` : ' A verification link was sent to the new email.'
    }
    setMsg(error ? `Not saved: ${error.message}` : `Profile saved.${emailMessage}`)
  }
  async function changePassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    const current = String(data.get('current') ?? ''), next = String(data.get('next') ?? '')
    if (next.length < 12 || !/[A-Za-z]/.test(next) || !/[0-9]/.test(next)) { setMsg('Use at least 12 characters, including a letter and a number.'); return }
    if (next !== String(data.get('confirm') ?? '')) { setMsg('The new passwords do not match.'); return }
    const verified = await supabase!.auth.signInWithPassword({ email: p.email ?? '', password: current })
    if (verified.error) { setMsg('Current password is incorrect.'); return }
    const result = await supabase!.auth.updateUser({ password: next })
    setMsg(result.error ? `Password not changed: ${result.error.message}` : 'Password updated successfully.')
    form.reset()
  }
  return <div className="flex flex-col gap-4">
    <form onSubmit={save} className="card flex max-w-lg flex-col gap-3">
      <h1 className="text-2xl font-bold">My profile</h1>
      <p className="text-muted">{roleLabel[p.role]} · NSS Unit {unit}</p>
      <label className="font-semibold">Full name<input name="name" required maxLength={100} defaultValue={p.full_name} className="input mt-1 font-normal" /></label>
      <label className="font-semibold">Email<input name="email" type="email" defaultValue={p.email ?? ''} className="input mt-1 font-normal" /><span className="mt-1 block text-xs font-normal text-muted">Changing email requires verification through Supabase.</span></label>
      <label className="font-semibold">Phone<input name="phone" pattern="[0-9+ \-]{7,15}" defaultValue={p.phone ?? ''} className="input mt-1 font-normal" /></label>
      <button className="btn">Save changes</button>
      {msg && <p role="status" className="font-semibold">{msg}</p>}
    </form>
    <form onSubmit={changePassword} className="card flex max-w-lg flex-col gap-3">
      <h2 className="text-xl font-bold">Change password</h2>
      <label className="font-semibold">Current password<input name="current" type="password" required autoComplete="current-password" className="input mt-1 font-normal" /></label>
      <label className="font-semibold">New password<input name="next" type="password" minLength={12} required autoComplete="new-password" className="input mt-1 font-normal" /></label>
      <label className="font-semibold">Confirm new password<input name="confirm" type="password" minLength={12} required autoComplete="new-password" className="input mt-1 font-normal" /></label>
      <button className="btn">Update password</button>
    </form>
  </div>
}
