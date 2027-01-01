create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  publisher_id uuid not null default auth.uid() references public.profiles(id),
  title text not null,
  description text not null,
  category text not null check (category in ('General','Academic','Event','Camp','Urgent','Rudhir Sena')),
  priority text not null default 'Normal' check (priority in ('Low','Normal','High','Urgent')),
  published_at timestamptz not null default now(),
  archived_at timestamptz,
  all_units boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.announcement_units (
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  unit_id uuid not null references public.units(id) on delete cascade,
  primary key (announcement_id, unit_id)
);

create table public.announcement_reads (
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (announcement_id, profile_id)
);

create index announcements_published_idx on public.announcements(published_at desc);
create index announcement_units_unit_idx on public.announcement_units(unit_id);
create index announcement_reads_profile_idx on public.announcement_reads(profile_id);

create function public.can_manage_announcement(a uuid) returns boolean language sql stable security definer set search_path = public as
$$ select coalesce(my_role()='admin', false)
  or exists (select 1 from announcements x where x.id=a and x.publisher_id=auth.uid())
  or (coalesce(my_role() in ('po','apo','vs'), false)
      and not exists (
        select 1 from announcement_units au
        where au.announcement_id=a and not manages_unit(au.unit_id)
      ))
$$;

create function public.sees_announcement(a uuid) returns boolean language sql stable security definer set search_path = public as
$$ select exists (
  select 1 from announcements x
  where x.id=a
    and (
      can_manage_announcement(a)
      or (
        x.archived_at is null
        and x.published_at <= now()
        and (
      x.all_units
      or exists (
        select 1 from announcement_units au
        where au.announcement_id=x.id
          and (manages_unit(au.unit_id) or exists (
            select 1 from volunteers v where v.profile_id=auth.uid() and v.unit_id=au.unit_id
          ))
      )
    )
      )
    )
) $$;

create function public.touch_announcement() returns trigger language plpgsql as $$
begin
  if new.publisher_id is distinct from old.publisher_id then
    raise exception 'Announcement publisher cannot change';
  end if;
  new.updated_at=now();
  return new;
end $$;
create trigger touch_announcement before update on public.announcements for each row execute function public.touch_announcement();
create trigger audit_announcements after insert or update or delete on public.announcements for each row execute function public.audit();
create trigger audit_announcement_reads after insert or update or delete on public.announcement_reads for each row execute function public.audit();

alter table public.announcements enable row level security;
alter table public.announcement_units enable row level security;
alter table public.announcement_reads enable row level security;

revoke all on public.announcements, public.announcement_units, public.announcement_reads from anon, authenticated;
grant select, insert, update, delete on public.announcements, public.announcement_units, public.announcement_reads to authenticated;

create policy announcement_read on public.announcements for select to authenticated
  using (my_role() is not null and sees_announcement(id));
create policy announcement_create on public.announcements for insert to authenticated
  with check (
    publisher_id=auth.uid()
    and my_role() in ('admin','po','apo','vs')
    and (all_units=false or my_role()='admin')
  );
create policy announcement_manage on public.announcements for update to authenticated
  using (can_manage_announcement(id))
  with check (can_manage_announcement(id) and (all_units=false or my_role()='admin'));

create policy announcement_unit_read on public.announcement_units for select to authenticated
  using (sees_announcement(announcement_id));
create policy announcement_unit_manage on public.announcement_units for all to authenticated
  using (can_manage_announcement(announcement_id))
  with check (can_manage_announcement(announcement_id) and manages_unit(unit_id));

create policy announcement_read_own on public.announcement_reads for select to authenticated
  using (profile_id=auth.uid());
create policy announcement_read_insert on public.announcement_reads for insert to authenticated
  with check (profile_id=auth.uid() and sees_announcement(announcement_id));
create policy announcement_read_delete on public.announcement_reads for delete to authenticated
  using (profile_id=auth.uid());
