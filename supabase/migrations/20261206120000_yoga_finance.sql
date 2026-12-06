-- Yoga Finance (Admin → Finance → Yoga Finance): the "Finance Yoga Studio"
-- Excel on the website, the same way Contabilidad replaced the spa's Excel.
--
--   yoga_finance_entries        ← each month sheet (Enero…Diciembre): one row per
--                                  class × client type (# PAX), plus the class's
--                                  "Pago de clase" row (the teacher's pay)
--   yoga_finance_lists          ← the sheet's dropdowns (classes, client types,
--                                  instructors with their pay, concierges with %)
--   yoga_finance_expense_items  ← "Monthly Expences 2026" (dollars, 12 months)
--   yoga_finance_month_settings ← the colones rate of "Income" col F + a month's
--                                  own depreciation figure
--   yoga_finance_assets         ← "Initial Expences" (depreciation)
--   yoga_finance_payouts        ← the weekly "Pagado Por" blocks
--
-- Math, exactly as the Excel:
--   Com. concierge $ = (PayPal + Drop In) [× 0.87 with IVA] × %
--   Com. teacher $   = ((PayPal + Drop In) [× 0.87 with IVA] − Com. concierge) × %
--   HWC              = PayPal + Drop In − Com. teacher − Com. concierge
--   Ganancia neta    = HWC − Salario teachers − Gastos mensuales − Depreciación
--
-- From December 2026 the rows of each class come by themselves from the Classes
-- calendar (its attendees and their labels). January–November 2026 are the
-- Excel's own rows, imported once.
--
-- Full admins only (super_admin / manager), like Contabilidad. Nothing public.

-- 1) Tables ─────────────────────────────────────────────────────────────────

create table if not exists public.yoga_finance_years (
  year integer primary key check (year between 2000 and 2100),
  created_at timestamptz not null default now()
);

