// Runs the real migrations in an in-memory Postgres with a stand-in for Supabase auth.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
const db = new PGlite()
await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true),'')::uuid $$;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('test.role', true),'') $$;
grant usage on schema auth, public to authenticated, anon;
create schema storage; create table storage.buckets(id text, name text, public boolean, file_size_limit int, allowed_mime_types text[]);
create table storage.objects(bucket_id text, name text); alter table storage.objects enable row level security;
create function storage.foldername(n text) returns text[] language sql immutable as $$ select string_to_array(n,'/') $$;`)
for (const f of ['001_schema.sql', '002_security.sql', '003_entry_and_reports.sql', '004_admin_auth.sql', '005_events_attendance.sql', '006_password_change_gate.sql', '007_security_followups.sql', '008_camps.sql', '009_notifications_announcements.sql', '010_security_hardening.sql', '011_security_profile_protection.sql', '012_mobile_workflows.sql', '013_profile_phone_login.sql', '014_assigned_tasks.sql']) await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'))
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`
const [admin, po, vs, vol, other, pending, U1, U2, V1, V2, E1, E2, donorMismatch, V3] = Array.from({ length: 14 }, (_, i) => id(i + 1))
for (const u of [admin, po, vs, vol, other, pending, donorMismatch])
  await db.query(`insert into auth.users values ($1,$2,'{"role":"admin"}')`, [u, `${u}@test.local`])
await db.exec(`update profiles set is_active=true where id<>'${pending}';
update profiles set role='admin' where id='${admin}'; update profiles set role='po' where id='${po}'; update profiles set role='vs' where id='${vs}';
update profiles set role='volunteer' where id='${donorMismatch}';
insert into units(id,unit_number) values ('${U1}','250'),('${U2}','540');
insert into staff_assignments(profile_id,unit_id,position) values ('${po}','${U1}','po'),('${vs}','${U1}','vs');
insert into volunteers(id,profile_id,unit_id,full_name,admission_number,department,semester) values
 ('${V1}','${vol}','${U1}','Test A','A1','CS',5),('${V2}','${other}','${U2}','Test B','B1','CS',5),
 ('${V3}','${donorMismatch}','${U1}','Test C','C1','CS',5);
insert into events(id,unit_id,title,starts_at) values ('${E1}','${U1}','E1',now()),('${E2}','${U2}','E2',now());`)
await db.query(`update volunteers set blood_group=case when id='${V1}' then 'A+' else 'O-' end`)
async function as(uid, sql) {
  await db.exec(`set test.uid='${uid}'; set role authenticated`)
  try { const r = await db.query(sql); return { n: r.rows.length || r.affectedRows || 0 } }
  catch (e) { return { err: e.message } } finally { await db.exec('reset role; reset test.uid') }
}
let fail = 0, total = 0
const check = (name, ok) => { total++; if (!ok) { fail++; console.log('FAIL', name) } }
const denied = r => !!r.err || r.n === 0
const mark = (v, e) => `insert into attendance(event_id,volunteer_id,status) values ('${e}','${v}','present')`
await db.query(`update profiles set full_name='Synced Volunteer',phone='+1 555 123 4567' where id='${vol}'`)
const phoneLookup = await db.query(`select id from lookup_profile_by_phone('15551234567')`)
check('phone lookup normalizes supported formatting', phoneLookup.rows.length === 1 && phoneLookup.rows[0].id === vol)
check('phone lookup is service-role only',
  !(await db.query(`select has_function_privilege('authenticated','public.lookup_profile_by_phone(text)','execute')`)).rows[0].has_function_privilege &&
  (await db.query(`select has_function_privilege('service_role','public.lookup_profile_by_phone(text)','execute')`)).rows[0].has_function_privilege)
check('phone lookup is denied to authenticated users', denied(await as(vol, `select * from lookup_profile_by_phone('15551234567')`)))
check('profile name and phone changes sync to linked volunteer',
  (await db.query(`select full_name,phone from volunteers where profile_id='${vol}'`)).rows[0].full_name === 'Synced Volunteer' &&
  (await db.query(`select phone from volunteers where profile_id='${vol}'`)).rows[0].phone === '+15551234567')
