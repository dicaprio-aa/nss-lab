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

const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } })

Deno.serve(async req => {
  if (!originAllowed(req)) return json(req, { error: 'Origin not allowed' }, 403)
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) })
  if (req.method !== 'POST') return json(req, { error: 'Method not allowed' }, 405)

  const url = Deno.env.get('SUPABASE_URL')
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !service) {
    console.error(JSON.stringify({ function: 'account-settings', stage: 'environment_check', outcome: 'missing_secret' }))
    return json(req, { error: 'Account settings are temporarily unavailable.' }, 500)
  }

  try {
    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
    if (!token) return json(req, { error: 'Authentication required' }, 401)
    const admin = createClient(url, service, { auth: { persistSession: false } })
    const { data: authData } = await admin.auth.getUser(token)
    if (!authData.user) return json(req, { error: 'Authentication required' }, 401)

    const body: unknown = await req.json()
    if (!body || typeof body !== 'object') return json(req, { error: 'Invalid request' }, 400)
    const request = body as { action?: unknown; username?: unknown }
    if (request.action !== 'update-username' || typeof request.username !== 'string') {
      return json(req, { error: 'Unsupported account settings action' }, 400)
    }
    const username = request.username.trim().toLowerCase()
    if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) {
      return json(req, { error: 'Username must be 3–40 letters, numbers, dots, underscores or hyphens.' }, 400)
    }

    const { data: profile, error: profileError } = await admin.from('profiles')
      .select('id,role,username,is_active,must_change_password')
      .eq('id', authData.user.id)
      .maybeSingle()
    if (profileError) {
      console.error(JSON.stringify({ function: 'account-settings', stage: 'profile_lookup', outcome: 'failed' }))
      return json(req, { error: 'Could not verify account permissions.' }, 500)
    }
    if (!profile || !['volunteer', 'vs'].includes(profile.role) || !profile.is_active) {
      return json(req, { error: 'Active volunteer account required.' }, 403)
    }
    if (profile.must_change_password) return json(req, { error: 'Change your temporary password before editing account settings.' }, 403)
    if (profile.username?.toLowerCase() === username) return json(req, { username: profile.username })

    const { error: updateError } = await admin.from('profiles').update({ username }).eq('id', authData.user.id)
    if (updateError) {
      if (updateError.code === '23505') return json(req, { error: 'That username is already in use.' }, 409)
      console.error(JSON.stringify({ function: 'account-settings', stage: 'username_update', outcome: 'failed' }))
      return json(req, { error: 'Username could not be updated.' }, 400)
    }
    const { error: auditError } = await admin.from('audit_logs').insert({
      actor: authData.user.id,
      action: 'CREDENTIAL_USERNAME_UPDATE',
      table_name: 'profiles',
      old_data: { target_user_id: authData.user.id, username: profile.username },
      new_data: { target_user_id: authData.user.id, username },
    })
    if (auditError) console.error(JSON.stringify({ function: 'account-settings', stage: 'credential_audit', outcome: 'failed' }))
    console.log(JSON.stringify({ function: 'account-settings', stage: 'username_update', outcome: 'success' }))
    return json(req, { username })
  } catch {
    console.error(JSON.stringify({ function: 'account-settings', stage: 'exception', outcome: 'failed' }))
    return json(req, { error: 'Request failed' }, 400)
  }
})
