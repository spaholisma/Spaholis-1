-- Yoga Finance ← memberships and class passes sold.
--
-- Every membership / pass created from December 2026 on becomes one sale row
-- of Yoga Finance on the day it was created: the price paid in the PayPal $
-- or Drop In $ column, its Tipo de cliente ("Local Membership", "Tourist
-- Membership", "5 CLASS PASS TOURIST"…), the customer's name in Notes. That is
-- how the Excel recorded them ("Local Monthly Membership · $66 · Kat Evans").
-- The classes the member then takes keep coming in at $0 (no double count).
--
-- "New Order" now asks for the Tipo de cliente, the price paid and the payment
-- method, so the row comes in right. A cancelled membership loses its row;
-- frozen / extended / expired ones keep it. Hand edits in Yoga Finance stay.

-- 1) What the order window now records.
alter table public.user_offerings
  add column if not exists yf_client_type text,
  add column if not exists yf_payment_method text;

-- 2) A Yoga Finance row can come from a membership (one row per membership).
alter table public.yoga_finance_entries
  add column if not exists source_offering_id uuid;
create unique index if not exists yoga_finance_entries_source_offering_idx
  on public.yoga_finance_entries (source_offering_id) where source_offering_id is not null;

-- 3) The sync: a membership / pass → its sale row.
create or replace function public.yoga_finance_sync_offering(_user_offering_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  -- Before this, the months are the Excel's own (imported).
  c_start constant timestamptz := '2026-12-01 00:00:00-06';
  u record;
  v_date date;
  v_local boolean;
  v_ctype text; v_class text;
  v_price numeric; v_is_paypal boolean;
  v_want jsonb; v_row public.yoga_finance_entries; v_patch jsonb; v_key text;
begin
  select uo.*, o.type as off_type, o.credits as off_credits, o.name as off_name
    into u
    from public.user_offerings uo
    left join public.offerings o on o.id = uo.offering_id
   where uo.id = _user_offering_id;

  -- Gone, cancelled, free, or sold before the sync → no row.
  if not found or u.status = 'cancelled' or coalesce(u.price_paid, 0) <= 0
     or u.created_at < c_start then
    delete from public.yoga_finance_entries where source_offering_id = _user_offering_id;
    return;
  end if;

  v_date := (u.created_at at time zone 'America/Costa_Rica')::date;
  v_local := coalesce(u.local_discount, false);

  -- Tipo de cliente: the order window's, else from the kind of offering.
  v_ctype := nullif(btrim(coalesce(u.yf_client_type, '')), '');
  if v_ctype is null then
    v_ctype := case
      when coalesce(u.is_unlimited, false) or coalesce(u.off_type, u.type) = 'membership'
        then case when v_local then 'Local Membership' else 'Tourist Membership' end
      when coalesce(u.off_type, u.type) = 'drop_in'
        then case when v_local then 'DROP IN LOCAL' else 'DROP IN TURIST' end
      when coalesce(u.credits_total, u.off_credits) = 5
        then case when v_local then '5 CLASS PASS LOCAL' else '5 CLASS PASS TOURIST' end
      when coalesce(u.credits_total, u.off_credits) = 10
        then case when v_local then '10 CLASS PASS LOCAL' else '10 CLASS PASS' end
      else u.name_snapshot
    end;
  end if;
  v_ctype := public.yf_list_label('client_type', v_ctype);

  -- The "Clase" column names what was sold, like the Excel did.
  v_class := case public.acc_norm(coalesce(v_ctype, ''))
    when 'local membership' then 'Local Monthly Membership'
    when 'tourist membership' then 'Tourist Monthly Membership'
    when '5 class pass local' then '5 Class Pass Local'
    when '5 class pass tourist' then '5 Class Pass Tourist'
    when '10 class pass local' then '10 Class Pass Local'
    else coalesce(u.name_snapshot, u.off_name)
  end;
  v_class := public.yf_list_label('class', v_class);

  -- The money: PayPal → PayPal $, anything else → Drop In $.
  v_price := u.price_paid;
  v_is_paypal := case
    when nullif(btrim(coalesce(u.yf_payment_method, '')), '') is not null then u.yf_payment_method = 'paypal'
    else u.payment_id is not null
  end;

  v_want := jsonb_build_object(
    'year', extract(year from v_date)::int, 'month', extract(month from v_date)::int,
    'entry_date', v_date, 'time_label', null,
    'yoga_class', v_class, 'location', 'HWC', 'instructor', null,
    'client_type', v_ctype, 'pax', 1,
    'paypal', case when v_is_paypal then v_price else 0 end,
    'drop_in', case when v_is_paypal then 0 else v_price end,
    'teacher_pct', 0, 'iva', false,
    'notes', nullif(btrim(coalesce(u.guest_name, '')), ''),
    'sort_order', 0);

  select * into v_row from public.yoga_finance_entries where source_offering_id = _user_offering_id;
  if not found then
    v_row := jsonb_populate_record(null::public.yoga_finance_entries, v_want);
    insert into public.yoga_finance_years (year) values (v_row.year) on conflict do nothing;
    insert into public.yoga_finance_entries
      (year, month, entry_date, time_label, yoga_class, location, instructor, client_type, pax, paypal, drop_in,
       teacher_pct, iva, notes, sort_order, source_offering_id, source_key, source_snapshot)
    values
      (v_row.year, v_row.month, v_row.entry_date, v_row.time_label, v_row.yoga_class, v_row.location, v_row.instructor,
       v_row.client_type, v_row.pax, coalesce(v_row.paypal, 0), coalesce(v_row.drop_in, 0),
       coalesce(v_row.teacher_pct, 0), coalesce(v_row.iva, false),
       v_row.notes, v_row.sort_order, _user_offering_id, 'membership', v_want);
  else
    -- Only what changed in the membership since the last sync; hand edits stay.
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
        teacher_pct = coalesce(v_row.teacher_pct, 0), iva = coalesce(v_row.iva, false), notes = v_row.notes,
        sort_order = v_row.sort_order, source_snapshot = v_want
      where id = v_row.id;
    end if;
  end if;
end;
$$;
revoke all on function public.yoga_finance_sync_offering(uuid) from public, anon, authenticated;

-- 4) Run it when a membership changes. A failure is logged, never blocks the save.
create or replace function public.yoga_finance_offering_trg()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  begin
    perform public.yoga_finance_sync_offering(case when tg_op = 'DELETE' then old.id else new.id end);
  exception when others then
    raise warning 'Yoga Finance sync failed for membership: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.yoga_finance_offering_trg() from public, anon, authenticated;

