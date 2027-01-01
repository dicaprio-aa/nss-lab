create or replace function public.normalize_phone(phone_input text)
returns text language plpgsql immutable set search_path = public as $$
declare
  digits text;
  explicit_international boolean;
begin
  if phone_input is null then
    return null;
  end if;
  if btrim(phone_input) !~ '^[+0-9(). -]{7,20}$' then
    return null;
  end if;

  digits := regexp_replace(phone_input, '[^0-9]', '', 'g');
  explicit_international := left(btrim(phone_input), 1) = '+' or left(digits, 2) = '00';
  if left(digits, 2) = '00' then
    digits := substr(digits, 3);
  end if;

  if digits ~ '^91[6-9][0-9]{9}$' then
    return '+' || digits;
  end if;
  if digits ~ '^910[6-9][0-9]{9}$' then
    return '+91' || substr(digits, 4);
  end if;
  if explicit_international and digits ~ '^[1-9][0-9]{6,14}$' then
    return '+' || digits;
  end if;
  if digits ~ '^[6-9][0-9]{9}$' then
    return '+91' || digits;
  end if;
  if digits ~ '^0[6-9][0-9]{9}$' then
    return '+91' || substr(digits, 2);
  end if;
  if length(digits) > 10 and digits ~ '^[1-9][0-9]{6,14}$' then
    return '+' || digits;
  end if;
  return null;
end $$;

revoke all on function public.normalize_phone(text) from public, anon;
grant execute on function public.normalize_phone(text) to authenticated, service_role;

create or replace function public.normalize_contact_phone()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  duplicate_phone boolean;
begin
  if new.phone is null or btrim(new.phone) = '' then
    new.phone := null;
    return new;
  end if;
  new.phone := public.normalize_phone(new.phone);
  if new.phone is null then
    raise exception 'Enter a valid Indian mobile number or an explicit international number'
      using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(new.phone, 0));
  if tg_table_name = 'profiles' then
    select exists (
      select 1 from public.volunteers v
      where public.normalize_phone(v.phone) = new.phone
        and v.profile_id is distinct from new.id
    ) into duplicate_phone;
    if duplicate_phone then
      raise exception 'Phone number is already in use'
        using errcode = '23505', constraint = 'profiles_phone_digits_unique';
    end if;
  elsif tg_table_name = 'volunteers' then
    select exists (
      select 1 from public.profiles p
      where public.normalize_phone(p.phone) = new.phone
        and p.id is distinct from new.profile_id
    ) into duplicate_phone;
    if duplicate_phone then
      raise exception 'Phone number is already in use'
        using errcode = '23505', constraint = 'volunteers_phone_digits_unique';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.normalize_contact_phone() from public, anon, authenticated;

create or replace function public.normalize_volunteer_email()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  duplicate_email boolean;
begin
  new.email := nullif(lower(btrim(new.email)), '');
  if new.email is null then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(new.email, 1));
  select exists (
    select 1 from public.profiles p
    where lower(p.email) = new.email
      and p.id is distinct from new.profile_id
  ) into duplicate_email;
  if duplicate_email then
    raise exception 'Email address is already in use'
      using errcode = '23505', constraint = 'volunteers_email_lower_unique';
  end if;
  return new;
end $$;

revoke all on function public.normalize_volunteer_email() from public, anon, authenticated;

create trigger normalize_volunteer_email
before insert or update of email on public.volunteers
for each row execute function public.normalize_volunteer_email();

create unique index volunteers_email_lower_unique
  on public.volunteers (lower(email))
  where email is not null and btrim(email) <> '';

alter table public.profiles drop constraint if exists profiles_phone_check;
alter table public.profiles add constraint profiles_phone_check
  check (phone is null or phone ~ '^[0-9+ -]{7,16}$');

create trigger normalize_profile_phone
before insert or update of phone on public.profiles
for each row execute function public.normalize_contact_phone();

create trigger normalize_volunteer_phone
before insert or update of phone on public.volunteers
for each row execute function public.normalize_contact_phone();

