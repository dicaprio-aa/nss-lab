alter table public.profiles
  add column username text,
  add column unit_id uuid references public.units(id) on delete set null,
  add column semester integer check (semester is null or semester between 1 and 10),
  add column designation text,
  add column must_change_password boolean not null default false,
  add column password_changed_at timestamptz;

insert into public.roles (key, label) values ('apo', 'Assistant Programme Officer')
on conflict (key) do nothing;

create unique index profiles_username_lower_unique on public.profiles (lower(username)) where username is not null;
create index profiles_admin_search on public.profiles (role, unit_id, is_active);
update public.profiles p set unit_id = x.unit_id
from (select distinct on (profile_id) profile_id, unit_id from public.staff_assignments order by profile_id, position) x
where p.id = x.profile_id and p.unit_id is null;
update public.profiles p set unit_id = v.unit_id, department = coalesce(p.department, v.department), semester = v.semester
from public.volunteers v where v.profile_id = p.id and p.unit_id is null;

create or replace function public.guard_profile() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and coalesce(current_setting('app.system_change', true),'') <> '1'
     and coalesce(my_role(),'') <> 'admin'
     and (new.role, new.is_active, new.email, new.username, new.unit_id, new.department, new.semester, new.designation,
          new.must_change_password, new.id) is distinct from
         (old.role, old.is_active, old.email, old.username, old.unit_id, old.department, old.semester, old.designation,
          old.must_change_password, old.id) then
    raise exception 'Only an admin can change account permissions or assignment';
  end if;
  if auth.uid() is not null and auth.uid() <> old.id and coalesce(my_role(),'') <> 'admin'
     and coalesce(current_setting('app.system_change', true),'') <> '1' then raise exception 'You may only update your own profile'; end if;
  return new;
end $$;
create or replace function public.sync_auth_email() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.email is distinct from old.email then
    perform set_config('app.system_change','1',true);
    update public.profiles set email = new.email where id = new.id;
    update public.volunteers set email = new.email where profile_id = new.id;
    perform set_config('app.system_change','',true);
  end if;
  return new;
end $$;
create trigger sync_profile_auth_email after update of email on auth.users for each row execute function public.sync_auth_email();
revoke insert, delete on public.profiles from authenticated;

create or replace function public.manages_unit(u uuid) returns boolean language sql stable security definer set search_path = public as
$$ select coalesce(my_role() = 'admin', false) or exists (
     select 1 from staff_assignments s where s.profile_id = auth.uid() and s.unit_id = u
     and ((my_role() in ('po','apo') and s.position in ('po','apo')) or (my_role() = 'vs' and s.position = 'vs'))) $$;
drop policy if exists staff_insert on public.volunteers;
drop policy if exists staff_update on public.volunteers;
create policy staff_insert on public.volunteers for insert to authenticated with check (my_role() in ('po','apo','vs') and manages_unit(unit_id));
create policy staff_update on public.volunteers for update to authenticated using (my_role() in ('po','apo','vs') and manages_unit(unit_id)) with check (manages_unit(unit_id));

drop policy if exists po_add on public.units;
create policy po_add on public.units for insert to authenticated with check (my_role() in ('po','apo'));
create or replace function public.claim_unit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if my_role() in ('po','apo') then
    insert into staff_assignments(profile_id, unit_id, position) values (auth.uid(), new.id,
      case when my_role()='apo' then 'apo' when exists (select 1 from staff_assignments where profile_id=auth.uid() and position='apo')
            and not exists (select 1 from staff_assignments where profile_id=auth.uid() and position='po') then 'apo' else 'po' end);
  end if;
  return new;
end $$;

drop policy if exists manage on public.volunteer_designations;
create policy manage on public.volunteer_designations for all to authenticated
  using (my_role() in ('admin','po','apo') and manages_unit(volunteer_unit(volunteer_id)))
  with check (my_role() in ('admin','po','apo') and manages_unit(volunteer_unit(volunteer_id)));
drop policy if exists decide on public.report_permission_requests;
create policy decide on public.report_permission_requests for update to authenticated
  using (my_role() in ('po','apo','vs') and manages_unit(volunteer_unit(volunteer_id)))
  with check (manages_unit(volunteer_unit(volunteer_id)));
