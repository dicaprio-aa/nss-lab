import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth, type Role } from '../lib/auth'

type Unit = { id: string; unit_number: string }
type Volunteer = { id: string; profile_id: string | null; full_name: string; admission_number: string; unit_id: string; status: string }
type Camp = {
  id: string; name: string; venue: string; starts_on: string; ends_on: string; description: string | null;
  completion_report: string | null; coordinator_name: string | null; daily_activity_hours: number; status: string; media_paths: string[];
  camp_units: { unit_id: string }[]; camp_volunteers: { volunteer_id: string }[];
}
type CampMark = { camp_id: string; volunteer_id: string; attendance_date: string; status: 'present'|'absent'|'late'|'on_duty'; activity_hours: number }

const editable: Role[] = ['admin','po','apo','vs']
const statuses = ['present','absent','late','on_duty'] as const
const statusLabel = (value: string) => value === 'on_duty' ? 'On Duty' : value[0].toUpperCase() + value.slice(1)

export default function Camps() {
  const { profile } = useAuth()
  const [units, setUnits] = useState<Unit[]>([])
  const [volunteers, setVolunteers] = useState<Volunteer[]>([])
  const [camps, setCamps] = useState<Camp[]>([])
  const [selected, setSelected] = useState<Camp>()
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState<Partial<Camp> & { selectedUnits: string[]; selectedVolunteers: string[] }>({ selectedUnits: [], selectedVolunteers: [], status: 'upcoming', daily_activity_hours: 0 })
  const [attendanceDate, setAttendanceDate] = useState(new Date().toLocaleDateString('en-CA'))
  const [marks, setMarks] = useState<CampMark[]>([])
  const [signed, setSigned] = useState<{path:string;url:string}[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const canManage = editable.includes(profile!.role)

  async function refresh() {
    setLoading(true); setError('')
    const [u, v, c] = await Promise.all([
      supabase!.from('units').select('id,unit_number').order('unit_number'),
      supabase!.from('volunteers').select('id,profile_id,full_name,admission_number,unit_id,status').order('full_name'),
      supabase!.from('camps').select('*,camp_units(unit_id),camp_volunteers(volunteer_id)').order('starts_on', { ascending: false }),
    ])
    if (u.error || v.error || c.error) setError(u.error?.message ?? v.error?.message ?? c.error?.message ?? 'Could not load camps')
    else {
      let permittedUnits = (u.data ?? []) as Unit[]
      if (profile!.role === 'volunteer') permittedUnits = permittedUnits.filter(x => x.id === profile!.unit_id)
      else if (profile!.role !== 'admin') {
        const assignments = await supabase!.from('staff_assignments').select('unit_id').eq('profile_id', profile!.id)
        if (assignments.error) setError(assignments.error.message)
        const ids = new Set((assignments.data ?? []).map(x => x.unit_id))
        permittedUnits = permittedUnits.filter(x => ids.has(x.id))
      }
      setUnits(permittedUnits)
      setVolunteers((v.data ?? []) as Volunteer[])
      setCamps((c.data ?? []) as Camp[])
    }
    setLoading(false)
  }

  useEffect(() => { void refresh() }, [])

  useEffect(() => {
    let live = true
    if (!selected) return
    if (selected.media_paths.length) supabase!.storage.from('camp-media').createSignedUrls(selected.media_paths, 3600).then(({data}) => {
      if (live) setSigned((data ?? []).flatMap((item,i) => item.signedUrl ? [{path:selected.media_paths[i],url:item.signedUrl}] : []))
    })
    else setSigned([])
    supabase!.from('camp_attendance').select('camp_id,volunteer_id,attendance_date,status,activity_hours').eq('camp_id', selected.id).order('attendance_date').then(({data,error:e}) => {
      if (!live) return
      if (e) setError(e.message); else setMarks((data ?? []) as CampMark[])
    })
    return () => { live=false }
  }, [selected?.id])

  const availableVolunteers = useMemo(() => volunteers.filter(v => form.selectedUnits.includes(v.unit_id)), [volunteers, form.selectedUnits])
  const startCreate = () => {
    setSelected(undefined); setEditing(true); setMessage('')
    setForm({ name:'',venue:'',starts_on:'',ends_on:'',description:'',completion_report:'',coordinator_name:'',daily_activity_hours:0,status:'upcoming',selectedUnits:[profile!.unit_id ?? units[0]?.id].filter(Boolean) as string[],selectedVolunteers:[] })
  }
  const startEdit = (camp: Camp) => {
    setEditing(true); setMessage('')
    setForm({...camp, selectedUnits:camp.camp_units.map(x=>x.unit_id), selectedVolunteers:camp.camp_volunteers.map(x=>x.volunteer_id)})
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setError(''); setMessage('')
    if (!form.selectedUnits?.length) { setError('Select at least one participating unit.'); setBusy(false); return }
    if (form.starts_on && form.ends_on && form.ends_on < form.starts_on) { setError('The camp end date cannot be before the start date.'); setBusy(false); return }
    const row = {
      name:String(form.name).trim(), venue:String(form.venue).trim(), starts_on:form.starts_on, ends_on:form.ends_on,
      description:String(form.description ?? '').trim() || null, completion_report:String(form.completion_report ?? '').trim() || null,
      coordinator_name:String(form.coordinator_name ?? '').trim() || null,
      daily_activity_hours:Number(form.daily_activity_hours ?? 0), status:String(form.status ?? 'upcoming'),
    }
    const campTable = supabase!.from('camps')
    const result = form.id ? await campTable.update(row).eq('id',form.id).select('*').single() : await campTable.insert(row).select('*').single()
    if (result.error) { setError(`Camp not saved: ${result.error.message}`); setBusy(false); return }
    const campId=result.data.id
    if (!form.id) {
      const unitRows=form.selectedUnits.map(unit_id=>({camp_id:campId,unit_id}))
      const unitResult=await supabase!.from('camp_units').insert(unitRows)
      if (unitResult.error) { setError(`Camp saved, but unit assignments failed: ${unitResult.error.message}`); setBusy(false); return }
    } else {
      const existingUnits=(form.camp_units ?? []).map(x=>x.unit_id)
      const removedUnits=existingUnits.filter(unitId=>!form.selectedUnits.includes(unitId))
      if (removedUnits.length) await supabase!.from('camp_units').delete().eq('camp_id',campId).in('unit_id',removedUnits)
      await supabase!.from('camp_units').upsert(form.selectedUnits.map(unit_id=>({camp_id:campId,unit_id})),{onConflict:'camp_id,unit_id'})
    }
    await supabase!.from('camp_volunteers').delete().eq('camp_id',campId)
    if (form.selectedVolunteers?.length) {
      const volunteerResult=await supabase!.from('camp_volunteers').insert(form.selectedVolunteers.map(volunteer_id=>({camp_id:campId,volunteer_id})))
      if (volunteerResult.error) { setError(`Camp saved, but participant assignments failed: ${volunteerResult.error.message}`); setBusy(false); return }
    }
    setBusy(false); setEditing(false); setMessage('Camp saved.')
    await refresh()
  }

  async function setAttendance(volunteerId:string,status:string) {
    if (!selected || !attendanceDate) return
    setBusy(true); setError('')
    const {error:e}=await supabase!.from('camp_attendance').upsert({
      camp_id:selected.id,volunteer_id:volunteerId,attendance_date:attendanceDate,status
    },{onConflict:'camp_id,volunteer_id,attendance_date'})
    setBusy(false)
    if(e) setError(e.message)
    else {
      setMessage('Daily attendance saved.')
      const result=await supabase!.from('camp_attendance').select('camp_id,volunteer_id,attendance_date,status,activity_hours').eq('camp_id',selected.id)
      setMarks((result.data ?? []) as CampMark[])
    }
  }

  async function upload(files:FileList|null) {
    if(!files?.length || !selected) return
    setBusy(true); setMessage(''); setError('')
    try {
      const paths=[...(selected.media_paths ?? [])]
      for(const file of Array.from(files)){
        if(file.size>10*1024*1024) throw new Error(`${file.name} is larger than 10 MB`)
        if(!['image/jpeg','image/png','image/webp','application/pdf'].includes(file.type)) throw new Error(`${file.name} has an unsupported file type`)
        const ext=file.name.split('.').pop()?.toLowerCase() ?? 'bin'
        const path=`${selected.id}/${profile!.id}/${crypto.randomUUID()}.${ext}`
        const uploaded=await supabase!.storage.from('camp-media').upload(path,file,{contentType:file.type,upsert:false})
        if(uploaded.error) throw uploaded.error
        paths.push(path)
      }
      const saved=await supabase!.from('camps').update({media_paths:paths}).eq('id',selected.id)
      if(saved.error) throw saved.error
      setMessage(`${files.length} camp file(s) uploaded.`)
      await refresh()
    } catch(e) { setError(`Upload failed: ${e instanceof Error?e.message:'Unknown error'}`)}
    setBusy(false)
  }

  async function removeMedia(path:string) {
    if(!selected || !confirm('Remove this camp file?')) return
    setBusy(true)
    const paths=(selected.media_paths ?? []).filter(p=>p!==path)
    const dbResult=await supabase!.from('camps').update({media_paths:paths}).eq('id',selected.id)
    if(!dbResult.error) await supabase!.storage.from('camp-media').remove([path])
    setBusy(false)
    if(dbResult.error) setError(dbResult.error.message)
    else { setMessage('Camp file removed.'); await refresh()}
  }

  if(loading) return <div className="card">Loading camps…</div>

  if(selected) {
    const campUnits=selected.camp_units.map(x=>x.unit_id)
    const campVolunteers=volunteers.filter(v=>selected.camp_volunteers.some(x=>x.volunteer_id===v.id))
    const dayMarks=marks.filter(m=>m.attendance_date===attendanceDate)
    const total=marks.reduce((sum,m)=>sum+Number(m.activity_hours),0)
    return <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button className="font-semibold" onClick={()=>setSelected(undefined)}>← All camps</button>
        {canManage && <button className="btn" onClick={()=>startEdit(selected)}>Edit camp</button>}
      </div>
      {error&&<p role="alert" className="rounded-xl bg-rose/50 p-3 font-semibold">{error}</p>}
      {message&&<p role="status" className="rounded-xl bg-lavender p-3 font-semibold">{message}</p>}
      <article className="print-area sheet">
        <h1>{selected.name}</h1>
        <table><tbody>
          <tr className="short"><td>Venue</td><td colSpan={3}>{selected.venue}</td></tr>
          <tr className="short"><td>Dates</td><td>{selected.starts_on}</td><td>Status</td><td className="capitalize">{selected.status}</td></tr>
          <tr className="short"><td>Coordinator</td><td>{selected.coordinator_name||'—'}</td><td>Daily hours</td><td>{Number(selected.daily_activity_hours).toFixed(2)}</td></tr>
          <tr className="tall"><td>Description</td><td colSpan={3} className="text">{selected.completion_report || selected.description || 'Details have not been added.'}</td></tr>
        </tbody></table>
        {!!signed.length&&<div className="mt-4 grid grid-cols-2 gap-3">{signed.filter(x=>/\.(jpe?g|png|webp)$/i.test(x.path)).map(x=><img key={x.path} src={x.url} alt="Camp photograph" className="max-h-64 w-full object-contain"/>)}{signed.filter(x=>/\.pdf$/i.test(x.path)).map(x=><a key={x.path} href={x.url} target="_blank" rel="noreferrer">Open camp PDF</a>)}</div>}
      </article>
      {canManage&&<div className="card flex flex-wrap items-center gap-3">
        <label className="font-semibold">Camp date<input type="date" min={selected.starts_on} max={selected.ends_on} value={attendanceDate} onChange={e=>setAttendanceDate(e.target.value)} className="input mt-1"/></label>
        <label className="font-semibold">Photos or PDF documents<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple disabled={busy} onChange={e=>{void upload(e.target.files);e.target.value=''}} className="input mt-1"/></label>
        <button className="btn" onClick={()=>window.print()}>Download PDF</button>
      </div>}
      {campVolunteers.length>0&&<div className="overflow-x-auto rounded-2xl border border-line bg-white">
        <div className="p-4"><h2 className="text-xl font-bold">Daily attendance</h2><p className="text-muted">Units: {campUnits.map(id=>units.find(u=>u.id===id)?.unit_number).filter(Boolean).join(', ') || 'None'} · Total credited: {total.toFixed(2)} hours</p></div>
        <table className="w-full min-w-[600px] text-left text-sm"><thead className="bg-lavender/60"><tr>{['Volunteer','Admission','Status','Credited'].map(x=><th key={x} className="px-4 py-3">{x}</th>)}</tr></thead><tbody>{campVolunteers.map(v=>{
          const mark=dayMarks.find(m=>m.volunteer_id===v.id)
          return <tr key={v.id} className="border-t border-line/70"><td className="px-4 py-3 font-bold">{v.full_name}</td><td className="px-4 py-3">{v.admission_number}</td><td className="px-4 py-3">{canManage && !(profile!.role === 'vs' && v.profile_id === profile!.id)?<select aria-label={`Camp attendance for ${v.full_name}`} value={mark?.status??''} disabled={busy||v.status!=='active'} onChange={e=>void setAttendance(v.id,e.target.value)} className="input max-w-44 py-2"><option value="" disabled>Select status</option>{statuses.map(s=><option key={s} value={s}>{statusLabel(s)}</option>)}</select>:mark?statusLabel(mark.status):'Not marked'}</td><td className="px-4 py-3 font-semibold">{Number(mark?.activity_hours??0).toFixed(2)}</td></tr>
        })}</tbody></table>
      </div>}
      {canManage&&signed.map(x=><button key={x.path} type="button" disabled={busy} onClick={()=>void removeMedia(x.path)} className="self-start rounded-full bg-lilac px-3 py-1 text-sm">Remove {x.path.split('/').pop()}</button>)}
    </section>
  }

  if(editing) return <form onSubmit={save} className="card grid gap-3 sm:grid-cols-2">
    <div className="sm:col-span-2"><button type="button" className="font-semibold" onClick={()=>setEditing(false)}>← Camps</button><h1 className="mt-3 text-2xl font-bold">{form.id?'Edit camp':'Create camp'}</h1></div>
    {error&&<p role="alert" className="sm:col-span-2 font-semibold text-red-600">{error}</p>}
    <label className="font-semibold">Camp name<input required maxLength={160} value={String(form.name??'')} onChange={e=>setForm({...form,name:e.target.value})} className="input mt-1"/></label>
    <label className="font-semibold">Venue<input required maxLength={200} value={String(form.venue??'')} onChange={e=>setForm({...form,venue:e.target.value})} className="input mt-1"/></label>
    <label className="font-semibold">Start date<input type="date" required value={String(form.starts_on??'')} onChange={e=>setForm({...form,starts_on:e.target.value})} className="input mt-1"/></label>
    <label className="font-semibold">End date<input type="date" required value={String(form.ends_on??'')} onChange={e=>setForm({...form,ends_on:e.target.value})} className="input mt-1"/></label>
    <label className="font-semibold">Coordinator<input maxLength={120} value={String(form.coordinator_name??'')} onChange={e=>setForm({...form,coordinator_name:e.target.value})} className="input mt-1"/></label>
    <label className="font-semibold">Daily activity hours per eligible volunteer<input type="number" min={0} max={24} step={0.25} required value={String(form.daily_activity_hours??0)} onChange={e=>setForm({...form,daily_activity_hours:Number(e.target.value)})} className="input mt-1"/></label>
    <label className="font-semibold sm:col-span-2">Description<textarea rows={4} value={String(form.description??'')} onChange={e=>setForm({...form,description:e.target.value})} className="input mt-1"/></label>
    <label className="font-semibold sm:col-span-2">Completion report<textarea rows={5} value={String(form.completion_report??'')} onChange={e=>setForm({...form,completion_report:e.target.value})} className="input mt-1" placeholder="Outcome, highlights and completion details"/></label>
    <label className="font-semibold">Camp status<select value={String(form.status??'upcoming')} onChange={e=>setForm({...form,status:e.target.value})} className="input mt-1"><option value="upcoming">Upcoming</option><option value="ongoing">Ongoing</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></label>
    <fieldset className="sm:col-span-2"><legend className="font-semibold">Participating units</legend><div className="mt-2 flex flex-wrap gap-3">{units.map(u=><label key={u.id} className="flex gap-2"><input type="checkbox" checked={form.selectedUnits.includes(u.id)} onChange={e=>setForm({...form,selectedUnits:e.target.checked?[...form.selectedUnits,u.id]:form.selectedUnits.filter(id=>id!==u.id),selectedVolunteers:form.selectedVolunteers.filter(id=>e.target.checked||volunteers.find(v=>v.id===id)?.unit_id!==u.id)})}/>Unit {u.unit_number}</label>)}</div></fieldset>
    <fieldset className="sm:col-span-2"><legend className="font-semibold">Participating volunteers</legend><div className="mt-2 grid gap-2 sm:grid-cols-2">{availableVolunteers.map(v=><label key={v.id} className="flex gap-2"><input type="checkbox" checked={form.selectedVolunteers.includes(v.id)} onChange={e=>setForm({...form,selectedVolunteers:e.target.checked?[...form.selectedVolunteers,v.id]:form.selectedVolunteers.filter(id=>id!==v.id)})}/><span>{v.full_name} · {v.admission_number}</span></label>)}</div>{availableVolunteers.length===0&&<p className="mt-2 text-muted">Select one or more units to list volunteers.</p>}</fieldset>
    <div className="flex gap-3 sm:col-span-2"><button className="btn" disabled={busy}>{busy?'Saving…':'Save camp'}</button><button type="button" onClick={()=>setEditing(false)}>Cancel</button></div>
  </form>

  return <section className="flex flex-col gap-4">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm font-bold uppercase tracking-wider text-muted">NSS activities</p><h1 className="text-3xl font-bold">Special camps</h1></div>{canManage&&<button className="btn" onClick={startCreate}>Create camp</button>}</div>
    {error&&<p role="alert" className="rounded-xl bg-rose/50 p-3 font-semibold">{error}</p>}
    {message&&<p role="status" className="rounded-xl bg-lavender p-3 font-semibold">{message}</p>}
    {camps.length===0?<div className="card text-muted">No camps have been created.</div>:camps.map(camp=><button key={camp.id} onClick={()=>{setSelected(camp);setError('');setMessage('')}} className="card flex flex-wrap items-center justify-between gap-3 text-left"><div><h2 className="text-xl font-bold">{camp.name}</h2><p className="text-muted">{camp.venue} · {camp.starts_on} to {camp.ends_on}</p></div><span className="chip capitalize">{camp.status}</span></button>)}
  </section>
}