create unique index profiles_phone_digits_unique
  on public.profiles ((public.normalize_phone(phone)))
  where public.normalize_phone(phone) is not null;

create unique index volunteers_phone_digits_unique
  on public.volunteers ((public.normalize_phone(phone)))
  where public.normalize_phone(phone) is not null;

drop policy if exists staff_update on public.volunteers;
create policy staff_update on public.volunteers for update to authenticated
  using (
    my_role() in ('po','apo','vs')
    and manages_unit(unit_id)
    and not (my_role() = 'vs' and profile_id = auth.uid())
  )
  with check (
    my_role() in ('po','apo','vs')
    and manages_unit(unit_id)
    and not (my_role() = 'vs' and profile_id = auth.uid())
  );

drop policy if exists mark on public.attendance;
create policy mark on public.attendance for insert to authenticated with check (
  manages_unit(volunteer_unit(volunteer_id))
  and (my_role() <> 'vs' or my_volunteer_id() is not null)
  and not (my_role() = 'vs' and volunteer_id = my_volunteer_id())
  and exists (select 1 from events e where e.id = event_id
    and (e.unit_id is null or e.unit_id = volunteer_unit(volunteer_id))));

drop policy if exists correct on public.attendance;
create policy correct on public.attendance for update to authenticated
  using (
    manages_unit(volunteer_unit(volunteer_id))
    and (my_role() <> 'vs' or my_volunteer_id() is not null)
    and not (my_role() = 'vs' and volunteer_id = my_volunteer_id())
  )
  with check (
    manages_unit(volunteer_unit(volunteer_id))
    and (my_role() <> 'vs' or my_volunteer_id() is not null)
    and not (my_role() = 'vs' and volunteer_id = my_volunteer_id())
    and exists (select 1 from events e where e.id = event_id
      and (e.unit_id is null or e.unit_id = volunteer_unit(volunteer_id)))
  );

drop policy if exists camp_attendance_insert on public.camp_attendance;
create policy camp_attendance_insert on public.camp_attendance for insert to authenticated
  with check (
    camp_manages(camp_id)
    and (my_role() <> 'vs' or my_volunteer_id() is not null)
    and not (my_role() = 'vs' and volunteer_id = my_volunteer_id())
    and exists (
      select 1 from public.camp_volunteers cv
      where cv.camp_id = camp_attendance.camp_id
        and cv.volunteer_id = camp_attendance.volunteer_id
    )
  );

drop policy if exists camp_attendance_update on public.camp_attendance;
create policy camp_attendance_update on public.camp_attendance for update to authenticated
  using (
    camp_manages(camp_id)
    and (my_role() <> 'vs' or my_volunteer_id() is not null)
    and not (my_role() = 'vs' and volunteer_id = my_volunteer_id())
  )
  with check (
    camp_manages(camp_id)
    and (my_role() <> 'vs' or my_volunteer_id() is not null)
    and not (my_role() = 'vs' and volunteer_id = my_volunteer_id())
    and exists (
      select 1 from public.camp_volunteers cv
      where cv.camp_id = camp_attendance.camp_id
        and cv.volunteer_id = camp_attendance.volunteer_id
    )
  );

