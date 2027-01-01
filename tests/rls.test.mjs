// Runs the real migrations in an in-memory Postgres with a stand-in for Supabase auth.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
const db = new PGlite()
await db.exec(`create role anon; create role authenticated; create schema auth;
create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true),'')::uuid $$;
grant usage on schema auth, public to authenticated, anon;
create schema storage; create table storage.buckets(id text, name text, public boolean, file_size_limit int, allowed_mime_types text[]);
create table storage.objects(bucket_id text, name text); alter table storage.objects enable row level security;
create function storage.foldername(n text) returns text[] language sql immutable as $$ select string_to_array(n,'/') $$;`)
for (const f of ['001_schema.sql', '002_security.sql', '003_entry_and_reports.sql']) await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'))
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`
const [admin, po, vs, vol, other, pending, U1, U2, V1, V2, E1, E2] = Array.from({ length: 12 }, (_, i) => id(i + 1))
for (const u of [admin, po, vs, vol, other, pending])
  await db.query(`insert into auth.users values ($1,$2,'{"role":"admin"}')`, [u, `${u}@test.local`])
await db.exec(`update profiles set is_active=true where id<>'${pending}';
update profiles set role='admin' where id='${admin}'; update profiles set role='po' where id='${po}'; update profiles set role='vs' where id='${vs}';
insert into units(id,unit_number) values ('${U1}','T1'),('${U2}','T2');
insert into staff_assignments(profile_id,unit_id,position) values ('${po}','${U1}','po'),('${vs}','${U1}','vs');
insert into volunteers(id,profile_id,unit_id,full_name,admission_number,department,semester) values
 ('${V1}','${vol}','${U1}','Test A','A1','CS',5),('${V2}','${other}','${U2}','Test B','B1','CS',5);
insert into events(id,unit_id,title,starts_at) values ('${E1}','${U1}','E1',now()),('${E2}','${U2}','E2',now());`)
async function as(uid, sql) {
  await db.exec(`set test.uid='${uid}'; set role authenticated`)
  try { const r = await db.query(sql); return { n: r.rows.length || r.affectedRows || 0 } }
  catch (e) { return { err: e.message } } finally { await db.exec('reset role; reset test.uid') }
}
let fail = 0, total = 0
const check = (name, ok) => { total++; if (!ok) { fail++; console.log('FAIL', name) } }
const denied = r => !!r.err || r.n === 0
const mark = (v, e) => `insert into attendance(event_id,volunteer_id,status) values ('${e}','${v}','present')`
check('signup cannot choose role', (await db.query(`select role from profiles where id='${pending}'`)).rows[0].role === 'volunteer')
check('inactive sees no units', denied(await as(pending, 'select * from units')))
check('volunteer cannot self-promote', denied(await as(vol, `update profiles set role='admin' where id='${vol}'`)))
check('volunteer edits own name', (await as(vol, `update profiles set full_name='X' where id='${vol}'`)).n === 1)
check('volunteer sees only self', (await as(vol, 'select * from volunteers')).n === 1)
check('volunteer sees own unit events only', (await as(vol, 'select * from events')).n === 1)
check('volunteer cannot mark attendance', denied(await as(vol, mark(V1, E1))))
check('PO marks own unit', (await as(po, mark(V1, E1))).n === 1)
check('PO cannot mark other unit', denied(await as(po, mark(V2, E2))))
check('PO cannot use other unit event', denied(await as(po, mark(V1, E2))))
check('PO sees only own unit', (await as(po, 'select * from volunteers')).n === 1)
check('PO cannot transfer', denied(await as(po, `update volunteers set unit_id='${U2}' where id='${V1}'`)))
check('VS edits own unit volunteer', (await as(vs, `update volunteers set team='x' where id='${V1}'`)).n === 1)
check('admin transfers', (await as(admin, `update volunteers set unit_id='${U1}' where id='${V2}'`)).n === 1)
check('correction is audited', (await as(po, `update attendance set status='late'`)).n === 1 &&
  (await as(admin, `select * from audit_logs where table_name='attendance'`)).n === 1)
check('volunteer cannot read audit', denied(await as(vol, 'select * from audit_logs')))
check('volunteer requests permission', (await as(vol, `insert into report_permission_requests(volunteer_id,reason) values ('${V1}','r')`)).n === 1)
check('volunteer cannot self-approve', denied(await as(vol, `update report_permission_requests set status='approved'`)))
check('VS approves', (await as(vs, `update report_permission_requests set status='approved'`)).n === 1)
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
const rep = (by, perm) => `insert into reports(unit_id,report_date,duration_hours,participants,program,highlights,permission_id) values ('${U1}','2027-01-01',1,1,'P','H',${perm})`
check('volunteer without permission cannot report', denied(await as(vol, rep(vol, 'null'))))
const pid = (await db.query(`select id from report_permission_requests where status='approved'`)).rows[0].id
check('approved volunteer reports once', (await as(vol, rep(vol, `'${pid}'`))).n === 1 && denied(await as(vol, rep(vol, `'${pid}'`))))
check('VS creates report', (await as(vs, rep(vs, 'null'))).n === 1)
await db.exec(`insert into volunteer_designations select '${V1}', id, 'head' from designations where name='Documentation Head'`)
check('documentation head reports directly', (await as(vol, rep(vol, 'null'))).n === 1)
console.log(`${total - fail}/${total} security checks passed`); process.exit(fail ? 1 : 0)
