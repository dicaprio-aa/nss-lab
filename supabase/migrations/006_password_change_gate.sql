-- Block normal application data access until a temporary password has been changed.
create or replace function public.my_role() returns text language sql stable security definer set search_path = public as
$$ select role from profiles
   where id = auth.uid()
     and is_active
     and must_change_password = false $$;
