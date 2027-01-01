# NSS LAB – National Service Scheme Management System

## Status
PWA and Capacitor Android/iOS projects are configured. Volunteer, staff, event, attendance, report, notification, and Rudhira Sena screens are implemented.
Migration `012_mobile_workflows.sql` and the updated sign-in Edge Function still require review and an approved staging rollout before these new workflows can use a live Supabase project.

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
4. For a new project, apply the numbered migrations in `supabase/migrations` once and in order. For an existing project, check which migrations are already applied and run only outstanding forward migrations; never rerun an applied migration. Test changes in staging before applying them to a live project.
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
- Staging smoke test for Auth email verification and Edge Functions, PWA service worker

- Excel import/export, unit transfer screen, staff photos, tasks, certificates and analytics
## Admin-managed authentication

Migration `004_admin_auth.sql` adds usernames, account assignments, designations and the first-login password flag while preserving existing profiles, volunteers and units. Apply it after migrations 001–003 in the current Supabase project. Do not rerun or edit already-applied migrations.

Deploy these Edge Functions from the project root after linking the existing Supabase project:

```powershell
supabase functions deploy account-auth --no-verify-jwt
supabase functions deploy admin-users
supabase functions deploy complete-password
supabase functions deploy account-settings
```

`account-auth` is intentionally callable before sign-in. It resolves an assigned username or full name, checks the account is active, and verifies the password through Supabase Auth. The other functions require a valid caller JWT. `admin-users` independently checks the caller's active Admin profile before creating, editing, or resetting accounts. New volunteer logins are linked to an existing unlinked volunteer record by email or create a volunteer record, and initial/reset passwords force a change at next sign-in. `account-settings` permits active volunteers to change only their own username; the case-insensitive unique index is the final duplicate check. `complete-password` verifies the current password and confirmation before changing it and clears the first-login flag only after Supabase Auth accepts the new password.

Admin-created and reset passwords require at least 12 characters with uppercase and lowercase letters, a number, and a symbol. They are sent to Supabase Auth only; NSS LAB does not persist, display, or log passwords. Username and password credential events are audited without password values. Volunteers can manage their username and change their password from **Account Settings**; password changes require the current password.

Keep the Supabase `service_role` key exclusively in Edge Function secrets. The functions receive `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` from the Supabase project environment. Do not add the service key to `.env.local`, Vite variables, or Git. The frontend continues to use only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.

Turn off public sign-ups in Supabase Authentication settings. Configure the Auth email confirmation and redirect URL allow-list for the app's deployed URL and localhost development URL. User email changes are sent through Supabase Auth for verification, and the database mirrors the confirmed email into `profiles`.

After migration and function deployment, sign in with an existing Admin account by its full name. Use User management to create accounts. Every created account is active and requires password change on first sign-in. Use unique usernames and share the initial credentials through a secure channel. Existing accounts keep their current password and do not get forced into a password reset.

Apply `006_password_change_gate.sql` after migration 005 to enforce the first-login password requirement in database access. It blocks normal RLS-protected data until `profiles.must_change_password` is cleared.

The RLS test script now applies migration 004 too. It checks the existing access rules plus profile assignment and first-login flag protections. It does not call a deployed Supabase Auth project or Edge Functions, so the live login, email verification, and password-change flows still need a staging smoke test after deployment.

## Mobile workflow migration

The forward-only `012_mobile_workflows.sql` migration adds volunteer blood groups, matching Rudhira Sena requests and responses, app notifications, event-specific report permission requests, and the report submission/review lifecycle. It extends the existing schema; it does not replace or reset earlier migrations. The security test script applies it only to an in-memory local database.

Migration 012 and the updated `account-auth` Edge Function have not been applied or deployed to Supabase. Review and test them in an approved staging environment, then apply migration 012 once after migration 011 and deploy the updated function before enabling these screens against a live project. Do not rerun migrations already applied to an existing project.

The volunteer credential management changes also require the existing migration 012 schema because volunteer creation uses its `blood_group` column. Do not deploy the updated `admin-users`, `account-settings`, or `complete-password` functions until the project has been reviewed and tested in staging with the required migrations. The repository's security tests validate local RLS constraints and function contracts; they do not create real Supabase Auth users or verify live Edge Function behavior.

## Mobile installation and sign-out

The shared profile menu provides a confirmed, device-local Supabase sign-out for every role. After sign-out, protected routes redirect to `/login`; no account or database records are deleted. Safari users can open the deployed NSS LAB website, tap **Share**, then **Add to Home Screen**. The manifest and Apple touch icons use the existing official emblem at `public/nss-logo.png`.

The iOS Capacitor project uses bundle ID `in.nsslab.app`, display name `NSS LAB`, and an iOS 16.0 deployment target. A native iOS build requires macOS with Xcode. Device/App Store distribution additionally requires an Apple Developer Team, signing certificate, provisioning profile, and App Store Connect setup. No iOS build or signing has been performed from Windows.