create or replace function public.set_my_blood_group(group_value text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if my_role() not in ('volunteer','vs') or my_volunteer_id() is null then
    raise exception 'An active volunteer account is required';
  end if;
  if group_value is not null and group_value not in ('A+','A-','B+','B-','AB+','AB-','O+','O-') then
    raise exception 'Invalid blood group';
  end if;
  update public.volunteers set blood_group = group_value where id = my_volunteer_id();
end $$;

create or replace function public.guard_profile() returns trigger language plpgsql security definer set search_path = public as $$
declare
  protected_changed boolean;
begin
  protected_changed :=
    (new.role, new.is_active, new.email, new.username, new.unit_id, new.department, new.semester,
     new.designation, new.must_change_password, new.password_changed_at, new.id)
    is distinct from
    (old.role, old.is_active, old.email, old.username, old.unit_id, old.department, old.semester,
     old.designation, old.must_change_password, old.password_changed_at, old.id);

  if auth.uid() is null then
    return new;
  end if;

  if coalesce(my_role(), '') = 'admin' then
    return new;
  end if;

  if pg_trigger_depth() > 1
     and not protected_changed
     and (new.full_name, new.phone) is distinct from (old.full_name, old.phone)
     and exists (
       select 1 from public.volunteers v
       where v.profile_id = old.id
         and v.full_name = new.full_name
         and v.phone is not distinct from new.phone
     )
  then
    return new;
  end if;

  if coalesce(is_college_po(), false)
     and coalesce(current_setting('app.system_change', true), '') = '1' then
    return new;
  end if;

  if protected_changed
     and coalesce(current_setting('app.system_change', true), '') = '1'
     and coalesce(my_role(), '') in ('po','apo','vs')
     and new.is_active is true
     and (new.role,new.email,new.username,new.unit_id,new.department,new.semester,
          new.designation,new.must_change_password,new.password_changed_at,new.id)
     is not distinct from
        (old.role,old.email,old.username,old.unit_id,old.department,old.semester,
         old.designation,old.must_change_password,old.password_changed_at,old.id)
  then
    return new;
  end if;

  if protected_changed
     and coalesce(current_setting('app.system_change', true), '') = '1'
     and new.email is distinct from old.email
     and auth.uid() = old.id
     and exists (select 1 from auth.users u where u.id=old.id and u.email=new.email)
  then
    if (new.role,new.is_active,new.username,new.unit_id,new.department,new.semester,
        new.designation,new.must_change_password,new.password_changed_at,new.id)
       is distinct from
       (old.role,old.is_active,old.username,old.unit_id,old.department,old.semester,
        old.designation,old.must_change_password,old.password_changed_at,old.id)
    then
      raise exception 'Only an admin or authorized system operation can change account permissions or assignments';
    end if;
    return new;
  end if;

  if auth.uid() <> old.id then
    raise exception 'You may only update your own profile';
  end if;

  if protected_changed then
    raise exception 'Only an admin or authorized system operation can change account permissions or assignments';
  end if;

  return new;
end $$;

create or replace function public.lookup_profile_by_phone(phone_input text)
returns table (id uuid, email text, role text, is_active boolean)
language sql stable security definer set search_path = public as $$
  with canonical_phone as (
    select public.normalize_phone(phone_input) as value
  )
  select p.id, p.email, p.role, p.is_active
  from public.profiles p
  cross join canonical_phone c
  where c.value is not null
    and public.normalize_phone(p.phone) = c.value
  limit 2
$$;

revoke all on function public.lookup_profile_by_phone(text) from public, anon, authenticated;
grant execute on function public.lookup_profile_by_phone(text) to service_role;

create or replace function public.phone_in_use(
  phone_input text,
  except_profile_id uuid default null,
  except_volunteer_id uuid default null
)
returns boolean language sql stable security definer set search_path = public as $$
  with canonical_phone as (
    select public.normalize_phone(phone_input) as value
  )
  select c.value is not null and (
    exists (
      select 1 from public.profiles p
      where public.normalize_phone(p.phone) = c.value
        and p.id is distinct from except_profile_id
    )
    or exists (
      select 1 from public.volunteers v
      where public.normalize_phone(v.phone) = c.value
        and v.id is distinct from except_volunteer_id
        and v.profile_id is distinct from except_profile_id
    )
  )
  from canonical_phone c
$$;

revoke all on function public.phone_in_use(text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.phone_in_use(text, uuid, uuid) to service_role;

create or replace function public.update_managed_account(
  actor_id uuid,
  target_profile_id uuid,
  full_name_value text,
  username_value text,
  phone_value text,
  role_value text,
  unit_id_value uuid,
  department_value text,
  semester_value integer,
  designation_value text,
  is_active_value boolean,
  volunteer_id_value uuid,
  admission_number_value text,
  blood_group_value text
)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  existing_volunteer_profile_id uuid;
  target_unit_number text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role required';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = actor_id and role = 'admin' and is_active
  ) then
    raise exception 'Active administrator required';
  end if;
  if role_value is null or role_value not in ('po','apo','vs','volunteer') then
    raise exception 'Invalid managed account role';
  end if;
  select u.unit_number into target_unit_number from public.units u where u.id = unit_id_value;
  if target_unit_number is null or target_unit_number not in ('250','540') then
    raise exception 'NSS Unit 250 or 540 is required';
  end if;

  if role_value in ('vs','volunteer') then
    if volunteer_id_value is null
       and (nullif(trim(admission_number_value), '') is null
            or nullif(trim(department_value), '') is null
            or semester_value not between 1 and 10) then
      raise exception 'Complete volunteer profile details are required';
    end if;
    if blood_group_value is not null
       and blood_group_value not in ('A+','A-','B+','B-','AB+','AB-','O+','O-') then
      raise exception 'Invalid blood group';
    end if;

    if volunteer_id_value is not null then
      select profile_id into existing_volunteer_profile_id
      from public.volunteers where id = volunteer_id_value for update;
      if not found or (existing_volunteer_profile_id is not null
                       and existing_volunteer_profile_id <> target_profile_id) then
        raise exception 'Volunteer record is already linked to another account';
      end if;
      update public.volunteers
      set profile_id = target_profile_id,
          unit_id = unit_id_value,
          full_name = full_name_value,
          admission_number = admission_number_value,
          department = department_value,
          semester = semester_value,
          email = (select p.email from public.profiles p where p.id = target_profile_id),
          phone = phone_value,
          blood_group = blood_group_value
      where id = volunteer_id_value;
    else
      insert into public.volunteers (
        profile_id, unit_id, full_name, admission_number, department,
        semester, email, phone, blood_group
      )
      select target_profile_id, unit_id_value, full_name_value,
             admission_number_value, department_value, semester_value,
             email, phone_value, blood_group_value
      from public.profiles where id = target_profile_id;
    end if;
  end if;

  update public.profiles
  set full_name = full_name_value,
      username = lower(username_value),
      phone = phone_value,
      role = role_value,
      unit_id = unit_id_value,
      department = department_value,
      semester = semester_value,
      designation = nullif(designation_value, ''),
      is_active = is_active_value
  where id = target_profile_id and role <> 'admin';
  if not found then
    raise exception 'Managed account not found';
  end if;

  delete from public.staff_assignments where profile_id = target_profile_id;
  if role_value <> 'volunteer' then
    insert into public.staff_assignments (profile_id, unit_id, position)
    values (target_profile_id, unit_id_value, role_value);
  end if;
end $$;

revoke all on function public.update_managed_account(uuid, uuid, text, text, text, text, uuid, text, integer, text, boolean, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.update_managed_account(uuid, uuid, text, text, text, text, uuid, text, integer, text, boolean, uuid, text, text)
  to service_role;

create or replace function public.sync_profile_phone_to_volunteer()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.volunteers
  set phone = new.phone, full_name = new.full_name
  where profile_id = new.id
    and (phone is distinct from new.phone or full_name is distinct from new.full_name);
  return new;
end $$;

create trigger sync_profile_phone_to_volunteer
after update of phone, full_name on public.profiles
for each row
when (new.phone is distinct from old.phone or new.full_name is distinct from old.full_name)
execute function public.sync_profile_phone_to_volunteer();

create or replace function public.sync_volunteer_phone_to_profile()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.profiles
  set phone = new.phone, full_name = new.full_name
  where id = new.profile_id
    and (phone is distinct from new.phone or full_name is distinct from new.full_name);
  return new;
end $$;

create trigger sync_volunteer_phone_to_profile
after update of phone, full_name on public.volunteers
for each row
when (new.profile_id is not null and
      (new.phone is distinct from old.phone or new.full_name is distinct from old.full_name))
execute function public.sync_volunteer_phone_to_profile();
