-- Camp unit assignments may only cover units the caller manages.
drop policy if exists camp_unit_manage on public.camp_units;
create policy camp_unit_manage on public.camp_units for all to authenticated
  using (my_role()='admin' or manages_unit(unit_id))
  with check (my_role()='admin' or manages_unit(unit_id));

-- Camp participants must belong to one of the units assigned to the camp.
drop policy if exists camp_volunteer_manage on public.camp_volunteers;
create policy camp_volunteer_manage on public.camp_volunteers for all to authenticated
  using (
    my_role()='admin'
    or (camp_manages(camp_id) and exists (
      select 1 from camp_units cu
      join volunteers v on v.unit_id=cu.unit_id
      where cu.camp_id=camp_volunteers.camp_id
        and v.id=camp_volunteers.volunteer_id
        and manages_unit(cu.unit_id)
    ))
  )
  with check (
    my_role()='admin'
    or (camp_manages(camp_id) and exists (
      select 1 from camp_units cu
      join volunteers v on v.unit_id=cu.unit_id
      where cu.camp_id=camp_volunteers.camp_id
        and v.id=camp_volunteers.volunteer_id
        and manages_unit(cu.unit_id)
    ))
  );

-- Require an active authorized role before a publisher or staff member may manage an announcement.
create or replace function public.can_manage_announcement(a uuid) returns boolean language sql stable security definer set search_path = public as
$$ select my_role() is not null and (
  my_role()='admin'
  or exists (select 1 from announcements x
    where x.id=a and x.publisher_id=auth.uid())
  or (my_role() in ('po','apo','vs')
      and not exists (
        select 1 from announcement_units au
        where au.announcement_id=a and not manages_unit(au.unit_id)
      ))
) $$;
