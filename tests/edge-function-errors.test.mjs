import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const login = readFileSync('src/pages/Login.tsx', 'utf8')
const admin = readFileSync('src/pages/AdminUsers.tsx', 'utf8')
const password = readFileSync('src/pages/ChangePassword.tsx', 'utf8')
const accountSettingsUi = readFileSync('src/pages/AccountSettings.tsx', 'utf8')
const helper = readFileSync('src/lib/functionError.ts', 'utf8')

assert.match(login, /getFunctionError\(error, data\)/)
assert.match(login, /functions\.invoke\('account-auth'/)
assert.match(login, /body: \{ action: 'sign-in', login_type: loginType, identifier: String\(f\.get\('identifier'\)\)\.trim\(\), password: String\(f\.get\('password'\)\) \}/)
assert.match(admin, /getFunctionError\(error, data\)/)
assert.match(password, /getFunctionError\(completed\.error, completed\.data\)/)
assert.match(admin, /name="confirm_password"/)
assert.match(admin, /name="admission_number"/)
assert.match(admin, /name="blood_group"/)
assert.match(admin, /strongPassword/)
assert.match(accountSettingsUi, /functions\.invoke\('account-settings'/)
assert.match(accountSettingsUi, /functions\.invoke\('complete-password'/)
assert.match(accountSettingsUi, /auth\.signOut\(\)/)
assert.match(helper, /Edge Function returned a non-2xx status code/)
assert.match(helper, /context\.clone\(\)\.json/)

for (const file of [
  'supabase/functions/account-auth/index.ts',
  'supabase/functions/admin-users/index.ts',
  'supabase/functions/account-settings/index.ts',
  'supabase/functions/complete-password/index.ts',
]) {
  const source = readFileSync(file, 'utf8')
  assert.match(source, /console\.log/)
  assert.doesNotMatch(source, /password\}/)
  assert.doesNotMatch(source, /token\}/)
  assert.doesNotMatch(source, /api[_-]?key\}/i)
}

const adminUsers = readFileSync('supabase/functions/admin-users/index.ts', 'utf8')
const accountSettings = readFileSync('supabase/functions/account-settings/index.ts', 'utf8')
const completePassword = readFileSync('supabase/functions/complete-password/index.ts', 'utf8')
assert.match(adminUsers, /user\.password !== user\.confirm_password/)
assert.match(adminUsers, /must_change_password: true/)
assert.match(adminUsers, /admission_number: String\(user\.admission_number\)/)
assert.match(adminUsers, /action: 'CREDENTIAL_PASSWORD_RESET'/)
assert.match(adminUsers, /actor\?\.role !== 'admin' \|\| !actor\.is_active/)
assert.match(adminUsers, /admin\.auth\.admin\.deleteUser\(id\)/)
assert.match(adminUsers, /error\.code === '23505'/)
assert.match(accountSettings, /profile\.role !== 'volunteer'/)
assert.match(accountSettings, /\.eq\('id', authData\.user\.id\)/)
assert.match(accountSettings, /updateError\.code === '23505'/)
assert.match(accountSettings, /profile\.must_change_password/)
assert.match(completePassword, /new_password !== confirm_password/)
assert.match(completePassword, /action: 'CREDENTIAL_PASSWORD_CHANGE'/)
for (const source of [adminUsers, accountSettings, completePassword]) {
  assert.doesNotMatch(source, /(?:old_data|new_data):\s*\{[^}]*\b(?:password|current_password|new_password)\s*:/)
}

const accountAuth = readFileSync('supabase/functions/account-auth/index.ts', 'utf8')
assert.match(accountAuth, /body\.action !== 'sign-in'/)
assert.match(accountAuth, /!?\['admin','volunteer'\]\.includes\(String\(body\.login_type\)\)/)
assert.match(accountAuth, /rows\[0\]\.role !== 'volunteer'/)
assert.match(accountAuth, /typeof body\.identifier !== 'string'/)
assert.match(accountAuth, /typeof body\.password !== 'string'/)
assert.match(accountAuth, /payload_parse/)

console.log('Edge Function client and credential regression checks passed')
