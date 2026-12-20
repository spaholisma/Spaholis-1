-- Contabilidad: therapists who never get points (Ashley and Dila).
--
-- 1. Listas → Terapeutas: points = 0 means "no suma puntos" (empty = yes, as
--    always). It can be changed there with a checkbox. Nothing is written on
--    the rows: the points are worked out when they are shown.
-- 2. Dila and Dilana are the same person: the agenda's "Dilana" passes to
--    Contabilidad as "Dila", the name on the list.

update public.accounting_lists set points = 0
 where kind = 'therapist' and public.acc_norm(label) in ('ashley', 'dila');

create or replace function public.acc_list_label(_kind text, _name text)
returns text language sql stable security definer set search_path to 'public' as $$
  select coalesce(
    (select l.label from public.accounting_lists l
      where l.kind = _kind and l.active
        and public.acc_norm(l.label) = case
              when _kind = 'therapist' and public.acc_norm(_name) = 'dilana' then 'dila'
              else public.acc_norm(_name) end
      order by l.sort_order limit 1),
    nullif(regexp_replace(btrim(coalesce(_name, '')), '\s+', ' ', 'g'), ''))
$$;

-- The rows that already came from the agenda as "Dilana".
do $$
declare r record;
begin
  for r in select distinct source_entry_id, source_booking_id from public.accounting_entries
            where public.acc_norm(therapist) = 'dilana'
              and (source_entry_id is not null or source_booking_id is not null) loop
    perform public.accounting_sync_source(r.source_entry_id, r.source_booking_id);
  end loop;
end $$;