await db.query(`update volunteers set full_name='Updated Volunteer',phone='15550001111' where profile_id='${vol}'`)
check('volunteer record name and phone changes sync to profile',
  (await db.query(`select full_name,phone from profiles where id='${vol}'`)).rows[0].full_name === 'Updated Volunteer' &&
  (await db.query(`select phone from profiles where id='${vol}'`)).rows[0].phone === '+15550001111')
let duplicateVolunteerPhoneRejected = false
try { await db.query(`update volunteers set phone='+1 555 000 1111' where id='${V2}'`) } catch { duplicateVolunteerPhoneRejected = true }
check('normalized duplicate volunteer phone numbers are rejected', duplicateVolunteerPhoneRejected)
let duplicatePhoneRejected = false
try { await db.query(`update profiles set phone='1 555 000 1111' where id='${pending}'`) } catch { duplicatePhoneRejected = true }
check('normalized duplicate phone numbers are rejected', duplicatePhoneRejected)
await db.query(`update profiles set phone='+1 555 000 2222' where id='${pending}'`)
let crossTablePhoneRejected = false
try { await db.query(`update volunteers set phone='15550002222' where id='${V2}'`) } catch { crossTablePhoneRejected = true }
check('phone numbers cannot be duplicated across profiles and volunteers', crossTablePhoneRejected)
let crossTableEmailRejected = false
try { await db.query(`update volunteers set email=' ${pending}@test.local ' where id='${V2}'`) } catch { crossTableEmailRejected = true }
check('volunteer emails are normalized and unique against profiles', crossTableEmailRejected)
check('signup cannot choose role', (await db.query(`select role from profiles where id='${pending}'`)).rows[0].role === 'volunteer')
check('inactive sees no units', denied(await as(pending, 'select * from units')))
check('volunteer cannot self-promote', denied(await as(vol, `update profiles set role='admin' where id='${vol}'`)))
check('volunteer cannot reactivate another account', denied(await as(vol, `update profiles set is_active=true where id='${pending}'`)))
check('volunteer cannot deactivate another account', denied(await as(vol, `update profiles set is_active=false where id='${other}'`)))
check('volunteer cannot deactivate their own account', denied(await as(vol, `update profiles set is_active=false where id='${vol}'`)))
check('volunteer cannot change another user role', denied(await as(vol, `update profiles set role='admin' where id='${other}'`)))
check('volunteer cannot change username assignment', denied(await as(vol, `update profiles set username='hijacked' where id='${vol}'`)))
const usernameAdded = await as(admin, `update profiles set username='NssVolunteer' where id='${vol}'`)
const duplicateUsername = await as(admin, `update profiles set username='nssvolunteer' where id='${pending}'`)
check('username uniqueness is case insensitive', usernameAdded.n === 1 && denied(duplicateUsername))
check('volunteer cannot change unit assignment', denied(await as(vol, `update profiles set unit_id='${U2}' where id='${vol}'`)))
check('admin can update protected account fields', (await as(admin, `update profiles set role='apo',is_active=true,unit_id='${U1}' where id='${other}'`)).n === 1)
check('service role can perform authorized profile management', (await db.query(`update profiles set role='volunteer',is_active=true,unit_id='${U1}' where id='${other}'`)).affectedRows === 1)
check('volunteer cannot change own unit', denied(await as(vol, `update profiles set unit_id='${U2}' where id='${vol}'`)))
check('volunteer cannot change own email in profile', denied(await as(vol, `update profiles set email='other@example.test' where id='${vol}'`)))
await db.query(`update profiles set must_change_password=true where id='${vol}'`)
check('volunteer cannot disable first-login password gate', denied(await as(vol, `update profiles set must_change_password=false where id='${vol}'`)))
check('first-login account cannot access normal data', denied(await as(vol, 'select * from units')))
await db.query(`update profiles set must_change_password=false where id='${vol}'`)
check('volunteer edits own name', (await as(vol, `update profiles set full_name='X' where id='${vol}'`)).n === 1)
check('volunteer sees only self', (await as(vol, 'select * from volunteers')).n === 1)
check('volunteer sees own unit events only', (await as(vol, 'select * from events')).n === 1)
check('volunteer cannot create events', denied(await as(vol, `insert into events(unit_id,title,starts_at) values ('${U1}','Nope',now())`)))
check('PO creates an event in assigned unit', (await as(po, `insert into events(unit_id,title,starts_at,ends_at) values ('${U1}','PO Event',now(),now()+interval '2 hours')`)).n === 1)
check('PO cannot create an event in another unit', denied(await as(po, `insert into events(unit_id,title,starts_at) values ('${U2}','Nope',now())`)))
check('new unit event notifies active volunteers', (await as(vol, `select * from app_notifications where notification_type='event' and entity_id=(select id from events where title='PO Event')`)).n === 1)
check('event update refreshes the existing notification', (await as(po, `update events set venue='Updated venue' where title='PO Event'`)).n === 1 &&
  (await as(vol, `select * from app_notifications where notification_type='event' and entity_id=(select id from events where title='PO Event')`)).n === 1)
