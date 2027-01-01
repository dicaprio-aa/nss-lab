# NSS LAB – National Service Scheme Management System

## Status
Phase 1, plus volunteer entry, units, PO/APO/VS directory and report builder with permission requests.
Other modules show "Not built yet". Not yet built within these: Excel import/export, unit transfer screen, staff photos.

## Setup on Windows 11
1. Install Node.js 22 LTS (PowerShell): `winget install OpenJS.NodeJS.LTS`, then reopen PowerShell.
2. Unzip the project, then:
```powershell
cd nss-lab
npm install
Copy-Item .env.example .env.local
notepad .env.local
```
3. At https://supabase.com create a project (region: Mumbai is closest to Kerala).
4. In the project's SQL Editor, run `supabase/migrations/001_schema.sql`, then `002_security.sql`, then `003_entry_and_reports.sql` (if you already ran 001 and 002, run only 003).
5. Copy the Project URL and the anon/publishable key from Project Settings into `.env.local`.
   Never put the `service_role` or secret key in this app.
6. Authentication settings: turn off public sign-ups.
7. Authentication > Users > Add user (tick auto-confirm), then in the SQL Editor:
```sql
update public.profiles set role='admin', is_active=true, full_name='Your Name'
where email='you@example.com';
```
8. Run `npm run dev` and open http://localhost:5173

## Test
```powershell
npm run test:security   # runs the migrations and access checks in a local in-memory Postgres
npm run build           # type check and production build
```
Manual: sign in as admin; add a second user and leave it inactive, which should show "Account not active".

## Who can do what
| Task | Who |
|---|---|
| Add units | PO, APO, admin |
| Add and edit volunteers | PO, APO, VS of that unit, admin |
| Appoint PO / APO / VS | College PO, admin |
| Create reports | Admin, PO, APO, VS, Documentation Head, approved volunteers (one report per approval) |

First run: make yourself admin (step 7). Add a unit, create a login for the PO in Supabase, then appoint them in the Directory screen.
A volunteer entered with an email is linked to the login with that email and activated.

## Structure
```
src/lib         Supabase client, auth, navigation by role
src/components  Layout (sidebar, header, mobile bar)
src/pages       Login, Dashboard, Profile
supabase/migrations  Schema and Row Level Security
tests           Security checks
```
Architecture: React (Vite) talks directly to Supabase Auth and Postgres. Row Level Security is the access control; menu hiding is only convenience.

## Backups
Supabase's free tier has limited or no downloadable backups. Before real use, schedule exports with `supabase db dump` or use a paid plan.

## Open items
- Desktop reference screenshots
- Other report formats, if any
- Password reset, PWA service worker
- Admin screens for creating accounts (needs a Supabase Edge Function, Phase 2)
- Tables for camps, tasks, reports, Rudhir Sena, notifications, certificates (added in their phases)
