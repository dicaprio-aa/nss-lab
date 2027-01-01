alter table public.volunteers
  add column blood_group text check (
    blood_group is null or blood_group in ('A+','A-','B+','B-','AB+','AB-','O+','O-')
  );

alter table public.events
  add column report_submission_enabled boolean not null default false;

alter table public.reports
  add column event_id uuid references public.events(id) on delete set null,
  add column objectives text not null default '',
  add column outcomes text not null default '',
  add column conclusion text not null default '',
  add column documents text[] not null default '{}',
  add column status text not null default 'approved'
    check (status in ('draft','pending','approved','rejected','correction_requested')),
  add column submitted_at timestamptz,
  add column reviewed_by uuid references public.profiles(id),
  add column reviewed_at timestamptz,
  add column review_reason text;
alter table public.reports alter column status set default 'draft';
create index reports_event_status_idx on public.reports(event_id,status);

create table public.blood_requests (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null default auth.uid() references public.profiles(id),
  unit_id uuid references public.units(id),
  blood_group text not null check (blood_group in ('A+','A-','B+','B-','AB+','AB-','O+','O-')),
  hospital_name text not null check (length(trim(hospital_name)) between 1 and 160),
  location text not null check (length(trim(location)) between 1 and 240),
  contact_number text not null check (contact_number ~ '^[0-9+() -]{7,20}$'),
  required_date date not null,
  units_required smallint not null check (units_required between 1 and 100),
  details text not null default '',
  status text not null default 'open' check (status in ('open','closed','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index blood_requests_open_group_idx on public.blood_requests(blood_group,required_date)
  where status='open';
create index blood_requests_unit_idx on public.blood_requests(unit_id);

create table public.blood_request_responses (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.blood_requests(id) on delete cascade,
  volunteer_id uuid not null references public.volunteers(id) on delete cascade,
  response text not null check (response in ('available','not_available')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (request_id,volunteer_id)
);
create index blood_request_responses_volunteer_idx on public.blood_request_responses(volunteer_id);

create table public.app_notifications (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  notification_type text not null check (notification_type in (
    'event','attendance','report_permission','report','blood_request','blood_response'
  )),
  entity_id uuid not null,
  title text not null,
  message text not null default '',
  target_path text not null,
  is_read boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (profile_id,notification_type,entity_id)
);
create index app_notifications_profile_created_idx
  on public.app_notifications(profile_id,created_at desc);

alter table public.blood_requests enable row level security;
alter table public.blood_request_responses enable row level security;
alter table public.app_notifications enable row level security;
revoke all on public.blood_requests,public.blood_request_responses,public.app_notifications from anon,authenticated;
grant select,insert,update on public.blood_requests,public.blood_request_responses to authenticated;
grant select,update on public.app_notifications to authenticated;

create function public.can_manage_blood_request(request_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from blood_requests r where r.id=request_id and (
      my_role()='admin'
      or (my_role() in ('po','apo','vs') and r.unit_id is not null and manages_unit(r.unit_id))
    )
  )
$$;

create function public.can_view_blood_request(request_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from blood_requests r
    where r.id=request_id and (
      can_manage_blood_request(r.id)
      or exists (
        select 1 from volunteers v
        where v.id=my_volunteer_id()
          and v.status='active'
          and v.blood_group=r.blood_group
          and (r.unit_id is null or r.unit_id=v.unit_id)
      )
    )
  )
$$;

create function public.can_respond_to_blood_request(request_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from blood_requests r
    join volunteers v on v.id=my_volunteer_id()
    where r.id=request_id and r.status='open'
      and my_role()='volunteer'
      and v.status='active'
      and v.blood_group=r.blood_group
      and (r.unit_id is null or r.unit_id=v.unit_id)
  )
$$;

create function public.can_view_blood_responses(request_id uuid, volunteer_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select my_role()='admin'
    or volunteer_id=my_volunteer_id()
    or exists (
      select 1 from blood_requests r
      join volunteers v on v.id=volunteer_id
      where r.id=request_id and my_role() in ('po','apo','vs')
        and (r.unit_id is null or r.unit_id=v.unit_id)
        and manages_unit(coalesce(r.unit_id,v.unit_id))
    )
$$;

create function public.touch_blood_request()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at=now();
  return new;
end $$;
create trigger touch_blood_request before update on public.blood_requests
  for each row execute function public.touch_blood_request();
create trigger audit_blood_requests after insert or update or delete on public.blood_requests
  for each row execute function public.audit();
create trigger audit_blood_request_responses after insert or update or delete on public.blood_request_responses
  for each row execute function public.audit();

create policy blood_request_read on public.blood_requests for select to authenticated
  using (my_role() is not null and can_view_blood_request(id));
create policy blood_request_create on public.blood_requests for insert to authenticated
  with check (
    created_by=auth.uid() and status='open'
    and (
      my_role()='admin'
      or (my_role() in ('po','apo','vs') and unit_id is not null and manages_unit(unit_id))
    )
  );
create policy blood_request_manage on public.blood_requests for update to authenticated
  using (can_manage_blood_request(id))
  with check (can_manage_blood_request(id));

create policy blood_response_read on public.blood_request_responses for select to authenticated
  using (my_role() is not null and can_view_blood_responses(request_id,volunteer_id));
create policy blood_response_create on public.blood_request_responses for insert to authenticated
  with check (
    volunteer_id=my_volunteer_id()
    and can_respond_to_blood_request(request_id)
  );
create policy blood_response_update on public.blood_request_responses for update to authenticated
  using (volunteer_id=my_volunteer_id() and can_respond_to_blood_request(request_id))
  with check (
    volunteer_id=my_volunteer_id()
    and can_respond_to_blood_request(request_id)
  );

create function public.set_my_blood_group(group_value text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if my_role()<>'volunteer' or my_volunteer_id() is null then
    raise exception 'An active volunteer account is required';
  end if;
  if group_value is not null and group_value not in ('A+','A-','B+','B-','AB+','AB-','O+','O-') then
    raise exception 'Invalid blood group';
  end if;
  update volunteers set blood_group=group_value where id=my_volunteer_id();
end $$;

create policy app_notification_read on public.app_notifications for select to authenticated
  using (profile_id=auth.uid() and my_role() is not null);
create policy app_notification_update on public.app_notifications for update to authenticated
  using (profile_id=auth.uid() and my_role() is not null)
  with check (profile_id=auth.uid() and my_role() is not null);

create function public.guard_blood_response()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op='UPDATE' and (new.request_id,new.volunteer_id) is distinct from (old.request_id,old.volunteer_id) then
    raise exception 'A blood response cannot be reassigned';
  end if;
  new.updated_at=now();
  return new;
end $$;
create trigger guard_blood_response before update on public.blood_request_responses
  for each row execute function public.guard_blood_response();

create function public.guard_app_notification()
returns trigger language plpgsql set search_path = public as $$
begin
  if (new.profile_id,new.notification_type,new.entity_id,new.title,new.message,new.target_path,new.created_at)
    is distinct from
     (old.profile_id,old.notification_type,old.entity_id,old.title,old.message,old.target_path,old.created_at)
  then
    raise exception 'Notification content cannot be changed';
  end if;
  if new.is_read is distinct from old.is_read then
    new.read_at=case when new.is_read then now() else null end;
  else
    new.read_at=old.read_at;
  end if;
  return new;
end $$;
create trigger guard_app_notification before update on public.app_notifications
  for each row execute function public.guard_app_notification();

create function public.notify_blood_request()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status='open' then
    insert into app_notifications(profile_id,notification_type,entity_id,title,message,target_path)
    select p.id,'blood_request',new.id,'Blood request: ' || new.blood_group,
      new.hospital_name || ' · ' || new.location || ' · Needed ' || new.required_date,
      '/rudhir-sena?request=' || new.id::text
    from volunteers v
    join profiles p on p.id=v.profile_id
    where v.status='active' and v.blood_group=new.blood_group and p.role='volunteer' and p.is_active
      and (new.unit_id is null or new.unit_id=v.unit_id)
    on conflict (profile_id,notification_type,entity_id)
      do update set is_read=false,read_at=null;
  end if;
  return new;
end $$;
create trigger notify_matching_blood_donors after insert on public.blood_requests
  for each row execute function public.notify_blood_request();

create function public.notify_event_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op='UPDATE' and
    (new.title,new.starts_at,new.venue,new.status,new.unit_id) is not distinct from
    (old.title,old.starts_at,old.venue,old.status,old.unit_id) then
    return new;
  end if;
  insert into app_notifications(profile_id,notification_type,entity_id,title,message,target_path)
  select p.id,'event',new.id,'NSS event: ' || new.title,
    'Status: ' || new.status || ' · ' || to_char(new.starts_at,'Mon DD, YYYY HH12:MI AM') ||
      coalesce(' · ' || new.venue,''),
    '/events?event=' || new.id::text
  from volunteers v
  join profiles p on p.id=v.profile_id
  where v.status='active' and p.role='volunteer' and p.is_active
    and (new.unit_id is null or new.unit_id=v.unit_id)
  on conflict (profile_id,notification_type,entity_id)
    do update set is_read=false,read_at=null;
  return new;
end $$;
create trigger notify_event_change after insert or update on public.events
  for each row execute function public.notify_event_change();

create function public.notify_attendance_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  recipient uuid;
  event_title text;
begin
  if tg_op='UPDATE' and (new.status,new.activity_hours) is not distinct from (old.status,old.activity_hours) then
    return new;
  end if;
  select profile_id into recipient from volunteers where id=new.volunteer_id;
  select title into event_title from events where id=new.event_id;
  if recipient is not null then
    insert into app_notifications(profile_id,notification_type,entity_id,title,message,target_path)
    select p.id,'attendance',new.id,'Attendance updated',
      'Attendance for ' || coalesce(event_title,'an event') || ' is ' || replace(new.status,'_',' ') ||
        '. Credited hours: ' || new.activity_hours || '.',
      '/my-activity'
    from profiles p where p.id=recipient and p.is_active and p.role='volunteer'
    on conflict (profile_id,notification_type,entity_id)
      do update set is_read=false,read_at=null;
  end if;
  return new;
end $$;
create trigger notify_attendance_change after insert or update on public.attendance
  for each row execute function public.notify_attendance_change();

create function public.notify_blood_response()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  request_row blood_requests;
  donor_name text;
begin
  if tg_op='UPDATE' and new.response is not distinct from old.response then
    return new;
  end if;
  select * into request_row from blood_requests where id=new.request_id;
  select full_name into donor_name from volunteers where id=new.volunteer_id;
  insert into app_notifications(profile_id,notification_type,entity_id,title,message,target_path)
  select p.id,'blood_response',new.id,'Blood request response',
    coalesce(donor_name,'A volunteer') || ' responded ' || replace(new.response,'_',' ') ||
      ' to the ' || request_row.blood_group || ' request at ' || request_row.hospital_name || '.',
    '/rudhir-sena?request=' || request_row.id::text
  from profiles p
  where p.is_active and (
    p.role='admin'
    or (p.role in ('po','apo','vs') and exists (
      select 1 from staff_assignments a where a.profile_id=p.id and a.unit_id=request_row.unit_id
    ))
  )
  on conflict (profile_id,notification_type,entity_id)
    do update set is_read=false,read_at=null;
  return new;
end $$;
create trigger notify_blood_response after insert or update on public.blood_request_responses
  for each row execute function public.notify_blood_response();

drop policy create_report on public.reports;
create or replace function public.has_permission(pid uuid, u uuid, e uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from report_permission_requests r
    join volunteers v on v.id=r.volunteer_id
    where r.id=pid and r.status='approved'
      and v.id=my_volunteer_id() and v.unit_id=u
      and r.event_id is not distinct from e
      and (e is null or exists (
        select 1 from events event_row
        where event_row.id=e and event_row.unit_id=u
          and event_row.report_submission_enabled
      ))
  )
$$;
drop function public.has_permission(uuid,uuid);

drop policy request on public.report_permission_requests;
create policy request on public.report_permission_requests for insert to authenticated
  with check (
    volunteer_id=my_volunteer_id() and status='pending'
    and decided_by is null and decided_at is null and event_id is not null
    and exists (
      select 1 from events e join volunteers v on v.id=volunteer_id
      where e.id=event_id and e.unit_id=v.unit_id and e.report_submission_enabled
    )
  );
drop policy decide on public.report_permission_requests;
create policy decide on public.report_permission_requests for update to authenticated
  using (my_role() in ('admin','po','apo','vs') and manages_unit(volunteer_unit(volunteer_id)))
  with check (my_role() in ('admin','po','apo','vs') and manages_unit(volunteer_unit(volunteer_id)));


create function public.guard_report_workflow()
returns trigger language plpgsql security definer set search_path = public as $$
declare caller uuid := auth.uid();
begin
  if caller is null then
    return new;
  end if;

  if tg_op='INSERT' then
    if new.created_by is distinct from caller then
      raise exception 'Report creator must be the authenticated user';
    end if;
    new.status='draft';
    new.submitted_at=null;
    new.reviewed_by=null;
    new.reviewed_at=null;
    new.review_reason=null;
    if new.event_id is not null and not exists (
      select 1 from events e where e.id=new.event_id and e.unit_id=new.unit_id
    ) then
      raise exception 'Report event must belong to the selected NSS unit';
    end if;
    return new;
  end if;

  if (new.unit_id,new.created_by,new.permission_id) is distinct from
     (old.unit_id,old.created_by,old.permission_id) then
    raise exception 'Report ownership cannot change';
  end if;

  if (new.status,new.submitted_at,new.reviewed_by,new.reviewed_at,new.review_reason)
      is distinct from
     (old.status,old.submitted_at,old.reviewed_by,old.reviewed_at,old.review_reason)
     and coalesce(current_setting('app.report_workflow_change',true),'')<>'1' then
    raise exception 'Use the report workflow to submit or review a report';
  end if;

  if (new.event_id,new.report_date,new.duration_hours,new.participants,new.program,new.highlights,
      new.photos,new.objectives,new.outcomes,new.conclusion,new.documents)
      is distinct from
     (old.event_id,old.report_date,old.duration_hours,old.participants,old.program,old.highlights,
      old.photos,old.objectives,old.outcomes,old.conclusion,old.documents)
     and old.status not in ('draft','correction_requested') then
    raise exception 'Submitted report content is locked until corrections are requested';
  end if;
  new.updated_at=now();
  return new;
end $$;
drop trigger if exists touch_report on public.reports;
create trigger guard_report_workflow before insert or update on public.reports
  for each row execute function public.guard_report_workflow();

create or replace function public.submit_report(report_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r reports;
begin
  select * into r from reports where id=report_id for update;
  if r.id is null or r.created_by<>auth.uid() then
    raise exception 'Report not found or not owned by the caller';
  end if;
  if r.status not in ('draft','correction_requested') then
    raise exception 'Only a draft or corrected report can be submitted';
  end if;
  if my_role()='volunteer' and (
    r.event_id is null or not has_permission(r.permission_id,r.unit_id,r.event_id)
  ) then
    raise exception 'An approved report permission is required';
  elsif my_role() not in ('admin','po','apo','vs','volunteer') then
    raise exception 'Active account required';
  end if;
  perform set_config('app.report_workflow_change','1',true);
  update reports set status='pending',submitted_at=now(),reviewed_by=null,reviewed_at=null,review_reason=null
    where id=report_id;
  perform set_config('app.report_workflow_change','',true);
end $$;

create function public.review_report(report_id uuid, decision text, reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r reports;
begin
  if my_role() not in ('admin','po','apo','vs') then
    raise exception 'Staff permission required';
  end if;
  if decision not in ('approved','rejected','correction_requested') then
    raise exception 'Invalid report decision';
  end if;
  if decision in ('rejected','correction_requested') and length(trim(coalesce(reason,'')))=0 then
    raise exception 'A reason is required for this decision';
  end if;
  select * into r from reports where id=report_id for update;
  if r.id is null or not manages_unit(r.unit_id) then
    raise exception 'Report not found or outside your assigned units';
  end if;
  if r.status<>'pending' then
    raise exception 'Only pending reports can be reviewed';
  end if;
  perform set_config('app.report_workflow_change','1',true);
  update reports set status=decision,reviewed_by=auth.uid(),reviewed_at=now(),
    review_reason=nullif(trim(coalesce(reason,'')),'')
    where id=report_id;
  perform set_config('app.report_workflow_change','',true);
end $$;

create or replace function public.report_workflow_notification()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status='pending' and (tg_op='INSERT' or old.status is distinct from new.status) then
    insert into app_notifications(profile_id,notification_type,entity_id,title,message,target_path)
    select p.id,'report',new.id,'Report submitted for review',new.program,'/reports'
    from profiles p
    where p.role in ('admin','po','apo','vs') and p.is_active
      and (p.role='admin' or exists (
        select 1 from staff_assignments a where a.profile_id=p.id and a.unit_id=new.unit_id
      ))
    on conflict (profile_id,notification_type,entity_id)
      do update set is_read=false,read_at=null;
  end if;
  if tg_op='UPDATE' and old.status='pending'
     and new.status in ('approved','rejected','correction_requested') then
    insert into app_notifications(profile_id,notification_type,entity_id,title,message,target_path)
    values (
      new.created_by,'report',new.id,'Report ' || replace(new.status,'_',' '),
      coalesce(new.review_reason,'Your report was ' || replace(new.status,'_',' ') || '.'),
      '/reports'
    )
    on conflict (profile_id,notification_type,entity_id)
      do update set is_read=false,read_at=null;
  end if;
  return new;
end $$;
create trigger report_workflow_notification after insert or update on public.reports
  for each row execute function public.report_workflow_notification();

create function public.notify_report_permission_request()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  volunteer_name text;
  event_title text;
begin
  select full_name into volunteer_name from volunteers where id=new.volunteer_id;
  select title into event_title from events where id=new.event_id;
  insert into app_notifications(profile_id,notification_type,entity_id,title,message,target_path)
  select p.id,'report_permission',new.id,'Report permission requested',
    coalesce(volunteer_name,'A volunteer') || ' requested permission to report on ' || coalesce(event_title,'an event') || '.',
    '/reports'
  from profiles p
  where p.is_active and (
    p.role='admin'
    or (p.role in ('po','apo','vs') and exists (
      select 1 from staff_assignments a
      join volunteers v on v.unit_id=a.unit_id
      where a.profile_id=p.id and v.id=new.volunteer_id
    ))
  )
  on conflict (profile_id,notification_type,entity_id)
    do update set is_read=false,read_at=null;
  return new;
end $$;

create function public.notify_report_permission_decision()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  recipient uuid;
  event_title text;
begin
  select profile_id into recipient from volunteers where id=new.volunteer_id;
  select title into event_title from events where id=new.event_id;
  if recipient is not null then
    insert into app_notifications(profile_id,notification_type,entity_id,title,message,target_path)
    values (
      recipient,'report_permission',new.id,
      'Report permission ' || new.status,
      'Your report permission request for ' || coalesce(event_title,'the event') || ' was ' || new.status || '.',
      '/reports'
    )
    on conflict (profile_id,notification_type,entity_id)
      do update set is_read=false,read_at=null;
  end if;
  return new;
end $$;

drop trigger if exists notify_report_permission on public.report_permission_requests;
create trigger notify_report_permission_request after insert on public.report_permission_requests
  for each row execute function public.notify_report_permission_request();
create trigger notify_report_permission_decision after update of status on public.report_permission_requests
  for each row when (old.status is distinct from new.status)
  execute function public.notify_report_permission_decision();

create policy create_report on public.reports for insert to authenticated
  with check (
    created_by=auth.uid() and status='draft'
    and (
      manages_unit(unit_id)
      or has_permission(permission_id,unit_id,event_id)
    )
  );
drop policy edit on public.reports;
create policy edit on public.reports for update to authenticated
  using (
    manages_unit(unit_id)
    or (created_by=auth.uid() and status in ('draft','correction_requested'))
  )
  with check (
    manages_unit(unit_id)
    or (created_by=auth.uid() and status in ('draft','correction_requested'))
  );

create or replace function public.guard_report_event()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.event_id is not null and not exists (
    select 1 from events e where e.id=new.event_id and e.unit_id=new.unit_id
  ) then
    raise exception 'Report event must belong to the selected NSS unit';
  end if;
  return new;
end $$;
create trigger guard_report_event before update of event_id on public.reports
  for each row execute function public.guard_report_event();

drop trigger if exists audit_reports on public.reports;
create trigger audit_reports after insert or update or delete on public.reports
  for each row execute function public.audit();

update storage.buckets
  set file_size_limit=10485760,
      allowed_mime_types=array['image/jpeg','image/png','image/webp','application/pdf']
  where id='report-photos';
drop policy if exists report_photo_read on storage.objects;
create policy report_photo_read on storage.objects for select to authenticated using (
  bucket_id='report-photos' and (
    (storage.foldername(name))[2]=auth.uid()::text
    or public.manages_unit(((storage.foldername(name))[1])::uuid)
    or exists (
      select 1 from public.reports r
      where objects.name=any(r.photos) or objects.name=any(r.documents)
    )
  )
);
create policy report_photo_delete on storage.objects for delete to authenticated using (
  bucket_id='report-photos'
  and (
    (storage.foldername(name))[2]=auth.uid()::text
    or public.manages_unit(((storage.foldername(name))[1])::uuid)
  )
);

revoke all on function public.can_manage_blood_request(uuid) from public,anon;
revoke all on function public.can_view_blood_request(uuid) from public,anon;
revoke all on function public.can_respond_to_blood_request(uuid) from public,anon;
revoke all on function public.can_view_blood_responses(uuid,uuid) from public,anon;
revoke all on function public.has_permission(uuid,uuid,uuid) from public,anon;
revoke all on function public.submit_report(uuid) from public,anon;
revoke all on function public.review_report(uuid,text,text) from public,anon;
revoke all on function public.set_my_blood_group(text) from public,anon;
grant execute on function public.can_manage_blood_request(uuid) to authenticated;
grant execute on function public.can_view_blood_request(uuid) to authenticated;
grant execute on function public.can_respond_to_blood_request(uuid) to authenticated;
grant execute on function public.can_view_blood_responses(uuid,uuid) to authenticated;
grant execute on function public.has_permission(uuid,uuid,uuid) to authenticated;
grant execute on function public.submit_report(uuid) to authenticated;
grant execute on function public.review_report(uuid,text,text) to authenticated;
grant execute on function public.set_my_blood_group(text) to authenticated;
