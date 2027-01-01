import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useLoad, must } from '../lib/useLoad'
import Field from '../components/Field'

export default function Units() {
  const role = useAuth().profile!.role
  const { data, error, reload } = useLoad(async () => must(await supabase!.from('units').select('*').order('unit_number')))
  const [msg, setMsg] = useState('')
  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const { error } = await supabase!.from('units').insert({ unit_number: String(new FormData(form).get('n')).trim() })
    setMsg(error ? `Not added: ${error.message}` : 'Unit added')
    if (!error) { form.reset(); void reload() }
  }
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">NSS Units</h1>
      {(role === 'po' || role === 'apo' || role === 'admin') && (
        <form onSubmit={add} className="card flex flex-wrap items-end gap-3">
          <Field label="Unit number" name="n" required maxLength={20} />
          <button className="btn">Add unit</button>
        </form>
      )}
      {(msg || error) && <p role="status" className="font-semibold">{msg || error}</p>}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
        {data?.map((u, i) => <div key={u.id} className={`tile ${['bg-sun', 'bg-sky', 'bg-rose'][i % 3]}`}><div className="text-sm font-semibold">Unit</div><div className="text-3xl font-bold">{u.unit_number}</div></div>)}
      </div>
      {data?.length === 0 && <p className="text-muted">No units yet.</p>}
    </div>
  )
}
