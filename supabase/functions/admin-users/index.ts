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
const bloodGroups = ['A+','A-','B+','B-','AB+','AB-','O+','O-']
const validPassword = (value: unknown): value is string =>
  typeof value === 'string' && value.length >= 12 && /[A-Z]/.test(value) && /[a-z]/.test(value) &&
  /[0-9]/.test(value) && /[^A-Za-z0-9]/.test(value)

async function rollbackUser(admin: ReturnType<typeof createClient>, id: string) {
  const { error } = await admin.auth.admin.deleteUser(id)
  if (error) console.error(JSON.stringify({ function: 'admin-users', stage: 'account_rollback', outcome: 'failed' }))
  return !error
}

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
      const required = ['full_name','username','email','password','role','unit_id','department','semester','phone']
      if (required.some(k => !String(user?.[k] ?? '').trim()) || !roles.includes(user.role)) return json(req, { error: 'Complete every required field with a valid role.' }, 400)
      if (user.role !== 'volunteer' && !String(user.designation ?? '').trim()) return json(req, { error: 'Designation is required for staff accounts.' }, 400)
      if (!validPassword(user.password) || typeof user.confirm_password !== 'string' || user.password !== user.confirm_password) return json(req, { error: 'Passwords must match and use at least 12 characters with uppercase, lowercase, a number and a symbol.' }, 400)
      if (!/^[A-Za-z0-9._-]{3,40}$/.test(user.username.trim())) return json(req, { error: 'Username must be 3–40 letters, numbers, dots, underscores or hyphens.' }, 400)
      if (user.role === 'volunteer') {
        if (!String(user.admission_number ?? '').trim()) return json(req, { error: 'Admission number is required for volunteer accounts.' }, 400)
        if (user.blood_group && !bloodGroups.includes(user.blood_group)) return json(req, { error: 'Select a valid blood group.' }, 400)
      }
      const semester = Number(user.semester)
      if (!Number.isInteger(semester) || semester < 1 || semester > 10) return json(req, { error: 'Semester must be between 1 and 10.' }, 400)
      const { data: unit, error: unitError } = await admin.from('units').select('id').eq('id', user.unit_id).maybeSingle()
      if (unitError || !unit) return json(req, { error: 'Select a valid NSS unit.' }, 400)
      const normalizedEmail = String(user.email).trim().toLowerCase()
      let unmatchedVolunteerId: string | null = null
      if (user.role === 'volunteer') {
        const escapedEmail = normalizedEmail.replace(/[\\%_]/g, '\\$&')
        const match = await admin.from('volunteers').select('id,profile_id').ilike('email', escapedEmail).limit(2)
        if (match.error) return json(req, { error: 'Could not verify an existing volunteer record.' }, 400)
        if ((match.data ?? []).length > 1) return json(req, { error: 'More than one volunteer record uses this email. Resolve the duplicate records first.' }, 409)
        if (match.data?.[0]?.profile_id) return json(req, { error: 'This volunteer already has a linked login.' }, 409)
        unmatchedVolunteerId = match.data?.[0]?.id ?? null
      }
      const { data: created, error: createError } = await admin.auth.admin.createUser({ email: normalizedEmail, password: user.password, email_confirm: true, user_metadata: { full_name: user.full_name.trim() } })
      if (createError || !created.user) return json(req, { error: createError?.message ?? 'Could not create user' }, 400)
      const patch = { full_name: user.full_name.trim(), username: user.username.trim().toLowerCase(), email: normalizedEmail, phone: user.phone.trim(), role: user.role, unit_id: user.unit_id, department: user.department.trim(), semester, designation: String(user.designation ?? '').trim(), is_active: true, must_change_password: true }
      const { error } = await admin.from('profiles').update(patch).eq('id', created.user.id)
      if (error) {
        const rolledBack = await rollbackUser(admin, created.user.id)
        if (!rolledBack) return json(req, { error: 'Account creation could not be completed or rolled back. It remains inactive; contact an administrator.' }, 500)
        return json(req, { error: error.code === '23505' ? 'Username is already in use.' : error.message }, error.code === '23505' ? 409 : 400)
      }
      if (user.role !== 'volunteer') {
        const position = user.role === 'apo' ? 'apo' : user.role
        const { error: staffError } = await admin.from('staff_assignments').insert({ profile_id: created.user.id, unit_id: user.unit_id, position })
        if (staffError) {
          const rolledBack = await rollbackUser(admin, created.user.id)
          return json(req, { error: rolledBack ? staffError.message : 'Account creation could not be completed or rolled back. It remains inactive; contact an administrator.' }, rolledBack ? 400 : 500)
        }
      } else {
        const volunteerFields = { profile_id: created.user.id, unit_id: user.unit_id, full_name: user.full_name.trim(), admission_number: String(user.admission_number).trim(), department: user.department.trim(), semester, email: normalizedEmail, phone: user.phone.trim(), blood_group: user.blood_group || null }
        const volunteerResult = unmatchedVolunteerId
          ? await admin.from('volunteers').update(volunteerFields).eq('id', unmatchedVolunteerId).select('id').maybeSingle()
          : await admin.from('volunteers').insert(volunteerFields).select('id').single()
        if (volunteerResult.error) {
          const rolledBack = await rollbackUser(admin, created.user.id)
          if (!rolledBack) return json(req, { error: 'Account creation could not be completed or rolled back. It remains inactive; contact an administrator.' }, 500)
          return json(req, { error: volunteerResult.error.code === '23505' ? 'Admission number is already in use.' : volunteerResult.error.message }, volunteerResult.error.code === '23505' ? 409 : 400)
        }
        if (!volunteerResult.data) {
          const rolledBack = await rollbackUser(admin, created.user.id)
          return json(req, { error: rolledBack ? 'Volunteer record changed during account creation. Retry after refreshing.' : 'Account creation could not be completed or rolled back. It remains inactive; contact an administrator.' }, rolledBack ? 409 : 500)
        }
      }
      const { error: auditError } = await admin.from('audit_logs').insert({
        actor: authData.user.id,
        action: 'CREDENTIAL_CREATE',
        table_name: 'profiles',
        new_data: { target_user_id: created.user.id, username: patch.username, role: patch.role },
      })
      if (auditError) console.error(JSON.stringify({ function: 'admin-users', stage: 'credential_audit', outcome: 'failed', action: 'create' }))
      console.log(JSON.stringify({ function: 'admin-users', stage: 'action', outcome: 'success', action: 'create' }))
      return json(req, { id: created.user.id })
    }
    if (action === 'update') {
      const { data: target } = await admin.from('profiles').select('role,username').eq('id', user.id).maybeSingle()
      if (!target) return json(req, { error: 'Account not found.' }, 404)
      if (target.role === 'admin') return json(req, { error: 'Admin accounts cannot be edited in User management.' }, 403)
      const fields = { full_name: user.full_name.trim(), username: user.username.trim().toLowerCase(), phone: user.phone.trim(), role: user.role, unit_id: user.unit_id, department: user.department.trim(), semester: Number(user.semester), designation: String(user.designation ?? '').trim(), is_active: !!user.is_active }
      if (!roles.includes(user.role)) return json(req, { error: 'Invalid role' }, 400)
      if (!/^[A-Za-z0-9._-]{3,40}$/.test(user.username.trim())) return json(req, { error: 'Invalid username' }, 400)
      if (user.role === 'volunteer' && (!String(user.admission_number ?? '').trim() || (user.blood_group && !bloodGroups.includes(user.blood_group)))) return json(req, { error: 'A valid admission number and, if provided, blood group are required.' }, 400)
      const targetEmail = String(user.email ?? '').trim()
      if (!targetEmail) return json(req, { error: 'A valid email address is required.' }, 400)
      const { error: authError } = await admin.auth.admin.updateUserById(user.id, { email: targetEmail, email_confirm: false })
      if (authError) return json(req, { error: authError.message }, 400)
      const { error } = await admin.from('profiles').update(fields).eq('id', user.id)
      if (error) return json(req, { error: error.code === '23505' ? 'Username is already in use.' : error.message }, error.code === '23505' ? 409 : 400)
      if (user.role === 'volunteer') {
        const { data: linked, error: linkedError } = await admin.from('volunteers').select('id').eq('profile_id', user.id).maybeSingle()
        if (linkedError) return json(req, { error: 'Could not verify the linked volunteer record.' }, 400)
        const volunteerFields = { profile_id: user.id, unit_id: user.unit_id, full_name: fields.full_name, admission_number: String(user.admission_number).trim(), department: fields.department, semester: fields.semester, email: targetEmail, phone: fields.phone, blood_group: user.blood_group || null }
        const volunteerResult = linked
          ? await admin.from('volunteers').update(volunteerFields).eq('id', linked.id)
          : await admin.from('volunteers').insert(volunteerFields)
        if (volunteerResult.error) return json(req, { error: volunteerResult.error.code === '23505' ? 'Admission number is already in use.' : volunteerResult.error.message }, volunteerResult.error.code === '23505' ? 409 : 400)
      } else await admin.from('volunteers').update({ profile_id: null }).eq('profile_id', user.id)
      if (user.role === 'volunteer') await admin.from('staff_assignments').delete().eq('profile_id', user.id)
      else {
        const incompatible = user.role === 'vs' ? ['po','apo'] : ['vs']
        await admin.from('staff_assignments').delete().eq('profile_id', user.id).in('position', incompatible)
        const position = user.role === 'apo' ? 'apo' : user.role
        const { error: assignmentError } = await admin.from('staff_assignments').upsert({ profile_id: user.id, unit_id: user.unit_id, position }, { onConflict: 'profile_id,unit_id,position' })
        if (assignmentError) return json(req, { error: assignmentError.message }, 400)
      }
      if (target.username !== fields.username) {
        const { error: auditError } = await admin.from('audit_logs').insert({
          actor: authData.user.id,
          action: 'CREDENTIAL_USERNAME_UPDATE',
          table_name: 'profiles',
          old_data: { target_user_id: user.id, username: target.username },
          new_data: { target_user_id: user.id, username: fields.username },
        })
        if (auditError) console.error(JSON.stringify({ function: 'admin-users', stage: 'credential_audit', outcome: 'failed', action: 'username_update' }))
      }
      console.log(JSON.stringify({ function: 'admin-users', stage: 'action', outcome: 'success', action }))
      return json(req, { ok: true })
    }
    if (action === 'reset-password') {
      if (!validPassword(user?.password)) return json(req, { error: 'Temporary password must use at least 12 characters with uppercase, lowercase, a number and a symbol.' }, 400)
      const { data: target } = await admin.from('profiles').select('role,username,must_change_password,password_changed_at').eq('id', user.id).maybeSingle()
      if (!target || target.role === 'admin') return json(req, { error: 'Volunteer or staff account not found.' }, 404)
      const { error: profileError } = await admin.from('profiles').update({ must_change_password: true, password_changed_at: null }).eq('id', user.id)
      if (profileError) {
        console.log(JSON.stringify({ function: 'admin-users', stage: 'action', outcome: 'profile_update_failed', action: 'reset-password' }))
        return json(req, { error: profileError.message }, 400)
      }
      const { error: authError } = await admin.auth.admin.updateUserById(user.id, { password: user.password })
      if (authError) {
        const { error: rollbackError } = await admin.from('profiles').update({
          must_change_password: target.must_change_password,
          password_changed_at: target.password_changed_at,
        }).eq('id', user.id)
        if (rollbackError) {
          console.error(JSON.stringify({ function: 'admin-users', stage: 'reset_rollback', outcome: 'failed' }))
          return json(req, { error: 'The password was not reset, but the account may require a password change. Contact an administrator.' }, 500)
        }
        return json(req, { error: authError.message }, 400)
      }
      const { error: auditError } = await admin.from('audit_logs').insert({
        actor: authData.user.id,
        action: 'CREDENTIAL_PASSWORD_RESET',
        table_name: 'profiles',
        new_data: { target_user_id: user.id, username: target.username, must_change_password: true },
      })
      if (auditError) console.error(JSON.stringify({ function: 'admin-users', stage: 'credential_audit', outcome: 'failed', action: 'password_reset' }))
      console.log(JSON.stringify({ function: 'admin-users', stage: 'action', outcome: 'success', action: 'reset-password' }))
      return json(req, { ok: true })
    }
    return json(req, { error: 'Unsupported action' }, 400)
  } catch {
    console.error(JSON.stringify({ function: 'admin-users', stage: 'exception', outcome: 'failed' }))
    return json(req, { error: 'Request failed' }, 400)
  }
})
