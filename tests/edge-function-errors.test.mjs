import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const login = readFileSync('src/pages/Login.tsx', 'utf8')
const admin = readFileSync('src/pages/AdminUsers.tsx', 'utf8')
const password = readFileSync('src/pages/ChangePassword.tsx', 'utf8')
const helper = readFileSync('src/lib/functionError.ts', 'utf8')

assert.match(login, /getFunctionError\(error, data\)/)
assert.match(login, /functions\.invoke\('account-auth'/)
assert.match(login, /body: \{ action: 'sign-in', login_type: loginType, identifier: String\(f\.get\('identifier'\)\)\.trim\(\), password: String\(f\.get\('password'\)\) \}/)
assert.match(admin, /getFunctionError\(error, data\)/)
assert.match(password, /getFunctionError\(completed\.error, completed\.data\)/)
assert.match(helper, /Edge Function returned a non-2xx status code/)
assert.match(helper, /context\.clone\(\)\.json/)

for (const file of [
  'supabase/functions/account-auth/index.ts',
  'supabase/functions/admin-users/index.ts',
  'supabase/functions/complete-password/index.ts',
]) {
  const source = readFileSync(file, 'utf8')
  assert.match(source, /console\.log/)
  assert.doesNotMatch(source, /password\}/)
  assert.doesNotMatch(source, /token\}/)
  assert.doesNotMatch(source, /api[_-]?key\}/i)
}

const accountAuth = readFileSync('supabase/functions/account-auth/index.ts', 'utf8')
assert.match(accountAuth, /body\.action !== 'sign-in'/)
assert.match(accountAuth, /!?\['admin','volunteer'\]\.includes\(String\(body\.login_type\)\)/)
assert.match(accountAuth, /rows\[0\]\.role !== 'volunteer'/)
assert.match(accountAuth, /typeof body\.identifier !== 'string'/)
assert.match(accountAuth, /typeof body\.password !== 'string'/)
assert.match(accountAuth, /payload_parse/)

console.log('7 Edge Function client regression checks passed')
