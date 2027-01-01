import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Bell, Search, Archive, CheckCircle2, Clock3 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'

type Unit = { id: string; unit_number: string }
type Announcement = {
  id: string; publisher_id: string; title: string; description: string; category: string; priority: string;
  published_at: string; archived_at: string | null; all_units: boolean; announcement_units: { unit_id: string }[]
}
type Read = { announcement_id: string }
type AppNotification = { id: string; notification_type: string; title: string; message: string; target_path: string; created_at: string; is_read: boolean }

const categories = ['General','Academic','Event','Camp','Urgent','Rudhir Sena']
const priorities = ['Low','Normal','High','Urgent']

export default function Notifications() {
  const { profile, reload } = useAuth()
  const [units, setUnits] = useState<Unit[]>([])
  const [announcements, setAnnouncements] = useState<Announcement[]>([])
  const [reads, setReads] = useState<Read[]>([])
  const [appNotifications, setAppNotifications] = useState<AppNotification[]>([])
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Announcement>()
  const [creating, setCreating] = useState(false)
  const [allUnits, setAllUnits] = useState(false)
  const [targetUnits, setTargetUnits] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const canPublish = ['admin','po','apo','vs'].includes(profile!.role)

  async function refresh() {
    setLoading(true); setError('')
    const [u, a, r, app] = await Promise.all([
      supabase!.from('units').select('id,unit_number').order('unit_number'),
      supabase!.from('announcements').select('*,announcement_units(unit_id)').order('published_at',{ascending:false}),
      supabase!.from('announcement_reads').select('announcement_id'),
      supabase!.from('app_notifications').select('id,notification_type,title,message,target_path,created_at,is_read').order('created_at',{ascending:false}),
    ])
    if (u.error || a.error || r.error || app.error) setError(u.error?.message ?? a.error?.message ?? r.error?.message ?? app.error?.message ?? 'Could not load notifications')
    else {
      let permitted=(u.data ?? []) as Unit[]
      if(profile!.role==='volunteer') permitted=permitted.filter(unit=>unit.id===profile!.unit_id)
      else if(profile!.role!=='admin'){
        const assignments=await supabase!.from('staff_assignments').select('unit_id').eq('profile_id',profile!.id)
        if(assignments.error) setError(assignments.error.message)
        const ids=new Set((assignments.data ?? []).map(x=>x.unit_id))
        permitted=permitted.filter(unit=>ids.has(unit.id))
      }
      setUnits(permitted)
      setAnnouncements((a.data ?? []) as Announcement[])
      setReads((r.data ?? []) as Read[])
      setAppNotifications((app.data ?? []) as AppNotification[])
    }
    setLoading(false)
  }

  useEffect(()=>{void refresh()},[])
  const readIds=new Set(reads.map(r=>r.announcement_id))
  const visible=useMemo(()=>{
    const normalized=query.trim().toLowerCase()
    return announcements.filter(a=>(!normalized||`${a.title} ${a.description} ${a.category}`.toLowerCase().includes(normalized)))
  },[announcements,query])
  const unread=visible.filter(a=>!a.archived_at&&!readIds.has(a.id)).length

  async function markRead(id:string) {
    if(readIds.has(id)) return
    const result=await supabase!.from('announcement_reads').insert({announcement_id:id,profile_id:profile!.id}).select('announcement_id').single()
    if(result.error) setError(result.error.message)
    else setReads(current=>[...current,{announcement_id:id}])
  }

  async function markAppRead(item: AppNotification) {
    if (item.is_read) return
    const result = await supabase!.from('app_notifications').update({ is_read: true, read_at: new Date().toISOString() }).eq('id',item.id).select('id').single()
    if (result.error) setError(`Notification was not marked read: ${result.error.message}`)
    else setAppNotifications(current => current.map(row => row.id === item.id ? { ...row, is_read: true } : row))
  }

  async function save(e:FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true); setError(''); setMessage('')
    const form=new FormData(e.currentTarget)
    if(!allUnits && !targetUnits.length){setError('Select at least one unit or choose all units.');setBusy(false);return}
    const row={
      title:String(form.get('title')).trim(),
      description:String(form.get('description')).trim(),
      category:String(form.get('category')),
      priority:String(form.get('priority')),
      published_at:String(form.get('published_at')),
      all_units:profile!.role==='admin'?allUnits:false,
    }
    const table=supabase!.from('announcements')
    const result=editing
      ? await table.update(row).eq('id',editing.id).select('id').single()
      : await table.insert(row).select('id').single()
    if(result.error){setError(`Announcement not saved: ${result.error.message}`);setBusy(false);return}
    const id=result.data.id
    const deleteResult = await supabase!.from('announcement_units').delete().eq('announcement_id',id)
    if(deleteResult.error){setError(`Announcement saved, but previous unit targeting could not be cleared: ${deleteResult.error.message}`);setBusy(false);return}
    if(!row.all_units){
      const unitRows=targetUnits.map(unit_id=>({announcement_id:id,unit_id}))
      const unitsResult=await supabase!.from('announcement_units').insert(unitRows)
      if(unitsResult.error){setError(`Announcement saved, but unit targeting failed: ${unitsResult.error.message}`);setBusy(false);return}
    }
    setBusy(false);setCreating(false);setEditing(undefined);setMessage(editing?'Announcement updated.':'Announcement published.')
    await refresh()
  }

  async function archive(announcement:Announcement) {
    if(!confirm(`Archive "${announcement.title}"? It will remain in history but disappear from unread notifications.`)) return
    const result=await supabase!.from('announcements').update({archived_at:new Date().toISOString()}).eq('id',announcement.id)
    if(result.error)setError(result.error.message)
    else {setMessage('Announcement archived.');await refresh()}
  }

  function startEdit(a:Announcement){
    setCreating(false);setEditing(a);setError('');setMessage('')
    setAllUnits(a.all_units)
    setTargetUnits(a.announcement_units.map(x=>x.unit_id))
  }
  function startCreate(){
    setEditing(undefined);setCreating(true);setError('');setMessage('')
    setAllUnits(profile!.role==='admin')
    setTargetUnits(profile!.unit_id && units.some(unit=>unit.id===profile!.unit_id) ? [profile!.unit_id] : units[0] ? [units[0].id] : [])
  }

  if(loading) return <div className="card">Loading notifications…</div>
  if(creating||editing) return <form onSubmit={save} className="card flex flex-col gap-3">
    <button type="button" className="self-start font-semibold" onClick={()=>{setCreating(false);setEditing(undefined)}}>← Notifications</button>
    <h1 className="text-2xl font-bold">{editing?'Edit announcement':'New announcement'}</h1>
    {error&&<p role="alert" className="font-semibold text-red-600">{error}</p>}
    <label className="font-semibold">Title<input name="title" required maxLength={160} defaultValue={editing?.title} className="input mt-1"/></label>
    <label className="font-semibold">Description<textarea name="description" required rows={5} defaultValue={editing?.description} className="input mt-1"/></label>
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="font-semibold">Category<select name="category" defaultValue={editing?.category??'General'} className="input mt-1">{categories.map(x=><option key={x}>{x}</option>)}</select></label>
      <label className="font-semibold">Priority<select name="priority" defaultValue={editing?.priority??'Normal'} className="input mt-1">{priorities.map(x=><option key={x}>{x}</option>)}</select></label>
      <label className="font-semibold">Publish date and time<input name="published_at" type="datetime-local" required defaultValue={editing?new Date(new Date(editing.published_at).getTime()-new Date(editing.published_at).getTimezoneOffset()*60000).toISOString().slice(0,16):new Date().toLocaleDateString('en-CA')+'T'+new Date().toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})} className="input mt-1"/></label>
    </div>
    {profile!.role==='admin'?<label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={allUnits} onChange={e=>setAllUnits(e.target.checked)}/>Target all NSS units</label>:<p className="text-sm text-muted">Target one or more NSS units you manage.</p>}
    {!allUnits&&<fieldset><legend className="font-semibold">Target units</legend><div className="mt-2 flex flex-wrap gap-3">{units.map(u=><label key={u.id} className="flex gap-2"><input type="checkbox" checked={targetUnits.includes(u.id)} onChange={e=>setTargetUnits(current=>e.target.checked?[...current,u.id]:current.filter(id=>id!==u.id))}/>Unit {u.unit_number}</label>)}</div></fieldset>}
    <div className="flex gap-3"><button className="btn" disabled={busy}>{busy?'Saving…':editing?'Save changes':'Publish announcement'}</button><button type="button" onClick={()=>{setCreating(false);setEditing(undefined)}}>Cancel</button></div>
  </form>

  return <section className="flex flex-col gap-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-sm font-bold uppercase tracking-wider text-muted">Communication</p><h1 className="text-3xl font-bold">Notifications</h1><p className="mt-1 text-muted">{unread} unread announcement{unread===1?'':'s'} · {appNotifications.filter(item=>!item.is_read).length} unread app notification{appNotifications.filter(item=>!item.is_read).length===1?'':'s'}</p></div>
      {canPublish&&<button className="btn" onClick={startCreate}>New announcement</button>}
    </div>
    {error&&<p role="alert" className="rounded-xl bg-rose/50 p-3 font-semibold">{error}</p>}
    {message&&<p role="status" className="rounded-xl bg-lavender p-3 font-semibold">{message}</p>}
    {appNotifications.length>0&&<section className="flex flex-col gap-3"><h2 className="text-xl font-bold">App notifications</h2>{appNotifications.map(item=>{
      const target=item.target_path.startsWith('/')&&!item.target_path.startsWith('//')?item.target_path:'/notifications'
      return <article key={item.id} className={`card ${!item.is_read?'border-l-4 border-lavender':''}`}>
        <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><h3 className="text-lg font-bold">{item.title}</h3>{!item.is_read&&<span className="chip bg-lavender">Unread</span>}</div>
          <p className="mt-1 whitespace-pre-wrap text-muted">{item.message}</p>
          <p className="mt-2 text-sm text-muted">{item.notification_type.replaceAll('_',' ')} · {new Date(item.created_at).toLocaleString()}</p>
        </div><div className="flex gap-3"><Link className="btn" to={target} onClick={()=>void markAppRead(item)}>Open</Link>{!item.is_read&&<button className="font-semibold" onClick={()=>void markAppRead(item)}>Mark read</button>}</div></div>
      </article>
    })}</section>}
    <label className="relative"><Search size={18} className="absolute left-3 top-3 text-muted"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search announcement history" className="input pl-10"/></label>
    {visible.length===0?<div className="card text-muted">No announcements match this search.</div>:visible.map(a=>{
      const unread=!a.archived_at&&!readIds.has(a.id)
      const canManage=profile!.role==='admin'||a.publisher_id===profile!.id
      const targets=a.all_units?'All NSS units':a.announcement_units.map(x=>units.find(u=>u.id===x.unit_id)?.unit_number).filter(Boolean).map(n=>`Unit ${n}`).join(', ')
      return <article key={a.id} className={`card ${unread?'border-l-4 border-lavender':''}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {unread?<Bell size={18} className="text-ink"/>:readIds.has(a.id)?<CheckCircle2 size={18} className="text-muted"/>:<Archive size={18} className="text-muted"/>}
              <h2 className="text-xl font-bold">{a.title}</h2>
              {unread&&<span className="chip bg-lavender">Unread</span>}
            </div>
            <p className="mt-2 whitespace-pre-wrap">{a.description}</p>
            <p className="mt-3 flex flex-wrap gap-2 text-sm text-muted"><span>{a.category}</span><span>·</span><span>{a.priority} priority</span><span>·</span><span>{targets||'Target units unavailable'}</span></p>
            <p className="mt-1 flex items-center gap-1 text-sm text-muted"><Clock3 size={14}/>{new Date(a.published_at).toLocaleString()} {a.archived_at&&'· Archived'}</p>
          </div>
          {!readIds.has(a.id)&&!a.archived_at&&<button className="btn" onClick={()=>void markRead(a.id)}>Mark read</button>}
        </div>
        {canManage&&!a.archived_at&&<div className="mt-4 flex flex-wrap gap-3"><button className="font-semibold" onClick={()=>startEdit(a)}>Edit</button><button className="font-semibold text-muted" onClick={()=>void archive(a)}>Archive</button></div>}
      </article>
    })}
  </section>
}
