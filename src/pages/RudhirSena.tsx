import { useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth, type Role } from '../lib/auth'

type Unit = { id: string; unit_number: string }
type Response = {
  id: string
  volunteer_id: string
  response: 'available' | 'not_available'
  volunteers: { full_name: string; admission_number: string } | null
}
type MyVolunteer = { id: string; unit_id: string; blood_group: string | null }
type BloodRequest = {
  id: string
  unit_id: string | null
  blood_group: string
  hospital_name: string
  location: string
  contact_number: string
  required_date: string
  units_required: number
  details: string
  status: 'open' | 'closed' | 'cancelled'
  created_at: string
  blood_request_responses: Response[]
}

const bloodGroups = ['A+','A-','B+','B-','AB+','AB-','O+','O-']
const managers: Role[] = ['admin','po','apo','vs']

export default function RudhirSena() {
  const { profile } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const [requests, setRequests] = useState<BloodRequest[]>([])
  const [units, setUnits] = useState<Unit[]>([])
  const [myBloodGroup, setMyBloodGroup] = useState('')
  const [myVolunteerId, setMyVolunteerId] = useState('')
  const [creating, setCreating] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const canManage = managers.includes(profile!.role)

  async function refresh() {
    setLoading(true)
    setError('')
    const [requestResult, unitResult, volunteerResult] = await Promise.all([
      supabase!.from('blood_requests')
        .select('id,unit_id,blood_group,hospital_name,location,contact_number,required_date,units_required,details,status,created_at,blood_request_responses(id,volunteer_id,response,volunteers(full_name,admission_number))')
        .order('created_at', { ascending: false }),
      supabase!.from('units').select('id,unit_number').order('unit_number'),
      profile!.role === 'volunteer'
        ? supabase!.from('volunteers').select('id,unit_id,blood_group').eq('profile_id', profile!.id).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ])
    if (requestResult.error || unitResult.error || volunteerResult.error) {
      setError(requestResult.error?.message ?? unitResult.error?.message ?? volunteerResult.error?.message ?? 'Could not load blood requests')
      setLoading(false)
      return
    }

    let permitted = (unitResult.data ?? []) as Unit[]
    if (profile!.role === 'volunteer') {
      const mine = volunteerResult.data as MyVolunteer | null
      permitted = permitted.filter(unit => unit.id === mine?.unit_id)
      setMyBloodGroup(mine?.blood_group ?? '')
      setMyVolunteerId(mine?.id ?? '')
    } else if (profile!.role !== 'admin') {
      const assignmentResult = await supabase!.from('staff_assignments').select('unit_id').eq('profile_id', profile!.id)
      if (assignmentResult.error) {
        setError(assignmentResult.error.message)
        setLoading(false)
        return
      }
      const ids = new Set((assignmentResult.data ?? []).map(row => row.unit_id))
      permitted = permitted.filter(unit => ids.has(unit.id))
    }
    setUnits(permitted)
    setRequests((requestResult.data ?? []) as unknown as BloodRequest[])
    setLoading(false)
  }

  useEffect(() => { void refresh() }, [profile!.id, profile!.role])

  async function createRequest(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    const form = new FormData(e.currentTarget)
    const unitId = String(form.get('unit_id') ?? '')
    const { error: saveError } = await supabase!.from('blood_requests').insert({
      unit_id: unitId || null,
      blood_group: String(form.get('blood_group')),
      hospital_name: String(form.get('hospital_name')).trim(),
      location: String(form.get('location')).trim(),
      contact_number: String(form.get('contact_number')).trim(),
      required_date: String(form.get('required_date')),
      units_required: Number(form.get('units_required')),
      details: String(form.get('details') ?? '').trim(),
    })
    setBusy(false)
    if (saveError) {
      setError(`Blood request was not created: ${saveError.message}`)
      return
    }
    setCreating(false)
    setMessage('Blood request created. Matching active volunteers were notified.')
    await refresh()
  }

  async function respond(request: BloodRequest, response: Response['response']) {
    setBusy(true)
    setError('')
    setMessage('')
    const { error: responseError } = await supabase!.from('blood_request_responses').upsert({
      request_id: request.id,
      volunteer_id: myVolunteerId,
      response,
    }, { onConflict: 'request_id,volunteer_id' })
    setBusy(false)
    if (responseError) {
      setError(`Response was not saved: ${responseError.message}`)
      return
    }
    setMessage('Your response was saved.')
    await refresh()
  }

  async function updateStatus(request: BloodRequest, status: BloodRequest['status']) {
    if (!window.confirm(`${status === 'closed' ? 'Close' : 'Cancel'} this blood request?`)) return
    setBusy(true)
    const { error: updateError } = await supabase!.from('blood_requests').update({ status }).eq('id', request.id).select('id').single()
    setBusy(false)
    if (updateError) {
      setError(`Request status was not changed: ${updateError.message}`)
      return
    }
    setMessage(`Request ${status}.`)
    await refresh()
  }

  const requestedId = searchParams.get('request')
  useEffect(() => {
    if (requestedId && requests.some(request => request.id === requestedId)) {
      document.getElementById(`blood-request-${requestedId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      setSearchParams({}, { replace: true })
    }
  }, [requestedId, requests, setSearchParams])

  if (loading) return <div className="card">Loading Rudhira Sena…</div>

  return (
    <section className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-bold uppercase tracking-wider text-muted">Community support</p>
          <h1 className="text-3xl font-bold">Rudhira Sena</h1>
          <p className="mt-1 text-muted">Blood requirements and volunteer availability.</p>
        </div>
        {canManage && <button className="btn" disabled={profile!.role !== 'admin' && units.length === 0} onClick={() => { setCreating(value => !value); setError('') }}>
          {creating ? 'Close form' : 'Create blood request'}
        </button>}
      </header>

      {canManage && profile!.role !== 'admin' && units.length === 0 && <p className="card text-muted">You are not assigned to a unit, so you cannot create blood requests.</p>}
      {error && <p role="alert" className="rounded-xl bg-rose/50 p-3 font-semibold">{error}</p>}
      {message && <p role="status" className="rounded-xl bg-lilac p-3 font-semibold">{message}</p>}

      {creating && canManage && (
        <form onSubmit={createRequest} className="card grid gap-3 sm:grid-cols-2">
          <h2 className="text-xl font-bold sm:col-span-2">New blood requirement</h2>
          <label className="font-semibold">Blood group
            <select name="blood_group" required className="input mt-1 font-normal">{bloodGroups.map(group => <option key={group}>{group}</option>)}</select>
          </label>
          <label className="font-semibold">NSS unit
            <select name="unit_id" required={profile!.role !== 'admin'} defaultValue={profile!.role === 'admin' ? '' : units[0]?.id ?? ''} className="input mt-1 font-normal">
              {profile!.role === 'admin' && <option value="">All units</option>}
              {units.map(unit => <option value={unit.id} key={unit.id}>Unit {unit.unit_number}</option>)}
            </select>
          </label>
          <label className="font-semibold">Hospital name<input name="hospital_name" required maxLength={160} className="input mt-1 font-normal" /></label>
          <label className="font-semibold">Location<input name="location" required maxLength={240} className="input mt-1 font-normal" /></label>
          <label className="font-semibold">Hospital contact number<input name="contact_number" required pattern="[0-9+() -]{7,20}" maxLength={20} className="input mt-1 font-normal" /></label>
          <label className="font-semibold">Required by<input name="required_date" type="date" required min={new Date().toLocaleDateString('en-CA')} className="input mt-1 font-normal" /></label>
          <label className="font-semibold">Units required<input name="units_required" type="number" min={1} max={100} required defaultValue={1} className="input mt-1 font-normal" /></label>
          <label className="font-semibold sm:col-span-2">Additional information<textarea name="details" rows={3} maxLength={2000} className="input mt-1 font-normal" /></label>
          <div className="flex gap-3 sm:col-span-2"><button className="btn" disabled={busy}>{busy ? 'Creating…' : 'Create request'}</button><button type="button" onClick={() => setCreating(false)}>Cancel</button></div>
        </form>
      )}

      {profile!.role === 'volunteer' && !myBloodGroup && (
        <div className="card"><p className="font-semibold">Add your blood group to your volunteer profile to see matching requests.</p><p className="mt-1 text-sm text-muted">Your blood group is only visible to you and authorized NSS staff.</p></div>
      )}
      <div className="rounded-2xl border border-line bg-white p-4 text-sm text-muted">
        Donor eligibility and availability are not guaranteed. The hospital must confirm suitability before donation. Only the hospital’s contact details are shown; volunteer contact details are not shared.
      </div>

      {requests.length === 0 ? <div className="card text-muted">No matching open blood requests.</div> : requests.map(request => {
        const myResponse = request.blood_request_responses.find(item => item.volunteer_id === myVolunteerId)
        return (
          <article id={`blood-request-${request.id}`} key={request.id} className="card flex flex-col gap-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <span className="chip bg-rose">{request.blood_group} · {request.units_required} unit{request.units_required === 1 ? '' : 's'}</span>
                <h2 className="mt-2 text-xl font-bold">{request.hospital_name}</h2>
                <p className="text-muted">{request.location} · Unit {units.find(unit => unit.id === request.unit_id)?.unit_number ?? 'All units'}</p>
              </div>
              <span className={`chip capitalize ${request.status === 'open' ? 'bg-sky' : 'bg-line'}`}>{request.status}</span>
            </div>
            <div className="grid gap-1 text-sm sm:grid-cols-2">
              <p><strong>Required by:</strong> {new Date(`${request.required_date}T00:00:00`).toLocaleDateString()}</p>
              <p><strong>Hospital contact:</strong> <a className="underline" href={`tel:${request.contact_number}`}>{request.contact_number}</a></p>
            </div>
            {request.details && <p className="whitespace-pre-wrap">{request.details}</p>}
            {canManage && <div className="rounded-2xl bg-canvas p-3">
              <h3 className="font-bold">Volunteer responses ({request.blood_request_responses.length})</h3>
              {request.blood_request_responses.length === 0 ? <p className="mt-1 text-sm text-muted">No responses yet.</p> : (
                <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                  {request.blood_request_responses.map(item => <li key={item.id} className="flex justify-between gap-2 text-sm">
                    <span>{item.volunteers?.full_name ?? 'Volunteer'} · {item.volunteers?.admission_number ?? '—'}</span>
                    <strong className="capitalize">{item.response.replace('_',' ')}</strong>
                  </li>)}
                </ul>
              )}
            </div>}
            {profile!.role === 'volunteer' && request.status === 'open' && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="mr-1 text-sm text-muted">{myResponse ? 'Update your response:' : 'Can you help?'}</span>
                <button className={`btn ${myResponse?.response === 'available' ? 'bg-lavender text-ink' : ''}`} disabled={busy} onClick={() => void respond(request,'available')}>Available</button>
                <button className={`btn ${myResponse?.response === 'not_available' ? 'bg-lavender text-ink' : ''}`} disabled={busy} onClick={() => void respond(request,'not_available')}>Not available</button>
              </div>
            )}
            {canManage && request.status === 'open' && (
              <div className="flex gap-4 text-sm font-semibold">
                <button disabled={busy} onClick={() => void updateStatus(request,'closed')}>Close request</button>
                <button disabled={busy} className="text-muted" onClick={() => void updateStatus(request,'cancelled')}>Cancel request</button>
              </div>
            )}
          </article>
        )
      })}
    </section>
  )
}
