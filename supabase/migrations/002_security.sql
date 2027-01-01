-- Helper functions (security definer avoids recursive RLS)
create function public.my_role() returns text language sql stable security definer set search_path = public as
$$ select role from profiles where id = auth.uid() and is_active $$;

create function public.manages_unit(u uuid) returns boolean language sql stable security definer set search_path = public as
$$ select coalesce(my_role() = 'admin', false) or exists (
     select 1 from staff_assignments s where s.profile_id = auth.uid() and s.unit_id = u
     and ((my_role() = 'po' and s.position in ('po','apo')) or (my_role() = 'vs' and s.position = 'vs'))) $$;

create function public.in_unit(u uuid) returns boolean language sql stable security definer set search_path = public as
$$ select manages_unit(u) or exists (
     select 1 from volunteers v where v.profile_id = auth.uid() and v.unit_id = u and my_role() is not null) $$;

create function public.my_volunteer_id() returns uuid language sql stable security definer set search_path = public as
$$ select id from volunteers where profile_id = auth.uid() and my_role() is not null $$;

create function public.volunteer_unit(v uuid) returns uuid language sql stable security definer set search_path = public as
$$ select unit_id from volunteers where id = v $$;

-- New accounts start as inactive volunteers. Role is never read from signup data.
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', ''));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

create function public.guard_profile() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and coalesce(my_role(),'') <> 'admin'
     and (new.role, new.is_active, new.email, new.id) is distinct from (old.role, old.is_active, old.email, old.id) then
    raise exception 'Only an admin can change role, status or email';
  end if;
  return new;
end $$;
create trigger guard_profile before update on public.profiles for each row execute function public.guard_profile();

create function public.guard_volunteer() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and coalesce(my_role(),'') <> 'admin'
     and (new.unit_id, new.profile_id) is distinct from (old.unit_id, old.profile_id) then
    raise exception 'Only an admin can transfer or relink a volunteer';
  end if;
  return new;
end $$;
create trigger guard_volunteer before update on public.volunteers for each row execute function public.guard_volunteer();

create function public.audit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into audit_logs (actor, action, table_name, old_data, new_data)
  values (auth.uid(), tg_op, tg_table_name, to_jsonb(old), to_jsonb(new));
  return coalesce(new, old);
end $$;
create trigger audit_attendance after update or delete on public.attendance for each row execute function public.audit();
create trigger audit_profiles after update on public.profiles for each row execute function public.audit();
create trigger audit_volunteers after update or delete on public.volunteers for each row execute function public.audit();

create function public.stamp_attendance() returns trigger language plpgsql as
$$ begin new.marked_by := coalesce(auth.uid(), new.marked_by); new.marked_at := now(); return new; end $$;
create trigger stamp_attendance before insert or update on public.attendance for each row execute function public.stamp_attendance();

create function public.stamp_decision() returns trigger language plpgsql as $$
begin
  if old.status <> 'pending' then raise exception 'Request already decided'; end if;
  if (new.volunteer_id, new.event_id, new.reason) is distinct from (old.volunteer_id, old.event_id, old.reason)
    then raise exception 'Only the decision can change'; end if;
  new.decided_by := auth.uid(); new.decided_at := now(); return new;
end $$;
create trigger stamp_decision before update on public.report_permission_requests for each row execute function public.stamp_decision();

do $$ declare t text; begin
  foreach t in array array['roles','profiles','units','staff_assignments','volunteers','designations',
    'volunteer_designations','events','attendance','report_permission_requests','audit_logs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

create policy read on public.roles for select to authenticated using (true);
create policy read on public.units for select to authenticated using (my_role() is not null);
create policy admin on public.units for all to authenticated using (my_role()='admin') with check (my_role()='admin');
create policy read on public.designations for select to authenticated using (my_role() is not null);
create policy admin on public.designations for all to authenticated using (my_role()='admin') with check (my_role()='admin');

create policy read on public.profiles for select to authenticated using (
  id = auth.uid() or my_role()='admin'
  or exists (select 1 from volunteers v where v.profile_id = profiles.id and manages_unit(v.unit_id)));
create policy self_update on public.profiles for update to authenticated
  using (id = auth.uid() and my_role() is not null) with check (id = auth.uid());
create policy admin on public.profiles for all to authenticated using (my_role()='admin') with check (my_role()='admin');

create policy read on public.staff_assignments for select to authenticated using (my_role() is not null);
create policy admin on public.staff_assignments for all to authenticated using (my_role()='admin') with check (my_role()='admin');

create policy read on public.volunteers for select to authenticated
  using (id = my_volunteer_id() or manages_unit(unit_id));
create policy admin on public.volunteers for all to authenticated using (my_role()='admin') with check (my_role()='admin');
create policy po_insert on public.volunteers for insert to authenticated
  with check (my_role()='po' and manages_unit(unit_id) and profile_id is null);
create policy po_update on public.volunteers for update to authenticated
  using (my_role()='po' and manages_unit(unit_id)) with check (manages_unit(unit_id));

create policy read on public.volunteer_designations for select to authenticated
  using (volunteer_id = my_volunteer_id() or manages_unit(volunteer_unit(volunteer_id)));
create policy manage on public.volunteer_designations for all to authenticated
  using (my_role() in ('admin','po') and manages_unit(volunteer_unit(volunteer_id)))
  with check (my_role() in ('admin','po') and manages_unit(volunteer_unit(volunteer_id)));

create policy read on public.events for select to authenticated
  using (my_role() is not null and (unit_id is null or in_unit(unit_id)));
create policy manage on public.events for all to authenticated
  using (manages_unit(unit_id)) with check (manages_unit(unit_id));

create policy read on public.attendance for select to authenticated
  using (volunteer_id = my_volunteer_id() or manages_unit(volunteer_unit(volunteer_id)));
create policy mark on public.attendance for insert to authenticated with check (
  manages_unit(volunteer_unit(volunteer_id)) and exists (select 1 from events e where e.id = event_id
    and (e.unit_id is null or e.unit_id = volunteer_unit(volunteer_id))));
create policy correct on public.attendance for update to authenticated
  using (manages_unit(volunteer_unit(volunteer_id))) with check (
  manages_unit(volunteer_unit(volunteer_id)) and exists (select 1 from events e where e.id = event_id
    and (e.unit_id is null or e.unit_id = volunteer_unit(volunteer_id))));
create policy admin_delete on public.attendance for delete to authenticated using (my_role()='admin');

create policy read on public.report_permission_requests for select to authenticated
  using (volunteer_id = my_volunteer_id() or manages_unit(volunteer_unit(volunteer_id)));
create policy request on public.report_permission_requests for insert to authenticated
  with check (volunteer_id = my_volunteer_id() and status='pending' and decided_by is null and decided_at is null);
create policy decide on public.report_permission_requests for update to authenticated
  using (my_role() in ('po','vs') and manages_unit(volunteer_unit(volunteer_id)))
  with check (manages_unit(volunteer_unit(volunteer_id)));

create policy read on public.audit_logs for select to authenticated using (my_role()='admin');
