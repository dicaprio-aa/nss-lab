import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { supabase } from '../lib/supabase'
import { useLoad, must } from '../lib/useLoad'

type CountResult = { count: number | null; error: { message: string } | null }
const countRows = (result: CountResult) => {
  if (result.error) throw new Error(result.error.message)
  return result.count ?? 0
}

export default function Analytics() {
  const { data, error, reload } = useLoad(async () => {
    const db = supabase!
    const [volunteers, events, attendance, reports, camps, attendanceRows] = await Promise.all([
      db.from('volunteers').select('*', { count: 'exact', head: true }),
      db.from('events').select('*', { count: 'exact', head: true }),
      db.from('attendance').select('*', { count: 'exact', head: true }),
      db.from('reports').select('*', { count: 'exact', head: true }),
      db.from('camps').select('*', { count: 'exact', head: true }),
      db.from('attendance').select('status,activity_hours'),
    ])
    const statusCounts = new Map<string, number>()
    for (const row of must(attendanceRows)) statusCounts.set(row.status, (statusCounts.get(row.status) ?? 0) + 1)
    return {
      totals: [
        ['Volunteers', countRows(volunteers)],
        ['Events', countRows(events)],
        ['Attendance records', countRows(attendance)],
        ['Reports', countRows(reports)],
        ['Camps', countRows(camps)],
      ] as [string, number][],
      attendance: [...statusCounts].map(([status, total]) => ({ status: status.replace('_', ' '), total })),
    }
  })

  if (error) return <div className="card" role="alert">Could not load analytics: {error} <button className="btn ml-2" onClick={() => void reload()}>Try again</button></div>
  if (!data) return <div className="card">Loading analytics…</div>

  return (
    <section className="flex min-w-0 flex-col gap-4">
      <div>
        <p className="text-sm font-bold uppercase tracking-wider text-muted">Unit-scoped overview</p>
        <h1 className="text-3xl font-bold">Analytics</h1>
        <p className="mt-1 text-muted">Totals reflect the records your account is permitted to access.</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {data.totals.map(([label, count]) => <article key={label} className="tile bg-lavender">
          <div className="text-3xl font-bold">{count}</div>
          <div className="font-medium">{label}</div>
        </article>)}
      </div>
      <section className="card">
        <h2 className="text-xl font-bold">Attendance by status</h2>
        {data.attendance.length === 0 ? <p className="mt-3 text-muted">No attendance records are available.</p> : (
          <div className="mt-4 h-72 min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.attendance} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="status" />
                <YAxis allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="total" name="Attendance records" fill="#B3A1FF" radius={8} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>
    </section>
  )
}
