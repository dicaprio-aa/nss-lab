import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth, type Role } from '../lib/auth'
import { useLoad, must } from '../lib/useLoad'
import Field from '../components/Field'
import ReportSheet, { type Sheet } from '../components/ReportSheet'

type EventOption = { id: string; unit_id: string; title: string; venue: string | null; starts_at: string; report_submission_enabled: boolean }
type Report = Sheet & {
  id: string
  unit_id: string
  event_id: string | null
  permission_id: string | null
  created_by: string
  status: 'draft' | 'pending' | 'approved' | 'rejected' | 'correction_requested'
  photos: string[]
  documents: string[]
  review_reason: string | null
  events: { title: string; venue: string | null } | null
}
type Request = {
  id: string
  event_id: string
  reason: string
  status: string
  volunteers: { full_name: string } | null
  events: { title: string } | null
  reports: { id: string }[] | { id: string } | null
}
type Volunteer = { id: string; unit_id: string }
type Draft = Sheet & { id?: string; unit_id: string; event_id: string; photos: string[]; documents: string[]; permission_id?: string | null }
type Unit = { id: string; unit_number: string }

const staff: Role[] = ['admin','po','apo','vs']
const blank = () => ({ report_date: new Date().toLocaleDateString('en-CA'), duration_hours: '', participants: '', program: '', highlights: '', objectives: '', outcomes: '', conclusion: '' })
const hasReport = (request: Request) => Array.isArray(request.reports) ? request.reports.length > 0 : !!request.reports

async function toJpeg(file: File) {
  const img = await createImageBitmap(file)
  const k = Math.min(1, 1600 / Math.max(img.width, img.height))
  const c = document.createElement('canvas')
  c.width = img.width * k
  c.height = img.height * k
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return new Promise<Blob>((ok, no) => c.toBlob(blob => blob ? ok(blob) : no(new Error('Could not read image')), 'image/jpeg', 0.85))
}

