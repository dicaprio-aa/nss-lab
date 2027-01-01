alter table public.profiles add column department text;
alter table public.volunteers add column email text, add column phone text
  check (phone is null or phone ~ '^[0-9+ -]{7,15}$');

-- "College PO": holds a PO (not APO) post. Only they (and admin) edit who is PO / APO / VS.
create function public.is_college_po() returns boolean language sql stable security definer set search_path = public as
$$ select coalesce(my_role()='po', false) and exists (select 1 from staff_assignments where profile_id=auth.uid() and position='po') $$;

create or replace function public.guard_profile() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and coalesce(my_role(),'') <> 'admin'
     and coalesce(current_setting('app.system_change', true),'') <> '1'
     and (new.role, new.is_active, new.email, new.id) is distinct from (old.role, old.is_active, old.email, old.id) then
    raise exception 'Only an admin can change role, status or email';
  end if;
  return new;
end $$;

-- Units: PO and APO may add them, and are assigned to what they add.
create policy po_add on public.units for insert to authenticated with check (my_role()='po');
create function public.claim_unit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if my_role()='po' then
    insert into staff_assignments(profile_id, unit_id, position) values (auth.uid(), new.id,
      case when exists (select 1 from staff_assignments where profile_id=auth.uid() and position='apo')
            and not exists (select 1 from staff_assignments where profile_id=auth.uid() and position='po')
           then 'apo' else 'po' end);
  end if;
  return new;
end $$;
create trigger claim_unit after insert on public.units for each row execute function public.claim_unit();

-- Volunteers: entered by PO, APO and VS of that unit.
drop policy po_insert on public.volunteers;
drop policy po_update on public.volunteers;
create policy staff_insert on public.volunteers for insert to authenticated
  with check (my_role() in ('po','vs') and manages_unit(unit_id));
create policy staff_update on public.volunteers for update to authenticated
  using (my_role() in ('po','vs') and manages_unit(unit_id)) with check (manages_unit(unit_id));

-- Link a volunteer record to its login by email. Clients cannot choose the linked account.
create function public.link_volunteer() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op='INSERT' and coalesce(my_role(),'') <> 'admin' and auth.uid() is not null then new.profile_id := null; end if;
  if new.profile_id is null and new.email is not null then
    select p.id into new.profile_id from profiles p where lower(p.email)=lower(new.email) and p.role='volunteer'
      and not exists (select 1 from volunteers v where v.profile_id=p.id);
    if new.profile_id is not null then
      perform set_config('app.system_change','1',true);
      update profiles set is_active=true, full_name=new.full_name where id=new.profile_id;
      perform set_config('app.system_change','',true);
    end if;
  end if;
  return new;
end $$;
create trigger link_volunteer before insert or update on public.volunteers for each row execute function public.link_volunteer();

create function public.link_new_profile() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update volunteers set profile_id=new.id where id = (select id from volunteers
    where profile_id is null and lower(email)=lower(new.email) limit 1);
  if found then update profiles set is_active=true,
    full_name=(select full_name from volunteers where profile_id=new.id) where id=new.id; end if;
  return new;
end $$;
create trigger link_new_profile after insert on public.profiles for each row execute function public.link_new_profile();

-- Staff directory
create function public.staff_directory() returns table (id uuid, unit_id uuid, unit_number text, "position" text,
  full_name text, email text, phone text, department text)
language sql stable security definer set search_path = public as
$$ select s.id, u.id, u.unit_number, s.position, p.full_name, p.email, p.phone, p.department
   from staff_assignments s join profiles p on p.id=s.profile_id join units u on u.id=s.unit_id
   where my_role() is not null and p.is_active order by u.unit_number, s.position $$;

