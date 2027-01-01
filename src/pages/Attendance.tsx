import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { downloadCsv } from '../lib/export'

type Unit = { id: string; unit_number: string }
type EventChoice = { id: string; unit_id: string | null; title: string; starts_at: string; status: string; activity_hours: number }
type Volunteer = { id: string; profile_id: string | null; full_name: string; admission_number: string; unit_id: string; department: string; semester: number; status: string }
type Mark = { volunteer_id: string; status: 'present' | 'absent' | 'late' | 'on_duty'; activity_hours: number; marked_at: string }
const statuses = ['present','absent','late','on_duty'] as const
const label = (value: string) => value === 'on_duty' ? 'On Duty' : value[0]?.toUpperCase() + value.slice(1)

export default function Attendance() {
  const { profile } = useAuth()
  const [units, setUnits] = useState<Unit[]>([])
  const [unitId, setUnitId] = useState(profile!.unit_id ?? '')
  const [events, setEvents] = useState<EventChoice[]>([])
  const [eventId, setEventId] = useState('')
  const [volunteers, setVolunteers] = useState<Volunteer[]>([])
  const [marks, setMarks] = useState<Record<string, Mark>>({})
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const canMark = ['admin','po','apo','vs'].includes(profile!.role)

  useEffect(() => {
    let live = true
    async function loadUnits() {
      setLoading(true)
      const u = await supabase!.from('units').select('id,unit_number').order('unit_number')
      if (u.error) { if (live) { setError(u.error.message); setLoading(false) }; return }
      let allowed = u.data ?? []
      if (profile!.role === 'volunteer') {
        const { data: mine, error: mineError } = await supabase!.from('volunteers').select('unit_id').eq('profile_id', profile!.id).maybeSingle()
        if (mineError) { if (live) setError(mineError.message); return }
        allowed = allowed.filter(x => x.id === mine?.unit_id)
      } else if (profile!.role !== 'admin') {
        const { data: assignments, error: assignmentError } = await supabase!.from('staff_assignments').select('unit_id').eq('profile_id', profile!.id)
        if (assignmentError) { if (live) setError(assignmentError.message); return }
        const allowedIds = new Set((assignments ?? []).map(x => x.unit_id))
        allowed = allowed.filter(x => allowedIds.has(x.id))
      }
      if (live) {
        setUnits(allowed)
        setUnitId(current => allowed.some(x => x.id === current) ? current : allowed[0]?.id ?? '')
        setLoading(false)
      }
    }
    void loadUnits()
    return () => { live = false }
  }, [profile!.id, profile!.role])

  useEffect(() => {
    let live = true
    async function loadSheet() {
      setError(''); setMessage(''); setEvents([]); setEventId(''); setVolunteers([]); setMarks({})
      if (!unitId) return
      const [ev, vols] = await Promise.all([
        supabase!.from('events').select('id,unit_id,title,starts_at,status,activity_hours').or(`unit_id.eq.${unitId},unit_id.is.null`).order('starts_at', { ascending: false }),
        supabase!.from('volunteers').select('id,profile_id,full_name,admission_number,unit_id,department,semester,status').eq('unit_id', unitId).order('full_name'),
      ])
      if (!live) return
      if (ev.error || vols.error) { setError(ev.error?.message ?? vols.error?.message ?? 'Could not load attendance'); return }
      setEvents((ev.data ?? []) as EventChoice[])
      setVolunteers((vols.data ?? []) as Volunteer[])
      setEventId(ev.data?.[0]?.id ?? '')
    }
    void loadSheet()
    return () => { live = false }
  }, [unitId])

  useEffect(() => {
    let live = true
    async function loadMarks() {
      setMarks({})
      if (!eventId) return
      const { data, error: e } = await supabase!.from('attendance').select('volunteer_id,status,activity_hours,marked_at').eq('event_id', eventId)
      if (!live) return
      if (e) { setError(e.message); return }
      const next: Record<string, Mark> = {}
      for (const row of data ?? []) next[row.volunteer_id] = row as Mark
      setMarks(next)
    }
    void loadMarks()
    return () => { live = false }
  }, [eventId])

  const chosen = events.find(e => e.id === eventId)
  const filtered = useMemo(() => volunteers.filter(v => `${v.full_name} ${v.admission_number} ${v.department}`.toLowerCase().includes(query.toLowerCase())), [volunteers, query])
  const rows = filtered.map(v => ({ v, mark: marks[v.id] }))
  const totalHours = rows.reduce((sum, row) => sum + Number(row.mark?.activity_hours ?? 0), 0)
  async function setStatus(volunteer: Volunteer, status: string) {
    if (!eventId || !statuses.includes(status as typeof statuses[number])) return
    setBusyId(volunteer.id); setMessage(''); setError('')
    const { data, error: e } = await supabase!.from('attendance').upsert({ event_id: eventId, volunteer_id: volunteer.id, status }, { onConflict: 'event_id,volunteer_id' }).select('volunteer_id,status,activity_hours,marked_at').single()
    setBusyId('')
    if (e) { setError(e.message); return }
    setMarks(current => ({ ...current, [volunteer.id]: data as Mark }))
    setMessage(`Attendance saved for ${volunteer.full_name}.`)
  }
  function exportSheet() {
    if (!chosen) return
    const rows: (string | number)[][] = [['NSS LAB Attendance'],['Unit',units.find(u=>u.id===unitId)?.unit_number ?? ''],['Event',chosen.title],['Date',new Date(chosen.starts_at).toLocaleString()],['Event status',chosen.status],[],['Volunteer','Admission number','Department','Semester','Volunteer status','Attendance status','Activity hours']]
    for (const { v, mark } of filtered.map(v=>({v,mark:marks[v.id]}))) rows.push([v.full_name,v.admission_number,v.department,v.semester,v.status,mark ? label(mark.status) : 'Not marked',Number(mark?.activity_hours ?? 0)])
    downloadCsv(`attendance-unit-${units.find(u=>u.id===unitId)?.unit_number ?? 'report'}-${chosen.title.toLowerCase().replace(/[^a-z0-9]+/g,'-')}.csv`, rows)
  }
  if (loading) return <div className="card">Loading attendance…</div>

  return <section className="flex flex-col gap-4">
    <div><p className="text-sm font-bold uppercase tracking-wider text-muted">Participation</p><h1 className="text-3xl font-bold">Unit attendance</h1><p className="mt-1 text-muted">Mark volunteers by unit and event. Activity credit is calculated after event completion.</p></div>
    {!units.length && <div className="card">No unit is assigned to this account.</div>}
    {!!units.length && <div className="grid gap-3 sm:grid-cols-2">
      <label className="font-semibold">NSS unit<select value={unitId} onChange={e=>setUnitId(e.target.value)} className="input mt-1 font-normal">{units.map(u=><option key={u.id} value={u.id}>Unit {u.unit_number}</option>)}</select></label>
      <label className="font-semibold">Event<select value={eventId} onChange={e=>setEventId(e.target.value)} className="input mt-1 font-normal">{events.map(e=><option key={e.id} value={e.id}>{new Date(e.starts_at).toLocaleDateString()} · {e.title}</option>)}</select></label>
    </div>}
    {error && <p role="alert" className="rounded-xl bg-rose/50 p-3 font-semibold">{error}</p>}
    {message && <p role="status" className="rounded-xl bg-lilac p-3 font-semibold">{message}</p>}
    {chosen && <div className="card flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-bold">{chosen.title}</h2><p className="text-muted">{new Date(chosen.starts_at).toLocaleString()} · {label(chosen.status)} · {Number(chosen.activity_hours).toFixed(2)} hours per eligible volunteer</p><p className="mt-1 font-semibold">Credited hours in this view: {totalHours.toFixed(2)}</p></div><div className="flex flex-wrap gap-2"><Link className="btn" to={`/events?event=${chosen.id}`}>Event details</Link><button className="btn" onClick={exportSheet}>Export Excel (CSV)</button><button className="btn" onClick={()=>window.print()}>Download PDF</button></div></div>}
    {chosen && <div className="grid gap-2 sm:grid-cols-[1fr_auto]"><input aria-label="Filter volunteers" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Filter by name, admission number or department" className="input" /><div className="self-center text-sm text-muted">{filtered.length} volunteers</div></div>}
    {chosen && <div className="print-area overflow-x-auto rounded-2xl border border-line bg-white"><div className="p-4"><h2 className="text-xl font-bold">{units.find(u=>u.id===unitId)?.unit_number} · {chosen.title}</h2><p>{new Date(chosen.starts_at).toLocaleString()}</p></div><table className="w-full min-w-[700px] text-left text-sm"><thead className="bg-lavender/60"><tr>{['Volunteer','Department / semester','Volunteer status','Attendance','Credited hours'].map(x=><th key={x} className="px-4 py-3 font-bold">{x}</th>)}</tr></thead><tbody>{rows.map(({v,mark})=><tr key={v.id} className="border-t border-line/70"><td className="px-4 py-3"><div className="font-bold">{v.full_name}</div><div className="text-muted">{v.admission_number}</div></td><td className="px-4 py-3">{v.department} · S{v.semester}</td><td className="px-4 py-3 capitalize">{v.status}</td><td className="px-4 py-3">{canMark && !(profile!.role === 'vs' && v.profile_id === profile!.id) ? <select aria-label={`Attendance for ${v.full_name}`} value={mark?.status ?? ''} disabled={busyId===v.id || v.status!=='active'} onChange={e=>void setStatus(v,e.target.value)} className="input max-w-44 py-2"><option value="" disabled>{v.status==='active'?'Select status':'Inactive volunteer'}</option>{statuses.map(s=><option key={s} value={s}>{label(s)}</option>)}</select> : mark ? label(mark.status) : 'Not marked'}</td><td className="px-4 py-3 font-semibold">{Number(mark?.activity_hours ?? 0).toFixed(2)}</td></tr>)}</tbody></table>{!rows.length && <p className="p-5 text-muted">No volunteers match this filter.</p>}</div>}
    <p className="text-sm text-muted">Present, Late and On Duty volunteers receive the event’s activity hours after the event is marked Completed. Absent or inactive volunteers receive zero hours.</p>
  </section>
}
