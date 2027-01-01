import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { downloadCsv } from '../lib/export'

type EventInfo = { id: string; title: string; venue: string | null; starts_at: string; ends_at: string | null; status: string; actual_details: string | null; activity_hours: number; media_paths: string[] }
type Activity = { status: string; activity_hours: number; marked_at: string; events: EventInfo | null }
export default function VolunteerActivity() {
  const { profile } = useAuth()
  const [rows, setRows] = useState<Activity[]>([])
  const [photos, setPhotos] = useState<Record<string,string>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    async function load() {
      setLoading(true)
      const mine = await supabase!.from('volunteers').select('id').eq('profile_id', profile!.id).maybeSingle()
      if (mine.error) { if(live){setError(mine.error.message);setLoading(false)}; return }
      if (!mine.data) { if(live) setLoading(false); return }
      const result = await supabase!.from('attendance').select('status,activity_hours,marked_at,events(id,title,venue,starts_at,ends_at,status,actual_details,activity_hours,media_paths)').eq('volunteer_id', mine.data.id).order('marked_at', {ascending:false})
      if (!live) return
      if (result.error) { setError(result.error.message); setLoading(false); return }
      const data = (result.data ?? []) as unknown as Activity[]
      setRows(data)
      const paths = [...new Set(data.flatMap(x => (x.events?.media_paths ?? []).filter(p => /\.(jpe?g|png|webp)$/i.test(p))))]
      if (paths.length) {
        const signed = await supabase!.storage.from('event-media').createSignedUrls(paths, 3600)
        if (live) { const next: Record<string,string> = {}; (signed.data ?? []).forEach((item,i)=>{if(item.signedUrl) next[paths[i]]=item.signedUrl}); setPhotos(next) }
      }
      setLoading(false)
    }
    void load()
    return () => { live = false }
  }, [profile!.id])
  const totalHours = rows.reduce((sum,row)=>sum+Number(row.activity_hours),0)
  const attended = rows.filter(row=>['present','late','on_duty'].includes(row.status)).length
  const csvRows = useMemo(() => [['Event','Date','Venue','Status','Credited hours','Event details'], ...rows.map(row=>[row.events?.title ?? '',row.events ? new Date(row.events.starts_at).toLocaleString() : '',row.events?.venue ?? '',row.status,Number(row.activity_hours),row.events?.actual_details ?? ''])], [rows])
  if (loading) return <section className="card">Loading your activity…</section>
  if (error) return <section className="card" role="alert">Could not load activity history: {error}</section>
  return <section className="flex flex-col gap-3">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-2xl font-bold">My activity hours</h2><p className="text-muted">Hours are credited after an event is completed.</p></div><div className="flex flex-wrap gap-2"><button className="btn" onClick={()=>downloadCsv('my-nss-activity.csv',csvRows)}>Download Excel (CSV)</button><button className="btn" onClick={()=>window.print()}>Download PDF</button></div></div>
    <div className="grid grid-cols-2 gap-2"><div className="tile bg-lavender"><div className="text-3xl font-bold">{totalHours.toFixed(2)}</div><div className="font-medium">Activity hours</div></div><div className="tile bg-sky"><div className="text-3xl font-bold">{attended}</div><div className="font-medium">Events attended</div></div></div>
    {rows.length===0 ? <div className="card text-muted">No attendance history yet. Your marked events will show here.</div> : <div className="print-area flex flex-col gap-3"><div className="hidden print:block"><h1 className="text-2xl font-bold">NSS LAB · Personal Activity Report</h1><p>{profile!.full_name} · {profile!.email}</p><p>Total activity hours: {totalHours.toFixed(2)} · Events attended: {attended}</p></div>{rows.map((row,index)=>{const event=row.events;return <article key={`${event?.id ?? index}-${row.marked_at}`} className="card"><div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-lg font-bold">{event?.title ?? 'Event'}</h3><p className="text-muted">{event ? new Date(event.starts_at).toLocaleString() : ''} · {event?.venue ?? ''}</p></div><div className="text-right"><span className="chip capitalize">{row.status.replace('_',' ')}</span><p className="mt-1 font-bold">{Number(row.activity_hours).toFixed(2)} hours</p></div></div>{event?.actual_details && <p className="mt-3 whitespace-pre-wrap">{event.actual_details}</p>}{event && <div className="mt-3 flex flex-wrap items-center gap-3"><Link className="text-sm font-semibold underline" to={`/events?event=${event.id}`}>Event details and report</Link>{(event.media_paths ?? []).filter(p=>photos[p]).map(path=><a key={path} href={photos[path]} target="_blank" rel="noreferrer"><img src={photos[path]} alt={`${event.title} photograph`} className="size-20 rounded-xl object-cover" /></a>)}</div>}</article>})}</div>}
  </section>
}
