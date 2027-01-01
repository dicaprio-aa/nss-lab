import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
const productionOrigin = 'https://nss-lab.vercel.app'
function cors(req: Request) {
  const origin = req.headers.get('Origin') ?? ''
  let allowed = false
  try {
    const url = new URL(origin)
    allowed = origin === productionOrigin || url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  } catch { allowed = false }
  return {
    'Access-Control-Allow-Origin': allowed ? origin : productionOrigin,
    'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  }
}
function originAllowed(req: Request) {
  const origin = req.headers.get('Origin')
  if (!origin) return true
  try {
    const url = new URL(origin)
    return origin === productionOrigin || url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  } catch { return false }
}
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } })
Deno.serve(async (req) => {
  if (!originAllowed(req)) {
    console.log(JSON.stringify({ function: 'complete-password', stage: 'origin_check', outcome: 'rejected' }))
    return json(req, { error: 'Origin not allowed' }, 403)
  }
  if (req.method === 'OPTIONS') {
    console.log(JSON.stringify({ function: 'complete-password', stage: 'preflight', outcome: 'allowed' }))
    return new Response('ok', { headers: cors(req) })
  }
  if (req.method !== 'POST') {
    console.log(JSON.stringify({ function: 'complete-password', stage: 'method_check', outcome: 'rejected' }))
    return json(req, { error: 'Method not allowed' }, 405)
  }
  const url = Deno.env.get('SUPABASE_URL')
  const anon = Deno.env.get('SUPABASE_ANON_KEY')
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anon || !service) {
    console.error(JSON.stringify({ function: 'complete-password', stage: 'environment_check', outcome: 'missing_secret' }))
    return json(req, { error: 'Password update is temporarily unavailable.' }, 500)
  }
  try {
    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
    if (!token) {
      console.log(JSON.stringify({ function: 'complete-password', stage: 'authorization', outcome: 'missing_token' }))
      return json(req, { error: 'Authentication required' }, 401)
    }
    const body = await req.json()
    const { current_password, new_password, confirm_password } = body
    if (typeof current_password !== 'string' || typeof new_password !== 'string' || typeof confirm_password !== 'string' || new_password !== confirm_password ||
      new_password.length < 12 || !/[A-Z]/.test(new_password) || !/[a-z]/.test(new_password) || !/[0-9]/.test(new_password) || !/[^A-Za-z0-9]/.test(new_password)) {
      return json(req, { error: 'Confirm your password and use at least 12 characters with uppercase, lowercase, a number and a symbol.' }, 400)
    }
    const admin = createClient(url, service, { auth: { persistSession: false } })
    const { data: userData } = await admin.auth.getUser(token)
    if (!userData.user?.email) {
      console.log(JSON.stringify({ function: 'complete-password', stage: 'authorization', outcome: 'user_email_missing' }))
      return json(req, { error: 'Authentication required' }, 401)
    }
    const verifier = createClient(url, anon, { auth: { persistSession: false } })
    const { data: verified, error: verifyError } = await verifier.auth.signInWithPassword({ email: userData.user.email, password: current_password })
    if (verifyError || verified.user?.id !== userData.user.id) {
      console.log(JSON.stringify({ function: 'complete-password', stage: 'current_password', outcome: 'rejected' }))
      return json(req, { error: 'Current password is incorrect.' }, 401)
    }
    if (current_password === new_password) return json(req, { error: 'Choose a password different from your current password.' }, 400)
    const { error: updateError } = await admin.auth.admin.updateUserById(userData.user.id, { password: new_password })
    if (updateError) return json(req, { error: updateError.message }, 400)
    const { data: changed, error: changedError } = await verifier.auth.signInWithPassword({ email: userData.user.email, password: new_password })
    if (changedError || changed.user?.id !== userData.user.id) {
      console.log(JSON.stringify({ function: 'complete-password', stage: 'new_password', outcome: 'rejected' }))
      const { error: rollbackError } = await admin.auth.admin.updateUserById(userData.user.id, { password: current_password })
      if (rollbackError) {
        console.error(JSON.stringify({ function: 'complete-password', stage: 'password_rollback', outcome: 'failed' }))
        return json(req, { error: 'Password update could not be verified. Try the new password or contact an administrator.' }, 500)
      }
      return json(req, { error: 'New password was not accepted by Supabase Auth.' }, 400)
    }
    const { error } = await admin.from('profiles').update({ must_change_password: false, password_changed_at: new Date().toISOString() }).eq('id', userData.user.id)
    if (error) {
      console.log(JSON.stringify({ function: 'complete-password', stage: 'profile_update', outcome: 'failed' }))
      const { error: rollbackError } = await admin.auth.admin.updateUserById(userData.user.id, { password: current_password })
      if (rollbackError) {
        console.error(JSON.stringify({ function: 'complete-password', stage: 'password_rollback', outcome: 'failed' }))
        return json(req, { error: 'Password changed but the account gate could not be updated. Contact an administrator.' }, 500)
      }
      return json(req, { error: error.message }, 400)
    }
    const { error: auditError } = await admin.from('audit_logs').insert({
      actor: userData.user.id,
      action: 'CREDENTIAL_PASSWORD_CHANGE',
      table_name: 'profiles',
      new_data: { target_user_id: userData.user.id, password_changed_at: new Date().toISOString() },
    })
    if (auditError) console.error(JSON.stringify({ function: 'complete-password', stage: 'credential_audit', outcome: 'failed' }))
    console.log(JSON.stringify({ function: 'complete-password', stage: 'password_change', outcome: 'success' }))
    return json(req, { ok: true })
  } catch {
    console.error(JSON.stringify({ function: 'complete-password', stage: 'exception', outcome: 'failed' }))
    return json(req, { error: 'Invalid request' }, 400)
  }
})
