-- Phase 1 schema
create table public.roles (key text primary key, label text not null);
insert into public.roles values
 ('admin','Admin'),('po','Programme Officer'),('vs','Volunteer Secretary'),('volunteer','Volunteer');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text,
  phone text check (phone is null or phone ~ '^[0-9+ -]{7,15}$'),
  role text not null default 'volunteer' references public.roles(key),
  is_active boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.units (
  id uuid primary key default gen_random_uuid(),
  unit_number text not null unique,
  created_at timestamptz not null default now()
);

create table public.staff_assignments (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  unit_id uuid not null references public.units(id) on delete cascade,
  position text not null check (position in ('po','apo','vs')),
  unique (profile_id, unit_id, position)
);

create table public.volunteers (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid unique references public.profiles(id) on delete set null,
  unit_id uuid not null references public.units(id),
  full_name text not null,
  admission_number text not null unique,
  nss_id text unique,
  department text not null,
  semester int not null check (semester between 1 and 10),
  team text,
  joined_on date not null default current_date,
  status text not null default 'active' check (status in ('active','inactive')),
  created_at timestamptz not null default now()
);
create index on public.volunteers(unit_id);

create table public.designations (
  id uuid primary key default gen_random_uuid(),
  name text not null unique
);
insert into public.designations (name) values ('Media Head'),('Documentation Head'),('Event Head'),
 ('Discipline Head'),('Creative Head'),('Social Media Head'),('Technical Head'),
 ('Public Relations Head'),('Camp Coordinator');

create table public.volunteer_designations (
  volunteer_id uuid references public.volunteers(id) on delete cascade,
  designation_id uuid references public.designations(id) on delete cascade,
  level text not null default 'head' check (level in ('head','assistant','member')),
  primary key (volunteer_id, designation_id)
);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid references public.units(id),  -- null = all units
  title text not null,
  description text,
  venue text,
  starts_at timestamptz not null,
  ends_at timestamptz,
  status text not null default 'upcoming' check (status in ('upcoming','ongoing','completed','cancelled')),
  created_at timestamptz not null default now(),
  check (ends_at is null or ends_at >= starts_at)
);
create index on public.events(starts_at);

create table public.attendance (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id),
  volunteer_id uuid not null references public.volunteers(id),
  status text not null check (status in ('present','absent','late','on_duty')),
  marked_by uuid default auth.uid() references public.profiles(id),
  marked_at timestamptz not null default now(),
  unique (event_id, volunteer_id)
);
create index on public.attendance(volunteer_id);

create table public.report_permission_requests (
  id uuid primary key default gen_random_uuid(),
  volunteer_id uuid not null references public.volunteers(id),
  event_id uuid references public.events(id),
  reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by uuid references public.profiles(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor uuid,
  action text not null,
  table_name text not null,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz not null default now()
);
