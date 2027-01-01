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
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) })
  if (!originAllowed(req)) return json(req, { error: 'Origin not allowed' }, 403)
  if (req.method !== 'POST') return json(req, { error: 'Method not allowed' }, 405)
  const url = Deno.env.get('SUPABASE_URL')!, anon = Deno.env.get('SUPABASE_ANON_KEY')!, service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  try {
    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
    if (!token) return json(req, { error: 'Authentication required' }, 401)
    const { current_password, new_password } = await req.json()
    if (typeof current_password !== 'string' || typeof new_password !== 'string' || new_password.length < 12 || !/[A-Za-z]/.test(new_password) || !/[0-9]/.test(new_password)) return json(req, { error: 'A valid current password and a 12-character password with a letter and number are required.' }, 400)
    const admin = createClient(url, service, { auth: { persistSession: false } })
    const { data: userData } = await admin.auth.getUser(token)
    if (!userData.user?.email) return json(req, { error: 'Authentication required' }, 401)
    const verifier = createClient(url, anon, { auth: { persistSession: false } })
    const { data: verified, error: verifyError } = await verifier.auth.signInWithPassword({ email: userData.user.email, password: current_password })
    if (verifyError || verified.user?.id !== userData.user.id) return json(req, { error: 'Current password is incorrect.' }, 401)
    if (current_password === new_password) return json(req, { error: 'Choose a password different from your current password.' }, 400)
    const { error: updateError } = await admin.auth.admin.updateUserById(userData.user.id, { password: new_password })
    if (updateError) return json(req, { error: updateError.message }, 400)
    const { data: changed, error: changedError } = await verifier.auth.signInWithPassword({ email: userData.user.email, password: new_password })
    if (changedError || changed.user?.id !== userData.user.id) return json(req, { error: 'New password was not accepted by Supabase Auth.' }, 400)
    const { error } = await admin.from('profiles').update({ must_change_password: false, password_changed_at: new Date().toISOString() }).eq('id', userData.user.id)
    return error ? json(req, { error: error.message }, 400) : json(req, { ok: true })
  } catch { return json(req, { error: 'Invalid request' }, 400) }
})