create function public.appoint_staff(p_email text, p_unit uuid, p_position text, p_name text, p_phone text, p_department text)
returns void language plpgsql security definer set search_path = public as $$
declare t profiles; new_role text := case when p_position='vs' then 'vs' else 'po' end;
begin
  if not (coalesce(my_role()='admin', false) or is_college_po()) then raise exception 'Only the college PO can edit the directory'; end if;
  select * into t from profiles where lower(email)=lower(trim(p_email));
  if t.id is null then raise exception 'No login account has this email. Create the account first.'; end if;
  if t.role='admin' then raise exception 'Admin accounts cannot be appointed'; end if;
  if exists (select 1 from staff_assignments where profile_id=t.id and (position='vs') <> (p_position='vs'))
    then raise exception 'Remove their other post first'; end if;
  perform set_config('app.system_change','1',true);
  update profiles set role=new_role, is_active=true, full_name=trim(p_name),
    phone=nullif(trim(p_phone),''), department=nullif(trim(p_department),'') where id=t.id;
  perform set_config('app.system_change','',true);
  insert into staff_assignments(profile_id,unit_id,position) values (t.id,p_unit,p_position) on conflict do nothing;
end $$;

create function public.remove_staff(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  if not (coalesce(my_role()='admin', false) or is_college_po()) then raise exception 'Only the college PO can edit the directory'; end if;
  select profile_id into t from staff_assignments where id=p_id;
  if t = auth.uid() then raise exception 'You cannot remove your own post'; end if;
  delete from staff_assignments where id=p_id;
  if not exists (select 1 from staff_assignments where profile_id=t) then
    perform set_config('app.system_change','1',true);
    update profiles set role='volunteer' where id=t and role<>'admin';
    perform set_config('app.system_change','',true);
  end if;
end $$;

-- Reports
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id),
  created_by uuid not null default auth.uid() references public.profiles(id),
  permission_id uuid unique references public.report_permission_requests(id),
  report_date date not null,
  duration_hours numeric(5,1) not null check (duration_hours > 0),
  participants int not null check (participants >= 0),
  program text not null,
  highlights text not null,
  photos text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.reports(unit_id);
create function public.is_doc_head(u uuid) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from volunteers v join volunteer_designations vd on vd.volunteer_id=v.id
   join designations d on d.id=vd.designation_id
   where v.id=my_volunteer_id() and v.unit_id=u and v.status='active' and d.name='Documentation Head' and vd.level='head') $$;
create function public.has_permission(pid uuid, u uuid) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from report_permission_requests r join volunteers v on v.id=r.volunteer_id
   where r.id=pid and r.status='approved' and v.id=my_volunteer_id() and v.unit_id=u) $$;

create function public.touch_report() returns trigger language plpgsql as $$
begin
  if (new.unit_id,new.created_by,new.permission_id) is distinct from (old.unit_id,old.created_by,old.permission_id)
    then raise exception 'Report ownership cannot change'; end if;
  new.updated_at := now(); return new;
end $$;
create trigger touch_report before update on public.reports for each row execute function public.touch_report();
create trigger audit_reports after update or delete on public.reports for each row execute function public.audit();

alter table public.reports enable row level security;
revoke all on public.reports from anon, authenticated;
grant select, insert, update on public.reports to authenticated;
create policy read on public.reports for select to authenticated
  using (manages_unit(unit_id) or (created_by=auth.uid() and my_role() is not null));
create policy create_report on public.reports for insert to authenticated with check (
  created_by=auth.uid() and (manages_unit(unit_id) or is_doc_head(unit_id) or has_permission(permission_id, unit_id)));
create policy edit on public.reports for update to authenticated
  using (manages_unit(unit_id) or (created_by=auth.uid() and in_unit(unit_id)))
  with check (manages_unit(unit_id) or (created_by=auth.uid() and in_unit(unit_id)));

-- Private photo storage. Path: unit_id/uploader_id/file.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('report-photos','report-photos', false, 5242880, array['image/jpeg']);
create policy report_photo_add on storage.objects for insert to authenticated with check (
  bucket_id='report-photos' and (storage.foldername(name))[2]=auth.uid()::text
  and public.in_unit(((storage.foldername(name))[1])::uuid));
create policy report_photo_read on storage.objects for select to authenticated using (
  bucket_id='report-photos' and ((storage.foldername(name))[2]=auth.uid()::text
    or public.manages_unit(((storage.foldername(name))[1])::uuid)
    or exists (select 1 from public.reports r where objects.name = any(r.photos))));
