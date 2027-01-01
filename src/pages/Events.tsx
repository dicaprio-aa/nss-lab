import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth, type Role } from '../lib/auth'
import { downloadCsv } from '../lib/export'
import Field from '../components/Field'

type Unit = { id: string; unit_number: string }
type EventRow = { id: string; unit_id: string | null; title: string; description: string | null; venue: string | null; starts_at: string; ends_at: string | null; status: string; coordinator_name: string | null; actual_details: string | null; total_participants: number | null; activity_hours: number; media_paths: string[]; report_submission_enabled: boolean }
type Attendee = { status: string; activity_hours: number; volunteers: { full_name: string; admission_number: string } | null }
const editable: Role[] = ['admin','po','apo','vs']
const localDateTime = (value?: string | null) => value ? new Date(new Date(value).getTime() - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''
const dateLabel = (value?: string | null) => value ? new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'Not set'
const blank = (unit = '') => ({ title: '', unit_id: unit, venue: '', starts_at: '', ends_at: '', coordinator_name: '', description: '', actual_details: '', total_participants: '', activity_hours: '0', status: 'upcoming', report_submission_enabled: false })

export default function Events() {
  const { profile } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const [units, setUnits] = useState<Unit[]>([])
  const [events, setEvents] = useState<EventRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [unitFilter, setUnitFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [editing, setEditing] = useState<(ReturnType<typeof blank> & { id?: string })>()
  const [viewing, setViewing] = useState<EventRow>()
  const [signed, setSigned] = useState<{ path: string; url: string }[]>([])
  const [attendance, setAttendance] = useState<Attendee[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const canManage = editable.includes(profile!.role)
  const unitNo = (id: string | null) => units.find(u => u.id === id)?.unit_number ?? 'All units'

  async function refresh() {
    setLoading(true); setError('')
    const [u, ev] = await Promise.all([
      supabase!.from('units').select('id,unit_number').order('unit_number'),
      supabase!.from('events').select('id,unit_id,title,description,venue,starts_at,ends_at,status,coordinator_name,actual_details,total_participants,activity_hours,media_paths,report_submission_enabled').order('starts_at', { ascending: false }),
    ])
    if (u.error || ev.error) setError(u.error?.message ?? ev.error?.message ?? 'Could not load events')
    else {
      let permitted = (u.data ?? []) as Unit[]
      if (profile!.role === 'volunteer') permitted = permitted.filter(x => x.id === profile!.unit_id)
      else if (profile!.role !== 'admin') {
        const { data: assignments, error: assignmentError } = await supabase!.from('staff_assignments').select('unit_id').eq('profile_id', profile!.id)
        if (assignmentError) { setError(assignmentError.message); setLoading(false); return }
        const allowedIds = new Set((assignments ?? []).map(x => x.unit_id))
        permitted = permitted.filter(x => allowedIds.has(x.id))
      }
      setUnits(permitted); setEvents((ev.data ?? []) as EventRow[])
    }
    setLoading(false)
  }
  useEffect(() => { void refresh() }, [])
  useEffect(() => {
    const requested = searchParams.get('event')
    const found = events.find(event => event.id === requested)
    if (found) { setViewing(found); setSearchParams({}, { replace: true }) }
  }, [events, searchParams, setSearchParams])
  const visible = useMemo(() => events.filter(e => (!unitFilter || e.unit_id === unitFilter) && (!statusFilter || e.status === statusFilter)), [events, unitFilter, statusFilter])

  useEffect(() => {
    let live = true
    if (!viewing?.media_paths.length) { setSigned([]); return }
    supabase!.storage.from('event-media').createSignedUrls(viewing.media_paths, 3600).then(({ data }) => {
      if (live) setSigned((data ?? []).flatMap((item, i) => item.signedUrl ? [{ path: viewing.media_paths[i], url: item.signedUrl }] : []))
    })
    void supabase!.from('attendance').select('status,activity_hours,volunteers(full_name,admission_number)').eq('event_id', viewing.id).then(({ data }) => {
      if (live) setAttendance((data ?? []) as unknown as Attendee[])
    })
    return () => { live = false }
  }, [viewing?.id, viewing?.media_paths.join('|')])

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const get = (key: string) => String(f.get(key) ?? '').trim()
    const row = { title: get('title'), unit_id: get('unit_id'), venue: get('venue'), starts_at: new Date(get('starts_at')).toISOString(), ends_at: new Date(get('ends_at')).toISOString(), coordinator_name: get('coordinator_name'), description: get('description'), actual_details: get('actual_details'), total_participants: get('total_participants') ? Number(get('total_participants')) : null, activity_hours: Number(get('activity_hours') || 0), status: get('status'), report_submission_enabled: f.get('report_submission_enabled') === 'on' }
    setBusy(true); setMessage('')
    const result = editing?.id
      ? await supabase!.from('events').update(row).eq('id', editing.id).select('id').single()
      : await supabase!.from('events').insert(row).select('id').single()
    setBusy(false)
    if (result.error) return setMessage(`Event not saved: ${result.error.message}`)
    const saved = { ...editing!, ...row, id: result.data.id, media_paths: editing?.id ? events.find(x => x.id === editing.id)?.media_paths ?? [] : [] } as EventRow
    setEditing({ ...blank(row.unit_id), ...row, id: result.data.id, activity_hours: String(row.activity_hours), total_participants: row.total_participants === null ? '' : String(row.total_participants) })
    setMessage('Event saved. Add actual details and media, then mark it completed to credit eligible hours.')
    await refresh()
    setViewing(saved)
  }

  async function upload(files: FileList | null) {
    if (!files?.length || !editing?.id) return
    setBusy(true); setMessage('')
    const current = events.find(e => e.id === editing.id)
    const paths = [...(current?.media_paths ?? [])]
    try {
      for (const file of Array.from(files)) {
        if (file.size > 10 * 1024 * 1024) throw new Error(`${file.name} is larger than 10 MB.`)
        if (!['image/jpeg','image/png','image/webp','application/pdf'].includes(file.type)) throw new Error(`${file.name} must be a JPG, PNG, WebP image or PDF.`)
        const extension = file.name.split('.').pop()?.toLowerCase() ?? 'bin'
        const path = `${editing.unit_id}/${editing.id}/${profile!.id}/${crypto.randomUUID()}.${extension}`
        const { error } = await supabase!.storage.from('event-media').upload(path, file, { contentType: file.type, upsert: false })
        if (error) throw error
        paths.push(path)
      }
      const { error } = await supabase!.from('events').update({ media_paths: paths }).eq('id', editing.id)
      if (error) throw error
      setMessage(`${files.length} file${files.length === 1 ? '' : 's'} uploaded.`)
      await refresh()
      const updated = events.find(e => e.id === editing.id)
      if (updated) setViewing({ ...updated, media_paths: paths })
    } catch (e) { setMessage(`Upload failed: ${e instanceof Error ? e.message : 'Unknown error'}`) }
    setBusy(false)
  }

  async function removeMedia(path: string) {
    if (!editing?.id || !window.confirm('Remove this event file?')) return
    setBusy(true)
    const current = events.find(e => e.id === editing.id)
    const paths = (current?.media_paths ?? []).filter(p => p !== path)
    const { error } = await supabase!.from('events').update({ media_paths: paths }).eq('id', editing.id)
    if (!error) await supabase!.storage.from('event-media').remove([path])
    setMessage(error ? `File not removed: ${error.message}` : 'File removed.')
    await refresh(); setBusy(false)
  }

  function edit(event: EventRow) {
    setViewing(undefined)
    setEditing({ id: event.id, title: event.title, unit_id: event.unit_id ?? '', venue: event.venue ?? '', starts_at: localDateTime(event.starts_at), ends_at: localDateTime(event.ends_at), coordinator_name: event.coordinator_name ?? '', description: event.description ?? '', actual_details: event.actual_details ?? '', total_participants: event.total_participants === null ? '' : String(event.total_participants), activity_hours: String(event.activity_hours), status: event.status, report_submission_enabled: event.report_submission_enabled })
    setMessage('')
  }

  function exportEvent(event: EventRow) {
    const rows: (string | number)[][] = [['Event',event.title],['Unit',unitNo(event.unit_id)],['Venue',event.venue ?? ''],['Start',dateLabel(event.starts_at)],['End',dateLabel(event.ends_at)],['Coordinator',event.coordinator_name ?? ''],['Status',event.status],['Participants',event.total_participants ?? ''],['Hours per eligible volunteer',event.activity_hours],[],['Volunteer','Admission number','Attendance','Credited hours']]
    for (const a of attendance) rows.push([a.volunteers?.full_name ?? '',a.volunteers?.admission_number ?? '',a.status,Number(a.activity_hours)])
    downloadCsv(`event-${event.title.toLowerCase().replace(/[^a-z0-9]+/g,'-')}.csv`, rows)
  }

  if (loading) return <div className="card">Loading events…</div>
  if (error) return <div className="card"><p role="alert">Could not load events: {error}</p><button onClick={() => void refresh()} className="btn mt-3">Try again</button></div>

  if (viewing) {
    const counts = Object.fromEntries(['present','absent','late','on_duty'].map(s => [s, attendance.filter(a => a.status === s).length]))
    return <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><button className="font-semibold" onClick={() => setViewing(undefined)}>← All events</button><div className="flex flex-wrap gap-2">{canManage && <button className="btn" onClick={() => edit(viewing)}>Edit event</button>}<button className="btn" onClick={() => exportEvent(viewing)}>Export Excel (CSV)</button><button className="btn" onClick={() => window.print()}>Download PDF</button></div></div>
      <article className="print-area sheet">
        <h1>{viewing.title}</h1>
        <table><tbody>
          <tr className="short"><td>Unit</td><td>{unitNo(viewing.unit_id)}</td><td>Coordinator</td><td>{viewing.coordinator_name || '—'}</td></tr>
          <tr className="short"><td>Date and time</td><td colSpan={3}>{dateLabel(viewing.starts_at)} – {dateLabel(viewing.ends_at)}</td></tr>
          <tr className="short"><td>Venue</td><td colSpan={3}>{viewing.venue || '—'}</td></tr>
          <tr className="short"><td>Status</td><td>{viewing.status}</td><td>Participants</td><td>{viewing.total_participants ?? attendance.length}</td></tr>
          <tr className="short"><td>Volunteer reports</td><td colSpan={3}>{viewing.report_submission_enabled ? 'Permission requests enabled' : 'Permission requests disabled'}</td></tr>
          <tr className="short"><td>Activity hours</td><td>{Number(viewing.activity_hours).toFixed(2)} per eligible volunteer</td><td>Total credited hours</td><td>{attendance.reduce((sum,a)=>sum+Number(a.activity_hours),0).toFixed(2)}</td></tr>
          <tr className="short"><td>Attendance</td><td colSpan={3}>Present {counts.present}, Late {counts.late}, On Duty {counts.on_duty}, Absent {counts.absent}</td></tr>
          <tr className="tall"><td>Event details</td><td colSpan={3} className="text">{viewing.actual_details || viewing.description || 'Details have not been added.'}</td></tr>
        </tbody></table>
        {!!signed.filter(x => /\.(jpe?g|png|webp)$/i.test(x.path)).length && <div className="mt-4 grid grid-cols-2 gap-3">{signed.filter(x => /\.(jpe?g|png|webp)$/i.test(x.path)).map(x => <img key={x.path} src={x.url} alt="Event photograph" className="max-h-64 w-full object-contain" />)}</div>}
        {signed.filter(x => /\.pdf$/i.test(x.path)).map((x,i) => <p key={x.path} className="mt-3">Document {i+1}: <a href={x.url} target="_blank" rel="noreferrer">Open PDF</a></p>)}
      </article>
      {message && <p role="status">{message}</p>}
    </section>
  }

  return <section className="flex flex-col gap-4">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm font-bold uppercase tracking-wider text-muted">NSS activities</p><h1 className="text-3xl font-bold">Events</h1><p className="mt-1 text-muted">Plan events, record outcomes, add media and generate reports.</p></div>{canManage && <button className="btn" onClick={() => { setEditing(blank(profile!.unit_id ?? units[0]?.id)); setMessage('') }}>Create event</button>}</div>
    {message && <p role="status" className="rounded-xl bg-lilac p-3 font-semibold">{message}</p>}
    {editing && <form key={editing.id ?? 'new-event'} onSubmit={save} className="card grid gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2"><h2 className="text-xl font-bold">{editing.id ? 'Event details' : 'New event'}</h2><p className="text-sm text-muted">Set the scheduled details first. After the event, record actual details, participants and hours.</p></div>
      <Field label="Event title" name="title" required maxLength={160} defaultValue={editing.title} />
      <label className="font-semibold">NSS unit<select name="unit_id" required defaultValue={editing.unit_id} className="input mt-1 font-normal">{units.map(u => <option value={u.id} key={u.id}>Unit {u.unit_number}</option>)}</select></label>
      <Field label="Starting date and time" name="starts_at" type="datetime-local" required defaultValue={editing.starts_at} />
      <Field label="Ending date and time" name="ends_at" type="datetime-local" required defaultValue={editing.ends_at} />
      <Field label="Venue" name="venue" required maxLength={200} defaultValue={editing.venue} />
      <Field label="Coordinator" name="coordinator_name" required maxLength={120} defaultValue={editing.coordinator_name} />
      <label className="font-semibold sm:col-span-2">Planned description<textarea name="description" rows={3} defaultValue={editing.description} className="input mt-1 font-normal" /></label>
      <label className="flex items-center gap-2 font-semibold sm:col-span-2"><input type="checkbox" name="report_submission_enabled" defaultChecked={editing.report_submission_enabled} />Allow volunteers in this unit to request report submission permission</label>
      {editing.id && <>
        <label className="font-semibold sm:col-span-2">Actual event details<textarea name="actual_details" rows={5} defaultValue={editing.actual_details} className="input mt-1 font-normal" placeholder="What happened, outcomes and notes" /></label>
        <Field label="Actual participants" name="total_participants" type="number" min={0} defaultValue={editing.total_participants} />
        <Field label="Activity hours per eligible volunteer" name="activity_hours" type="number" min={0} max={200} step="0.25" required defaultValue={editing.activity_hours} />
        <label className="font-semibold">Event status<select name="status" defaultValue={editing.status} className="input mt-1 font-normal"><option value="upcoming">Upcoming</option><option value="ongoing">Ongoing</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></label>
        <label className="font-semibold">Photos or PDF documents<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple disabled={busy} onChange={e => { void upload(e.target.files); e.target.value = '' }} className="input mt-1 font-normal" /></label>
        <div className="flex flex-wrap gap-2 sm:col-span-2">{(events.find(x=>x.id===editing.id)?.media_paths ?? []).map((path,i)=><button key={path} type="button" disabled={busy} onClick={()=>void removeMedia(path)} className="rounded-full bg-lilac px-3 py-1 text-sm">Remove file {i+1}</button>)}</div>
      </>}
      <div className="flex gap-2 sm:col-span-2"><button className="btn" disabled={busy}>{busy ? 'Saving…' : editing.id ? 'Save event details' : 'Create event'}</button><button type="button" onClick={()=>{setEditing(undefined);setMessage('')}} className="rounded-full px-4">Cancel</button></div>
      {editing.id && <p className="text-sm text-muted sm:col-span-2">Hours are credited after the event is marked Completed. Present, Late and On Duty attendance qualify when the volunteer is active and assigned to this event’s unit.</p>}
    </form>}
    <div className="grid gap-2 sm:grid-cols-2"><label className="font-semibold">Unit filter<select value={unitFilter} onChange={e=>setUnitFilter(e.target.value)} className="input mt-1 font-normal"><option value="">All available units</option>{units.map(u=><option value={u.id} key={u.id}>Unit {u.unit_number}</option>)}</select></label><label className="font-semibold">Status filter<select value={statusFilter} onChange={e=>setStatusFilter(e.target.value)} className="input mt-1 font-normal"><option value="">Any status</option>{['upcoming','ongoing','completed','cancelled'].map(s=><option value={s} key={s}>{s}</option>)}</select></label></div>
    {visible.length===0 ? <div className="card text-muted">No events match these filters.</div> : visible.map(event=><button key={event.id} onClick={()=>{setViewing(event);setAttendance([]);setMessage('')}} className="card flex flex-wrap items-center justify-between gap-3 text-left"><div><h2 className="text-xl font-bold">{event.title}</h2><p className="text-muted">Unit {unitNo(event.unit_id)} · {dateLabel(event.starts_at)} · {event.venue}</p></div><span className="chip capitalize">{event.status}</span></button>)}
    <Link to="/attendance" className="text-sm font-semibold underline">Open unit attendance and reports</Link>
  </section>
}