const volunteerEventNotification = (await db.query(`select id from app_notifications where profile_id='${vol}' and notification_type='event' and entity_id=(select id from events where title='PO Event')`)).rows[0].id
check('volunteer can mark own app notification read', (await as(vol, `update app_notifications set is_read=true where id='${volunteerEventNotification}'`)).n === 1 &&
  (await db.query(`select read_at from app_notifications where id='${volunteerEventNotification}'`)).rows[0].read_at !== null)
check('volunteer cannot change app notification content', denied(await as(vol, `update app_notifications set title='Changed' where id='${volunteerEventNotification}'`)))
check('staff cannot delete events', denied(await as(po, `delete from events where id='${E1}'`)))
check('volunteer cannot mark attendance', denied(await as(vol, mark(V1, E1))))
check('PO marks own unit', (await as(po, mark(V1, E1))).n === 1)
check('attendance mark notifies the volunteer', (await as(vol, `select * from app_notifications where notification_type='attendance'`)).n === 1)
const completeEvent = await as(po, `update events set status='completed',activity_hours=3.5 where id='${E1}'`)
const presentHours = await db.query(`select activity_hours from attendance where event_id='${E1}' and volunteer_id='${V1}'`)
check('event completion credits eligible present attendance', completeEvent.n === 1 && Number(presentHours.rows[0]?.activity_hours) === 3.5)
const absentMark = await as(po, `update attendance set status='absent' where event_id='${E1}' and volunteer_id='${V1}'`)
const absentHours = await db.query(`select activity_hours from attendance where event_id='${E1}' and volunteer_id='${V1}'`)
check('absent volunteer receives no activity credit', absentMark.n === 1 && Number(absentHours.rows[0].activity_hours) === 0)
check('attendance identity cannot be reassigned', denied(await as(po, `update attendance set volunteer_id='${V2}' where event_id='${E1}' and volunteer_id='${V1}'`)))
check('PO cannot mark other unit', denied(await as(po, mark(V2, E2))))
check('PO cannot use other unit event', denied(await as(po, mark(V1, E2))))
check('PO sees only own unit', (await as(po, 'select * from volunteers')).n === 2)
check('PO cannot transfer', denied(await as(po, `update volunteers set unit_id='${U2}' where id='${V1}'`)))
const bloodRequestInsert = `insert into blood_requests(unit_id,blood_group,hospital_name,location,contact_number,required_date,units_required)
  values ('${U1}','A+','Test Hospital','Test location','1234567890','2027-01-02',1)`
check('PO creates blood request in assigned unit', (await as(po, bloodRequestInsert)).n === 1)
const bloodRequestId = (await db.query(`select id from blood_requests where hospital_name='Test Hospital'`)).rows[0].id
check('volunteer updates own blood group through the protected function', !(await as(vol, `select set_my_blood_group('A-')`)).err &&
  (await db.query(`select blood_group from volunteers where id='${V1}'`)).rows[0].blood_group === 'A-')
