-- Agenda → Yoga Finance: Precio local (−35%) / Precio Nacional (−25%) on the
-- classes of STUDIO HWC / Private Class, with the same logic as treatments in
-- Contabilidad: the form already lowered the price and that price has no IVA.
--   Precio local / Nacional → PayPal / Drop In = Price paid as it is, IVA off
--                             (commissions on the whole price), Notas says which
--   otherwise               → unchanged (commissions after the 13% IVA)
-- Same columns as before (local_price / national_price); only the function changes.

create or replace function public.yoga_finance_sync_entry(_entry_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  -- Before this, the months are the Excel's own (imported).
  c_start constant timestamptz := '2026-12-01 00:00:00-06';
  e record;
  v_found boolean;
  v_start timestamptz;
  v_date date;
  v_who text; v_what text;
  v_teacher text; v_class text; v_ctype text; v_loc text;
  v_price numeric; v_paid boolean; v_is_paypal boolean; v_kind text;
  v_want jsonb; v_row public.yoga_finance_entries; v_patch jsonb; v_key text;
begin
  select ce.*, g.name as group_name into e
    from public.admin_calendar_entries ce
    left join public.calendar_groups g on g.id = ce.group_id
   where ce.id = _entry_id;
  v_found := found;
  if v_found and not coalesce(e.is_all_day, false) and e.entry_date is not null and e.start_time is not null then
    v_start := (e.entry_date + e.start_time) at time zone 'America/Costa_Rica';
  end if;

  -- Gone, not a studio calendar, all-day, not yet started, or before the sync → no row.
  if not v_found or v_start is null or not public.yf_is_studio_calendar(e.group_name)
     or v_start > now() or v_start < c_start then
    delete from public.yoga_finance_entries where source_entry_id = _entry_id;
    return;
  end if;

  v_date := e.entry_date;

  -- The title is usually "Teacher: Class" ("Eve: Gyrotonic Private").
  if position(':' in coalesce(e.title, '')) > 0 then
    v_who := btrim(split_part(e.title, ':', 1));
    v_what := nullif(btrim(substr(e.title, position(':' in e.title) + 1)), '');
  else
    v_what := nullif(btrim(coalesce(e.title, '')), '');
  end if;

  -- Teacher: the window's, else the title's name when it is on the teachers' list.
  v_teacher := nullif(btrim(coalesce(e.yf_teacher, '')), '');
  if v_teacher is null and v_who is not null then
    select l.label into v_teacher
      from public.yoga_finance_lists l
     where l.kind = 'instructor' and l.active
       and (public.acc_norm(l.label) = public.acc_norm(v_who)
         or public.acc_norm(v_who) = any (select public.acc_norm(x) from unnest(string_to_array(coalesce(l.calendar_names, ''), ',')) x))
     order by l.sort_order limit 1;
  end if;
  v_teacher := public.yf_list_label('instructor', v_teacher);

  v_class := public.yf_list_label('class', coalesce(nullif(btrim(coalesce(e.yf_class, '')), ''), v_what, e.title));
  v_ctype := public.yf_list_label('client_type', coalesce(nullif(btrim(coalesce(e.yf_client_type, '')), ''), 'Private class'));
  v_loc := case when coalesce(e.is_offsite, false) then public.yf_list_label('location', e.offsite_location) else 'HWC' end;

  -- The money: the price counts once it is Paid; PayPal → PayPal $, anything else → Drop In $.
  v_price := coalesce(e.charge_amount, 0);
  v_paid := coalesce(e.yf_payment_status, 'paid') = 'paid';
  v_is_paypal := coalesce(e.yf_payment_method, '') = 'paypal';
  -- Precio local (−35%) / Precio Nacional (−25%): the price has no IVA in it.
  v_kind := case when coalesce(e.local_price, false) then 'Precio local'
                 when coalesce(e.national_price, false) then 'Precio nacional'
                 else null end;

  v_want := jsonb_build_object(
    'year', extract(year from v_date)::int, 'month', extract(month from v_date)::int,
    'entry_date', v_date, 'time_label', left(e.start_time::text, 5),
    'yoga_class', v_class, 'location', v_loc, 'instructor', v_teacher,
    'client_type', v_ctype, 'pax', coalesce(e.yf_pax, 1),
    'paypal', case when v_paid and v_is_paypal then v_price else 0 end,
    'drop_in', case when v_paid and not v_is_paypal then v_price else 0 end,
    'teacher_pct', coalesce(e.yf_teacher_pct, 50),
    'concierge', public.yf_list_label('concierge', e.yf_concierge),
    'concierge_pct', coalesce(e.yf_concierge_pct, 0),
    'taxi', e.yf_taxi, 'iva', v_kind is null,
    'notes', nullif(concat_ws(' · ', nullif(btrim(coalesce(e.client_name, '')), ''), v_kind), ''),
    'sort_order', 1);

  select * into v_row from public.yoga_finance_entries where source_entry_id = _entry_id;
  if not found then
    v_row := jsonb_populate_record(null::public.yoga_finance_entries, v_want);
    insert into public.yoga_finance_years (year) values (v_row.year) on conflict do nothing;
    insert into public.yoga_finance_entries
      (year, month, entry_date, time_label, yoga_class, location, instructor, client_type, pax, paypal, drop_in,
       teacher_pct, concierge, concierge_pct, taxi, iva, notes, sort_order, source_entry_id, source_key, source_snapshot)
    values
      (v_row.year, v_row.month, v_row.entry_date, v_row.time_label, v_row.yoga_class, v_row.location, v_row.instructor,
       v_row.client_type, v_row.pax, coalesce(v_row.paypal, 0), coalesce(v_row.drop_in, 0),
       coalesce(v_row.teacher_pct, 0), v_row.concierge, coalesce(v_row.concierge_pct, 0), v_row.taxi, coalesce(v_row.iva, false),
       v_row.notes, v_row.sort_order, _entry_id, 'studio', v_want);
  else
    -- Only what changed in the agenda since the last sync; hand edits stay.
    v_patch := '{}'::jsonb;
    for v_key in select jsonb_object_keys(v_want) loop
      if (v_want -> v_key) is distinct from (coalesce(v_row.source_snapshot, '{}'::jsonb) -> v_key) then
        v_patch := v_patch || jsonb_build_object(v_key, v_want -> v_key);
      end if;
    end loop;
    if v_patch <> '{}'::jsonb then
      v_row := jsonb_populate_record(v_row, v_patch);
      insert into public.yoga_finance_years (year) values (v_row.year) on conflict do nothing;
      update public.yoga_finance_entries set
        year = v_row.year, month = v_row.month, entry_date = v_row.entry_date, time_label = v_row.time_label,
        yoga_class = v_row.yoga_class, location = v_row.location, instructor = v_row.instructor,
        client_type = v_row.client_type, pax = v_row.pax, paypal = coalesce(v_row.paypal, 0), drop_in = coalesce(v_row.drop_in, 0),
        teacher_pct = coalesce(v_row.teacher_pct, 0), concierge = v_row.concierge, concierge_pct = coalesce(v_row.concierge_pct, 0),
        taxi = v_row.taxi, iva = coalesce(v_row.iva, false), notes = v_row.notes, sort_order = v_row.sort_order,
        source_snapshot = v_want
      where id = v_row.id;
    end if;
  end if;
end;
$$;
