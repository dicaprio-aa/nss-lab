alter table public.events
  add column coordinator_name text,
  add column actual_details text,
  add column total_participants integer check (total_participants is null or total_participants >= 0),
  add column activity_hours numeric(6,2) not null default 0 check (activity_hours between 0 and 200),
  add column media_paths text[] not null default '{}';

alter table public.attendance
  add column activity_hours numeric(6,2) not null default 0 check (activity_hours between 0 and 200);

create index events_unit_date_idx on public.events(unit_id, starts_at desc);
create index attendance_event_status_idx on public.attendance(event_id, status);

-- Staff can create and update events within units they manage. No client delete policy is added.
drop policy if exists manage on public.events;
create policy event_insert on public.events for insert to authenticated
  with check (unit_id is not null and manages_unit(unit_id));
create policy event_update on public.events for update to authenticated
  using (manages_unit(unit_id)) with check (unit_id is not null and manages_unit(unit_id));

create or replace function public.apply_attendance_hours() returns trigger
language plpgsql security definer set search_path = public as $$
declare credited numeric(6,2);
begin
  if tg_op = 'UPDATE' and (new.event_id, new.volunteer_id) is distinct from (old.event_id, old.volunteer_id) then
    raise exception 'Attendance cannot be moved to another event or volunteer';
  end if;
  select case
    when e.status = 'completed'
     and new.status in ('present','late','on_duty')
     and v.status = 'active'
     and (e.unit_id is null or e.unit_id = v.unit_id)
    then e.activity_hours else 0 end
  into credited
  from public.events e join public.volunteers v on v.id = new.volunteer_id
  where e.id = new.event_id;
  new.activity_hours := coalesce(credited, 0);
  return new;
end $$;
create trigger apply_attendance_hours before insert or update on public.attendance
  for each row execute function public.apply_attendance_hours();

create function public.refresh_event_hours() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.status, new.unit_id, new.activity_hours) is distinct from (old.status, old.unit_id, old.activity_hours) then
    update public.attendance a
      set activity_hours = case when new.status = 'completed'
        and a.status in ('present','late','on_duty') and v.status = 'active'
        and (new.unit_id is null or new.unit_id = v.unit_id)
        then new.activity_hours else 0 end
      from public.volunteers v
      where a.event_id = new.id and v.id = a.volunteer_id
        and a.activity_hours is distinct from case when new.status = 'completed'
          and a.status in ('present','late','on_duty') and v.status = 'active'
          and (new.unit_id is null or new.unit_id = v.unit_id)
          then new.activity_hours else 0 end;
  end if;
  return new;
end $$;
create trigger refresh_event_hours after update of status, unit_id, activity_hours on public.events
  for each row execute function public.refresh_event_hours();

create function public.refresh_volunteer_hours() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.status, new.unit_id) is distinct from (old.status, old.unit_id) then
    update public.attendance a
      set activity_hours = case when e.status = 'completed'
        and a.status in ('present','late','on_duty') and new.status = 'active'
        and (e.unit_id is null or e.unit_id = new.unit_id)
        then e.activity_hours else 0 end
      from public.events e
      where a.volunteer_id = new.id and e.id = a.event_id
        and a.activity_hours is distinct from case when e.status = 'completed'
          and a.status in ('present','late','on_duty') and new.status = 'active'
          and (e.unit_id is null or e.unit_id = new.unit_id)
          then e.activity_hours else 0 end;
  end if;
  return new;
end $$;
create trigger refresh_volunteer_hours after update of status, unit_id on public.volunteers
  for each row execute function public.refresh_volunteer_hours();

-- Audit every attendance insert, update and delete, plus event lifecycle changes.
drop trigger if exists audit_attendance on public.attendance;
create trigger audit_attendance after insert or update or delete on public.attendance
  for each row execute function public.audit();
create trigger audit_events after insert or update or delete on public.events
  for each row execute function public.audit();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('event-media', 'event-media', false, 10485760,
  array['image/jpeg','image/png','image/webp','application/pdf']);

create policy event_media_read on storage.objects for select to authenticated using (
  bucket_id = 'event-media'
  and public.in_unit(((storage.foldername(name))[1])::uuid)
  and exists (select 1 from public.events e
    where e.id = ((storage.foldername(name))[2])::uuid
      and e.unit_id = ((storage.foldername(name))[1])::uuid)
);
create policy event_media_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'event-media'
  and (storage.foldername(name))[3] = auth.uid()::text
  and public.manages_unit(((storage.foldername(name))[1])::uuid)
  and exists (select 1 from public.events e
    where e.id = ((storage.foldername(name))[2])::uuid
      and e.unit_id = ((storage.foldername(name))[1])::uuid)
);
create policy event_media_delete on storage.objects for delete to authenticated using (
  bucket_id = 'event-media'
  and public.manages_unit(((storage.foldername(name))[1])::uuid)
  and exists (select 1 from public.events e
    where e.id = ((storage.foldername(name))[2])::uuid
      and e.unit_id = ((storage.foldername(name))[1])::uuid)
);
