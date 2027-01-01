import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useLoad, must } from '../lib/useLoad'
import Field from '../components/Field'

type Vol = { id?: string; unit_id: string; full_name: string; admission_number: string; nss_id: string | null; department: string; semester: number; blood_group: string | null;
  email: string | null; phone: string | null; team: string | null; joined_on: string; status: string; volunteer_designations?: { designation_id: string; level: string }[] }

export default function Volunteers() {
  const { profile } = useAuth()
  const { data, error, reload } = useLoad(async () => {
    const db = supabase!
    const [vols, units, mine, des] = await Promise.all([
      db.from('volunteers').select('*, volunteer_designations(designation_id, level)').order('full_name'),
      db.from('units').select('*').order('unit_number'),
      db.from('staff_assignments').select('unit_id').eq('profile_id', profile!.id),
      db.from('designations').select('*').order('name'),
    ])
    const all = must(units)
    const own = new Set(must(mine).map(m => m.unit_id))
    return { vols: must(vols) as Vol[], units: all, editable: profile!.role === 'admin' ? all : all.filter(u => own.has(u.id)), des: must(des) }
  })
  const [editing, setEditing] = useState<Vol | 'new'>()
  const [msg, setMsg] = useState('')
  const [q, setQ] = useState(''); const [unit, setUnit] = useState(''); const [dept, setDept] = useState(''); const [sem, setSem] = useState('')

  if (error) return <div className="card">Could not load volunteers: {error}</div>
  if (!data) return <div className="card">Loading…</div>
  const current = editing === 'new' ? undefined : editing
  const canDesignate = profile!.role !== 'vs'
  const unitNo = (id: string) => data.units.find(u => u.id === id)?.unit_number
  const shown = data.vols.filter(v => `${v.full_name} ${v.admission_number} ${v.nss_id ?? ''}`.toLowerCase().includes(q.toLowerCase())
    && (!unit || v.unit_id === unit) && (!dept || v.department === dept) && (!sem || String(v.semester) === sem))

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const text = (k: string) => String(f.get(k) ?? '').trim()
    const row = { unit_id: current?.unit_id ?? text('unit_id'), full_name: text('full_name'), admission_number: text('admission_number'), nss_id: text('nss_id') || null,
      department: text('department'), semester: Number(text('semester')), blood_group: text('blood_group') || null, email: text('email') || null, phone: text('phone') || null,
      team: text('team') || null, joined_on: text('joined_on'), status: text('status') }
    const table = supabase!.from('volunteers')
    const res = current ? await table.update(row).eq('id', current.id!).select('id').single() : await table.insert(row).select('id').single()
    if (res.error) return setMsg(`Not saved: ${res.error.message}`)
    if (canDesignate) {
      const picked = f.getAll('des').map(String)
      const had = current?.volunteer_designations?.map(d => d.designation_id) ?? []
      const gone = had.filter(d => !picked.includes(d))
      const added = picked.filter(d => !had.includes(d))
      const db = supabase!.from('volunteer_designations')
      const r1 = gone.length ? await db.delete().eq('volunteer_id', res.data.id).in('designation_id', gone) : null
      const r2 = added.length ? await supabase!.from('volunteer_designations').insert(added.map(d => ({ volunteer_id: res.data.id, designation_id: d }))) : null
      const err = r1?.error ?? r2?.error
      if (err) { setEditing(undefined); void reload(); return setMsg(`Volunteer saved, but designations were not: ${err.message}`) }
    }
    setMsg('Volunteer saved'); setEditing(undefined); void reload()
  }

  const select = (label: string, value: string, set: (v: string) => void, opts: [string, string][]) => (
    <select aria-label={label} value={value} onChange={e => set(e.target.value)} className="input">
      <option value="">{label}</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  )

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between"><h1 className="text-2xl font-bold">Volunteers</h1>
        <button className="btn" onClick={() => { setEditing('new'); setMsg('') }} disabled={!data.editable.length}>Add volunteer</button></div>
      {!data.editable.length && <p className="text-muted">You are not assigned to a unit yet, so you cannot add volunteers.</p>}
      {msg && <p role="status" className="font-semibold">{msg}</p>}
      {editing && (
        <form key={current?.id ?? 'new'} onSubmit={save} className="card grid gap-3 sm:grid-cols-2">
          <Field label="Full name" name="full_name" required defaultValue={current?.full_name} />
          <label className="font-semibold">NSS unit<select name="unit_id" required disabled={!!current} defaultValue={current?.unit_id ?? data.editable[0]?.id} className="input mt-1 font-normal">
            {(current ? data.units : data.editable).map(u => <option key={u.id} value={u.id}>Unit {u.unit_number}</option>)}</select></label>
          <Field label="Admission number" name="admission_number" required defaultValue={current?.admission_number} />
          <Field label="NSS ID" name="nss_id" defaultValue={current?.nss_id ?? ''} />
          <Field label="Department" name="department" required defaultValue={current?.department} />
          <Field label="Semester" name="semester" type="number" min={1} max={10} required defaultValue={current?.semester} />
          <label className="font-semibold">Blood group<select name="blood_group" defaultValue={current?.blood_group ?? ''} className="input mt-1 font-normal">
            <option value="">Not provided</option>{['A+','A-','B+','B-','AB+','AB-','O+','O-'].map(group => <option key={group}>{group}</option>)}</select></label>
          <Field label="Email (used for their login)" name="email" type="email" defaultValue={current?.email ?? ''} />
          <Field label="Phone" name="phone" pattern="[0-9+ \-]{7,15}" defaultValue={current?.phone ?? ''} />
          <Field label="Team" name="team" defaultValue={current?.team ?? ''} />
          <Field label="Joining date" name="joined_on" type="date" required defaultValue={current?.joined_on ?? new Date().toLocaleDateString('en-CA')} />
          <label className="font-semibold">Status<select name="status" defaultValue={current?.status ?? 'active'} className="input mt-1 font-normal"><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
          {canDesignate && <fieldset className="sm:col-span-2"><legend className="font-semibold">Head of</legend><div className="mt-1 flex flex-wrap gap-x-4 gap-y-2">
            {data.des.map(d => <label key={d.id} className="flex gap-2"><input type="checkbox" name="des" value={d.id} defaultChecked={current?.volunteer_designations?.some(x => x.designation_id === d.id)} />{d.name.replace(/ Head$/, '')}</label>)}</div></fieldset>}
          <div className="flex gap-3 sm:col-span-2"><button className="btn">Save</button><button type="button" onClick={() => setEditing(undefined)}>Cancel</button></div>
        </form>
      )}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <input aria-label="Search volunteers" placeholder="Search name or number" value={q} onChange={e => setQ(e.target.value)} className="input" />
        {select('All units', unit, setUnit, data.units.map(u => [u.id, `Unit ${u.unit_number}`]))}
        {select('All departments', dept, setDept, [...new Set(data.vols.map(v => v.department))].map(d => [d, d]))}
        {select('All semesters', sem, setSem, Array.from({ length: 10 }, (_, i) => [String(i + 1), `Semester ${i + 1}`]))}
      </div>
      {shown.length === 0 && <div className="card text-muted">No volunteers to show.</div>}
      {shown.map(v => (
        <button key={v.id} onClick={() => { setEditing(v); setMsg('') }} className="card flex items-center justify-between gap-3 text-left">
          <div><div className="text-lg font-bold">{v.full_name}</div><div className="text-muted">{v.admission_number} · {v.department} · S{v.semester} · {v.blood_group ?? 'Blood group not set'} · Unit {unitNo(v.unit_id)}</div></div>
          <span className={`rounded-full px-3 py-1 text-sm font-semibold capitalize ${v.status === 'active' ? 'bg-sky' : 'bg-line'}`}>{v.status}</span>
        </button>
      ))}
    </div>
  )
}