create table if not exists public.yoga_finance_entries (
  id uuid primary key default gen_random_uuid(),
  year integer not null references public.yoga_finance_years(year) on delete cascade,
  month integer not null check (month between 1 and 12),
  entry_date date,
  time_label text,                 -- "08:00"
  pax integer check (pax is null or pax >= 0),
  yoga_class text,
  location text,                   -- HWC, Makanda…
  client_type text,                -- DROP IN TURIST, Local Membership, Pago de clase…
  paypal numeric(12, 2) not null default 0,   -- PAYPAL DEPOSIT $ (paid online)
  drop_in numeric(12, 2) not null default 0,  -- DROP IN $ (paid at the studio)
  instructor text,
  teacher_pct numeric(6, 2) not null default 0 check (teacher_pct >= 0 and teacher_pct <= 200),
  teacher_comm numeric(12, 2),     -- null = worked out from the %; set = typed by hand
  teacher_pay numeric(12, 2),      -- Salario Teacher (the class's pay)
  paid boolean not null default false,
  taxi numeric(12, 2),
  concierge text,
  concierge_pct numeric(6, 2) not null default 0 check (concierge_pct >= 0 and concierge_pct <= 100),
  concierge_comm numeric(12, 2),   -- null = worked out from the %
  iva boolean not null default false,  -- the commissions are worked out after IVA 13%
  notes text,
  sort_order integer not null default 0,
  source_schedule_id uuid,         -- set = comes from this class session of the calendar
  source_key text,                 -- which row of that session ('ct:<type>', 'pay', 'private')
  source_snapshot jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index if not exists yoga_finance_entries_month_idx
  on public.yoga_finance_entries (year, month, entry_date, time_label, sort_order, created_at);
create unique index if not exists yoga_finance_entries_source_idx
  on public.yoga_finance_entries (source_schedule_id, source_key) where source_schedule_id is not null;

create table if not exists public.yoga_finance_lists (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('class', 'client_type', 'instructor', 'concierge', 'location', 'pct')),
  label text not null check (length(btrim(label)) > 0),
  calendar_names text,             -- how the calendar writes it (commas): teacher names / attendee labels
  pay_per_class numeric(12, 2),    -- instructors: the "Pago de clase"
  pay_no_show numeric(12, 2),      -- instructors: when nobody came
  default_pct numeric(6, 2),       -- concierges: their usual %
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists yoga_finance_lists_label_idx on public.yoga_finance_lists (kind, lower(btrim(label)));

create table if not exists public.yoga_finance_month_settings (
  year integer not null references public.yoga_finance_years(year) on delete cascade,
  month integer not null check (month between 1 and 12),
  exchange_rate numeric(10, 2) check (exchange_rate is null or exchange_rate > 0),
  depreciation numeric(12, 2),
  primary key (year, month)
);

create table if not exists public.yoga_finance_expense_items (
  id uuid primary key default gen_random_uuid(),
  year integer not null references public.yoga_finance_years(year) on delete cascade,
  section text,                    -- Gastos fijos / Gastos variables
  label text not null check (length(btrim(label)) > 0),
  amounts numeric(14, 2)[] not null default array_fill(null::numeric, array[12]) check (array_length(amounts, 1) = 12),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists yoga_finance_expense_items_year_idx on public.yoga_finance_expense_items (year, sort_order);

create table if not exists public.yoga_finance_assets (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  purchased text,
  amount_crc numeric(14, 2),
  exchange_rate numeric(10, 2) check (exchange_rate is null or exchange_rate > 0),
  amount_usd numeric(12, 2),
  salvage numeric(12, 2) not null default 0,
  life_years numeric(5, 2) check (life_years is null or life_years > 0),
  provider text,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.yoga_finance_payouts (
  id uuid primary key default gen_random_uuid(),
  year integer not null references public.yoga_finance_years(year) on delete cascade,
  month integer not null check (month between 1 and 12),
  week_start date,                 -- Monday of the week (new months)
  week_label text,                 -- as the Excel wrote it ("5 al 11 Ene 26")
  instructor text not null,
  amount numeric(12, 2),           -- null = the sum of that week's Salario Teacher
  paid_by text,                    -- "Eve 2/2/2026"
  note text,
  created_at timestamptz not null default now()
);
create index if not exists yoga_finance_payouts_month_idx on public.yoga_finance_payouts (year, month, week_start);

-- 2) Only full admins ────────────────────────────────────────────────────────

do $$
declare t text;
begin
  foreach t in array array['yoga_finance_years', 'yoga_finance_entries', 'yoga_finance_lists', 'yoga_finance_month_settings',
                           'yoga_finance_expense_items', 'yoga_finance_assets', 'yoga_finance_payouts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin', t);
    execute format($p$create policy %I on public.%I for all
      using (public.has_role(auth.uid(), 'super_admin') or public.has_role(auth.uid(), 'manager'))
      with check (public.has_role(auth.uid(), 'super_admin') or public.has_role(auth.uid(), 'manager'))$p$, t || '_admin', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

create or replace function public.yoga_finance_touch()
returns trigger language plpgsql set search_path to 'public' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists yoga_finance_entries_touch on public.yoga_finance_entries;
create trigger yoga_finance_entries_touch before update on public.yoga_finance_entries
  for each row execute function public.yoga_finance_touch();

-- 3) The class session's private-class details (Edit session) ───────────────
-- taxi_cost and pay_override were already there.

alter table public.class_schedule
  add column if not exists is_private boolean not null default false,
  add column if not exists private_teacher_pct numeric(6, 2),
  add column if not exists concierge text,
  add column if not exists concierge_pct numeric(6, 2);

-- 4) The sync: a class session of the calendar → its rows ────────────────────

/** A name as the lists write it (matching label or one of its calendar names). */
create or replace function public.yf_list_label(_kind text, _name text)
returns text language sql stable security definer set search_path to 'public' as $$
  select coalesce(
    (select l.label from public.yoga_finance_lists l
      where l.kind = _kind and l.active
        and (public.acc_norm(l.label) = public.acc_norm(_name)
          or public.acc_norm(_name) = any (select public.acc_norm(x) from unnest(string_to_array(coalesce(l.calendar_names, ''), ',')) x))
      order by l.sort_order limit 1),
    nullif(regexp_replace(btrim(coalesce(_name, '')), '\s+', ' ', 'g'), ''))
$$;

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
      'taxi', s.taxi_cost, 'sort_order', v_i);
    select * into v_row from public.yoga_finance_entries where source_schedule_id = _schedule_id and source_key = v_key;
    if not found then
      v_row := jsonb_populate_record(null::public.yoga_finance_entries, v_want);
      insert into public.yoga_finance_entries
        (year, month, entry_date, time_label, yoga_class, location, instructor, client_type, pax, teacher_pay, taxi, sort_order,
         source_schedule_id, source_key, source_snapshot)
      values
        (v_row.year, v_row.month, v_row.entry_date, v_row.time_label, v_row.yoga_class, v_row.location, v_row.instructor,
         v_row.client_type, v_row.pax, v_row.teacher_pay, v_row.taxi, v_row.sort_order, _schedule_id, v_key, v_want);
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
revoke all on function public.yf_list_label(text, text) from public, anon, authenticated;

-- 5) Run it when an attendee or a session changes. A failure is logged, never blocks the save.
create or replace function public.yoga_finance_booking_trg()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  begin
    if tg_op <> 'INSERT' and old.schedule_id is not null then perform public.yoga_finance_sync_session(old.schedule_id); end if;
    if tg_op <> 'DELETE' and new.schedule_id is not null and (tg_op = 'INSERT' or new.schedule_id is distinct from old.schedule_id) then
      perform public.yoga_finance_sync_session(new.schedule_id);
    end if;
  exception when others then
    raise warning 'Yoga Finance sync failed for class booking: %', sqlerrm;
  end;
  return null;
