create table public.camps (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  venue text not null,
  starts_on date not null,
  ends_on date not null,
  description text,
  completion_report text,
  coordinator_name text,
  daily_activity_hours numeric(6,2) not null default 0 check (daily_activity_hours between 0 and 24),
  status text not null default 'upcoming' check (status in ('upcoming','ongoing','completed','cancelled')),
  media_paths text[] not null default '{}',
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);

create table public.camp_units (
  camp_id uuid not null references public.camps(id) on delete cascade,
  unit_id uuid not null references public.units(id) on delete cascade,
  primary key (camp_id, unit_id)
);

create table public.camp_volunteers (
  camp_id uuid not null references public.camps(id) on delete cascade,
  volunteer_id uuid not null references public.volunteers(id) on delete cascade,
  primary key (camp_id, volunteer_id)
);

create table public.camp_attendance (
  camp_id uuid not null references public.camps(id) on delete cascade,
  volunteer_id uuid not null references public.volunteers(id) on delete cascade,
  attendance_date date not null,
  status text not null check (status in ('present','absent','late','on_duty')),
  activity_hours numeric(6,2) not null default 0 check (activity_hours between 0 and 24),
  marked_by uuid default auth.uid() references public.profiles(id),
  marked_at timestamptz not null default now(),
  primary key (camp_id, volunteer_id, attendance_date)
);

create index camp_units_unit_idx on public.camp_units(unit_id);
create index camp_volunteers_volunteer_idx on public.camp_volunteers(volunteer_id);
create index camp_attendance_volunteer_idx on public.camp_attendance(volunteer_id, attendance_date);

create function public.camp_manages(camp uuid) returns boolean language sql stable security definer set search_path = public as
$$ select coalesce(my_role()='admin', false) or exists (
  select 1 from camp_units cu where cu.camp_id=camp and manages_unit(cu.unit_id)) $$;

create function public.in_camp(camp uuid) returns boolean language sql stable security definer set search_path = public as
$$ select camp_manages(camp) or exists (
  select 1 from camp_units cu join volunteers v on v.unit_id=cu.unit_id
  where cu.camp_id=camp and v.profile_id=auth.uid() and my_role() is not null) $$;

create function public.camp_created_by(camp uuid) returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from camps c where c.id=camp and c.created_by=auth.uid()) $$;

create function public.apply_camp_attendance_hours() returns trigger language plpgsql security definer set search_path = public as $$
declare credited numeric(6,2);
begin
  select case when c.status='completed'
    and new.status in ('present','late','on_duty')
    and v.status='active'
    and exists (select 1 from camp_volunteers cp where cp.camp_id=new.camp_id and cp.volunteer_id=new.volunteer_id)
    then c.daily_activity_hours else 0 end
  into credited
  from camps c join volunteers v on v.id=new.volunteer_id
  where c.id=new.camp_id;
  new.activity_hours:=coalesce(credited,0);
  new.marked_by:=coalesce(auth.uid(),new.marked_by);
  new.marked_at:=now();
  return new;
end $$;

create trigger apply_camp_attendance_hours before insert or update on public.camp_attendance
  for each row execute function public.apply_camp_attendance_hours();

create function public.refresh_camp_attendance_hours() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.status,new.daily_activity_hours) is distinct from (old.status,old.daily_activity_hours) then
    update camp_attendance ca set activity_hours=
      case when new.status='completed' and ca.status in ('present','late','on_duty')
        and exists (select 1 from camp_volunteers cv where cv.camp_id=new.id and cv.volunteer_id=ca.volunteer_id)
        and exists (select 1 from volunteers v where v.id=ca.volunteer_id and v.status='active')
      then new.daily_activity_hours else 0 end
      where ca.camp_id=new.id;
  end if;
  return new;
end $$;
create trigger refresh_camp_attendance_hours after update of status,daily_activity_hours on public.camps
  for each row execute function public.refresh_camp_attendance_hours();

create function public.touch_camp() returns trigger language plpgsql as $$
begin
  new.updated_at:=now();
  return new;
end $$;
create trigger touch_camp before update on public.camps for each row execute function public.touch_camp();
create trigger audit_camps after insert or update or delete on public.camps for each row execute function public.audit();
create trigger audit_camp_attendance after insert or update or delete on public.camp_attendance for each row execute function public.audit();

alter table public.camps enable row level security;
alter table public.camp_units enable row level security;
alter table public.camp_volunteers enable row level security;
alter table public.camp_attendance enable row level security;

revoke all on public.camps, public.camp_units, public.camp_volunteers, public.camp_attendance from anon, authenticated;
grant select, insert, update, delete on public.camps, public.camp_units, public.camp_volunteers, public.camp_attendance to authenticated;

create policy camp_read on public.camps for select to authenticated
  using (my_role() is not null and in_camp(id));
create policy camp_insert on public.camps for insert to authenticated
  with check (created_by=auth.uid() and my_role() in ('admin','po','apo','vs'));
create policy camp_manage on public.camps for update to authenticated
  using (camp_manages(id)) with check (camp_manages(id));

create policy camp_unit_read on public.camp_units for select to authenticated
  using (in_camp(camp_id));
create policy camp_unit_manage on public.camp_units for all to authenticated
  using (camp_manages(camp_id) or my_role()='admin'
    or camp_created_by(camp_id))
  with check (camp_manages(camp_id) or my_role()='admin'
    or camp_created_by(camp_id));

create policy camp_volunteer_read on public.camp_volunteers for select to authenticated
  using (volunteer_id=my_volunteer_id() or camp_manages(camp_id));
create policy camp_volunteer_manage on public.camp_volunteers for all to authenticated
  using (camp_manages(camp_id)) with check (camp_manages(camp_id));

create policy camp_attendance_read on public.camp_attendance for select to authenticated
  using (volunteer_id=my_volunteer_id() or camp_manages(camp_id));
create policy camp_attendance_insert on public.camp_attendance for insert to authenticated
  with check (camp_manages(camp_id) and exists (
    select 1 from camp_volunteers cv where cv.camp_id=camp_attendance.camp_id
      and cv.volunteer_id=camp_attendance.volunteer_id));
create policy camp_attendance_update on public.camp_attendance for update to authenticated
  using (camp_manages(camp_id))
  with check (camp_manages(camp_id) and exists (
    select 1 from camp_volunteers cv where cv.camp_id=camp_attendance.camp_id
      and cv.volunteer_id=camp_attendance.volunteer_id));

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('camp-media','camp-media',false,10485760,
  array['image/jpeg','image/png','image/webp','application/pdf']);

create policy camp_media_read on storage.objects for select to authenticated using (
  bucket_id='camp-media'
  and exists (
    select 1 from public.camps c
    join public.camp_units cu on cu.camp_id=c.id
    where c.id=((storage.foldername(name))[1])::uuid
      and public.in_camp(c.id)
  )
);

create policy camp_media_insert on storage.objects for insert to authenticated with check (
  bucket_id='camp-media'
  and (storage.foldername(name))[2]=auth.uid()::text
  and exists (
    select 1 from public.camps c
    where c.id=((storage.foldername(name))[1])::uuid
      and public.camp_manages(c.id)
  )
);

create policy camp_media_delete on storage.objects for delete to authenticated using (
  bucket_id='camp-media'
  and exists (
    select 1 from public.camps c
    where c.id=((storage.foldername(name))[1])::uuid
      and public.camp_manages(c.id)
  )
);
