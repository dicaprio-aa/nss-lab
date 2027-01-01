create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id),
  assigned_to uuid not null references public.volunteers(id),
  title text not null check (length(trim(title)) between 1 and 160),
  description text not null default '',
  due_date date,
  status text not null default 'assigned'
    check (status in ('assigned','in_progress','completed','cancelled')),
  assigned_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create index tasks_assigned_to_created_idx on public.tasks(assigned_to, created_at desc);
create index tasks_unit_status_due_idx on public.tasks(unit_id, status, due_date);

alter table public.tasks enable row level security;
revoke all on public.tasks from anon, authenticated;
grant select, insert, update on public.tasks to authenticated;

create policy tasks_read on public.tasks for select to authenticated
using (
  (my_role() in ('admin','po','apo','vs') and manages_unit(unit_id))
  or (my_role() in ('vs','volunteer') and assigned_to = my_volunteer_id())
);

create policy tasks_create on public.tasks for insert to authenticated
with check (
  my_role() in ('admin','po','apo','vs')
  and manages_unit(unit_id)
  and assigned_by = auth.uid()
  and exists (
    select 1 from public.volunteers v
    where v.id = assigned_to and v.unit_id = tasks.unit_id and v.status = 'active'
  )
);

create policy tasks_update on public.tasks for update to authenticated
using (
  (my_role() in ('admin','po','apo','vs') and manages_unit(unit_id))
  or (my_role() in ('vs','volunteer') and assigned_to = my_volunteer_id())
)
with check (
  (my_role() in ('admin','po','apo','vs') and manages_unit(unit_id))
  or (my_role() in ('vs','volunteer') and assigned_to = my_volunteer_id())
);

create or replace function public.guard_task_change()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare
  caller_role text := my_role();
begin
  if auth.uid() is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if caller_role not in ('admin','po','apo','vs')
       or not manages_unit(new.unit_id)
       or new.assigned_by is distinct from auth.uid()
       or not exists (
         select 1 from public.volunteers v
         where v.id = new.assigned_to and v.unit_id = new.unit_id and v.status = 'active'
       ) then
      raise exception 'Task assignment is outside your permissions';
    end if;
    new.status := 'assigned';
    new.completed_at := null;
    new.updated_at := now();
    return new;
  end if;

  if old.assigned_to = my_volunteer_id() then
    if (new.id,new.unit_id,new.assigned_to,new.title,new.description,new.due_date,
        new.assigned_by,new.created_at)
       is distinct from
       (old.id,old.unit_id,old.assigned_to,old.title,old.description,old.due_date,
        old.assigned_by,old.created_at) then
      raise exception 'Assignees may only update task progress';
    end if;
    if old.status not in ('assigned','in_progress')
       or new.status not in ('in_progress','completed') then
      raise exception 'Invalid task status change';
    end if;
    new.updated_at := now();
    new.completed_at := case when new.status = 'completed' then now() else null end;
    return new;
  end if;

  if caller_role in ('admin','po','apo','vs')
     and manages_unit(old.unit_id)
     and manages_unit(new.unit_id)
     and exists (
       select 1 from public.volunteers v
       where v.id = new.assigned_to and v.unit_id = new.unit_id and v.status = 'active'
     ) then
    if (new.id,new.assigned_by,new.created_at)
       is distinct from (old.id,old.assigned_by,old.created_at) then
      raise exception 'Task identity and assignment history cannot be changed';
    end if;
    new.updated_at := now();
    new.completed_at := case
      when new.status = 'completed' then coalesce(new.completed_at, now())
      else null
    end;
    return new;
  end if;

  raise exception 'Task update is outside your permissions';
end $$;

revoke all on function public.guard_task_change() from public, anon, authenticated;

create trigger guard_task_change
before insert or update on public.tasks
for each row execute function public.guard_task_change();