end;
$$;
create or replace function public.yoga_finance_session_trg()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  begin
    perform public.yoga_finance_sync_session(case when tg_op = 'DELETE' then old.id else new.id end);
  exception when others then
    raise warning 'Yoga Finance sync failed for class session: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.yoga_finance_booking_trg() from public, anon, authenticated;
revoke all on function public.yoga_finance_session_trg() from public, anon, authenticated;

drop trigger if exists yoga_finance_sync on public.class_bookings;
create trigger yoga_finance_sync after insert or update or delete on public.class_bookings
  for each row execute function public.yoga_finance_booking_trg();
drop trigger if exists yoga_finance_sync on public.class_schedule;
create trigger yoga_finance_sync after insert or update or delete on public.class_schedule
  for each row execute function public.yoga_finance_session_trg();

-- A class only counts once it has started: every hour, the classes of the
-- last 3 days are brought up to date (a class nobody came to gets its NO SHOW).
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
end;
$$;
revoke all on function public.yoga_finance_sync_recent() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'yoga-finance-sync') then
    perform cron.unschedule('yoga-finance-sync');
  end if;
  perform cron.schedule('yoga-finance-sync', '5 * * * *', 'select public.yoga_finance_sync_recent()');
end $$;

-- 6) The dropdowns, from the Excel ───────────────────────────────────────────

insert into public.yoga_finance_years (year) values (2026) on conflict do nothing;

insert into public.yoga_finance_lists (kind, label, calendar_names, pay_per_class, pay_no_show, sort_order) values
  ('instructor', 'Melanie Moss', 'Melanie', 35, 10, 1),
  ('instructor', 'Ashley Heugatter', 'Ashley', 35, 10, 2),
  ('instructor', 'Betsabé', 'Betzabe,Betsabé Solano,Betsabe', 35, 10, 3),
  ('instructor', 'Kataleia', 'Kataleia Dragonfly,Kata', 35, 10, 4),
  ('instructor', 'Evelina Bolognini', 'Evelina,EVE,Eve', 35, 10, 5),
  ('instructor', 'Kerri Michie', 'Kerri,Kerry', 35, 10, 6),
  ('instructor', 'Mike', null, 35, 10, 7),
  ('instructor', 'Victoria Vitale', 'Victoria,Victoria V', 20, 10, 8),
  ('instructor', 'Ryan', null, 35, 10, 9),
  ('instructor', 'Anna Lovelace', 'Anna', 35, 10, 10),
  ('instructor', 'Cristian', 'Cris', 35, 10, 11),
  ('instructor', 'Petra Era', 'Petra', 35, 10, 12),
  ('instructor', 'Anja Diggelmann', 'Anja', 35, 10, 13),
  ('instructor', 'Tiina Gaasedelen', 'Tiina,Tiiina', 35, 10, 14),
  ('instructor', 'Duke Morales', 'Duke', 35, 10, 15)
