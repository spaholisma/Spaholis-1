-- Yoga Finance: an attendee labelled NO SHOW (booked, did not come) is not a
-- person of the class. If nobody else came the teacher gets the NO SHOW pay
-- ($10), not the class pay; what that attendee paid stays on the pay row, like
-- the Excel's NO SHOW rows with money. Only the sync function changes.

create or replace function public.yoga_finance_sync_session(_schedule_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  -- Before this, the months are the Excel's own (imported).
  c_start constant timestamptz := '2026-12-01 00:00:00-06';
  s record;
  v_local timestamp; v_date date; v_time text; v_class text; v_loc text; v_teacher text;
  v_pay numeric; v_noshow numeric; v_people int := 0; v_i int := 0;
  v_ns_paypal numeric := 0; v_ns_drop numeric := 0;
  g record;
  v_want jsonb; v_keys text[] := '{}'; v_row public.yoga_finance_entries; v_patch jsonb; v_key text;
begin
  select sc.id, sc.start_time, sc.is_cancelled, sc.instructor, sc.taxi_cost, sc.pay_override,
         sc.is_private, sc.private_teacher_pct, sc.concierge, sc.concierge_pct,
         c.title, c.location, c.instructor as class_instructor
    into s
    from public.class_schedule sc join public.classes c on c.id = sc.class_id
   where sc.id = _schedule_id;

  -- Gone, cancelled, not yet started, or before the sync → no rows from it.
  if not found or s.is_cancelled or s.start_time > now() or s.start_time < c_start then
    delete from public.yoga_finance_entries where source_schedule_id = _schedule_id;
    return;
  end if;

  v_local := s.start_time at time zone 'America/Costa_Rica';
  v_date := v_local::date;
  v_time := to_char(v_local, 'HH24:MI');
  v_class := public.yf_list_label('class', s.title);
  v_loc := case when s.location is null or public.acc_norm(s.location) like 'holis%' then 'HWC' else public.yf_list_label('location', s.location) end;
  v_teacher := public.yf_list_label('instructor', coalesce(nullif(btrim(s.instructor), ''), s.class_instructor));
  select l.pay_per_class, l.pay_no_show into v_pay, v_noshow
    from public.yoga_finance_lists l
   where l.kind = 'instructor' and l.active and public.acc_norm(l.label) = public.acc_norm(v_teacher)
   limit 1;

  insert into public.yoga_finance_years (year) values (extract(year from v_date)::int) on conflict do nothing;

  -- The attendees, by client type (their label in the calendar), like # PAX.
  for g in
    select case when s.is_private then 'Private class'
                else public.yf_list_label('client_type', coalesce(al.name, 'Sin etiqueta')) end as ctype,
           count(*)::int as pax,
           coalesce(sum(b.total_price) filter (where b.payment_status = 'paid'
             and (b.paypal_order_id is not null or b.payment_method = 'paypal')), 0) as paypal,
           coalesce(sum(b.total_price) filter (where b.payment_status = 'paid'
             and not (b.paypal_order_id is not null or b.payment_method = 'paypal')), 0) as drop_in
      from public.class_bookings b
      left join public.attendee_labels al on al.id = b.label_id
     where b.schedule_id = _schedule_id and coalesce(b.status, '') <> 'cancelled'
       -- An attendee labelled NO SHOW did not come: not a person of the class.
       and public.acc_norm(coalesce(al.name, '')) <> 'no show'
     group by 1
     order by min(b.created_at)
  loop
    v_i := v_i + 1;
    v_people := v_people + g.pax;
    v_key := case when s.is_private then 'private' else 'ct:' || public.acc_norm(g.ctype) end;
    v_keys := v_keys || v_key;
    v_want := jsonb_build_object(
      'year', extract(year from v_date)::int, 'month', extract(month from v_date)::int,
      'entry_date', v_date, 'time_label', v_time, 'yoga_class', v_class, 'location', v_loc,
      'instructor', v_teacher, 'client_type', g.ctype, 'pax', g.pax,
      'paypal', g.paypal, 'drop_in', g.drop_in, 'sort_order', v_i);
    if s.is_private then
      v_want := v_want || jsonb_build_object(
        'teacher_pct', coalesce(s.private_teacher_pct, 50), 'concierge', public.yf_list_label('concierge', s.concierge),
        'concierge_pct', coalesce(s.concierge_pct, 0), 'taxi', s.taxi_cost, 'iva', true);
    end if;

    select * into v_row from public.yoga_finance_entries where source_schedule_id = _schedule_id and source_key = v_key;
    if not found then
      v_row := jsonb_populate_record(null::public.yoga_finance_entries, v_want);
      insert into public.yoga_finance_entries
        (year, month, entry_date, time_label, yoga_class, location, instructor, client_type, pax, paypal, drop_in, sort_order,
         teacher_pct, concierge, concierge_pct, taxi, iva, source_schedule_id, source_key, source_snapshot)
      values
        (v_row.year, v_row.month, v_row.entry_date, v_row.time_label, v_row.yoga_class, v_row.location, v_row.instructor,
         v_row.client_type, v_row.pax, v_row.paypal, v_row.drop_in, v_row.sort_order,
         coalesce(v_row.teacher_pct, 0), v_row.concierge, coalesce(v_row.concierge_pct, 0), v_row.taxi, coalesce(v_row.iva, false),
         _schedule_id, v_key, v_want);
    else
      -- Only what changed in the calendar since the last sync; hand edits stay.
      v_patch := '{}'::jsonb;
      for v_key in select jsonb_object_keys(v_want) loop
        if (v_want -> v_key) is distinct from (coalesce(v_row.source_snapshot, '{}'::jsonb) -> v_key) then
          v_patch := v_patch || jsonb_build_object(v_key, v_want -> v_key);
        end if;
      end loop;
      if v_patch <> '{}'::jsonb then
        v_row := jsonb_populate_record(v_row, v_patch);
        update public.yoga_finance_entries set
          year = v_row.year, month = v_row.month, entry_date = v_row.entry_date, time_label = v_row.time_label,
          yoga_class = v_row.yoga_class, location = v_row.location, instructor = v_row.instructor,
          client_type = v_row.client_type, pax = v_row.pax, paypal = v_row.paypal, drop_in = v_row.drop_in,
          sort_order = v_row.sort_order, teacher_pct = coalesce(v_row.teacher_pct, 0), concierge = v_row.concierge,
          concierge_pct = coalesce(v_row.concierge_pct, 0), taxi = v_row.taxi, iva = coalesce(v_row.iva, false),
          source_snapshot = v_want
        where id = v_row.id;
      end if;
    end if;
  end loop;

  -- What the NO SHOW attendees paid anyway (e.g. PayPal) stays on the pay row,
  -- like the Excel's NO SHOW rows with money.
  select coalesce(sum(b.total_price) filter (where b.payment_status = 'paid'
           and (b.paypal_order_id is not null or b.payment_method = 'paypal')), 0),
         coalesce(sum(b.total_price) filter (where b.payment_status = 'paid'
           and not (b.paypal_order_id is not null or b.payment_method = 'paypal')), 0)
    into v_ns_paypal, v_ns_drop
    from public.class_bookings b join public.attendee_labels al on al.id = b.label_id
   where b.schedule_id = _schedule_id and coalesce(b.status, '') <> 'cancelled'
     and public.acc_norm(al.name) = 'no show';

  -- The teacher's pay for a group class: "Pago de clase", or NO SHOW when nobody came.
  -- (A private class pays the teacher a % instead.)
  if not s.is_private then
    v_i := v_i + 1;
    v_key := 'pay';
    v_keys := v_keys || v_key;
    v_want := jsonb_build_object(
      'year', extract(year from v_date)::int, 'month', extract(month from v_date)::int,
      'entry_date', v_date, 'time_label', v_time, 'yoga_class', v_class, 'location', v_loc,
      'instructor', v_teacher,
      'client_type', case when v_people = 0 then 'NO SHOW' else 'Pago de clase' end,
      'pax', case when v_people = 0 then 0 else null end,
      'teacher_pay', case when s.pay_override is not null then s.pay_override
                          when v_people = 0 then coalesce(v_noshow, 10)
                          else coalesce(v_pay, 35) end,
      'taxi', s.taxi_cost, 'sort_order', v_i, 'paypal', v_ns_paypal, 'drop_in', v_ns_drop);
    select * into v_row from public.yoga_finance_entries where source_schedule_id = _schedule_id and source_key = v_key;
    if not found then
      v_row := jsonb_populate_record(null::public.yoga_finance_entries, v_want);
      insert into public.yoga_finance_entries
        (year, month, entry_date, time_label, yoga_class, location, instructor, client_type, pax, teacher_pay, taxi, sort_order,
         paypal, drop_in, source_schedule_id, source_key, source_snapshot)
      values
        (v_row.year, v_row.month, v_row.entry_date, v_row.time_label, v_row.yoga_class, v_row.location, v_row.instructor,
         v_row.client_type, v_row.pax, v_row.teacher_pay, v_row.taxi, v_row.sort_order,
         coalesce(v_row.paypal, 0), coalesce(v_row.drop_in, 0), _schedule_id, v_key, v_want);
    else
      v_patch := '{}'::jsonb;
      for v_key in select jsonb_object_keys(v_want) loop
        if (v_want -> v_key) is distinct from (coalesce(v_row.source_snapshot, '{}'::jsonb) -> v_key) then
          v_patch := v_patch || jsonb_build_object(v_key, v_want -> v_key);
        end if;
      end loop;
      if v_patch <> '{}'::jsonb then
        v_row := jsonb_populate_record(v_row, v_patch);
        update public.yoga_finance_entries set
          year = v_row.year, month = v_row.month, entry_date = v_row.entry_date, time_label = v_row.time_label,
          yoga_class = v_row.yoga_class, location = v_row.location, instructor = v_row.instructor,
          client_type = v_row.client_type, pax = v_row.pax, teacher_pay = v_row.teacher_pay, taxi = v_row.taxi,
          paypal = coalesce(v_row.paypal, 0), drop_in = coalesce(v_row.drop_in, 0),
          sort_order = v_row.sort_order, source_snapshot = v_want
        where id = v_row.id;
      end if;
    end if;
  end if;

  -- Client types nobody has any more (or the pay row of a now-private class) go.
  delete from public.yoga_finance_entries
   where source_schedule_id = _schedule_id and not (source_key = any (v_keys));
end;
$$;
revoke all on function public.yoga_finance_sync_session(uuid) from public, anon, authenticated;
