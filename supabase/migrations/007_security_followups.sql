-- Correct APO role assignment in the staff directory.
create or replace function public.appoint_staff(p_email text, p_unit uuid, p_position text, p_name text, p_phone text, p_department text)
returns void language plpgsql security definer set search_path = public as $$
declare t profiles; new_role text := p_position;
begin
  if not (coalesce(my_role()='admin', false) or is_college_po()) then raise exception 'Only the college PO can edit the directory'; end if;
  if p_position not in ('po','apo','vs') then raise exception 'Invalid staff position'; end if;
  select * into t from profiles where lower(email)=lower(trim(p_email));
  if t.id is null then raise exception 'No login account has this email. Create the account first.'; end if;
  if t.role='admin' then raise exception 'Admin accounts cannot be appointed'; end if;
  if p_position='vs' then new_role := 'vs';
  elsif p_position='apo' then new_role := 'apo';
  else new_role := 'po';
  end if;
  if exists (select 1 from staff_assignments where profile_id=t.id and (position='vs') <> (p_position='vs'))
    then raise exception 'Remove their other post first'; end if;
  perform set_config('app.system_change','1',true);
  update profiles set role=new_role, is_active=true, full_name=trim(p_name),
    phone=nullif(trim(p_phone),''), department=nullif(trim(p_department),'') where id=t.id;
  perform set_config('app.system_change','',true);
  insert into staff_assignments(profile_id,unit_id,position) values (t.id,p_unit,p_position) on conflict do nothing;
end $$;
