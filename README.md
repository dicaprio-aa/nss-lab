# NSS LAB – National Service Scheme Management System

## Status
PWA and Capacitor Android/iOS projects are configured. Volunteer, staff, event, attendance, report, notification, Rudhira Sena, task, analytics, and About screens are implemented.
The NSS LAB production project has migrations 001–014 applied. The updated `account-auth`, `admin-users`, and `account-settings` Edge Functions are deployed; `complete-password` remains unchanged. Live role-based workflows still need end-to-end verification with authorized accounts. Certificates and Settings remain placeholders.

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
- End-to-end verification of Auth email verification and role/unit workflows with authorized accounts
- Certificate and Settings pages
- Unit transfer screen and staff photos, if required
## Admin-managed authentication

Migration `004_admin_auth.sql` adds usernames, account assignments, designations and the first-login password flag while preserving existing profiles, volunteers and units. Apply it after migrations 001–003 in the current Supabase project. Do not rerun or edit already-applied migrations.

Deploy these Edge Functions from the project root after linking the existing Supabase project:

```powershell
supabase functions deploy account-auth --no-verify-jwt
supabase functions deploy admin-users
supabase functions deploy complete-password
supabase functions deploy account-settings
```

`account-auth` is intentionally callable before sign-in. It resolves an email, mobile number, username, or full name, checks the account is active, and verifies the password through Supabase Auth. The other functions require a valid caller JWT. `admin-users` independently checks the caller's active Admin profile before creating, editing, or resetting staff accounts; VS users receive only unit-scoped volunteer-account actions. New volunteer logins are linked to an existing unlinked volunteer record by email or create a volunteer record, and initial/reset passwords force a change at next sign-in. `account-settings` permits active volunteers and VS users to change only their own username; the case-insensitive unique index is the final duplicate check. `complete-password` verifies the current password and confirmation before changing it and clears the first-login flag only after Supabase Auth accepts the new password.

Admin-created and reset passwords require at least 12 characters with uppercase and lowercase letters, a number, and a symbol. They are sent to Supabase Auth only; NSS LAB does not persist, display, or log passwords. Username and password credential events are audited without password values. Volunteers can manage their username and change their password from **Account Settings**; password changes require the current password.

Keep the Supabase `service_role` key exclusively in Edge Function secrets. The functions receive `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` from the Supabase project environment. Do not add the service key to `.env.local`, Vite variables, or Git. The frontend continues to use only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.

Turn off public sign-ups in Supabase Authentication settings. Configure the Auth email confirmation and redirect URL allow-list for the app's deployed URL and localhost development URL. User email changes are sent through Supabase Auth for verification, and the database mirrors the confirmed email into `profiles`.

After migration and function deployment, sign in with an existing Admin account by its full name. Use User management to create accounts. Every created account is active and requires password change on first sign-in. Use unique usernames and share the initial credentials through a secure channel. Existing accounts keep their current password and do not get forced into a password reset.

Apply `006_password_change_gate.sql` after migration 005 to enforce the first-login password requirement in database access. It blocks normal RLS-protected data until `profiles.must_change_password` is cleared.

The RLS test script now applies migration 004 too. It checks the existing access rules plus profile assignment and first-login flag protections. It does not call a deployed Supabase Auth project or Edge Functions, so the live login, email verification, and password-change flows still need a staging smoke test after deployment.

## Mobile workflow migration

The forward-only `012_mobile_workflows.sql` migration adds volunteer blood groups, matching Rudhira Sena requests and responses, app notifications, event-specific report permission requests, and the report submission/review lifecycle. It extends the existing schema; it does not replace or reset earlier migrations. Migration 012 is applied to the production project.

The volunteer credential management functions use the `blood_group` column added by migration 012. `account-auth`, `admin-users`, and `account-settings` are deployed to the production project. `complete-password` remains deployed at its existing version because its source was unchanged. The repository's security tests validate local RLS constraints and function contracts; they do not create real Supabase Auth users or verify live Edge Function behavior.

### Profile phone login and account-management rollout

The forward-only `013_profile_phone_login.sql` migration adds normalized phone uniqueness for profiles and volunteer records, a phone lookup RPC executable only by `service_role`, and synchronization of a linked volunteer's name and phone with the profile. Migration 013 is applied to production. The forward-only `014_assigned_tasks.sql` migration adds unit-scoped task assignment and volunteer progress tracking; it is also applied to production. Do not rerun applied migrations. For an existing project, check remote migration history and apply only outstanding migrations in order.

The profile page keeps role and unit assignment read-only for self-service. Admin profile department/designation can be edited; staff and volunteer users can update their permitted contact details and password. User management shows progress toward the requested PO/APO/VS unit distribution but does not create placeholder users; real staff identities and secure initial passwords must be supplied by an authorized Admin. VS users can create, reset, and activate/deactivate volunteer logins only for volunteers in their assigned unit. Tasks are assigned by authorized staff within their unit; volunteers and VS users can update progress only on tasks assigned to their linked volunteer profile.

## Mobile installation and sign-out

The shared profile menu provides a confirmed, device-local Supabase sign-out for every role. After sign-out, protected routes redirect to `/login`; no account or database records are deleted. Safari users can open the deployed NSS LAB website, tap **Share**, then **Add to Home Screen**. The manifest and Apple touch icons use the existing official emblem at `public/nss-logo.png`.

The iOS Capacitor project uses bundle ID `in.nsslab.app`, display name `NSS LAB`, and an iOS 16.0 deployment target. A native iOS build requires macOS with Xcode. Device/App Store distribution additionally requires an Apple Developer Team, signing certificate, provisioning profile, and App Store Connect setup. No iOS build or signing has been performed from Windows.

## Android remote website updates

The Android Capacitor project loads `https://nss-lab.vercel.app` in its WebView. React/Vite changes deployed to that URL become available to installed Android apps on their next load. The PWA service worker uses automatic updates and precaches static app assets only; it does not runtime-cache Supabase API responses or private user data. If an app is left open during a deployment, the service worker may reload it when the update is ready; otherwise close and reopen the app to fetch the latest site. No reinstall is needed for ordinary web changes.

Capacitor documents `server.url` as intended for live reload, not production. This configuration deliberately uses it for Android-only remote loading, so the app requires internet access for the live site and this is outside Capacitor's recommended production setup. A local offline page is bundled as the native network-error fallback. Its retry button returns to the production site. Android navigation is allowlisted to `nss-lab.vercel.app`; cleartext traffic and mixed WebView content are disabled. External URLs remain outside the app WebView by default; existing external document links use `rel="noreferrer"` and do not share the WebView's Supabase localStorage session.

The base `capacitor.config.ts` remains shared and unchanged; `npm run cap:android` syncs the Android project, then applies the remote URL and offline error path to Android's generated Capacitor config. Use that script for future Android syncs—running `npx cap sync android` directly resets the generated config to bundled mode. iOS remains bundled and is not changed by this Android-only setup.

The WebView's Android back button now navigates its page history, then exits at the root. Status-bar, edge-to-edge, safe-area, and Supabase session handling remain in place. Moving from the existing `https://localhost` app origin to the production origin means users will sign in once again; browser storage is origin-specific.

To build and install the Android APK once:

```powershell
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:Path = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"
Set-Location C:\Users\ashiq\Downloads\nss-lab\nss-lab
npm run cap:android
.\android\gradlew.bat -p android assembleDebug
adb install -r .\android\app\build\outputs\apk\debug\app-debug.apk
```

Changes to React/UI code deployed to Vercel do not require another APK. Native plugin additions or updates, Android permissions, native code, launcher resources, or Capacitor configuration changes do require a new APK build and install.
