import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { must, useLoad } from '../lib/useLoad'

type Unit = { id: string; unit_number: string }
type Volunteer = { id: string; unit_id: string; full_name: string; admission_number: string }
type Task = {
  id: string
  unit_id: string
  assigned_to: string
  title: string
  description: string
  due_date: string | null
  status: 'assigned' | 'in_progress' | 'completed' | 'cancelled'
  created_at: string
  volunteer: { full_name: string; admission_number: string }[] | null
}
const staffRoles = ['admin', 'po', 'apo', 'vs']
const statusLabel: Record<Task['status'], string> = {
  assigned: 'Assigned',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
}

export default function Tasks() {
  const { profile } = useAuth()
  const canAssign = staffRoles.includes(profile!.role)
  const { data, error, reload } = useLoad(async () => {
    const db = supabase!
    const [taskRows, unitRows, volunteerRows, assignmentRows, mine] = await Promise.all([
      db.from('tasks')
        .select('id,unit_id,assigned_to,title,description,due_date,status,created_at,volunteer:volunteers!tasks_assigned_to_fkey(full_name,admission_number)')
        .order('created_at', { ascending: false }),
      db.from('units').select('id,unit_number').order('unit_number'),
      canAssign
        ? db.from('volunteers').select('id,unit_id,full_name,admission_number').eq('status', 'active').order('full_name')
        : Promise.resolve({ data: [], error: null }),
      canAssign && profile!.role !== 'admin'
        ? db.from('staff_assignments').select('unit_id').eq('profile_id', profile!.id)
        : Promise.resolve({ data: [], error: null }),
      !canAssign
        ? db.from('volunteers').select('id').eq('profile_id', profile!.id).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ])
    const allUnits = must(unitRows) as Unit[]
    const allowedUnitIds = profile!.role === 'admin'
      ? new Set(allUnits.map(unit => unit.id))
      : new Set(must(assignmentRows).map(row => row.unit_id))
    return {
      tasks: must(taskRows) as Task[],
      units: allUnits.filter(unit => allowedUnitIds.has(unit.id)),
      volunteers: must(volunteerRows) as Volunteer[],
      myVolunteerId: mine.data?.id ?? null,
    }
  })
  const [formOpen, setFormOpen] = useState(false)
  const [unitId, setUnitId] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  async function createTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const title = String(form.get('title') ?? '').trim()
    const description = String(form.get('description') ?? '').trim()
    const dueDate = String(form.get('due_date') ?? '')
    const assignedTo = String(form.get('assigned_to') ?? '')
    if (!title || !unitId || !assignedTo) {
      setMessage('Choose a unit and volunteer, then enter a task title.')
      return
    }
    setBusy(true)
    setMessage('')
    const { error: insertError } = await supabase!.from('tasks').insert({
      unit_id: unitId,
      assigned_to: assignedTo,
      title,
      description,
      due_date: dueDate || null,
      assigned_by: profile!.id,
    })
    setBusy(false)
    if (insertError) {
      setMessage(`Task was not assigned: ${insertError.message}`)
      return
    }
    setFormOpen(false)
    setUnitId('')
    setMessage('Task assigned.')
    await reload()
  }

  async function updateStatus(task: Task, status: Task['status']) {
    setMessage('')
    const { data: changed, error: updateError } = await supabase!.from('tasks')
      .update({ status })
      .eq('id', task.id)
      .select('id')
      .maybeSingle()
    if (updateError || !changed) {
      setMessage(`Task status was not changed: ${updateError?.message ?? 'the task is no longer available'}`)
      return
    }
    await reload()
  }

  if (error) return <div className="card">Could not load tasks: {error}</div>
  if (!data) return <div className="card">Loading tasks…</div>

  const assignees = data.volunteers.filter(volunteer => volunteer.unit_id === unitId)
  const unitNumber = (id: string) => data.units.find(unit => unit.id === id)?.unit_number ?? 'Assigned unit'

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-bold uppercase tracking-wider text-muted">NSS workflow</p>
          <h1 className="text-3xl font-bold">Tasks</h1>
          <p className="mt-1 text-muted">{canAssign ? 'Assign and track tasks for your unit.' : 'View tasks assigned to you and update their progress.'}</p>
        </div>
        {canAssign && <button className="btn" onClick={() => { setFormOpen(value => !value); setMessage('') }}>{formOpen ? 'Close' : 'Assign task'}</button>}
      </div>
      {message && <p role="status" className="rounded-xl bg-lavender p-3 font-semibold">{message}</p>}
      {formOpen && canAssign && (
        <form onSubmit={createTask} className="card grid gap-3 sm:grid-cols-2">
          <h2 className="text-xl font-bold sm:col-span-2">New task</h2>
          <label className="font-semibold">NSS unit
            <select required value={unitId} onChange={event => setUnitId(event.target.value)} className="input mt-1 font-normal">
              <option value="" disabled>Select unit</option>
              {data.units.map(unit => <option key={unit.id} value={unit.id}>Unit {unit.unit_number}</option>)}
            </select>
          </label>
          <label className="font-semibold">Assign to
            <select name="assigned_to" required disabled={!unitId} defaultValue="" className="input mt-1 font-normal">
              <option value="" disabled>Select volunteer</option>
              {assignees.map(volunteer => <option key={volunteer.id} value={volunteer.id}>{volunteer.full_name} · {volunteer.admission_number}</option>)}
            </select>
          </label>
          <label className="font-semibold sm:col-span-2">Task title
            <input name="title" required maxLength={160} className="input mt-1 font-normal" />
          </label>
          <label className="font-semibold sm:col-span-2">Details
            <textarea name="description" rows={3} className="input mt-1 font-normal" />
          </label>
          <label className="font-semibold">Due date
            <input name="due_date" type="date" className="input mt-1 font-normal" />
          </label>
          <button className="btn self-end" disabled={busy || assignees.length === 0}>{busy ? 'Assigning…' : 'Assign task'}</button>
          {unitId && assignees.length === 0 && <p className="text-sm text-muted sm:col-span-2">There are no active volunteers in this unit to assign.</p>}
        </form>
      )}
      {data.tasks.length === 0 ? <div className="card text-muted">No tasks to show.</div> : (
        <div className="grid gap-3">
          {data.tasks.map(task => {
            const isAssignee = task.assigned_to === data.myVolunteerId
            const mayUpdate = canAssign || isAssignee
            const statuses: Task['status'][] = canAssign
              ? ['assigned', 'in_progress', 'completed', 'cancelled']
              : ['in_progress', 'completed']
            const volunteer = task.volunteer?.[0]
            return (
              <article key={task.id} className="card flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold">{task.title}</h2>
                    <span className="chip bg-lavender">{statusLabel[task.status]}</span>
                  </div>
                  {task.description && <p className="mt-2 whitespace-pre-wrap text-muted">{task.description}</p>}
                  <p className="mt-2 text-sm text-muted">
                    {volunteer ? `${volunteer.full_name} · ${volunteer.admission_number}` : 'Assigned volunteer'}
                    {' · '}Unit {unitNumber(task.unit_id)}
                    {task.due_date ? ` · Due ${new Date(`${task.due_date}T00:00:00`).toLocaleDateString()}` : ''}
                  </p>
                </div>
                {mayUpdate && task.status !== 'cancelled' && task.status !== 'completed' && (
                  <select
                    aria-label={`Update status for ${task.title}`}
                    value={task.status}
                    onChange={event => void updateStatus(task, event.target.value as Task['status'])}
                    className="input w-auto min-w-40"
                  >
                    {statuses.map(status => <option key={status} value={status}>{statusLabel[status]}</option>)}
                  </select>
                )}
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
