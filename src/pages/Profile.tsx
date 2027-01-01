import { useState, type FormEvent } from 'react'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { roleLabel } from '../lib/nav'

export default function ProfilePage() {
  const { profile, reload } = useAuth()
  const [msg, setMsg] = useState('')
  const p = profile!
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const { error } = await supabase!.from('profiles')
      .update({ full_name: String(f.get('name')).trim(), phone: String(f.get('phone')).trim() || null }).eq('id', p.id)
    if (!error) await reload()
    setMsg(error ? `Not saved: ${error.message}` : 'Profile saved')
  }
  return (
    <form onSubmit={save} className="card flex max-w-lg flex-col gap-3">
      <h1 className="text-2xl font-bold">My profile</h1>
      <p className="text-muted">{p.email} · {roleLabel[p.role]}</p>
      <label className="font-semibold">Full name<input name="name" required maxLength={100} defaultValue={p.full_name} className="input mt-1 font-normal" /></label>
      <label className="font-semibold">Phone<input name="phone" pattern="[0-9+ \-]{7,15}" defaultValue={p.phone ?? ''} className="input mt-1 font-normal" /></label>
      <button className="btn">Save changes</button>
      {msg && <p role="status" className="font-semibold">{msg}</p>}
    </form>
  )
}
