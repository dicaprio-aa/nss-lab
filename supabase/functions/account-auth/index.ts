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
    console.log(JSON.stringify({ function: 'account-auth', stage: 'origin_check', outcome: 'rejected' }))
    return json(req, { error: 'Origin not allowed' }, 403)
  }
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) })
  if (req.method !== 'POST') {
    console.log(JSON.stringify({ function: 'account-auth', stage: 'method_check', outcome: 'rejected' }))
    return json(req, { error: 'Method not allowed' }, 405)
  }
  const url = Deno.env.get('SUPABASE_URL')
  const anon = Deno.env.get('SUPABASE_ANON_KEY')
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anon || !service) {
    console.error(JSON.stringify({ function: 'account-auth', stage: 'environment_check', outcome: 'missing_secret' }))
    return json(req, { error: 'Secure authentication is temporarily unavailable.' }, 500)
  }
  try {
    let payload: unknown
    try {
      payload = await req.json()
    } catch {
      console.log(JSON.stringify({ function: 'account-auth', stage: 'payload_parse', outcome: 'invalid_json' }))
      return json(req, { error: 'Invalid request' }, 400)
    }
    if (!payload || typeof payload !== 'object') {
      console.log(JSON.stringify({ function: 'account-auth', stage: 'payload_check', outcome: 'rejected' }))
      return json(req, { error: 'Invalid request' }, 400)
    }
    const body = payload as { action?: unknown; identifier?: unknown; password?: unknown; login_type?: unknown }
    if (body.action !== 'sign-in'
      || !['main','admin','volunteer'].includes(String(body.login_type))
      || typeof body.identifier !== 'string'
      || body.identifier.trim().length === 0
      || typeof body.password !== 'string'
      || body.password.length === 0) {
      console.log(JSON.stringify({ function: 'account-auth', stage: 'payload_check', outcome: 'rejected' }))
      return json(req, { error: 'Invalid request' }, 400)
    }
    console.log(JSON.stringify({ function: 'account-auth', stage: 'sign_in', outcome: 'started' }))
    const identifier = body.identifier
    const password = body.password
    const loginType = body.login_type as 'main' | 'admin' | 'volunteer'
    const admin = createClient(url, service, { auth: { persistSession: false } })
    const input = identifier.trim()
    const key = input.toLowerCase()
    const phoneDigits = input.replace(/\D/g, '')
    const isPhone = /^[+0-9().\s-]{7,20}$/.test(input) && phoneDigits.length >= 7 && phoneDigits.length <= 15
    const [byUsername, byName, byEmail, byPhone] = await Promise.all([
      admin.from('profiles').select('id,email,is_active,role').eq('username', key).limit(2),
      admin.from('profiles').select('id,email,is_active,role').eq('full_name', input).limit(2),
      admin.from('profiles').select('id,email,is_active,role').eq('email', key).limit(2),
      isPhone
        ? admin.rpc('lookup_profile_by_phone', { phone_input: input })
        : Promise.resolve({ data: [], error: null }),
    ])
    if (byUsername.error || byName.error || byEmail.error || byPhone.error) {
      return json(req, { error: 'Invalid credentials or account status' }, 401)
    }
    const rows = [...(byUsername.data ?? []), ...(byName.data ?? []), ...(byEmail.data ?? []), ...(byPhone.data ?? [])]
      .filter((row, index, all) => all.findIndex(candidate => candidate.id === row.id) === index)
    if (rows.length !== 1 || !rows[0].email) return json(req, { error: 'Invalid credentials or account status' }, 401)
    if (!rows[0].is_active) return json(req, { error: 'Invalid credentials or account status' }, 401)
    const allowedRoles: Record<'main' | 'admin' | 'volunteer', string[]> = {
      main: ['admin'],
      admin: ['po','apo','vs'],
      volunteer: ['volunteer'],
    }
    if (!allowedRoles[loginType].includes(rows[0].role)) {
      return json(req, { error: 'Invalid credentials or account status' }, 401)
    }
    const auth = createClient(url, anon, { auth: { persistSession: false } })
    const { data, error } = await auth.auth.signInWithPassword({ email: rows[0].email, password })
    if (error || !data.session || data.user.id !== rows[0].id) return json(req, { error: 'Invalid credentials or account status' }, 401)
    return json(req, { access_token: data.session.access_token, refresh_token: data.session.refresh_token })
  } catch { return json(req, { error: 'Invalid request' }, 400) }
})
