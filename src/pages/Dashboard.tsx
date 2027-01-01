import { useEffect, useState } from 'react'
import { BarChart, Bar, XAxis, YAxis, ResponsiveContainer, Tooltip } from 'recharts'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Link } from 'react-router-dom'
import { Bell } from 'lucide-react'
import { roleLabel } from '../lib/nav'

type Ev = { id: string; title: string; venue: string | null; starts_at: string; status: string }
type Data = { stats: [string, number][]; events: Ev[]; attendance: { name: string; value: number }[] }
const tones = ['bg-sun', 'bg-sky', 'bg-rose', 'bg-lilac']
const day = (d: Date) => d.toDateString()

async function load(volunteer: boolean, uid: string): Promise<Data> {
  const db = supabase!
  const count = async (label: string, table: string, col?: string, val?: string): Promise<[string, number]> => {
    let q = db.from(table).select('*', { count: 'exact', head: true })
    if (col) q = q.eq(col, val!)
    const { count, error } = await q
    if (error) throw error
    return [label, count ?? 0]
  }
  let mine = ''
  if (volunteer) {
    const { data, error } = await db.from('volunteers').select('id').eq('profile_id', uid).maybeSingle()
    if (error) throw error
    mine = data?.id ?? ''
  }
  const statuses = ['present', 'late', 'on_duty', 'absent']
  const [stats, ev, att, hours] = await Promise.all([
    Promise.all(volunteer
      ? [count('Total events', 'events'), count('Upcoming events', 'events', 'status', 'upcoming'), count('Completed events', 'events', 'status', 'completed'),
         count('My permission requests', 'report_permission_requests', 'status', 'pending'), count('My reports to review', 'reports', 'status', 'pending'), count('Open blood requests', 'blood_requests', 'status', 'open')]
      : [count('Total volunteers', 'volunteers'), count('Active volunteers', 'volunteers', 'status', 'active'), count('NSS units', 'units'),
         count('Total events', 'events'), count('Upcoming events', 'events', 'status', 'upcoming'), count('Completed events', 'events', 'status', 'completed'),
         count('Pending permissions', 'report_permission_requests', 'status', 'pending'), count('Reports to review', 'reports', 'status', 'pending'), count('Open blood requests', 'blood_requests', 'status', 'open')]),
    db.from('events').select('id,title,venue,starts_at,status')
      .gte('starts_at', new Date(new Date().setHours(0, 0, 0, 0)).toISOString()).order('starts_at').limit(50),
    volunteer && !mine ? Promise.resolve([] as [string, number][])
      : Promise.all(statuses.map(async s => {
          let q = db.from('attendance').select('*', { count: 'exact', head: true }).eq('status', s)
          if (mine) q = q.eq('volunteer_id', mine)
          const { count, error } = await q
          if (error) throw error
          return [s, count ?? 0] as [string, number]
        })),
    volunteer && mine
      ? db.from('attendance').select('activity_hours').eq('volunteer_id', mine)
      : Promise.resolve({ data: [] as { activity_hours: number }[], error: null }),
  ])
  if (ev.error) throw ev.error
  if (hours.error) throw hours.error
  if (volunteer) stats.push(['My activity hours', Number((hours.data ?? []).reduce((sum, row) => sum + Number(row.activity_hours), 0).toFixed(2))])
  return { stats, events: ev.data, attendance: att.map(([s, value]) => ({ name: s.replace('_', ' '), value })) }
}