drop trigger if exists yoga_finance_sync on public.user_offerings;
create trigger yoga_finance_sync after insert or update or delete on public.user_offerings
  for each row execute function public.yoga_finance_offering_trg();

-- 5) "New Order" with the sale's details. Same arguments as before plus three
--    optional ones, so a call without them still works.
drop function if exists public.create_membership_order(uuid, text, text, text, text);
create or replace function public.create_membership_order(
  _offering_id uuid, _guest_name text, _guest_email text,
  _guest_phone text default null, _notes text default null,
  _price_paid numeric default null, _client_type text default null, _payment_method text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_off     record;
  v_code    text;
  v_token   text;
  v_id      uuid;
  v_user    uuid;
  v_expires timestamptz;
begin
  if not (has_role(auth.uid(),'super_admin') or has_role(auth.uid(),'manager')) then
    raise exception 'Not authorized';
  end if;
  if _guest_name is null or btrim(_guest_name) = '' then raise exception 'Customer name is required'; end if;
  if _guest_email is null or btrim(_guest_email) = '' then raise exception 'Customer email is required'; end if;
  if _price_paid is not null and _price_paid < 0 then raise exception 'Price paid cannot be negative'; end if;

  select * into v_off from public.offerings where id = _offering_id;
  if not found then raise exception 'Offering not found'; end if;

  -- Unique human-friendly code: 2 letters + 4 digits (e.g. AF2270)
  loop
    v_code := chr(65 + floor(random()*26)::int) || chr(65 + floor(random()*26)::int)
              || lpad(floor(random()*10000)::int::text, 4, '0');
    exit when not exists (select 1 from public.user_offerings where code = v_code);
  end loop;

  -- Secure, unguessable link token (64 hex chars)
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');

  -- Link to an existing account by email, if any
  select user_id into v_user from public.profiles where lower(email) = lower(btrim(_guest_email)) limit 1;

  v_expires := case when v_off.duration_days is not null
                    then now() + (v_off.duration_days || ' days')::interval
                    else null end;

  insert into public.user_offerings (
    user_id, offering_id, type, name_snapshot, price_paid,
    is_unlimited, credits_total, credits_remaining, expires_at,
    status, source, code, access_token,
    guest_name, guest_email, guest_phone, notes, granted_by,
    yf_client_type, yf_payment_method
  ) values (
    v_user, v_off.id, v_off.type, v_off.name, coalesce(_price_paid, v_off.price, 0),
    coalesce(v_off.is_unlimited,false), v_off.credits, v_off.credits, v_expires,
    'active', 'order', v_code, v_token,
    btrim(_guest_name), lower(btrim(_guest_email)), _guest_phone, _notes, auth.uid(),
    nullif(btrim(coalesce(_client_type, '')), ''), nullif(btrim(coalesce(_payment_method, '')), '')
  ) returning id into v_id;

  return jsonb_build_object(
    'id', v_id, 'code', v_code, 'access_token', v_token,
    'offering_name', v_off.name, 'guest_email', lower(btrim(_guest_email))
  );
end;
$$;
revoke all on function public.create_membership_order(uuid, text, text, text, text, numeric, text, text) from public, anon;
grant execute on function public.create_membership_order(uuid, text, text, text, text, numeric, text, text) to authenticated;

-- 6) The memberships sold since December 1 come in now.
do $$
declare r record;
begin
  for r in select id from public.user_offerings where created_at >= '2026-12-01 00:00:00-06' loop
    perform public.yoga_finance_sync_offering(r.id);
  end loop;
end $$;