check('staff cannot change a volunteer blood group through the self-service function', denied(await as(po, `select set_my_blood_group('O+')`)))
check('invalid blood group rejected by the self-service function', denied(await as(vol, `select set_my_blood_group('INVALID')`)))
await as(vol, `select set_my_blood_group('A+')`)
check('matching volunteer sees blood request', (await as(vol, `select * from blood_requests where id='${bloodRequestId}'`)).n === 1)
check('volunteer with a different blood group cannot see request', denied(await as(donorMismatch, `select * from blood_requests where id='${bloodRequestId}'`)))
check('volunteer cannot create blood request', denied(await as(vol, `insert into blood_requests(unit_id,blood_group,hospital_name,location,contact_number,required_date,units_required) values ('${U1}','A+','No','No','1234567890','2027-01-02',1)`)))
check('PO cannot create blood request for unassigned unit', denied(await as(po, `insert into blood_requests(unit_id,blood_group,hospital_name,location,contact_number,required_date,units_required) values ('${U2}','A+','No','No','1234567890','2027-01-02',1)`)))
check('matching donor is notified', (await as(vol, `select * from app_notifications where notification_type='blood_request' and entity_id='${bloodRequestId}'`)).n === 1)
check('matching volunteer responds to blood request', (await as(vol, `insert into blood_request_responses(request_id,volunteer_id,response) values ('${bloodRequestId}','${V1}','available')`)).n === 1)
check('blood response notifies assigned staff', (await as(po, `select * from app_notifications where notification_type='blood_response' and entity_id=(select id from blood_request_responses where request_id='${bloodRequestId}')`)).n === 1)
check('volunteer cannot respond for another volunteer', denied(await as(vol, `insert into blood_request_responses(request_id,volunteer_id,response) values ('${bloodRequestId}','${V3}','available')`)))
check('volunteers cannot see another volunteer response', denied(await as(donorMismatch, `select * from blood_request_responses where request_id='${bloodRequestId}'`)))
check('unit staff can monitor volunteer response', (await as(po, `select * from blood_request_responses where request_id='${bloodRequestId}'`)).n === 1)
check('VS edits own unit volunteer', (await as(vs, `update volunteers set team='x' where id='${V1}'`)).n === 1)
const vsContactUpdate = await as(vs, `update volunteers set full_name='Updated by VS',phone='15559998888' where id='${V1}'`)
check('VS contact updates sync to linked volunteer profile', vsContactUpdate.n === 1 &&
  (await db.query(`select full_name,phone from profiles where id='${vol}'`)).rows[0].full_name === 'Updated by VS' &&
  (await db.query(`select phone from profiles where id='${vol}'`)).rows[0].phone === '+15559998888')
check('volunteer cannot edit linked profile through volunteer records', denied(await as(vol, `update volunteers set phone='15550002222' where id='${V1}'`)))
check('admin transfers', (await as(admin, `update volunteers set unit_id='${U1}' where id='${V2}'`)).n === 1)
check('correction is audited', (await as(po, `update attendance set status='late'`)).n === 1 &&
  (await as(admin, `select * from audit_logs where table_name='attendance'`)).n > 0)
check('volunteer cannot read audit', denied(await as(vol, 'select * from audit_logs')))
check('report submission disabled by default', denied(await as(vol, `insert into report_permission_requests(volunteer_id,event_id,reason) values ('${V1}','${E1}','r')`)))
check('PO enables event report submission', (await as(po, `update events set report_submission_enabled=true where id='${E1}'`)).n === 1)
check('volunteer requests permission for enabled event', (await as(vol, `insert into report_permission_requests(volunteer_id,event_id,reason) values ('${V1}','${E1}','r')`)).n === 1)
const permissionRequestId = (await db.query(`select id from report_permission_requests where volunteer_id='${V1}'`)).rows[0].id
check('pending permission request notifies assigned staff', (await as(po, `select * from app_notifications where notification_type='report_permission' and entity_id='${permissionRequestId}'`)).n === 1)
check('volunteer cannot self-approve', denied(await as(vol, `update report_permission_requests set status='approved'`)))
check('report request decision notifies volunteer', (await as(vs, `update report_permission_requests set status='approved'`)).n === 1 &&
  (await as(vol, `select * from app_notifications where notification_type='report_permission' and entity_id='${permissionRequestId}'`)).n === 1)
