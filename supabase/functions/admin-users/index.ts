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
const roles = ['po','apo','vs','volunteer']
Deno.serve(async (req) => {
  if (!originAllowed(req)) {
    console.log(JSON.stringify({ function: 'admin-users', stage: 'origin_check', outcome: 'rejected' }))
    return json(req, { error: 'Origin not allowed' }, 403)
  }
  if (req.method === 'OPTIONS') {
    console.log(JSON.stringify({ function: 'admin-users', stage: 'preflight', outcome: 'allowed' }))
    return new Response('ok', { headers: cors(req) })
  }
  if (req.method !== 'POST') {
    console.log(JSON.stringify({ function: 'admin-users', stage: 'method_check', outcome: 'rejected' }))
    return json(req, { error: 'Method not allowed' }, 405)
  }
  const url = Deno.env.get('SUPABASE_URL')
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !service) {
    console.error(JSON.stringify({ function: 'admin-users', stage: 'environment_check', outcome: 'missing_secret' }))
    return json(req, { error: 'User management is temporarily unavailable.' }, 500)
  }
  const admin = createClient(url, service, { auth: { persistSession: false } })
  try {
    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
    if (!token) {
      console.log(JSON.stringify({ function: 'admin-users', stage: 'authorization', outcome: 'missing_token' }))
      return json(req, { error: 'Authentication required' }, 401)
    }
    const { data: authData } = await admin.auth.getUser(token)
    if (!authData.user) {
      console.log(JSON.stringify({ function: 'admin-users', stage: 'authorization', outcome: 'invalid_token' }))
      return json(req, { error: 'Authentication required' }, 401)
    }
    const { data: actor } = await admin.from('profiles').select('role,is_active').eq('id', authData.user.id).single()
    if (actor?.role !== 'admin' || !actor.is_active) {
      console.log(JSON.stringify({ function: 'admin-users', stage: 'authorization', outcome: 'not_admin' }))
      return json(req, { error: 'Admin permission required' }, 403)
    }
    const body = await req.json()
    const { action, user } = body
    console.log(JSON.stringify({ function: 'admin-users', stage: 'action', outcome: 'started', action: typeof action === 'string' ? action : 'unknown' }))
    if (action === 'create') {
      const required = ['full_name','username','email','password','role','unit_id','department','semester','phone','designation']
      if (required.some(k => !String(user?.[k] ?? '').trim()) || !roles.includes(user.role)) return json(req, { error: 'Complete every required field with a valid role.' }, 400)
      if (user.password.length < 12 || !/[A-Za-z]/.test(user.password) || !/[0-9]/.test(user.password)) return json(req, { error: 'Initial password must be at least 12 characters and include a letter and a number.' }, 400)
      if (!/^[A-Za-z0-9._-]{3,40}$/.test(user.username.trim())) return json(req, { error: 'Username must be 3–40 letters, numbers, dots, underscores or hyphens.' }, 400)
      const { data: created, error: createError } = await admin.auth.admin.createUser({ email: user.email.trim(), password: user.password, email_confirm: true, user_metadata: { full_name: user.full_name.trim() } })
      if (createError || !created.user) return json(req, { error: createError?.message ?? 'Could not create user' }, 400)
      const patch = { full_name: user.full_name.trim(), username: user.username.trim().toLowerCase(), email: user.email.trim(), phone: user.phone.trim(), role: user.role, unit_id: user.unit_id, department: user.department.trim(), semester: Number(user.semester), designation: user.designation.trim(), is_active: true, must_change_password: true }
      const { error } = await admin.from('profiles').update(patch).eq('id', created.user.id)
      if (error) { await admin.auth.admin.deleteUser(created.user.id); return json(req, { error: error.message }, 400) }
      if (user.role !== 'volunteer') {
        const position = user.role === 'apo' ? 'apo' : user.role
        const { error: staffError } = await admin.from('staff_assignments').insert({ profile_id: created.user.id, unit_id: user.unit_id, position })
        if (staffError) { await admin.auth.admin.deleteUser(created.user.id); return json(req, { error: staffError.message }, 400) }
      } else {
        let { data: existing } = await admin.from('volunteers').select('id').eq('profile_id', created.user.id).maybeSingle()
        if (!existing) {
          const match = await admin.from('volunteers').select('id').ilike('email', user.email.trim()).is('profile_id', null).limit(1).maybeSingle()
          existing = match.data
        }
        if (existing) await admin.from('volunteers').update({ profile_id: created.user.id, unit_id: user.unit_id, full_name: user.full_name.trim(), department: user.department.trim(), semester: Number(user.semester), phone: user.phone.trim() }).eq('id', existing.id)
      }
      console.log(JSON.stringify({ function: 'admin-users', stage: 'action', outcome: 'success', action: 'create' }))
      return json(req, { id: created.user.id })
    }
    if (action === 'update') {
      const { data: target } = await admin.from('profiles').select('role').eq('id', user.id).maybeSingle()
      if (!target) return json(req, { error: 'Account not found.' }, 404)
      if (target.role === 'admin') return json(req, { error: 'Admin accounts cannot be edited in User management.' }, 403)
      const fields = { full_name: user.full_name.trim(), username: user.username.trim().toLowerCase(), phone: user.phone.trim(), role: user.role, unit_id: user.unit_id, department: user.department.trim(), semester: Number(user.semester), designation: user.designation.trim(), is_active: !!user.is_active }
      if (!roles.includes(user.role)) return json(req, { error: 'Invalid role' }, 400)
      if (!/^[A-Za-z0-9._-]{3,40}$/.test(user.username.trim())) return json(req, { error: 'Invalid username' }, 400)
      const targetEmail = String(user.email ?? '').trim()
      if (!targetEmail) return json(req, { error: 'A valid email address is required.' }, 400)
      const { error: authError } = await admin.auth.admin.updateUserById(user.id, { email: targetEmail, email_confirm: false })
      if (authError) return json(req, { error: authError.message }, 400)
      const { error } = await admin.from('profiles').update(fields).eq('id', user.id)
      if (error) return json(req, { error: error.message }, 400)
      if (user.role === 'volunteer') {
        const { error: volunteerError } = await admin.from('volunteers').update({ unit_id: user.unit_id, full_name: fields.full_name, department: fields.department, semester: fields.semester, phone: fields.phone }).eq('profile_id', user.id)
        if (volunteerError) return json(req, { error: volunteerError.message }, 400)
      } else await admin.from('volunteers').update({ profile_id: null }).eq('profile_id', user.id)
      if (user.role === 'volunteer') await admin.from('staff_assignments').delete().eq('profile_id', user.id)
      else {
        const incompatible = user.role === 'vs' ? ['po','apo'] : ['vs']
        await admin.from('staff_assignments').delete().eq('profile_id', user.id).in('position', incompatible)
        const position = user.role === 'apo' ? 'apo' : user.role
        const { error: assignmentError } = await admin.from('staff_assignments').upsert({ profile_id: user.id, unit_id: user.unit_id, position }, { onConflict: 'profile_id,unit_id,position' })
        if (assignmentError) return json(req, { error: assignmentError.message }, 400)
      }
      console.log(JSON.stringify({ function: 'admin-users', stage: 'action', outcome: 'success', action }))
      return json(req, { ok: true })
    }
    if (action === 'reset-password') {
      if (typeof user?.password !== 'string' || user.password.length < 12 || !/[A-Za-z]/.test(user.password) || !/[0-9]/.test(user.password)) return json(req, { error: 'Temporary password must be at least 12 characters and include a letter and a number.' }, 400)
      const { error } = await admin.auth.admin.updateUserById(user.id, { password: user.password })
      if (error) return json(req, { error: error.message }, 400)
      const { error: profileError } = await admin.from('profiles').update({ must_change_password: true, password_changed_at: null }).eq('id', user.id)
      if (profileError) {
        console.log(JSON.stringify({ function: 'admin-users', stage: 'action', outcome: 'profile_update_failed', action: 'reset-password' }))
        return json(req, { error: profileError.message }, 400)
      }
      console.log(JSON.stringify({ function: 'admin-users', stage: 'action', outcome: 'success', action: 'reset-password' }))
      return json(req, { ok: true })
    }
    return json(req, { error: 'Unsupported action' }, 400)
  } catch {
    console.error(JSON.stringify({ function: 'admin-users', stage: 'exception', outcome: 'failed' }))
    return json(req, { error: 'Request failed' }, 400)
  }
})
