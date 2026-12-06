-- Yoga Finance ← the Treatments agenda's studio calendars.
--
-- Private classes and studio sessions are written in the Treatments agenda,
-- in the calendars "STUDIO HWC" and "Private Class". Their entry window now
-- has the class attendee fields (name, email, Tipo de cliente, phone, price
-- paid, payment status/method) plus what Yoga Finance needs for a private
-- class (class, teacher, # PAX, teacher %, commission, taxi). Once the entry
-- has started it becomes one row of Yoga Finance, kept up to date like the
-- Classes calendar's sessions (hand edits in Yoga Finance stay).
--
-- Contabilidad is untouched: it only follows entries that have a therapist,
-- and the studio window never sets one.

-- 1) The entry's class fields. Name, email and price reuse client_name,
--    client_email and charge_amount ("Cobrar").
alter table public.admin_calendar_entries
  add column if not exists client_phone text,
  add column if not exists yf_client_type text,
  add column if not exists yf_class text,
  add column if not exists yf_teacher text,
  add column if not exists yf_pax integer check (yf_pax is null or yf_pax >= 0),
  add column if not exists yf_payment_status text check (yf_payment_status is null or yf_payment_status in ('paid', 'pending', 'waived')),
  add column if not exists yf_payment_method text,
  add column if not exists yf_teacher_pct numeric(6, 2) check (yf_teacher_pct is null or (yf_teacher_pct >= 0 and yf_teacher_pct <= 200)),
  add column if not exists yf_concierge text,
  add column if not exists yf_concierge_pct numeric(6, 2) check (yf_concierge_pct is null or (yf_concierge_pct >= 0 and yf_concierge_pct <= 100)),
  add column if not exists yf_taxi numeric(12, 2) check (yf_taxi is null or yf_taxi >= 0);

-- 2) A Yoga Finance row can come from an agenda entry (one row per entry).
alter table public.yoga_finance_entries
  add column if not exists source_entry_id uuid;
create unique index if not exists yoga_finance_entries_source_entry_idx
  on public.yoga_finance_entries (source_entry_id) where source_entry_id is not null;

/** The agenda calendars whose entries are classes (by name, accents/case ignored). */
create or replace function public.yf_is_studio_calendar(_group_name text)
returns boolean language sql immutable as $$
  select public.acc_norm(coalesce(_group_name, '')) in ('studio hwc', 'private class')
$$;

-- 3) The sync: an entry of STUDIO HWC / Private Class → its Yoga Finance row.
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
  v_price numeric; v_paid boolean; v_is_paypal boolean;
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
    'taxi', e.yf_taxi, 'iva', true,
    'notes', nullif(btrim(coalesce(e.client_name, '')), ''),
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
revoke all on function public.yoga_finance_sync_entry(uuid) from public, anon, authenticated;

-- 4) Run it when an entry changes. A failure is logged, never blocks the save.
create or replace function public.yoga_finance_entry_trg()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  begin
    perform public.yoga_finance_sync_entry(case when tg_op = 'DELETE' then old.id else new.id end);
  exception when others then
    raise warning 'Yoga Finance sync failed for calendar entry: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.yoga_finance_entry_trg() from public, anon, authenticated;

drop trigger if exists yoga_finance_sync on public.admin_calendar_entries;
create trigger yoga_finance_sync after insert or update or delete on public.admin_calendar_entries
  for each row execute function public.yoga_finance_entry_trg();

-- 5) Every hour (minute :05): the classes and the studio entries of the last
--    3 days that have started are brought up to date.
create or replace function public.yoga_finance_sync_recent()
returns void language plpgsql security definer set search_path to 'public' as $$
declare r record;
begin
  for r in select id from public.class_schedule
            where start_time between now() - interval '3 days' and now() loop
    begin
      perform public.yoga_finance_sync_session(r.id);
    exception when others then
      raise warning 'Yoga Finance sync failed for class session %: %', r.id, sqlerrm;
    end;
  end loop;
  for r in select ce.id from public.admin_calendar_entries ce
             join public.calendar_groups g on g.id = ce.group_id
            where public.yf_is_studio_calendar(g.name)
              and ce.entry_date between (now() at time zone 'America/Costa_Rica')::date - 3
                                    and (now() at time zone 'America/Costa_Rica')::date loop
    begin
      perform public.yoga_finance_sync_entry(r.id);
    exception when others then
      raise warning 'Yoga Finance sync failed for calendar entry %: %', r.id, sqlerrm;
    end;
  end loop;
end;
$$;
revoke all on function public.yoga_finance_sync_recent() from public, anon, authenticated;

-- 6) The window's dropdowns for the staff who write the agenda (reception
--    included): only the names of the lists, no money.
create or replace function public.yoga_finance_pick_lists()
returns table (kind text, label text, default_pct numeric)
language sql stable security definer set search_path to 'public' as $$
  select l.kind, l.label, l.default_pct
    from public.yoga_finance_lists l
   where l.active and l.kind in ('class', 'instructor', 'concierge', 'client_type')
     and (public.has_role(auth.uid(), 'super_admin') or public.has_role(auth.uid(), 'manager')
       or public.has_role(auth.uid(), 'coordinator') or public.has_role(auth.uid(), 'treatment_admin'))
   order by l.kind, l.sort_order, l.label
$$;
revoke all on function public.yoga_finance_pick_lists() from public, anon;
grant execute on function public.yoga_finance_pick_lists() to authenticated;

-- 7) The entries of December that have already started come in now.
do $$
declare r record;
begin
  for r in select ce.id from public.admin_calendar_entries ce
             join public.calendar_groups g on g.id = ce.group_id
            where public.yf_is_studio_calendar(g.name) and ce.entry_date >= date '2026-12-01' loop
    perform public.yoga_finance_sync_entry(r.id);
  end loop;
end $$;
