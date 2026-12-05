-- Every class and event in the system — active or not — by name, for the
-- "Choose your class" list of a private class request (/book).
--
-- The classes table only shows active classes to visitors (RLS), so this
-- returns just what the list needs: id, title (+ Spanish), category and
-- whether it is active. No prices, teachers or descriptions. Read-only.
create or replace function public.public_class_catalog()
returns table (id uuid, title text, title_es text, category text, is_active boolean)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, btrim(c.title), nullif(btrim(c.title_es), ''), c.category, c.is_active
    from public.classes c
   where nullif(btrim(c.title), '') is not null
   order by lower(btrim(c.title));
$$;

revoke all on function public.public_class_catalog() from public;
grant execute on function public.public_class_catalog() to anon, authenticated;
