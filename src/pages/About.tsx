export default function About() {
  return (
    <article className="card mx-auto flex max-w-3xl flex-col gap-5">
      <header className="flex items-center gap-4">
        <img src="/nss-logo.png" alt="National Service Scheme logo" className="size-20 shrink-0" />
        <div>
          <p className="text-sm font-bold uppercase tracking-wider text-muted">NSS LAB</p>
          <h1 className="text-3xl font-bold">About the National Service Scheme</h1>
        </div>
      </header>
      <p className="text-lg leading-relaxed">
        The National Service Scheme is a student youth programme that encourages community service,
        civic responsibility and learning through service.
      </p>
      <section>
        <h2 className="text-xl font-bold">Service through participation</h2>
        <p className="mt-2 leading-relaxed text-muted">
          NSS LAB supports the day-to-day coordination of NSS units, volunteers, events, attendance,
          camps, reports and community initiatives. Unit records and personal information are shown
          according to each account&apos;s assigned role and permissions.
        </p>
      </section>
      <p className="border-t border-line pt-4 text-sm text-muted">
        For account access or corrections to your NSS records, contact your authorized unit staff.
      </p>
    </article>
  )
}
