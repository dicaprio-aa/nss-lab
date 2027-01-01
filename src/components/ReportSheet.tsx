// A4 layout copied from the college's "Reports of Campus Activities" sample. Keep headings and order as they are.
export type Sheet = {
  report_date: string
  duration_hours: number | string
  participants: number | string
  program: string
  highlights: string
  objectives?: string
  outcomes?: string
  conclusion?: string
  event_title?: string | null
  venue?: string | null
  unit_number?: string | null
}

export default function ReportSheet({ r, photos }: { r: Sheet; photos: string[] }) {
  const rows = Array.from({ length: Math.ceil(photos.length / 2) }, (_, i) => photos.slice(i * 2, i * 2 + 2))
  return (
    <div className="sheet">
      <div className="sheet-heading">
        <img src="/nss-logo.png" alt="National Service Scheme logo" />
        <h1>REPORTS OF CAMPUS ACTIVITIES</h1>
      </div>
      <table>
        <colgroup><col style={{ width: '19%' }} /><col style={{ width: '22.5%' }} /><col style={{ width: '20%' }} /><col style={{ width: '38.5%' }} /></colgroup>
        <tbody>
          <tr className="short"><td>Date</td><td>{r.report_date.split('-').reverse().join('/')}</td><td>Duration: {Number(r.duration_hours)} hrs</td><td>No. of Volunteers Participated: {r.participants}</td></tr>
          {r.event_title && <tr className="short"><td>Event</td><td colSpan={3} className="left">{r.event_title}</td></tr>}
          {(r.venue || r.unit_number) && <tr className="short"><td>Venue</td><td>{r.venue || '—'}</td><td>NSS Unit</td><td>{r.unit_number || '—'}</td></tr>}
          <tr className="short"><td>Program</td><td colSpan={3} className="left">{r.program}</td></tr>
          {r.objectives && <tr className="tall"><td>Objectives</td><td colSpan={3} className="text">{r.objectives}</td></tr>}
          <tr className="tall"><td>Highlights of<br />program</td><td colSpan={3} className="text">{r.highlights}</td></tr>
          {r.outcomes && <tr className="tall"><td>Outcomes</td><td colSpan={3} className="text">{r.outcomes}</td></tr>}
          {r.conclusion && <tr className="tall"><td>Conclusion</td><td colSpan={3} className="text">{r.conclusion}</td></tr>}
        </tbody>
      </table>
      {rows.length > 0 && (
        <table className="photos"><tbody>
          {rows.map((row, i) => <tr key={i}>{row.map(src => <td key={src}><img src={src} alt="Programme photograph" /></td>)}{row.length === 1 && <td />}</tr>)}
        </tbody></table>
      )}
    </div>
  )
}
