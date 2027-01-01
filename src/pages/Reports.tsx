import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useLoad, must } from '../lib/useLoad'
import Field from '../components/Field'
import ReportSheet, { type Sheet } from '../components/ReportSheet'

type Report = Sheet & { id: string; unit_id: string; photos: string[] }
type Req = { id: string; reason: string; status: string; volunteers: { full_name: string } | null; reports: unknown }
const blank = () => ({ report_date: new Date().toLocaleDateString('en-CA'), duration_hours: '', participants: '', program: '', highlights: '' })

async function toJpeg(file: File) {
  const img = await createImageBitmap(file)
  const k = Math.min(1, 1600 / Math.max(img.width, img.height))
  const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return new Promise<Blob>((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('Could not read image')), 'image/jpeg', 0.85))
}

export default function Reports() {
  const { profile } = useAuth()
  const volunteer = profile!.role === 'volunteer'
  const { data, error, reload } = useLoad(async () => {
    const db = supabase!
    const [reports, requests, units, mine, me] = await Promise.all([
      db.from('reports').select('*').order('report_date', { ascending: false }),
      db.from('report_permission_requests').select('id, reason, status, volunteers(full_name), reports(id)').order('created_at', { ascending: false }),
      db.from('units').select('*').order('unit_number'),
      db.from('staff_assignments').select('unit_id').eq('profile_id', profile!.id),
      db.from('volunteers').select('id, unit_id, volunteer_designations(level, designations(name))').eq('profile_id', profile!.id).maybeSingle(),
    ])
    if (me.error) throw new Error(me.error.message)
    const vol = me.data as unknown as { id: string; unit_id: string; volunteer_designations: { level: string; designations: { name: string } }[] } | null
    const own = new Set(must(mine).map(m => m.unit_id))
    const all = must(units)
    return { reports: must(reports) as Report[], requests: must(requests) as unknown as Req[], vol,
      units: profile!.role === 'admin' ? all : all.filter(u => volunteer ? u.id === vol?.unit_id : own.has(u.id)),
      docHead: !!vol?.volunteer_designations.some(d => d.level === 'head' && d.designations.name === 'Documentation Head') }
  })
  const [form, setForm] = useState<Sheet & { id?: string; unit_id: string; photos: string[]; permission_id?: string }>()
  const [urls, setUrls] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const paths = form?.photos.join() ?? ''
  useEffect(() => {
    let live = true
    if (!paths) return setUrls([])
    supabase!.storage.from('report-photos').createSignedUrls(paths.split(','), 3600).then(({ data, error }) => {
      if (!live) return
      if (error) setMsg(`Photos did not load: ${error.message}`)
      setUrls(data?.flatMap(d => d.signedUrl ? [d.signedUrl] : []) ?? [])
    })
    return () => { live = false }
  }, [paths])

  if (error) return <div className="card">Could not load reports: {error}</div>
  if (!data) return <div className="card">Loading…</div>
  const unused = data.requests.find(r => r.status === 'approved' && (!r.reports || (Array.isArray(r.reports) && !r.reports.length)))
  const canCreate = data.units.length > 0 && (!volunteer || data.docHead || !!unused)
  const start = () => { setMsg(''); setForm({ ...blank(), unit_id: data.units[0].id, photos: [], permission_id: volunteer && !data.docHead ? unused?.id : undefined }) }
  const set = (k: string, v: string) => setForm(f => f && { ...f, [k]: v })

  async function addPhotos(files: FileList | null) {
    if (!files || !form) return
    setBusy(true); setMsg('')
    try {
      for (const file of Array.from(files)) {
        const path = `${form.unit_id}/${profile!.id}/${crypto.randomUUID()}.jpg`
        const { error } = await supabase!.storage.from('report-photos').upload(path, await toJpeg(file), { contentType: 'image/jpeg' })
        if (error) throw error
        setForm(f => f && { ...f, photos: [...f.photos, path] })
      }
    } catch (e) { setMsg(`Photo not added: ${(e as Error).message}`) }
    setBusy(false)
  }
  async function save(e: FormEvent) {
    e.preventDefault()
    const { id, unit_id, permission_id, report_date, duration_hours, participants, program, highlights, photos } = form!
    const row = { report_date, duration_hours: Number(duration_hours), participants: Number(participants), program, highlights, photos }
    setBusy(true)
    const t = supabase!.from('reports')
    const res = id ? await t.update(row).eq('id', id).select('id').single() : await t.insert({ ...row, unit_id, permission_id }).select('id').single()
    setBusy(false)
    if (res.error) return setMsg(`Not saved: ${res.error.message}`)
    setForm(f => f && { ...f, id: res.data.id }); setMsg('Report saved'); void reload()
  }
  async function request(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const el = e.currentTarget
    const { error } = await supabase!.from('report_permission_requests').insert({ volunteer_id: data!.vol!.id, reason: String(new FormData(el).get('reason')).trim() })
    setMsg(error ? `Not sent: ${error.message}` : 'Request sent')
    if (!error) { el.reset(); void reload() }
  }
  async function decide(id: string, status: 'approved' | 'rejected') {
    const { error } = await supabase!.from('report_permission_requests').update({ status }).eq('id', id)
    setMsg(error ? `Not updated: ${error.message}` : `Request ${status}`); void reload()
  }

  if (form) return (
    <div className="grid gap-4 xl:grid-cols-2">
      <form onSubmit={save} className="card flex flex-col gap-3">
        <button type="button" className="self-start font-semibold" onClick={() => setForm(undefined)}>← All reports</button>
        <label className="font-semibold">NSS unit<select value={form.unit_id} disabled={!!form.id || !!form.photos.length} onChange={e => set('unit_id', e.target.value)} className="input mt-1 font-normal">
          {data.units.map(u => <option key={u.id} value={u.id}>Unit {u.unit_number}</option>)}</select></label>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date" type="date" required value={form.report_date} onChange={e => set('report_date', e.target.value)} />
          <Field label="Duration (hours)" type="number" min="0.5" step="0.5" required value={form.duration_hours} onChange={e => set('duration_hours', e.target.value)} />
        </div>
        <Field label="No. of volunteers participated" type="number" min="0" required value={form.participants} onChange={e => set('participants', e.target.value)} />
        <Field label="Program" required maxLength={200} value={form.program} onChange={e => set('program', e.target.value)} />
        <label className="font-semibold">Highlights of program<textarea required rows={8} value={form.highlights} onChange={e => set('highlights', e.target.value)} className="input mt-1 font-normal" /></label>
        <label className="font-semibold">Photographs<input type="file" accept="image/*" multiple disabled={busy} onChange={e => { void addPhotos(e.target.files); e.target.value = '' }} className="input mt-1 font-normal" /></label>
        <div className="flex flex-wrap gap-2">{form.photos.map((p, i) => <button type="button" key={p} className="rounded-full bg-lilac px-3 py-1 text-sm" onClick={() => setForm({ ...form, photos: form.photos.filter(x => x !== p) })}>Remove photo {i + 1}</button>)}</div>
        <div className="flex flex-wrap gap-3">
          <button className="btn" disabled={busy}>{busy ? 'Working…' : 'Save report'}</button>
          <button type="button" className="btn" disabled={busy || urls.length !== form.photos.length} onClick={() => window.print()}>Download PDF</button>
        </div>
        <p className="text-sm text-muted">In the print window choose “Save as PDF”.</p>
        {msg && <p role="status" className="font-semibold">{msg}</p>}
      </form>
      <div className="print-area overflow-auto rounded-3xl"><div className="[&_.sheet]:[zoom:0.43] sm:[&_.sheet]:[zoom:0.65]"><ReportSheet r={form} photos={urls} /></div></div>
    </div>
  )

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between"><h1 className="text-2xl font-bold">Reports</h1>{canCreate && <button className="btn" onClick={start}>New report</button>}</div>
      {msg && <p role="status" className="font-semibold">{msg}</p>}
      {volunteer && !data.docHead && !unused && data.vol && (
        <form onSubmit={request} className="card flex flex-wrap items-end gap-3">
          <div className="min-w-60 flex-1"><Field label="Which programme do you want to report on?" name="reason" required maxLength={300} /></div>
          <button className="btn">Request permission</button>
        </form>
      )}
      {data.requests.map(r => (
        <div key={r.id} className="tile flex flex-wrap items-center justify-between gap-3 bg-lilac">
          <div><div className="font-bold">{r.volunteers?.full_name ?? 'My request'}</div><div>{r.reason} · <span className="capitalize">{r.status}</span></div></div>
          {r.status === 'pending' && (profile!.role === 'po' || profile!.role === 'apo' || profile!.role === 'vs') && <div className="flex gap-2"><button className="btn" onClick={() => decide(r.id, 'approved')}>Approve</button><button onClick={() => decide(r.id, 'rejected')}>Reject</button></div>}
        </div>
      ))}
      {data.reports.length === 0 && <div className="card text-muted">No reports yet.</div>}
      {data.reports.map(r => (
        <button key={r.id} className="card text-left" onClick={() => { setMsg(''); setForm(r) }}>
          <div className="text-lg font-bold">{r.program}</div><div className="text-muted">{r.report_date.split('-').reverse().join('/')} · {r.participants} volunteers</div>
        </button>
      ))}
    </div>
  )
}