const add = (u, adm, email) => `insert into volunteers(unit_id,full_name,admission_number,department,semester,email) values ('${u}','N','${adm}','CS',1,${email})`
check('VS adds volunteer', (await as(vs, add(U1, 'N1', 'null'))).n === 1)
check('PO adds volunteer', (await as(po, add(U1, 'N2', `'${pending}@test.local'`))).n === 1)
check('entry links and activates login', (await db.query(`select is_active from profiles where id='${pending}'`)).rows[0].is_active)
check('VS cannot add to other unit', denied(await as(vs, add(U2, 'N3', 'null'))))
check('volunteer cannot add volunteers', denied(await as(vol, add(U1, 'N4', 'null'))))
check('VS cannot add unit', denied(await as(vs, `insert into units(unit_number) values ('T3')`)))
check('PO adds unit', !(await as(po, `insert into units(unit_number) values ('T4')`)).err)
check('PO is assigned to new unit', (await as(po, `select * from staff_directory() where unit_number='T4'`)).n === 1)
const appoint = `select appoint_staff('${other}@test.local','${U1}','apo','Apo','','CS')`
check('VS cannot appoint', denied(await as(vs, appoint)))
check('college PO appoints APO', !(await as(po, appoint)).err)
check('APO can add a unit', !(await as(other, `insert into units(unit_number) values ('T5')`)).err)
check('APO cannot edit directory', denied(await as(other, appoint)))
check('PO cannot appoint an admin', denied(await as(po, `select appoint_staff('${admin}@test.local','${U1}','vs','x','','')`)))
check('still cannot self-promote', denied(await as(vol, `update profiles set role='admin' where id='${vol}'`)))
const rep = (by, perm) => `insert into reports(unit_id,event_id,report_date,duration_hours,participants,program,highlights,permission_id) values ('${U1}','${E1}','2027-01-01',1,1,'P','H',${perm})`
check('volunteer without permission cannot report', denied(await as(vol, rep(vol, 'null'))))
const pid = (await db.query(`select id from report_permission_requests where status='approved'`)).rows[0].id
const approvedReport = await as(vol, `${rep(vol, `'${pid}'`)} returning id`)
const volunteerReport = (await db.query(`select id from reports where created_by='${vol}'`)).rows[0].id
check('approved volunteer saves a draft once', approvedReport.n === 1 && denied(await as(vol, rep(vol, `'${pid}'`))))
check('volunteer submits report through workflow', !(await as(vol, `select submit_report('${volunteerReport}')`)).err &&
  (await db.query(`select status from reports where id='${volunteerReport}'`)).rows[0].status === 'pending')
check('report submission notifies assigned staff', (await as(vs, `select * from app_notifications where notification_type='report' and entity_id='${volunteerReport}'`)).n === 1)
check('volunteer cannot approve own report', denied(await as(vol, `update reports set status='approved' where id='${volunteerReport}'`)))
check('staff approval records review', !(await as(vs, `select review_report('${volunteerReport}','approved',null)`)).err &&
  (await db.query(`select status,reviewed_by from reports where id='${volunteerReport}'`)).rows[0].status === 'approved')