on conflict do nothing;

insert into public.yoga_finance_lists (kind, label, calendar_names, sort_order) values
  ('client_type', 'DROP IN TURIST', 'DROP IN TOURIST', 1),
  ('client_type', 'DROP IN LOCAL', 'LOCAL DROP IN', 2),
  ('client_type', 'DROP IN NACIONAL', null, 3),
  ('client_type', 'Local Membership', 'LOCAL MONTHLY MEMBER,Local Member', 4),
  ('client_type', 'Tourist Membership', 'TOURIST MONTHLY MEMBER', 5),
  ('client_type', '5 CLASS PASS LOCAL', '5 Class Pass Local', 6),
  ('client_type', '5 CLASS PASS TOURIST', '5 Class Pass Turist', 7),
  ('client_type', '10 CLASS PASS LOCAL', '10 class pass local', 8),
  ('client_type', 'Concierge Pass', 'CONCIERGE LOYAL', 9),
  ('client_type', 'STAFF', null, 10),
  ('client_type', 'FREE BUDDY PASS', 'FREEBUDDYPASS', 11),
  ('client_type', 'FREE', 'COMPLEMENTARY', 12),
  ('client_type', 'CRÉDITOS MELANIE', 'CRÉDITOS', 13),
  ('client_type', 'NADIA 50 CLASS', 'NADIA 50 CLASES', 14),
  ('client_type', 'Private class', null, 15),
  ('client_type', 'Retreat', null, 16),
  ('client_type', 'Towel Rent', null, 17),
  ('client_type', 'Membresía (venta)', null, 18),
  ('client_type', 'Pago de clase', null, 19),
  ('client_type', 'NO SHOW', null, 20),
  ('client_type', 'Pending', 'PENDIENTE LOCAL', 21),
  ('client_type', 'Sin etiqueta', null, 22)
on conflict do nothing;

insert into public.yoga_finance_lists (kind, label, default_pct, sort_order) values
  ('concierge', 'RECEPCION HWC', 15, 1),
  ('concierge', 'Karabi', 15, 2),
  ('concierge', 'Makanda', 10, 3),
  ('concierge', 'Escape Villas', 15, 4)
on conflict do nothing;

insert into public.yoga_finance_lists (kind, label, sort_order) values
  ('location', 'HWC', 1), ('location', 'Makanda', 2),
  ('pct', '0', 1), ('pct', '10', 2), ('pct', '15', 3), ('pct', '20', 4), ('pct', '25', 5), ('pct', '35', 6), ('pct', '50', 7), ('pct', '70', 8)
on conflict do nothing;

insert into public.yoga_finance_lists (kind, label, sort_order)
select 'class', t, row_number() over ()
  from unnest(array[
    'Aerial Yoga + Floating Gong Bath', 'Breathwork', 'Cardio Vascular Breathwork', 'Emotional Aromatherapy', 'Energy Flow',
    'Fit Fusion Yoga', 'Functional Balance', 'Gyrokinesis', 'Gyrotonic', 'Hatha Yoga', 'Jivamukti', 'Jivamukti Chakra Balancing',
    'Kundaluna + Gong Bath', 'Power Core Yoga', 'Power Flow Yoga', 'Private Class', 'Restorative Meditation', 'Self Care & Wellbeing',
    'Slow Flow Yoga', 'Sound Bath', 'Vinyasa Flow', 'Vinyasa Power Flow Yoga', 'Vinyasa Yoga', 'Wellness Sunday', 'Yin Yoga', 'Yoga Core',
    'Monthly Unlimited', '5 Class Pass', '10 Class Pass', 'Towel Rent', 'Alquiler de studio'
  ]) t
on conflict do nothing;