export default function Reports() {
  const { profile } = useAuth()
  const volunteer = profile!.role === 'volunteer'
  const canReview = staff.includes(profile!.role)
  const { data, error, reload } = useLoad(async () => {
    const db = supabase!
    const [reports, requests, units, assignments, mine, events] = await Promise.all([
      db.from('reports').select('*,events(title,venue)').order('report_date', { ascending: false }),
      db.from('report_permission_requests').select('id,event_id,reason,status,volunteers(full_name),events(title),reports(id)').order('created_at', { ascending: false }),
      db.from('units').select('id,unit_number').order('unit_number'),
      db.from('staff_assignments').select('unit_id').eq('profile_id', profile!.id),
      db.from('volunteers').select('id,unit_id').eq('profile_id', profile!.id).maybeSingle(),
      db.from('events').select('id,unit_id,title,venue,starts_at,report_submission_enabled').order('starts_at', { ascending: false }),
    ])
    if (mine.error) throw new Error(mine.error.message)
    const volunteerRow = mine.data as Volunteer | null
    const own = new Set(must(assignments).map(row => row.unit_id))
    const allUnits = must(units) as Unit[]
    const availableUnits = profile!.role === 'admin' ? allUnits : allUnits.filter(unit => volunteer ? unit.id === volunteerRow?.unit_id : own.has(unit.id))
    const allowedIds = new Set(availableUnits.map(unit => unit.id))
    return {
      reports: must(reports) as unknown as Report[],
      requests: must(requests) as unknown as Request[],
      units: availableUnits,
      volunteer: volunteerRow,
      events: (must(events) as EventOption[]).filter(event => allowedIds.has(event.unit_id)),
    }
  })
  const [form, setForm] = useState<Draft>()
  const [viewing, setViewing] = useState<Report>()
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [reviewReason, setReviewReason] = useState('')

  const attachmentKey = form ? [...form.photos, ...form.documents].join('|') : viewing ? [...viewing.photos, ...viewing.documents].join('|') : ''
  useEffect(() => {
    let live = true
    const paths = attachmentKey ? attachmentKey.split('|') : []
    if (!paths.length) { setUrls({}); return }
    supabase!.storage.from('report-photos').createSignedUrls(paths, 3600).then(({ data, error: signingError }) => {
      if (!live) return
      if (signingError) setMsg(`Attachments did not load: ${signingError.message}`)
      const signed: Record<string, string> = {}
      ;(data ?? []).forEach((item, index) => { if (item.signedUrl) signed[paths[index]] = item.signedUrl })
      setUrls(signed)
    })
    return () => { live = false }
  }, [attachmentKey])

  if (error) return <div className="card">Could not load reports: {error}</div>
  if (!data) return <div className="card">Loading…</div>

  const availablePermissions = data.requests.filter(request => request.status === 'approved' && !hasReport(request))
  const permittedEvents = data.events.filter(event => event.report_submission_enabled && availablePermissions.some(request => request.event_id === event.id))
  const requestableEvents = data.events.filter(event => event.report_submission_enabled &&
    !data.requests.some(request => request.event_id === event.id && request.status !== 'rejected'))
  const canCreate = data.units.length > 0 && data.events.length > 0 && (!volunteer || permittedEvents.length > 0)
  const eventTitle = (eventId: string | null) => data.events.find(event => event.id === eventId)?.title ?? ''
  const unitNumber = (unitId: string) => data.units.find(unit => unit.id === unitId)?.unit_number ?? '—'

  function start() {
    setMsg('')
    const event = volunteer ? permittedEvents[0] : data!.events[0]
    if (!event) { setMsg(volunteer ? 'Request and receive permission for an enabled event before submitting a report.' : 'Create an event before creating a report.'); return }
    const permission = availablePermissions.find(request => request.event_id === event.id)
    setForm({ ...blank(), unit_id: event.unit_id, event_id: event.id, photos: [], documents: [], permission_id: permission?.id })
    setViewing(undefined)
  }

  function selectEvent(eventId: string) {
    const event = data!.events.find(item => item.id === eventId)
    const permission = availablePermissions.find(item => item.event_id === eventId)
    if (event) setForm(current => current && { ...current, event_id: eventId, unit_id: event.unit_id, permission_id: permission?.id })
  }

  async function addAttachments(files: FileList | null) {
    if (!files || !form) return
    setBusy(true)
    setMsg('')
    try {
      for (const file of Array.from(files)) {
        if (file.size > 10 * 1024 * 1024) throw new Error(`${file.name} is larger than 10 MB.`)
        const isImage = ['image/jpeg','image/png','image/webp'].includes(file.type)
        if (!isImage && file.type !== 'application/pdf') throw new Error(`${file.name} must be a JPG, PNG, WebP image or PDF.`)
        const extension = isImage ? 'jpg' : 'pdf'
        const path = `${form.unit_id}/${profile!.id}/${crypto.randomUUID()}.${extension}`
        const body = isImage ? await toJpeg(file) : file
        const contentType = isImage ? 'image/jpeg' : 'application/pdf'
        const { error: uploadError } = await supabase!.storage.from('report-photos').upload(path, body, { contentType })
        if (uploadError) throw uploadError
        setForm(current => current && ({ ...current, [isImage ? 'photos' : 'documents']: [...current[isImage ? 'photos' : 'documents'], path] }))
      }
    } catch (uploadError) {
      setMsg(`Attachment not added: ${uploadError instanceof Error ? uploadError.message : 'Unknown error'}`)
    }
    setBusy(false)
  }

  async function removeAttachment(path: string, type: 'photos' | 'documents') {
    if (!form) return
    setBusy(true)
    const { error: removeError } = await supabase!.storage.from('report-photos').remove([path])
    setBusy(false)
    if (removeError) { setMsg(`Attachment was not removed: ${removeError.message}`); return }
    setForm(current => current && ({ ...current, [type]: current[type].filter(item => item !== path) }))
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!form) return
    const submit = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('data-intent') === 'submit'
    if (volunteer && !form.permission_id) {
      setMsg('An approved permission for the selected event is required before submitting.')
      return
    }
    setBusy(true)
    setMsg('')
    const row = {
      event_id: form.event_id,
      report_date: form.report_date,
      duration_hours: Number(form.duration_hours),
      participants: Number(form.participants),
      program: form.program,
      highlights: form.highlights,
      objectives: form.objectives ?? '',
      outcomes: form.outcomes ?? '',
      conclusion: form.conclusion ?? '',
      photos: form.photos,
      documents: form.documents,
    }
    const table = supabase!.from('reports')
    const result = form.id
      ? await table.update(row).eq('id', form.id).select('id').single()
      : await table.insert({ ...row, unit_id: form.unit_id, permission_id: form.permission_id ?? null }).select('id').single()
    if (result.error) { setBusy(false); setMsg(`Report was not saved: ${result.error.message}`); return }
    setForm(current => current && { ...current, id: result.data.id })
    if (submit) {
      const { error: submitError } = await supabase!.rpc('submit_report', { report_id: result.data.id })
      if (submitError) {
        setBusy(false)
        setMsg(`Draft saved, but it was not submitted: ${submitError.message}`)
        void reload()
        return
      }
      setForm(undefined)
      setMsg('Report submitted for review.')
    } else {
      setMsg('Draft saved.')
    }
    setBusy(false)
    void reload()
  }

  async function requestPermission(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const formElement = e.currentTarget
    const formData = new FormData(formElement)
    setBusy(true)
    const { error: requestError } = await supabase!.from('report_permission_requests').insert({
      volunteer_id: data!.volunteer!.id,
      event_id: String(formData.get('event_id')),
      reason: String(formData.get('reason')).trim(),
    })
    setBusy(false)
    setMsg(requestError ? `Permission request was not sent: ${requestError.message}` : 'Permission request sent.')
    if (!requestError) { formElement.reset(); void reload() }
  }

  async function decidePermission(id: string, status: 'approved' | 'rejected') {
    const { error: decisionError } = await supabase!.from('report_permission_requests').update({
      status,
      decided_by: profile!.id,
      decided_at: new Date().toISOString(),
    }).eq('id', id).select('id').single()
    setMsg(decisionError ? `Permission request was not updated: ${decisionError.message}` : `Permission request ${status}.`)
    void reload()
  }

  async function reviewReport(decision: 'approved' | 'rejected' | 'correction_requested') {
    if (!viewing) return
    if (decision !== 'approved' && !reviewReason.trim()) { setMsg('Add a reason before requesting corrections or rejecting a report.'); return }
    setBusy(true)
    const { error: reviewError } = await supabase!.rpc('review_report', {
      report_id: viewing.id,
      decision,
      reason: reviewReason.trim() || null,
    })
    setBusy(false)
    if (reviewError) { setMsg(`Report review was not saved: ${reviewError.message}`); return }
    setMsg(`Report ${decision.replace('_',' ')}.`)
    setViewing(undefined)
    setReviewReason('')
    void reload()
  }

  const renderSheet = (report: Sheet, eventId: string | null, unitId: string, photos: string[]) => (
    <ReportSheet r={{
      ...report,
      event_title: eventTitle(eventId),
      venue: data.events.find(event => event.id === eventId)?.venue ?? null,
      unit_number: unitNumber(unitId),
    }} photos={photos} />
  )

  if (form) return (
    <div className="grid min-w-0 gap-4 xl:grid-cols-2">
      <form onSubmit={save} className="card flex min-w-0 flex-col gap-3">
        <button type="button" className="self-start font-semibold" onClick={() => setForm(undefined)}>← All reports</button>
        <h1 className="text-2xl font-bold">{form.id ? 'Edit report draft' : 'New report'}</h1>
        <label className="font-semibold">Event<select value={form.event_id} disabled={!!form.id} onChange={e => selectEvent(e.target.value)} className="input mt-1 font-normal">
          {data.events.filter(event => !volunteer || permittedEvents.some(option => option.id === event.id) || event.id === form.event_id).map(event => <option key={event.id} value={event.id}>{event.title} · {new Date(event.starts_at).toLocaleDateString()}</option>)}
        </select></label>
        <p className="text-sm text-muted">NSS Unit {unitNumber(form.unit_id)}{volunteer ? ` · ${form.permission_id ? 'Permission approved' : 'Permission required'}` : ''}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Date" type="date" required value={form.report_date} onChange={e => setForm(current => current && ({ ...current, report_date: e.target.value }))} />
          <Field label="Duration (hours)" type="number" min="0.5" step="0.5" required value={form.duration_hours} onChange={e => setForm(current => current && ({ ...current, duration_hours: e.target.value }))} />
        </div>
        <Field label="No. of volunteers participated" type="number" min="0" required value={form.participants} onChange={e => setForm(current => current && ({ ...current, participants: e.target.value }))} />
        <Field label="Program" required maxLength={200} value={form.program} onChange={e => setForm(current => current && ({ ...current, program: e.target.value }))} />
        <label className="font-semibold">Objectives<textarea required maxLength={5000} rows={3} value={form.objectives} onChange={e => setForm(current => current && ({ ...current, objectives: e.target.value }))} className="input mt-1 font-normal" /></label>
        <label className="font-semibold">Highlights of program<textarea required maxLength={10000} rows={6} value={form.highlights} onChange={e => setForm(current => current && ({ ...current, highlights: e.target.value }))} className="input mt-1 font-normal" /></label>
        <label className="font-semibold">Outcomes<textarea required maxLength={5000} rows={3} value={form.outcomes} onChange={e => setForm(current => current && ({ ...current, outcomes: e.target.value }))} className="input mt-1 font-normal" /></label>
        <label className="font-semibold">Conclusion<textarea required maxLength={5000} rows={3} value={form.conclusion} onChange={e => setForm(current => current && ({ ...current, conclusion: e.target.value }))} className="input mt-1 font-normal" /></label>
        <label className="font-semibold">Photographs or PDF attachments<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple disabled={busy} onChange={e => { void addAttachments(e.target.files); e.target.value = '' }} className="input mt-1 font-normal" /></label>
        <div className="flex flex-col gap-2">
          {form.photos.map((path, index) => <div key={path} className="flex items-center justify-between gap-2 rounded-xl bg-lilac px-3 py-2"><span className="truncate text-sm">Photo {index + 1}</span><button type="button" onClick={() => void removeAttachment(path,'photos')}>Remove</button></div>)}
          {form.documents.map((path, index) => <div key={path} className="flex items-center justify-between gap-2 rounded-xl bg-lilac px-3 py-2"><span className="truncate text-sm">PDF {index + 1}</span><button type="button" onClick={() => void removeAttachment(path,'documents')}>Remove</button></div>)}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" data-intent="draft" className="btn" disabled={busy}>{busy ? 'Working…' : 'Save draft'}</button>
          <button type="submit" data-intent="submit" className="btn" disabled={busy || (volunteer && !form.permission_id)}>{busy ? 'Working…' : 'Submit for review'}</button>
          <button type="button" className="btn" disabled={busy || Object.keys(urls).length !== form.photos.length + form.documents.length} onClick={() => window.print()}>Download PDF</button>
        </div>
        <p className="text-sm text-muted">In the print window choose “Save as PDF”. Submitted reports are locked until staff requests corrections.</p>
        {msg && <p role="status" className="font-semibold">{msg}</p>}
      </form>
      <div className="print-area min-w-0 overflow-auto rounded-3xl"><div className="[&_.sheet]:[zoom:0.43] sm:[&_.sheet]:[zoom:0.65]">{renderSheet(form, form.event_id, form.unit_id, form.photos.flatMap(path => urls[path] ? [urls[path]] : []))}</div>
        {form.documents.map(path => urls[path] && <a key={path} href={urls[path]} target="_blank" rel="noreferrer" className="mt-2 block underline">Open attached PDF</a>)}
      </div>
    </div>
  )

  if (viewing) return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><button className="font-semibold" onClick={() => setViewing(undefined)}>← All reports</button><button className="btn" onClick={() => window.print()}>Download PDF</button></div>
      <div className="flex flex-wrap items-center gap-3"><h1 className="text-2xl font-bold">{viewing.program}</h1><span className="chip capitalize">{viewing.status.replace('_',' ')}</span></div>
      {viewing.review_reason && <div className="rounded-xl bg-rose/50 p-3"><strong>Review note:</strong> {viewing.review_reason}</div>}
      <article className="print-area overflow-auto rounded-3xl"><div className="[&_.sheet]:[zoom:0.43] sm:[&_.sheet]:[zoom:0.65]">{renderSheet(viewing, viewing.event_id, viewing.unit_id, viewing.photos.flatMap(path => urls[path] ? [urls[path]] : []))}</div>
        {viewing.documents.map(path => urls[path] && <p key={path} className="mt-3"><a href={urls[path]} target="_blank" rel="noreferrer" className="underline">Open attached PDF</a></p>)}
      </article>
      {canReview && viewing.status === 'pending' && <div className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">Review report</h2>
        <label className="font-semibold">Review note<textarea value={reviewReason} onChange={e => setReviewReason(e.target.value)} maxLength={2000} rows={3} className="input mt-1 font-normal" placeholder="Required for corrections or rejection" /></label>
        <div className="flex flex-wrap gap-2">
          <button className="btn" disabled={busy} onClick={() => void reviewReport('approved')}>Approve</button>
          <button className="btn" disabled={busy || !reviewReason.trim()} onClick={() => void reviewReport('correction_requested')}>Request corrections</button>
          <button className="btn" disabled={busy || !reviewReason.trim()} onClick={() => void reviewReport('rejected')}>Reject</button>
        </div>
      </div>}
      {msg && <p role="status" className="font-semibold">{msg}</p>}
    </section>
  )

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-bold">Reports</h1><p className="mt-1 text-muted">Prepare event reports, submit for review and track decisions.</p></div>{canCreate && <button className="btn" onClick={start}>New report</button>}</div>
      {msg && <p role="status" className="rounded-xl bg-lilac p-3 font-semibold">{msg}</p>}
      {volunteer && data.volunteer && requestableEvents.length > 0 && (
        <form onSubmit={requestPermission} className="card grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="font-semibold">Event<select name="event_id" required className="input mt-1 font-normal">
            {requestableEvents.map(event => <option key={event.id} value={event.id}>{event.title} · {new Date(event.starts_at).toLocaleDateString()}</option>)}
          </select></label>
          <Field label="Why do you want to report on this event?" name="reason" required maxLength={300} />
          <button className="btn" disabled={busy}>{busy ? 'Sending…' : 'Request permission'}</button>
        </form>
      )}
      {volunteer && data.volunteer && data.requests.length > 0 && <section className="flex flex-col gap-2"><h2 className="text-xl font-bold">My report permissions</h2>{data.requests.map(request=><div key={request.id} className="tile flex flex-wrap justify-between gap-2 bg-canvas"><span><strong>{request.events?.title ?? 'Event'}:</strong> {request.reason}</span><span className="chip capitalize">{request.status.replace('_',' ')}</span></div>)}</section>}
      {volunteer && data.volunteer && requestableEvents.length === 0 && data.events.some(event => event.report_submission_enabled) &&
        <p className="card text-muted">You already have an active permission request or an approved report for each enabled event.</p>}
      {canReview && data.requests.filter(request => request.status === 'pending').map(request => (
        <article key={request.id} className="tile flex flex-wrap items-center justify-between gap-3 bg-lilac">
          <div><div className="font-bold">{request.volunteers?.full_name ?? 'Volunteer'} · {request.events?.title ?? 'Event'}</div><div>{request.reason} · Pending</div></div>
          <div className="flex gap-2"><button className="btn" disabled={busy} onClick={() => void decidePermission(request.id,'approved')}>Approve</button><button disabled={busy} onClick={() => void decidePermission(request.id,'rejected')}>Reject</button></div>
        </article>
      ))}
      {data.reports.length === 0 ? <div className="card text-muted">No reports yet.</div> : data.reports.map(report => {
        const canEdit = report.created_by === profile!.id && ['draft','correction_requested'].includes(report.status)
        return <article key={report.id} className="card flex flex-wrap items-center justify-between gap-3">
          <button className="min-w-0 flex-1 text-left" onClick={() => { setMsg(''); setReviewReason(''); setViewing(report) }}>
            <div className="flex flex-wrap items-center gap-2"><h2 className="truncate text-lg font-bold">{report.program}</h2><span className="chip capitalize">{report.status.replace('_',' ')}</span></div>
            <p className="text-muted">{report.events?.title ?? 'Event'} · {report.report_date.split('-').reverse().join('/')} · {report.participants} volunteers · Unit {unitNumber(report.unit_id)}</p>
          </button>
          {canEdit && <button className="btn" onClick={() => { setMsg(''); setForm({ ...report, event_id: report.event_id ?? '', photos: report.photos ?? [], documents: report.documents ?? [] }); setViewing(undefined) }}>Edit draft</button>}
        </article>
      })}
    </section>
  )
}
