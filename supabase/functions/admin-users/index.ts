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
const normalizePhone = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const input = value.trim()
  if (!/^[+0-9().\s-]{7,20}$/.test(input)) return null
  let digits = input.replace(/\D/g, '')
  const explicitInternational = input.startsWith('+') || digits.startsWith('00')
  if (digits.startsWith('00')) digits = digits.slice(2)
  if (/^91[6-9]\d{9}$/.test(digits)) return `+${digits}`
  if (/^910[6-9]\d{9}$/.test(digits)) return `+91${digits.slice(3)}`
  if (explicitInternational && /^[1-9]\d{6,14}$/.test(digits)) return `+${digits}`
  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`
  if (/^0[6-9]\d{9}$/.test(digits)) return `+91${digits.slice(1)}`
  if (digits.length > 10 && /^[1-9]\d{6,14}$/.test(digits)) return `+${digits}`
  return null
}
const phoneIndexConflict = (error: { code?: string; message?: string } | null) =>
  error?.code === '23505' &&
  (/phone number is already in use/i.test(error.message ?? '') ||
   ['profiles_phone_digits_unique', 'volunteers_phone_digits_unique'].some(index => error.message?.includes(index)))
const emailIndexConflict = (error: { code?: string; message?: string } | null) =>
  error?.code === '23505' &&
  (/email address is already in use/i.test(error.message ?? '') ||
   error.message?.includes('volunteers_email_lower_unique'))

async function rollbackUser(admin: ReturnType<typeof createClient>, id: string) {
  const { error } = await admin.auth.admin.deleteUser(id)
  if (error) console.error(JSON.stringify({ function: 'admin-users', stage: 'account_rollback', outcome: 'failed' }))
  return !error
}

async function phoneAlreadyUsed(
  admin: ReturnType<typeof createClient>,
  phone: string,
  exceptProfileId?: string,
  exceptVolunteerId?: string,
) {
  const { data, error } = await admin.rpc('phone_in_use', {
    phone_input: phone,
    except_profile_id: exceptProfileId ?? null,
    except_volunteer_id: exceptVolunteerId ?? null,
  })
  if (error) return { error: true, used: false }
  return { error: false, used: data === true }
}

async function managesVolunteerUnit(
  admin: ReturnType<typeof createClient>,
  actorId: string,
  unitId: string,
) {
  const { data, error } = await admin.from('staff_assignments')
    .select('id')
    .eq('profile_id', actorId)
    .eq('unit_id', unitId)
    .eq('position', 'vs')
    .limit(1)
  return { error: !!error, allowed: !error && (data ?? []).length === 1 }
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
    if (!actor?.is_active) {
      console.log(JSON.stringify({ function: 'admin-users', stage: 'authorization', outcome: 'not_admin' }))
      return json(req, { error: 'Active account required' }, 403)
    }
    const body = await req.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return json(req, { error: 'Invalid request' }, 400)
    }
    const { action, user } = body
    const vsActions = ['create-volunteer-account', 'reset-volunteer-password', 'set-volunteer-account-active']
    const isAdmin = actor.role === 'admin'
    const isVolunteerSecretary = actor.role === 'vs' && vsActions.includes(action)
    if (!isAdmin && !isVolunteerSecretary) {
      console.log(JSON.stringify({ function: 'admin-users', stage: 'authorization', outcome: 'not_admin' }))
      return json(req, { error: 'Admin permission required' }, 403)
    }
    console.log(JSON.stringify({ function: 'admin-users', stage: 'action', outcome: 'started', action: typeof action === 'string' ? action : 'unknown' }))
    if (action === 'create') {
      const required = ['full_name','username','email','password','role','unit_id','department','semester','phone']
      if (required.some(k => !String(user?.[k] ?? '').trim()) || !roles.includes(user.role)) return json(req, { error: 'Complete every required field with a valid role.' }, 400)
      if (user.role !== 'volunteer' && !String(user.designation ?? '').trim()) return json(req, { error: 'Designation is required for staff accounts.' }, 400)
      const phone = normalizePhone(user.phone)
      if (!phone) return json(req, { error: 'Enter a valid 10-digit Indian mobile number, its 0/91/+91 form, or an explicit international number.' }, 400)
      if (!validPassword(user.password) || typeof user.confirm_password !== 'string' || user.password !== user.confirm_password) return json(req, { error: 'Passwords must match and use at least 12 characters with uppercase, lowercase, a number and a symbol.' }, 400)
      if (!/^[A-Za-z0-9._-]{3,40}$/.test(user.username.trim())) return json(req, { error: 'Username must be 3–40 letters, numbers, dots, underscores or hyphens.' }, 400)
      const hasVolunteerProfile = ['volunteer', 'vs'].includes(user.role)
      if (hasVolunteerProfile) {
        if (!String(user.admission_number ?? '').trim()) return json(req, { error: 'Admission number is required for volunteer accounts.' }, 400)
        if (user.blood_group && !bloodGroups.includes(user.blood_group)) return json(req, { error: 'Select a valid blood group.' }, 400)
      }
      const semester = Number(user.semester)
      if (!Number.isInteger(semester) || semester < 1 || semester > 10) return json(req, { error: 'Semester must be between 1 and 10.' }, 400)
      const { data: unit, error: unitError } = await admin.from('units').select('id,unit_number').eq('id', user.unit_id).maybeSingle()
      if (unitError || !unit || !['250','540'].includes(unit.unit_number)) return json(req, { error: 'Select NSS Unit 250 or 540.' }, 400)
      const normalizedEmail = String(user.email).trim().toLowerCase()
      const escapedEmail = normalizedEmail.replace(/[\\%_]/g, '\\$&')
      const emailMatches = await admin.from('volunteers').select('id,profile_id').ilike('email', escapedEmail).limit(2)
      if (emailMatches.error) return json(req, { error: 'Could not verify an existing volunteer email.' }, 500)
      if ((emailMatches.data ?? []).length > 1) return json(req, { error: 'More than one volunteer record uses this email. Resolve the duplicate records first.' }, 409)
      let unmatchedVolunteerId: string | null = null
      if (hasVolunteerProfile) {
        if (emailMatches.data?.[0]?.profile_id) return json(req, { error: 'This volunteer already has a linked login.' }, 409)
        unmatchedVolunteerId = emailMatches.data?.[0]?.id ?? null
      } else if ((emailMatches.data ?? []).length > 0) {
        return json(req, { error: 'This email is already used by a volunteer record.' }, 409)
      }
      const phoneCheck = await phoneAlreadyUsed(admin, phone, undefined, unmatchedVolunteerId ?? undefined)
      if (phoneCheck.error) {
        console.error(JSON.stringify({ function: 'admin-users', stage: 'phone_check', outcome: 'failed' }))
        return json(req, { error: 'Phone number could not be verified.' }, 500)
      }
      if (phoneCheck.used) return json(req, { error: 'Phone number is already in use.' }, 409)
      const { data: created, error: createError } = await admin.auth.admin.createUser({ email: normalizedEmail, password: user.password, email_confirm: true, user_metadata: { full_name: user.full_name.trim() } })
      if (createError || !created.user) return json(req, { error: createError?.message ?? 'Could not create user' }, 400)
      const patch = { full_name: user.full_name.trim(), username: user.username.trim().toLowerCase(), email: normalizedEmail, phone, role: user.role, unit_id: user.unit_id, department: user.department.trim(), semester, designation: String(user.designation ?? '').trim(), is_active: true, must_change_password: true }
      const { error } = await admin.from('profiles').update(patch).eq('id', created.user.id)
      if (error) {
        const rolledBack = await rollbackUser(admin, created.user.id)
        if (!rolledBack) return json(req, { error: 'Account creation could not be completed or rolled back. It remains inactive; contact an administrator.' }, 500)
        if (phoneIndexConflict(error)) return json(req, { error: 'Phone number is already in use.' }, 409)
        return json(req, { error: error.code === '23505' ? 'Username is already in use.' : error.message }, error.code === '23505' ? 409 : 400)
      }
      if (user.role !== 'volunteer') {
        const position = user.role === 'apo' ? 'apo' : user.role
        const { error: staffError } = await admin.from('staff_assignments').insert({ profile_id: created.user.id, unit_id: user.unit_id, position })
        if (staffError) {
          const rolledBack = await rollbackUser(admin, created.user.id)
          return json(req, { error: rolledBack ? staffError.message : 'Account creation could not be completed or rolled back. It remains inactive; contact an administrator.' }, rolledBack ? 400 : 500)
        }
      }
      if (hasVolunteerProfile) {
        const volunteerFields = { profile_id: created.user.id, unit_id: user.unit_id, full_name: user.full_name.trim(), admission_number: String(user.admission_number).trim(), department: user.department.trim(), semester, email: normalizedEmail, phone, blood_group: user.blood_group || null }
        const volunteerResult = unmatchedVolunteerId
          ? await admin.from('volunteers').update(volunteerFields).eq('id', unmatchedVolunteerId).select('id').maybeSingle()
          : await admin.from('volunteers').insert(volunteerFields).select('id').single()
        if (volunteerResult.error) {
          const rolledBack = await rollbackUser(admin, created.user.id)
          if (!rolledBack) return json(req, { error: 'Account creation could not be completed or rolled back. It remains inactive; contact an administrator.' }, 500)
          if (phoneIndexConflict(volunteerResult.error)) return json(req, { error: 'Phone number is already in use.' }, 409)
          if (emailIndexConflict(volunteerResult.error)) return json(req, { error: 'Email address is already in use.' }, 409)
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
      const { data: target, error: targetError } = await admin.from('profiles')
        .select('role,username,email,full_name,phone,unit_id,department,semester,designation,is_active')
        .eq('id', user.id).maybeSingle()
      if (targetError) return json(req, { error: 'Could not verify the account to update.' }, 500)
      if (!target) return json(req, { error: 'Account not found.' }, 404)
      if (target.role === 'admin') return json(req, { error: 'Admin accounts cannot be edited in User management.' }, 403)
      if (!roles.includes(user.role)) return json(req, { error: 'Invalid role' }, 400)
      if (!/^[A-Za-z0-9._-]{3,40}$/.test(user.username.trim())) return json(req, { error: 'Invalid username' }, 400)
      const phone = normalizePhone(user.phone)
      if (!phone) return json(req, { error: 'Enter a valid 10-digit Indian mobile number, its 0/91/+91 form, or an explicit international number.' }, 400)
      if (typeof user.is_active !== 'boolean') return json(req, { error: 'Choose a valid account status.' }, 400)
      if (user.role !== 'volunteer' && !String(user.designation ?? '').trim()) return json(req, { error: 'Designation is required for staff accounts.' }, 400)
      const hasVolunteerProfile = ['volunteer', 'vs'].includes(user.role)
      if (hasVolunteerProfile && (!String(user.admission_number ?? '').trim() || (user.blood_group && !bloodGroups.includes(user.blood_group)))) {
        return json(req, { error: 'A valid admission number and, if provided, blood group are required.' }, 400)
      }
      const semester = Number(user.semester)
      if (!Number.isInteger(semester) || semester < 1 || semester > 10) return json(req, { error: 'Semester must be between 1 and 10.' }, 400)
      const { data: unit, error: unitError } = await admin.from('units').select('id,unit_number').eq('id', user.unit_id).maybeSingle()
      if (unitError || !unit || !['250','540'].includes(unit.unit_number)) return json(req, { error: 'Select NSS Unit 250 or 540.' }, 400)
      const phoneCheck = await phoneAlreadyUsed(admin, phone, user.id)
      if (phoneCheck.error) {
        console.error(JSON.stringify({ function: 'admin-users', stage: 'phone_check', outcome: 'failed' }))
        return json(req, { error: 'Phone number could not be verified.' }, 500)
      }
      if (phoneCheck.used) return json(req, { error: 'Phone number is already in use.' }, 409)
      const targetEmail = String(user.email ?? '').trim().toLowerCase()
      if (!targetEmail) return json(req, { error: 'A valid email address is required.' }, 400)
      const escapedEmail = targetEmail.replace(/[\\%_]/g, '\\$&')
      const emailMatches = await admin.from('volunteers').select('id,profile_id').ilike('email', escapedEmail).limit(2)
      if (emailMatches.error) return json(req, { error: 'Could not verify the volunteer email.' }, 500)
      if ((emailMatches.data ?? []).length > 1) return json(req, { error: 'More than one volunteer record uses this email. Resolve the duplicate records first.' }, 409)
      let volunteerId: string | null = null
      if (hasVolunteerProfile) {
        const { data: linked, error: linkedError } = await admin.from('volunteers')
          .select('id,profile_id')
          .eq('profile_id', user.id)
          .maybeSingle()
        if (linkedError) return json(req, { error: 'Could not verify the linked volunteer record.' }, 500)
        if (linked) {
          if (emailMatches.data?.some(row => row.id !== linked.id)) {
            return json(req, { error: 'This email is already used by another volunteer record.' }, 409)
          }
          volunteerId = linked.id
        } else {
          const match = emailMatches.data?.[0]
          if (match?.profile_id) return json(req, { error: 'This email is linked to another volunteer account.' }, 409)
          volunteerId = match?.id ?? null
        }
      } else if (emailMatches.data?.some(row => row.profile_id !== user.id)) {
        return json(req, { error: 'This email is already used by a volunteer record.' }, 409)
      }

      if (target.email?.toLowerCase() !== targetEmail) {
        const { error: authError } = await admin.auth.admin.updateUserById(user.id, { email: targetEmail, email_confirm: true })
        if (authError) return json(req, { error: authError.message }, 400)
      }

      const { error: updateError } = await admin.rpc('update_managed_account', {
        actor_id: authData.user.id,
        target_profile_id: user.id,
        full_name_value: String(user.full_name).trim(),
        username_value: user.username.trim().toLowerCase(),
        phone_value: phone,
        role_value: user.role,
        unit_id_value: user.unit_id,
        department_value: String(user.department).trim(),
        semester_value: semester,
        designation_value: String(user.designation ?? '').trim(),
        is_active_value: user.is_active,
        volunteer_id_value: volunteerId ?? null,
        admission_number_value: hasVolunteerProfile ? String(user.admission_number).trim() : null,
        blood_group_value: hasVolunteerProfile ? user.blood_group || null : null,
      })
      if (updateError) {
        if (target.email?.toLowerCase() !== targetEmail) {
          const { error: rollbackError } = await admin.auth.admin.updateUserById(user.id, { email: target.email, email_confirm: true })
          if (rollbackError) {
            console.error(JSON.stringify({ function: 'admin-users', stage: 'auth_email_rollback', outcome: 'failed' }))
            return json(req, { error: 'Account changes failed and the email could not be restored. Contact an administrator.' }, 500)
          }
        }
        if (phoneIndexConflict(updateError)) return json(req, { error: 'Phone number is already in use.' }, 409)
        if (emailIndexConflict(updateError)) return json(req, { error: 'Email address is already in use.' }, 409)
        if (updateError.code === '23505') return json(req, { error: 'Username, admission number or phone number is already in use.' }, 409)
        console.error(JSON.stringify({ function: 'admin-users', stage: 'account_update', outcome: 'failed' }))
        return json(req, { error: 'Account changes could not be saved.' }, 400)
      }
      if (target.username !== String(user.username).trim().toLowerCase()) {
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
    if (action === 'create-volunteer-account') {
      if (!user?.volunteer_id || !/^[A-Za-z0-9._-]{3,40}$/.test(String(user.username ?? '').trim())) {
        return json(req, { error: 'Choose a valid username for this volunteer.' }, 400)
      }
      if (!validPassword(user.password) || user.password !== user.confirm_password) {
        return json(req, { error: 'Passwords must match and use at least 12 characters with uppercase, lowercase, a number and a symbol.' }, 400)
      }
      const { data: volunteer, error: volunteerError } = await admin.from('volunteers')
        .select('id,profile_id,unit_id,full_name,admission_number,department,semester,email,phone,blood_group,status')
        .eq('id', user.volunteer_id)
        .maybeSingle()
      if (volunteerError) return json(req, { error: 'Could not verify the volunteer record.' }, 500)
      if (!volunteer || volunteer.profile_id) return json(req, { error: 'This volunteer already has a login or no longer exists.' }, 409)
      const phone = normalizePhone(volunteer.phone)
      if (volunteer.status !== 'active' || !volunteer.email || !phone) {
        return json(req, { error: 'The volunteer needs an active record with a valid email and phone before creating a login.' }, 400)
      }
      const { data: unit, error: unitError } = await admin.from('units')
        .select('unit_number')
        .eq('id', volunteer.unit_id)
        .maybeSingle()
      if (unitError) return json(req, { error: 'Could not verify the volunteer unit.' }, 500)
      if (!unit || !['250','540'].includes(unit.unit_number)) return json(req, { error: 'Volunteer accounts can be created only for NSS Unit 250 or 540.' }, 400)
      if (!isAdmin) {
        const assignment = await managesVolunteerUnit(admin, authData.user.id, volunteer.unit_id)
        if (assignment.error) return json(req, { error: 'Could not verify the assigned unit.' }, 500)
        if (!assignment.allowed) return json(req, { error: 'You may manage volunteer accounts only in your assigned unit.' }, 403)
        if (volunteer.profile_id === authData.user.id) return json(req, { error: 'You cannot create or manage your own volunteer login here.' }, 403)
      }
      const phoneCheck = await phoneAlreadyUsed(admin, phone, undefined, volunteer.id)
      if (phoneCheck.error) {
        console.error(JSON.stringify({ function: 'admin-users', stage: 'phone_check', outcome: 'failed' }))
        return json(req, { error: 'Phone number could not be verified.' }, 500)
      }
      if (phoneCheck.used) return json(req, { error: 'Phone number is already in use.' }, 409)

      const normalizedEmail = String(volunteer.email).trim().toLowerCase()
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email: normalizedEmail,
        password: user.password,
        email_confirm: true,
        user_metadata: { full_name: volunteer.full_name },
      })
      if (createError || !created.user) return json(req, { error: createError?.message ?? 'Could not create user.' }, 400)
      const username = String(user.username).trim().toLowerCase()
      const { error: profileError } = await admin.from('profiles').update({
        full_name: volunteer.full_name,
        username,
        email: normalizedEmail,
        phone,
        role: 'volunteer',
        unit_id: volunteer.unit_id,
        department: volunteer.department,
        semester: volunteer.semester,
        designation: null,
        is_active: true,
        must_change_password: true,
      }).eq('id', created.user.id)
      if (profileError) {
        const rolledBack = await rollbackUser(admin, created.user.id)
        if (!rolledBack) return json(req, { error: 'Account creation could not be completed or rolled back. Contact an administrator.' }, 500)
        if (phoneIndexConflict(profileError)) return json(req, { error: 'Phone number is already in use.' }, 409)
        return json(req, { error: profileError.code === '23505' ? 'Username is already in use.' : 'Volunteer profile could not be created.' }, profileError.code === '23505' ? 409 : 400)
      }
      const { data: linked, error: linkError } = await admin.from('volunteers')
        .update({ profile_id: created.user.id, email: normalizedEmail, phone })
        .eq('id', volunteer.id)
        .is('profile_id', null)
        .select('id')
        .maybeSingle()
      if (linkError || !linked) {
        const rolledBack = await rollbackUser(admin, created.user.id)
        if (!rolledBack) return json(req, { error: 'Account creation could not be completed or rolled back. Contact an administrator.' }, 500)
        if (phoneIndexConflict(linkError)) return json(req, { error: 'Phone number is already in use.' }, 409)
        return json(req, { error: 'Volunteer profile could not be linked to the new login.' }, 409)
      }
      const { error: auditError } = await admin.from('audit_logs').insert({
        actor: authData.user.id,
        action: 'CREDENTIAL_CREATE',
        table_name: 'profiles',
        new_data: { target_user_id: created.user.id, username, role: 'volunteer', unit_id: volunteer.unit_id },
      })
      if (auditError) console.error(JSON.stringify({ function: 'admin-users', stage: 'credential_audit', outcome: 'failed', action: 'volunteer_create' }))
      console.log(JSON.stringify({ function: 'admin-users', stage: 'action', outcome: 'success', action: 'create-volunteer-account' }))
      return json(req, { id: created.user.id, username })
    }
    if (action === 'reset-volunteer-password') {
      if (!user?.id || !validPassword(user.password) || user.password !== user.confirm_password) {
        return json(req, { error: 'Passwords must match and use at least 12 characters with uppercase, lowercase, a number and a symbol.' }, 400)
      }
      const { data: target, error: targetError } = await admin.from('profiles')
        .select('role,username,must_change_password,password_changed_at')
        .eq('id', user.id)
        .maybeSingle()
      if (targetError) return json(req, { error: 'Could not verify the volunteer account.' }, 500)
      if (!target || target.role !== 'volunteer') return json(req, { error: 'Volunteer account not found.' }, 404)
      const { data: volunteer, error: linkError } = await admin.from('volunteers')
        .select('unit_id')
        .eq('profile_id', user.id)
        .maybeSingle()
      if (linkError) return json(req, { error: 'Could not verify the linked volunteer record.' }, 500)
      if (!volunteer) return json(req, { error: 'The account has no linked volunteer record.' }, 409)
      if (!isAdmin) {
        const assignment = await managesVolunteerUnit(admin, authData.user.id, volunteer.unit_id)
        if (assignment.error) return json(req, { error: 'Could not verify the assigned unit.' }, 500)
        if (!assignment.allowed) return json(req, { error: 'You may manage volunteer accounts only in your assigned unit.' }, 403)
      }
      const { error: profileError } = await admin.from('profiles')
        .update({ must_change_password: true, password_changed_at: null })
        .eq('id', user.id)
      if (profileError) return json(req, { error: 'Could not require a password change for this account.' }, 500)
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
      if (auditError) console.error(JSON.stringify({ function: 'admin-users', stage: 'credential_audit', outcome: 'failed', action: 'volunteer_password_reset' }))
      console.log(JSON.stringify({ function: 'admin-users', stage: 'action', outcome: 'success', action }))
      return json(req, { ok: true })
    }
    if (action === 'set-volunteer-account-active') {
      if (!user?.id || typeof user.is_active !== 'boolean') return json(req, { error: 'Choose a valid account status.' }, 400)
      const { data: target, error: targetError } = await admin.from('profiles')
        .select('role,is_active')
        .eq('id', user.id)
        .maybeSingle()
      if (targetError) return json(req, { error: 'Could not verify the volunteer account.' }, 500)
      if (!target || target.role !== 'volunteer') return json(req, { error: 'Volunteer account not found.' }, 404)
      const { data: volunteer, error: linkError } = await admin.from('volunteers')
        .select('unit_id')
        .eq('profile_id', user.id)
        .maybeSingle()
      if (linkError) return json(req, { error: 'Could not verify the linked volunteer record.' }, 500)
      if (!volunteer) return json(req, { error: 'The account has no linked volunteer record.' }, 409)
      if (!isAdmin) {
        if (user.id === authData.user.id) return json(req, { error: 'You cannot deactivate your own account here.' }, 403)
        const assignment = await managesVolunteerUnit(admin, authData.user.id, volunteer.unit_id)
        if (assignment.error) return json(req, { error: 'Could not verify the assigned unit.' }, 500)
        if (!assignment.allowed) return json(req, { error: 'You may manage volunteer accounts only in your assigned unit.' }, 403)
      }
      const { error: updateError } = await admin.from('profiles').update({ is_active: user.is_active }).eq('id', user.id)
      if (updateError) return json(req, { error: 'Account status could not be changed.' }, 500)
      const { error: auditError } = await admin.from('audit_logs').insert({
        actor: authData.user.id,
        action: 'VOLUNTEER_ACCOUNT_STATUS',
        table_name: 'profiles',
        old_data: { target_user_id: user.id, is_active: target.is_active },
        new_data: { target_user_id: user.id, is_active: user.is_active },
      })
      if (auditError) console.error(JSON.stringify({ function: 'admin-users', stage: 'credential_audit', outcome: 'failed', action: 'volunteer_status' }))
      console.log(JSON.stringify({ function: 'admin-users', stage: 'action', outcome: 'success', action }))
      return json(req, { ok: true })
    }
    if (action === 'reset-password') {
      if (!isAdmin) return json(req, { error: 'Admin permission required' }, 403)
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
