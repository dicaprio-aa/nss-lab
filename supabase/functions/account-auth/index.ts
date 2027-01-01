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
    const { action, identifier, password } = await req.json()
    if (action !== 'sign-in' || typeof identifier !== 'string' || typeof password !== 'string') return json(req, { error: 'Invalid request' }, 400)
    const admin = createClient(url, service, { auth: { persistSession: false } })
    const input = identifier.trim()
    const key = input.toLowerCase()
    const [byUsername, byName] = await Promise.all([
      admin.from('profiles').select('id,email,is_active').eq('username', key).limit(2),
      admin.from('profiles').select('id,email,is_active').eq('full_name', input).limit(2),
    ])
    if (byUsername.error || byName.error) return json(req, { error: 'Invalid credentials or account status' }, 401)
    const rows = [...(byUsername.data ?? []), ...(byName.data ?? [])].filter((row, index, all) => all.findIndex(candidate => candidate.id === row.id) === index)
    if (rows.length !== 1 || !rows[0].email) return json(req, { error: 'Invalid credentials or account status' }, 401)
    if (!rows[0].is_active) return json(req, { error: 'Invalid credentials or account status' }, 401)
    const auth = createClient(url, anon, { auth: { persistSession: false } })
    const { data, error } = await auth.auth.signInWithPassword({ email: rows[0].email, password })
    if (error || !data.session || data.user.id !== rows[0].id) return json(req, { error: 'Invalid credentials or account status' }, 401)
    return json(req, { access_token: data.session.access_token, refresh_token: data.session.refresh_token })
  } catch { return json(req, { error: 'Invalid request' }, 400) }
})