export default function Dashboard() {
  const { profile } = useAuth()
  const [data, setData] = useState<Data>()
  const [notices, setNotices] = useState<{id:string;title:string;priority:string;published_at:string}[]>([])
  const [unreadNotices, setUnreadNotices] = useState(0)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState(day(new Date()))
  const volunteer = profile!.role === 'volunteer'
  const fetchData = () => { setError(''); load(volunteer, profile!.id).then(setData, e => setError(e.message)) }
  useEffect(fetchData, [profile!.id, volunteer])
  useEffect(() => {
    let live=true
    async function loadAnnouncements(){
      const [a,r]=await Promise.all([
        supabase!.from('announcements').select('id,title,priority,published_at').is('archived_at',null).lte('published_at',new Date().toISOString()).order('published_at',{ascending:false}).limit(3),
        supabase!.from('announcement_reads').select('announcement_id'),
      ])
      if(!live)return
      if(!a.error){
        setNotices(a.data??[])
        if(!r.error){
          const readIds=new Set((r.data??[]).map(x=>x.announcement_id))
          setUnreadNotices((a.data??[]).filter(x=>!readIds.has(x.id)).length)
        }
      }
    }
    void loadAnnouncements()
    return()=>{live=false}
  },[profile!.id])

  if (error) return <div className="card"><p role="alert">Could not load the dashboard: {error}</p><button className="btn mt-3" onClick={fetchData}>Try again</button></div>
  if (!data) return <div className="card animate-pulse">Loading dashboard…</div>

  const week = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return d })
  const dayEvents = data.events.filter(e => day(new Date(e.starts_at)) === selected)
  const next = data.events.find(e => e.status === 'upcoming')
  const marked = data.attendance.reduce((a, b) => a + b.value, 0)

  return (
    <div className="grid gap-5 xl:grid-cols-[1.4fr_1fr]">
      <div className="flex min-w-0 flex-col gap-5">
        <section className="tile relative min-h-40 overflow-hidden bg-lavender">
          <div className="relative z-10 max-w-[70%]">
            <h1 className="text-3xl font-bold leading-none">{next ? next.title : 'No upcoming event'}</h1>
            <p className="mt-3 font-medium">{next ? `${new Date(next.starts_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}${next.venue ? ` · ${next.venue}` : ''}` : 'New events will show here.'}</p>
          </div>
          <div className="absolute -right-5 -top-4 size-28 rounded-full border-[26px] border-sun" />
          <div className="absolute bottom-3 right-14 size-14 rounded-2xl bg-ink/60" />
        </section>

        <section className="card">
          <div className="flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-xl font-bold"><Bell size={20}/>Announcements {unreadNotices>0&&<span className="grid size-6 place-items-center rounded-full bg-rose text-xs">{unreadNotices}</span>}</h2>
            <Link to="/notifications" className="text-sm font-semibold underline">View all</Link>
          </div>
          {notices.length===0?<p className="mt-3 text-muted">No announcements.</p>:<div className="mt-3 flex flex-col gap-2">{notices.map(n=><Link key={n.id} to="/notifications" className="flex items-center justify-between gap-3 rounded-2xl bg-canvas px-4 py-3"><div><div className="font-bold">{n.title}</div><div className="text-sm text-muted">{new Date(n.published_at).toLocaleDateString()}</div></div><span className="chip bg-lavender">{n.priority}</span></Link>)}</div>}
        </section>

        <div className="grid grid-cols-7 gap-1.5">
          {week.map(d => {
            const on = day(d) === selected
            const has = data.events.some(e => day(new Date(e.starts_at)) === day(d))
            return (
              <button key={day(d)} onClick={() => setSelected(day(d))} aria-pressed={on}
                className={`flex flex-col items-center rounded-full border py-2 ${on ? 'border-ink bg-ink text-white' : 'border-line'}`}>
                <span className={`size-1.5 rounded-full ${has ? 'bg-current' : ''}`} />
                <span className={`text-sm ${on ? '' : 'text-muted'}`}>{d.toLocaleDateString('en-GB', { weekday: 'short' })}</span>
                <span className="font-semibold">{d.getDate()}</span>
              </button>
            )
          })}
        </div>

        <h2 className="text-2xl font-bold">Your plan</h2>
        {dayEvents.length === 0 ? <div className="card text-muted">Nothing scheduled for this day.</div> : (
          <div className="grid grid-cols-2 gap-2">
            {dayEvents.map((e, i) => (
              <article key={e.id} className={`tile ${tones[i % tones.length]}`}>
                <span className="chip capitalize">{e.status}</span>
                <h3 className="mt-4 text-xl font-bold">{e.title}</h3>
                <p>{new Date(e.starts_at).toLocaleTimeString('en-GB', { timeStyle: 'short' })}</p>
                <p>{e.venue}</p>
              </article>
            ))}
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-5">
        <div className="flex flex-wrap items-end justify-between gap-2"><h1 className="text-2xl font-bold">{roleLabel[profile!.role]} dashboard</h1><div className="flex flex-wrap gap-2">
          <Link to={volunteer ? '/my-activity' : '/reports'} className="btn">{volunteer ? 'My activity' : 'Reports'}</Link>
          <Link to="/rudhir-sena" className="btn">Rudhira Sena</Link>
        </div></div>
        <div className="grid grid-cols-2 gap-2">
          {data.stats.map(([label, n], i) => (
            <div key={label} className={`tile ${tones[i % tones.length]}`}>
              <div className="text-3xl font-bold">{n}</div><div className="font-medium">{label}</div>
            </div>
          ))}
        </div>
        <section className="card">
          <h2 className="mb-3 text-xl font-bold">{volunteer ? 'My attendance' : 'Attendance overview'}</h2>
          {marked === 0 ? <p className="text-muted">No attendance marked yet.</p> : (
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={data.attendance}>
                <XAxis dataKey="name" axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} width={28} axisLine={false} tickLine={false} />
                <Tooltip />
                <Bar dataKey="value" name="Records" fill="#B3A1FF" radius={12} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </section>
      </div>
    </div>
  )
}