check('report review decision notifies its author', (await as(vol, `select * from app_notifications where notification_type='report' and entity_id='${volunteerReport}'`)).n === 1)
check('VS creates report', (await as(vs, rep(vs, 'null'))).n === 1)
await db.exec(`insert into volunteer_designations select '${V1}', id, 'head' from designations where name='Documentation Head'`)
check('documentation head still requires event permission', denied(await as(vol, rep(vol, 'null'))))
await db.query(`update auth.users set email='verified-new@example.test' where id='${vol}'`)
check('verified auth email is mirrored to profile', (await db.query(`select email from profiles where id='${vol}'`)).rows[0].email === 'verified-new@example.test')
check('verified auth email is mirrored to linked volunteer', (await db.query(`select email from volunteers where profile_id='${vol}'`)).rows[0].email === 'verified-new@example.test')
const campInsert = `insert into camps(name,venue,starts_on,ends_on,status,daily_activity_hours) values ('Camp X','Venue','2027-01-01','2027-01-03','ongoing',4)`
check('PO creates a camp', (await as(po, campInsert)).n === 1)
const campIdRows = await db.query(`select id from camps where name='Camp X'`)
const campId = campIdRows.rows[0].id
check('PO assigns own unit to camp', (await as(po, `insert into camp_units(camp_id,unit_id) values ('${campId}','${U1}')`)).n === 1)
check('PO assigns own unit volunteer to camp', (await as(po, `insert into camp_volunteers(camp_id,volunteer_id) values ('${campId}','${V1}')`)).n === 1)
check('volunteer cannot mark camp attendance', denied(await as(vol, `insert into camp_attendance(camp_id,volunteer_id,attendance_date,status) values ('${campId}','${V1}','2027-01-01','present')`)))
check('PO marks camp attendance', (await as(po, `insert into camp_attendance(camp_id,volunteer_id,attendance_date,status) values ('${campId}','${V1}','2027-01-01','present')`)).n === 1)
check('PO completes camp and credits eligible hours', (await as(po, `update camps set status='completed' where id='${campId}'`)).n === 1 &&
  Number((await db.query(`select activity_hours from camp_attendance where camp_id='${campId}' and volunteer_id='${V1}'`)).rows[0].activity_hours) === 4)
check('volunteer sees own camp history', (await as(vol, `select * from camp_attendance where camp_id='${campId}'`)).n === 1)
check('APO appointment sets APO role', (await as(po, `select appoint_staff('${other}@test.local','${U1}','apo','Apo','','CS')`)).n === 1 &&
  (await db.query(`select role from profiles where id='${other}'`)).rows[0].role === 'apo')
