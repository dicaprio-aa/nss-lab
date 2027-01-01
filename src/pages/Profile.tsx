import { useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { roleLabel } from '../lib/nav'
import { getFunctionError } from '../lib/functionError'
import { normalizePhone } from '../lib/phone'

const bloodGroups = ['A+','A-','B+','B-','AB+','AB-','O+','O-']

export default function ProfilePage() {
  const { profile, reload } = useAuth()
  const p = profile!
  const [msg, setMsg] = useState('')
  const [unit, setUnit] = useState(p.role === 'admin' ? 'All units' : 'Unassigned')
  const [bloodGroup, setBloodGroup] = useState('')
  const [loadingBloodGroup, setLoadingBloodGroup] = useState(p.role === 'volunteer' || p.role === 'vs')
  useEffect(() => { if (p.unit_id) void supabase!.from('units').select('unit_number').eq('id', p.unit_id).single().then(({ data }) => { if (data) setUnit(data.unit_number) }) }, [p.unit_id])
  useEffect(() => {
    if (p.role !== 'volunteer' && p.role !== 'vs') return
    let live = true
    void supabase!.from('volunteers').select('blood_group').eq('profile_id', p.id).maybeSingle().then(({ data, error }) => {
      if (!live) return
      if (error) setMsg(`Blood group did not load: ${error.message}`)
      else setBloodGroup(data?.blood_group ?? '')
      setLoadingBloodGroup(false)
    })
    return () => { live = false }
  }, [p.id, p.role])
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (loadingBloodGroup) { setMsg('Wait for your blood group to finish loading before saving.'); return }
    const f = new FormData(e.currentTarget)
    const email = String(f.get('email')).trim()
    const phoneInput = String(f.get('phone') ?? '').trim()
    const phone = phoneInput ? normalizePhone(phoneInput) : null
    if (phoneInput && !phone) {
      setMsg('Enter a 10-digit Indian mobile number, its 0/91/+91 form, or an explicit international number.')
      return
    }
    const updates: { full_name: string; phone: string | null; department?: string; designation?: string | null } = {
      full_name: String(f.get('name')).trim(),
      phone,
    }
    if (p.role === 'admin') {
      updates.department = String(f.get('department') ?? '').trim()
      updates.designation = String(f.get('designation') ?? '').trim() || null
    }
    const { error } = await supabase!.from('profiles').update(updates).eq('id', p.id)
    let bloodGroupMessage = ''
    if (!error && (p.role === 'volunteer' || p.role === 'vs')) {
      const result = await supabase!.rpc('set_my_blood_group', { group_value: String(f.get('blood_group') ?? '') || null })
      if (result.error) bloodGroupMessage = ` Blood group was not saved: ${result.error.message}`
      else setBloodGroup(String(f.get('blood_group') ?? ''))
    }
    if (!error) await reload()
    let emailMessage = ''
    if (!error && email && email.toLowerCase() !== (p.email ?? '').toLowerCase()) {
      const result = await supabase!.auth.updateUser({ email })
      emailMessage = result.error ? ` Email change failed: ${result.error.message}` : ' A verification link was sent to the new email.'
    }
    setMsg(error ? `Not saved: ${error.message}` : `Profile saved.${emailMessage}${bloodGroupMessage}`)
  }
  async function changePassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    const current = String(data.get('current') ?? ''), next = String(data.get('next') ?? '')
    if (next.length < 12 || !/[A-Z]/.test(next) || !/[a-z]/.test(next) || !/[0-9]/.test(next) || !/[^A-Za-z0-9]/.test(next)) { setMsg('Use at least 12 characters with uppercase, lowercase, a number and a symbol.'); return }
    if (next !== String(data.get('confirm') ?? '')) { setMsg('The new passwords do not match.'); return }
    const confirm = String(data.get('confirm') ?? '')
    const result = await supabase!.functions.invoke('complete-password', { body: { current_password: current, new_password: next, confirm_password: confirm } })
    if (result.error || result.data?.error) { setMsg(await getFunctionError(result.error, result.data)); return }
    await reload()
    setMsg('Password updated successfully.')
    form.reset()
  }
  return <div className="flex flex-col gap-4">
    <form onSubmit={save} className="card flex max-w-lg flex-col gap-3">
      <h1 className="text-2xl font-bold">My profile</h1>
      <p className="text-muted">{roleLabel[p.role]} · {unit === 'All units' ? unit : `NSS Unit ${unit}`}</p>
      <label className="font-semibold">Role<input value={roleLabel[p.role]} readOnly className="input mt-1 font-normal" /><span className="mt-1 block text-xs font-normal text-muted">Roles are assigned by an authorized NSS administrator and cannot be changed here.</span></label>
      <label className="font-semibold">Unit number<input value={unit} readOnly className="input mt-1 font-normal" /><span className="mt-1 block text-xs font-normal text-muted">Unit assignments are managed by an authorized NSS administrator.</span></label>
      <label className="font-semibold">Full name<input name="name" required maxLength={100} defaultValue={p.full_name} className="input mt-1 font-normal" /></label>
      <label className="font-semibold">Email<input name="email" type="email" required defaultValue={p.email ?? ''} className="input mt-1 font-normal" /><span className="mt-1 block text-xs font-normal text-muted">Changing email requires verification through Supabase.</span></label>
      <label className="font-semibold">Phone<input name="phone" pattern="[+0-9(). -]{7,20}" defaultValue={p.phone ?? ''} className="input mt-1 font-normal" /></label>
      {p.role === 'admin' ? <>
        <label className="font-semibold">Department<input name="department" maxLength={120} defaultValue={p.department ?? ''} className="input mt-1 font-normal" /></label>
        <label className="font-semibold">Designation<input name="designation" maxLength={120} defaultValue={p.designation ?? ''} className="input mt-1 font-normal" /></label>
      </> : <>
        <label className="font-semibold">Department<input value={p.department ?? 'Not set'} readOnly className="input mt-1 font-normal" /></label>
        {p.designation && <label className="font-semibold">Designation<input value={p.designation} readOnly className="input mt-1 font-normal" /></label>}
      </>}
      {(p.role === 'volunteer' || p.role === 'vs') && <label className="font-semibold">Blood group<select name="blood_group" value={bloodGroup} disabled={loadingBloodGroup} onChange={e => setBloodGroup(e.target.value)} className="input mt-1 font-normal">
        <option value="">Not provided</option>{bloodGroups.map(group => <option key={group}>{group}</option>)}</select><span className="mt-1 block text-xs font-normal text-muted">Used to match you with blood requests. Only you and authorized NSS staff can see it.</span></label>}
      <button className="btn">Save changes</button>
      {msg && <p role="status" className="font-semibold">{msg}</p>}
    </form>
    <form onSubmit={changePassword} className="card flex max-w-lg flex-col gap-3">
      <h2 className="text-xl font-bold">Change password</h2>
      <label className="font-semibold">Current password<input name="current" type="password" required autoComplete="current-password" className="input mt-1 font-normal" /></label>
      <label className="font-semibold">New password<input name="next" type="password" minLength={12} required autoComplete="new-password" className="input mt-1 font-normal" /><span className="mt-1 block text-xs font-normal text-muted">At least 12 characters with uppercase, lowercase, a number and a symbol.</span></label>
      <label className="font-semibold">Confirm new password<input name="confirm" type="password" minLength={12} required autoComplete="new-password" className="input mt-1 font-normal" /></label>
      <button className="btn">Update password</button>
    </form>
  </div>
}
