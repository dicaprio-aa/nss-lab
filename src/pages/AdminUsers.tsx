import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Search, UserPlus, Pencil, KeyRound, ShieldCheck } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { roleLabel } from '../lib/nav'
import type { Role } from '../lib/auth'
import { getFunctionError } from '../lib/functionError'

type Account = { id: string; full_name: string; username: string | null; email: string | null; phone: string | null; role: Role; unit_id: string | null; department: string | null; semester: number | null; designation: string | null; is_active: boolean; must_change_password: boolean; admission_number?: string | null; blood_group?: string | null }
type Unit = { id: string; unit_number: string }
const roles: Role[] = ['po','apo','vs','volunteer']
const staffRoles: Role[] = ['po','apo','vs']
const bloodGroups = ['A+','A-','B+','B-','AB+','AB-','O+','O-']
const staffTargets = [{ unit: '250', role: 'po' as Role, count: 1 }, { unit: '250', role: 'apo' as Role, count: 1 }, { unit: '250', role: 'vs' as Role, count: 2 },
  { unit: '540', role: 'po' as Role, count: 1 }, { unit: '540', role: 'apo' as Role, count: 1 }, { unit: '540', role: 'vs' as Role, count: 2 }]
const strongPassword = (value: string) => value.length >= 12 && /[A-Z]/.test(value) && /[a-z]/.test(value) && /[0-9]/.test(value) && /[^A-Za-z0-9]/.test(value)
const empty = { full_name: '', username: '', email: '', phone: '', role: 'volunteer' as Role, unit_id: '', department: '', semester: '1', designation: '', admission_number: '', blood_group: '' }
export default function AdminUsers() {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [units, setUnits] = useState<Unit[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [unitFilter, setUnitFilter] = useState('')
  const [editing, setEditing] = useState<Account | null>(null)
  const [creating, setCreating] = useState(false)
  const [createKind, setCreateKind] = useState<'staff' | 'volunteer'>('volunteer')
  const [selectedRole, setSelectedRole] = useState<Role>('volunteer')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  async function refresh() {
    setLoading(true)
    const [a, u, volunteers] = await Promise.all([
      supabase!.from('profiles').select('id,full_name,username,email,phone,role,unit_id,department,semester,designation,is_active,must_change_password').order('full_name'),
      supabase!.from('units').select('id,unit_number').order('unit_number'),
      supabase!.from('volunteers').select('profile_id,admission_number,blood_group').not('profile_id','is',null),
    ])
    if (a.error || u.error || volunteers.error) setMessage(`Could not load accounts: ${a.error?.message ?? u.error?.message ?? volunteers.error?.message}`)
    else {
      const volunteersByProfile = new Map((volunteers.data ?? []).map(row => [row.profile_id, row]))
      setAccounts((a.data ?? []).map(profile => ({
        ...profile,
        admission_number: volunteersByProfile.get(profile.id)?.admission_number ?? null,
        blood_group: volunteersByProfile.get(profile.id)?.blood_group ?? null,
      })) as Account[])
      setUnits((u.data ?? []) as Unit[])
    }
    setLoading(false)
  }
  useEffect(() => { void refresh() }, [])
  const visible = useMemo(() => accounts.filter(a => `${a.full_name} ${a.username ?? ''} ${a.email ?? ''} ${a.phone ?? ''} ${a.department ?? ''} ${units.find(unit => unit.id === a.unit_id)?.unit_number ?? ''}`.toLowerCase().includes(query.toLowerCase()) && (!roleFilter || a.role === roleFilter) && (!unitFilter || a.unit_id === unitFilter)), [accounts, units, query, roleFilter, unitFilter])
  const unitName = (id: string | null) => units.find(u => u.id === id)?.unit_number ?? 'Unassigned'
  const targetUnits = units.filter(unit => ['250','540'].includes(unit.unit_number))
  const formUnits = creating ? targetUnits : units
  const initialStaffCount = (unitNumber: string, role: Role) =>
    accounts.filter(account => account.is_active && account.role === role && unitName(account.unit_id) === unitNumber).length
  const formRoles: Role[] = creating ? (createKind === 'staff' ? staffRoles : ['volunteer']) : roles
  const startCreate = (kind: 'staff' | 'volunteer') => {
    setCreating(true)
    setEditing(null)
    setCreateKind(kind)
    setSelectedRole(kind === 'staff' ? 'po' : 'volunteer')
    setMessage('')
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setMessage('')
    const f = new FormData(e.currentTarget)
    const get = (k: string) => String(f.get(k) ?? '').trim()
    const password = String(f.get('password') ?? '')
    const confirmPassword = String(f.get('confirm_password') ?? '')
    const role = get('role') as Role
    if (creating && (!strongPassword(password) || password !== confirmPassword)) {
      setMessage(password !== confirmPassword ? 'Passwords do not match.' : 'Use at least 12 characters with uppercase, lowercase, a number and a symbol.')
      setBusy(false)
      return
    }
    const user: Record<string, unknown> = { ...editing, full_name: get('full_name'), username: get('username'), email: get('email'), phone: get('phone'), role, unit_id: get('unit_id'), department: get('department'), semester: Number(get('semester')), designation: get('designation'), admission_number: get('admission_number'), blood_group: get('blood_group') || null, is_active: get('is_active') === 'true' }
    if (editing?.is_active && !user.is_active && !window.confirm(`Deactivate ${editing.full_name}? They will be blocked at their next sign-in.`)) { setBusy(false); return }
    const action = creating ? 'create' : 'update'
    if (creating) { user.password = password; user.confirm_password = confirmPassword }
    const { data, error } = await supabase!.functions.invoke('admin-users', { body: { action, user } })
    setBusy(false)
    if (error || data?.error) { setMessage(`Not saved: ${await getFunctionError(error, data)}`); return }
    setMessage(creating ? 'Account created. Share the initial credentials securely.' : 'Account updated.')
    setCreating(false); setEditing(null); await refresh()
  }
  async function resetPassword(a: Account) {
    const password = window.prompt(`Enter a temporary password for ${a.full_name}. They must change it at their next sign-in.`)
    if (!password) return
    if (!strongPassword(password)) { setMessage('Use at least 12 characters with uppercase, lowercase, a number and a symbol.'); return }
    const { data, error } = await supabase!.functions.invoke('admin-users', { body: { action: 'reset-password', user: { id: a.id, password } } })
    setMessage(error || data?.error ? `Password was not reset: ${await getFunctionError(error, data)}` : `Password reset for ${a.full_name}. They must change it at next sign-in.`)
    if (!error && !data?.error) await refresh()
  }
  const startEdit = (a: Account) => { setCreating(false); setEditing(a); setSelectedRole(a.role); setMessage('') }
  const closeForm = () => { setCreating(false); setEditing(null) }
  const formDefaults = editing ?? empty
  return <section className="flex flex-col gap-4">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm font-bold uppercase tracking-wider text-muted">Administration</p><h1 className="text-3xl font-bold">User management</h1><p className="mt-1 text-muted">Create accounts, control access and manage assignments.</p></div><div className="flex flex-wrap gap-2"><button className="btn inline-flex items-center gap-2" onClick={() => startCreate('staff')}><UserPlus size={18} />Create staff account</button><button className="btn inline-flex items-center gap-2 bg-lavender text-ink" onClick={() => startCreate('volunteer')}><UserPlus size={18} />Create volunteer account</button></div></div>
    {message && <p role="status" className="rounded-xl bg-lavender p-3 font-semibold">{message}</p>}
    <div className="grid gap-3 md:grid-cols-2">
      {['250','540'].map(unitNumber => <div key={unitNumber} className="card">
        <h2 className="text-lg font-bold">Unit {unitNumber} · initial staff distribution</h2>
        <div className="mt-2 flex flex-wrap gap-2">{staffTargets.filter(target => target.unit === unitNumber).map(target => {
          const count = initialStaffCount(unitNumber, target.role)
          return <span key={target.role} className="chip">{roleLabel[target.role]} {count}/{target.count}</span>
        })}</div>
      </div>)}
    </div>
    {(creating || editing) && <form key={editing?.id ?? (creating ? 'create' : 'closed')} onSubmit={save} className="card grid gap-3 sm:grid-cols-2">
      <h2 className="text-xl font-bold sm:col-span-2">{creating ? createKind === 'staff' ? 'New staff account' : 'New volunteer account' : `Edit ${editing?.full_name}`}</h2>
      {creating && !targetUnits.length && <p role="alert" className="font-semibold text-red-600 sm:col-span-2">NSS Units 250 and 540 must exist before creating accounts.</p>}
      <label className="font-semibold">Full name<input name="full_name" required maxLength={100} defaultValue={formDefaults.full_name} className="input mt-1 font-normal" /></label>
      <label className="font-semibold">Username<input name="username" required pattern="[A-Za-z0-9._-]{3,40}" defaultValue={formDefaults.username ?? ''} className="input mt-1 font-normal" /></label>
      <label className="font-semibold">Email<input name="email" type="email" required defaultValue={formDefaults.email ?? ''} className="input mt-1 font-normal" /></label>
      <label className="font-semibold">Initial password{creating ? <input name="password" type="password" required minLength={12} autoComplete="new-password" className="input mt-1 font-normal" /> : <span className="input mt-1 block text-sm font-normal text-muted">Use Reset password to issue a temporary password</span>}</label>
      {creating && <label className="font-semibold">Confirm initial password<input name="confirm_password" type="password" required minLength={12} autoComplete="new-password" className="input mt-1 font-normal" /></label>}
      <label className="font-semibold">Role<select name="role" required value={selectedRole} onChange={e => setSelectedRole(e.target.value as Role)} className="input mt-1 font-normal">{formRoles.map(r => <option value={r} key={r}>{roleLabel[r]}</option>)}</select></label>
      <label className="font-semibold">NSS unit<select name="unit_id" required defaultValue={formDefaults.unit_id ?? ''} className="input mt-1 font-normal"><option value="" disabled>Select unit</option>{formUnits.map(u => <option value={u.id} key={u.id}>Unit {u.unit_number}</option>)}</select></label>
      <label className="font-semibold">Department<input name="department" required defaultValue={formDefaults.department ?? ''} className="input mt-1 font-normal" /></label>
      <label className="font-semibold">Semester<input name="semester" type="number" min={1} max={10} required defaultValue={formDefaults.semester ?? 1} className="input mt-1 font-normal" /></label>
      <label className="font-semibold">Phone<input name="phone" required pattern="[+0-9(). -]{7,20}" defaultValue={formDefaults.phone ?? ''} className="input mt-1 font-normal" /></label>
      {selectedRole !== 'volunteer' && <label className="font-semibold">Designation<input name="designation" required defaultValue={formDefaults.designation ?? ''} className="input mt-1 font-normal" /></label>}
      {(selectedRole === 'volunteer' || selectedRole === 'vs') && <>
        <label className="font-semibold">Volunteer admission number<input name="admission_number" required defaultValue={formDefaults.admission_number ?? ''} className="input mt-1 font-normal" /></label>
        <label className="font-semibold">Blood group<select name="blood_group" defaultValue={formDefaults.blood_group ?? ''} className="input mt-1 font-normal"><option value="">Not provided</option>{bloodGroups.map(group => <option key={group}>{group}</option>)}</select></label>
      </>}
      {!creating && <label className="flex items-center gap-2 font-semibold sm:col-span-2"><input type="checkbox" name="is_active" value="true" defaultChecked={editing?.is_active} />Active account</label>}
      <div className="flex gap-3 sm:col-span-2"><button className="btn" disabled={busy || (creating && !targetUnits.length)}>{busy ? 'Saving…' : creating ? 'Create account' : 'Save changes'}</button><button type="button" className="rounded-xl px-4" onClick={closeForm}>Cancel</button></div>
      {creating && <p className="text-sm text-muted sm:col-span-2">New accounts require a password change at first sign-in. Passwords are sent to Supabase Auth and are never stored or shown again. Share initial credentials through a secure channel.</p>}
    </form>}
    <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]"><label className="relative"><Search size={18} className="absolute left-3 top-3 text-muted" /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search people, username, email or unit" className="input pl-10" /></label><select aria-label="Filter role" value={roleFilter} onChange={e => setRoleFilter(e.target.value)} className="input"><option value="">All roles</option>{roles.map(r => <option key={r} value={r}>{roleLabel[r]}</option>)}</select><select aria-label="Filter unit" value={unitFilter} onChange={e => setUnitFilter(e.target.value)} className="input"><option value="">All units</option>{units.map(u => <option key={u.id} value={u.id}>Unit {u.unit_number}</option>)}</select></div>
    {loading ? <div className="card">Loading accounts…</div> : <div className="overflow-x-auto rounded-2xl border border-line bg-white"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-lavender/60"><tr>{['Account','Role / unit','Status','Password','Actions'].map(x => <th key={x} className="px-4 py-3 font-bold">{x}</th>)}</tr></thead><tbody>{visible.map(a => <tr key={a.id} className="border-t border-line/70"><td className="px-4 py-3"><div className="font-bold">{a.full_name}</div><div className="text-muted">@{a.username ?? '—'} · {a.email}</div></td><td className="px-4 py-3">{roleLabel[a.role]}<div className="text-muted">Unit {unitName(a.unit_id)}</div></td><td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 font-semibold ${a.is_active ? 'bg-sky' : 'bg-line'}`}>{a.is_active ? 'Active' : 'Inactive'}</span></td><td className="px-4 py-3">{a.must_change_password ? <span className="font-semibold text-amber-700">Change required</span> : <span className="text-muted">Updated</span>}</td><td className="px-4 py-3"><div className="flex gap-2"><button aria-label={`Edit ${a.full_name}`} title={a.role === 'admin' ? 'Admin accounts are managed separately' : 'Edit account'} disabled={a.role === 'admin'} className="grid size-11 place-items-center rounded-lg hover:bg-lavender disabled:opacity-40" onClick={() => startEdit(a)}><Pencil size={17} /></button><button aria-label={`Reset password for ${a.full_name}`} title="Reset password" disabled={a.role === 'admin'} className="grid size-11 place-items-center rounded-lg hover:bg-lavender disabled:opacity-40" onClick={() => void resetPassword(a)}><KeyRound size={17} /></button></div></td></tr>)}</tbody></table>{!visible.length && <p className="p-5 text-muted">No accounts match these filters.</p>}</div>}
    <div className="card flex items-start gap-3 text-sm text-muted"><ShieldCheck size={19} className="shrink-0" /><p>Passwords are never retrievable. Password resets require a change at next sign-in. Roles and unit assignments are server-managed.</p></div>
  </section>
}