check('volunteer cannot publish announcement', denied(await as(vol, `insert into announcements(title,description,category,priority,all_units) values ('No','No','General','Normal',true)`)))
check('PO publishes unit announcement', (await as(po, `insert into announcements(title,description,category,priority,all_units) values ('PO Notice','Details','General','High',false)`)).n === 1)
const poNotice=await db.query(`select id from announcements where title='PO Notice'`)
const poNoticeId=poNotice.rows[0].id
check('PO targets own unit', (await as(po, `insert into announcement_units(announcement_id,unit_id) values ('${poNoticeId}','${U1}')`)).n === 1)
check('PO cannot target another unit', denied(await as(po, `insert into announcement_units(announcement_id,unit_id) values ('${poNoticeId}','${U2}')`)))
check('volunteer sees own-unit announcement', (await as(vol, `select * from announcements where id='${poNoticeId}'`)).n === 1)
check('volunteer can mark own read', (await as(vol, `insert into announcement_reads(announcement_id,profile_id) values ('${poNoticeId}','${vol}')`)).n === 1)
check('volunteer cannot mark another profile read', denied(await as(vol, `insert into announcement_reads(announcement_id,profile_id) values ('${poNoticeId}','${other}')`)))
check('PO cannot read own notice? no', (await as(po, `select * from announcements where id='${poNoticeId}'`)).n === 1)
check('admin publishes all-unit announcement', (await as(admin, `insert into announcements(title,description,category,priority,all_units) values ('Admin Notice','Details','Urgent','Urgent',true)`)).n === 1)
const adminNotice=await db.query(`select id from announcements where title='Admin Notice'`)
check('volunteer sees all-unit announcement', (await as(vol, `select * from announcements where id='${adminNotice.rows[0].id}'`)).n === 1)
check('PO cannot archive another publisher announcement', denied(await as(po, `update announcements set archived_at=now() where id='${adminNotice.rows[0].id}'`)))
check('admin archives all-unit announcement', (await as(admin, `update announcements set archived_at=now() where id='${adminNotice.rows[0].id}'`)).n === 1)
check('PO cannot attach another unit to camp', denied(await as(po, `insert into camp_units(camp_id,unit_id) values ('${campId}','${U2}')`)))
await db.exec(`update volunteers set unit_id='${U2}',status='active' where id='${V2}'`)
check('PO cannot add another-unit volunteer to camp', denied(await as(po, `insert into camp_volunteers(camp_id,volunteer_id) values ('${campId}','${V2}')`)))
const taskInsert = await as(po, `insert into tasks(unit_id,assigned_to,title,description) values ('${U1}','${V1}','Unit task','Details') returning id`)
const taskId = (await db.query(`select id from tasks where title='Unit task'`)).rows[0].id
check('PO assigns task to a volunteer in assigned unit', taskInsert.n === 1)
check('volunteer sees only personally assigned tasks', (await as(vol, 'select * from tasks')).n === 1 && denied(await as(donorMismatch, 'select * from tasks')))
check('volunteer updates own task progress', (await as(vol, `update tasks set status='in_progress' where id='${taskId}'`)).n === 1)
check('volunteer cannot edit task details', denied(await as(vol, `update tasks set title='Changed task' where id='${taskId}'`)))
check('volunteer completes own task and completion time is recorded',
  (await as(vol, `update tasks set status='completed' where id='${taskId}'`)).n === 1 &&
  (await db.query(`select completed_at from tasks where id='${taskId}'`)).rows[0].completed_at !== null)
check('volunteer cannot assign tasks', denied(await as(vol, `insert into tasks(unit_id,assigned_to,title) values ('${U1}','${V1}','Not allowed')`)))
check('staff cannot assign a task across units', denied(await as(po, `insert into tasks(unit_id,assigned_to,title) values ('${U1}','${V2}','Wrong unit')`)))
check('VS assigns tasks within their unit', (await as(vs, `insert into tasks(unit_id,assigned_to,title) values ('${U1}','${V1}','VS task')`)).n === 1)
check('VS cannot assign tasks outside their unit', denied(await as(vs, `insert into tasks(unit_id,assigned_to,title) values ('${U2}','${V2}','Wrong unit')`)))
await db.exec(`set test.role='service_role'; set role service_role`)
const managedAccountUpdate = await db.query(`select update_managed_account(
  '${admin}','${other}','Managed VS','managed-vs','+919876543210','vs','${U1}',
  'Computer Science',5,'Volunteer Secretary',true,'${V2}','B1',null
)`)
await db.exec('reset role; reset test.role')
check('managed account update atomically syncs profile, volunteer and assignment',
  !managedAccountUpdate.err &&
  (await db.query(`select role,unit_id,full_name from profiles where id='${other}'`)).rows[0].role === 'vs' &&
  (await db.query(`select profile_id,unit_id,full_name from volunteers where id='${V2}'`)).rows[0].profile_id === other &&
  (await db.query(`select position,unit_id from staff_assignments where profile_id='${other}'`)).rows.some(row => row.position === 'vs' && row.unit_id === U1))
check('managed account RPC is unavailable to authenticated clients',
  !(await db.query(`select has_function_privilege('authenticated','public.update_managed_account(uuid,uuid,text,text,text,text,uuid,text,integer,text,boolean,uuid,text,text)','execute')`)).rows[0].has_function_privilege &&
  (await db.query(`select has_function_privilege('service_role','public.update_managed_account(uuid,uuid,text,text,text,text,uuid,text,integer,text,boolean,uuid,text,text)','execute')`)).rows[0].has_function_privilege)
console.log(`${total - fail}/${total} security checks passed`); process.exit(fail ? 1 : 0)
