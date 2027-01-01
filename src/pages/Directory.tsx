import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useLoad, must } from '../lib/useLoad'
import Field from '../components/Field'

type Staff = { id: string; unit_id: string; unit_number: string; position: string; full_name: string; email: string; phone: string | null; department: string | null }
const label: Record<string, string> = { po: 'Programme Officer', apo: 'Assistant Programme Officer', vs: 'Volunteer Secretary' }

export default function Directory() {
  const { profile } = useAuth()
  const { data, error, reload } = useLoad(async () => {
    const [staff, units] = await Promise.all([supabase!.rpc('staff_directory'), supabase!.from('units').select('*').order('unit_number')])
    return { staff: must(staff) as Staff[], units: must(units) }
  })
  const [editing, setEditing] = useState<Staff | 'new'>()
  const [msg, setMsg] = useState('')
  if (error) return <div className="card">Could not load the directory: {error}</div>
  if (!data) return <div className="card">Loading…</div>
  const canEdit = profile!.role === 'admin' || data.staff.some(s => s.position === 'po' && s.email === profile!.email)
  const current = editing === 'new' ? undefined : editing

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const { error } = await supabase!.rpc('appoint_staff', { p_email: current?.email ?? f.get('email'), p_unit: current?.unit_id ?? f.get('unit'),
      p_position: current?.position ?? f.get('position'), p_name: f.get('name'), p_phone: f.get('phone'), p_department: f.get('department') })
    setMsg(error ? `Not saved: ${error.message}` : 'Directory updated')
    if (!error) { setEditing(undefined); void reload() }
  }
  async function remove(s: Staff) {
    if (!confirm(`Remove ${s.full_name} as ${label[s.position]} of Unit ${s.unit_number}?`)) return
    const { error } = await supabase!.rpc('remove_staff', { p_id: s.id })
    setMsg(error ? `Not removed: ${error.message}` : 'Post removed')
    if (!error) void reload()
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3"><h1 className="text-2xl font-bold">PO / APO / VS Directory</h1>
        {canEdit && <button className="btn" onClick={() => setEditing('new')}>Appoint</button>}</div>
      {msg && <p role="status" className="font-semibold">{msg}</p>}
      {editing && (
        <form key={current?.id ?? 'new'} onSubmit={save} className="card grid gap-3 sm:grid-cols-2">
          {!current && <>
            <Field label="Email of their login account" name="email" type="email" required />
            <label className="font-semibold">Post<select name="position" className="input mt-1 font-normal">{Object.entries(label).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label className="font-semibold">Unit<select name="unit" required className="input mt-1 font-normal">{data.units.map(u => <option key={u.id} value={u.id}>Unit {u.unit_number}</option>)}</select></label>
          </>}
          <Field label="Name" name="name" required defaultValue={current?.full_name} />
          <Field label="Department" name="department" defaultValue={current?.department ?? ''} />
          <Field label="Phone" name="phone" pattern="[0-9+ \-]{7,15}" defaultValue={current?.phone ?? ''} />
          <div className="flex gap-3 sm:col-span-2"><button className="btn">Save</button><button type="button" onClick={() => setEditing(undefined)}>Cancel</button></div>
        </form>
      )}
      {data.staff.length === 0 && <div className="card text-muted">No one has been appointed yet.</div>}
      <div className="grid gap-2 md:grid-cols-2">
        {data.staff.map(s => (
          <article key={s.id} className={`tile ${s.position === 'po' ? 'bg-sun' : s.position === 'apo' ? 'bg-sky' : 'bg-rose'}`}>
            <span className="chip">{label[s.position]} · Unit {s.unit_number}</span>
            <h2 className="mt-3 text-xl font-bold">{s.full_name}</h2>
            <p>{s.department}</p><p>{s.phone && <a href={`tel:${s.phone}`}>{s.phone}</a>}</p><p className="break-all">{s.email}</p>
            {canEdit && <div className="mt-3 flex gap-4 font-semibold"><button onClick={() => setEditing(s)}>Edit</button><button onClick={() => remove(s)}>Remove</button></div>}
          </article>
        ))}
      </div>
    </div>
  )
}
