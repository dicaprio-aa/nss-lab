-- Restore table-level UPDATE for the authenticated role so Admin RPCs and the Admin Edge Function
-- can update account fields. The guard trigger and RLS policies remain the authorization boundary.
revoke update on public.profiles from authenticated;
grant update on public.profiles to authenticated;

-- Replace the profile guard so protected fields cannot be changed by ordinary callers.
-- Service-role operations have auth.uid() = null and remain available to the Admin Edge Function.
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

  -- College PO staff-directory updates are authorized by the existing appointment function.
  if coalesce(is_college_po(), false)
     and coalesce(current_setting('app.system_change', true), '') = '1' then
    return new;
  end if;

  -- Volunteer entry linking may activate a matched profile only.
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

  -- Supabase Auth email changes are mirrored by the existing auth trigger.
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

drop trigger if exists guard_profile on public.profiles;
create trigger guard_profile before update on public.profiles for each row execute function public.guard_profile();

drop policy if exists self_update on public.profiles;
create policy self_update on public.profiles for update to authenticated
  using (id = auth.uid() and my_role() is not null)
  with check (id = auth.uid());
