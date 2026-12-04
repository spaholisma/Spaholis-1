-- Agenda → Contabilidad: IVA and the therapist's % (On call / Out call).
-- Applied AFTER 20261204120000_calendar_multi_treatments.sql (it builds on it).
--
-- 1) Costo in Contabilidad = Cobrar ÷ 1.13 (without IVA), rounded to the cent.
--    Website bookings: Price ÷ 1.13. A couple's amount is split after that.
--
-- 2) Each therapist of an entry (or a website booking) can be marked
--    "llamado fuera de horario" (therapist_called / therapist2_called):
--      On call  = called outside hours, the treatment at the Spa   → 40%
--      Out call = called outside hours, the treatment outside      → 45%
--    Which one comes from where the treatment is (call_type):
--      'out' (afuera: villa / hotel) → Out call, otherwise → On call.
--    Not called (normal hours) → that therapist's usual % in Contabilidad:
--    the one most used on the rows typed by hand (0% for staff like Jenny;
--    80% for Florian…), 0 when she has none.
--
--    call_type keeps its values but now only says WHERE: 'on' = en el Spa
--    (HWC), 'out' = afuera (+ call_place). Until now picking "On / Out call"
--    meant the therapist was called, so those entries/bookings are marked
--    called (both therapists when there are 2).
--
-- 3) The % is set when the row is made, and again only when the therapist,
--    "llamado" or the place changes in the agenda — a % edited by hand in
--    Contabilidad stays otherwise.
--
-- 4) Comisiona (hotel_pct), set when the row is made or Comisiona changes:
--    the % saved for it in Contabilidad → Listas when it has one (e.g. 10%
--    Alma Vida, 25% Retreat); otherwise Recepción 10%, N/A 0%, and 20% for
--    every other hotel / villa / concierge. (Before: the last % used.)
--
-- The rows already passed to Contabilidad are re-synced once at the end, so
-- they get the cost without IVA and the % by these rules.

alter table public.admin_calendar_entries
  add column if not exists therapist_called boolean not null default false,
  add column if not exists therapist2_called boolean not null default false;
alter table public.bookings
  add column if not exists therapist_called boolean not null default false,
  add column if not exists therapist2_called boolean not null default false;

-- Normal hours: the therapist's most used % on the rows typed by hand.
create or replace function public.acc_therapist_normal_pct(_therapist text)
returns numeric
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce((
    select e.therapist_pct from public.accounting_entries e
    where public.acc_norm(e.therapist) = public.acc_norm(_therapist)
      and e.therapist_amount is null and e.therapist_pct is not null
      and e.source_entry_id is null and e.source_booking_id is null
    group by e.therapist_pct
    order by count(*) desc, e.therapist_pct asc
    limit 1), 0)
$$;
revoke all on function public.acc_therapist_normal_pct(text) from public, anon, authenticated;

-- 'on' (called, at the Spa) 40 · 'out' (called, outside) 45 · 'normal' → her usual %.
create or replace function public.acc_call_pct(_therapist text, _pay text)
returns numeric
language sql
stable
security definer
set search_path to 'public'
as $$
  select case _pay when 'on' then 40::numeric when 'out' then 45::numeric
                   else public.acc_therapist_normal_pct(_therapist) end
$$;
revoke all on function public.acc_call_pct(text, text) from public, anon, authenticated;

create or replace function public.acc_hotel_pct(_hotel text)
returns numeric
language sql
stable
security definer
set search_path to 'public'
as $$
  select case
    when nullif(btrim(coalesce(_hotel, '')), '') is null then 0::numeric
    else coalesce(
      (select l.default_pct from public.accounting_lists l
        where l.kind = 'hotel' and public.acc_norm(l.label) = public.acc_norm(_hotel) and l.default_pct is not null
        order by l.sort_order limit 1),
      case public.acc_norm(_hotel)
        when 'recepcion' then 10::numeric
        when 'n/a' then 0::numeric when 'na' then 0::numeric
        else 20::numeric end)
  end
$$;
revoke all on function public.acc_hotel_pct(text) from public, anon, authenticated;

create or replace function public.accounting_sync_source(_entry_id uuid, _booking_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_found boolean;
  v_skip boolean := false;
  v_client text; v_treat text; v_date date; v_cost numeric;
  v_t1 text; v_t2 text; v_call text; v_place text; v_hotel text; v_loc text;
  v_c1 boolean := false; v_c2 boolean := false; v_p1 text; v_p2 text;
  v_extra jsonb := '[]'::jsonb;
  -- The rows wanted: slot, therapist, treatment, amount (without IVA), pay rule.
  a_slot int[] := '{}'; a_name text[] := '{}'; a_treat text[] := '{}'; a_cost numeric[] := '{}'; a_pay text[] := '{}';
  v_item jsonb; v_s int; v_t int; v_tr text; v_am numeric; v_who text; v_pay text; v_t2_own boolean := false;
  v_n int; v_i int; v_each numeric; v_net numeric;
  v_want jsonb; v_patch jsonb; v_key text;
  v_row public.accounting_entries;
begin
  if _entry_id is not null then
    select e.client_name, e.treatment_label, e.entry_date, e.charge_amount,
           e.therapist, e.therapist2, e.call_type, e.call_place, e.commission_to, e.is_all_day,
           coalesce(e.extra_treatments, '[]'::jsonb), e.therapist_called, e.therapist2_called
      into v_client, v_treat, v_date, v_cost, v_t1, v_t2, v_call, v_place, v_hotel, v_skip, v_extra, v_c1, v_c2
      from public.admin_calendar_entries e where e.id = _entry_id;
    v_found := found;
  else
    select b.guest_name, coalesce(nullif(btrim(b.treatment_label), ''), m.treatment), b.booking_date, b.total_price,
           b.therapist, b.therapist2, b.call_type, b.call_place, b.commission_to, b.status = 'cancelled',
           b.therapist_called, b.therapist2_called
      into v_client, v_treat, v_date, v_cost, v_t1, v_t2, v_call, v_place, v_hotel, v_skip, v_c1, v_c2
      from public.bookings b left join public.accounting_service_map m on m.service_id = b.service_id
      where b.id = _booking_id;
    v_found := found;
  end if;
  if not v_found then return; end if;

  v_client := nullif(regexp_replace(btrim(coalesce(v_client, '')), '\s+', ' ', 'g'), '');
  v_treat  := public.acc_list_label('treatment', public.acc_treatment_name(nullif(btrim(coalesce(v_treat, '')), '')));
  v_t1     := public.acc_list_label('therapist', v_t1);
  v_t2     := public.acc_list_label('therapist', v_t2);
  v_hotel  := public.acc_list_label('hotel', v_hotel);
  v_loc    := case v_call
                when 'on' then coalesce(public.acc_list_label('location', 'HWC'), 'HWC')
                when 'out' then public.acc_list_label('location', v_place)
                else null end;
  -- Called outside hours: Out call when the treatment is outside, else On call.
  v_p1 := case when coalesce(v_c1, false) then case when v_call = 'out' then 'out' else 'on' end else 'normal' end;
  v_p2 := case when coalesce(v_c2, false) then case when v_call = 'out' then 'out' else 'on' end else 'normal' end;
  -- Without IVA.
  v_net := case when v_cost is null then null else round(v_cost / 1.13, 2) end;

  if not (coalesce(v_skip, false) or v_client is null or v_t1 is null or v_date is null) then
    if _entry_id is not null then
      -- The 2º terapeuta's own treatments (if any).
      if v_t2 is not null and jsonb_typeof(v_extra) = 'array' then
        select exists (select 1 from jsonb_array_elements(v_extra) x where x ->> 't' = '2') into v_t2_own;
      end if;

      -- 1st treatment of the Terapeuta (shared with the 2º terapeuta when he has none).
      if v_treat is not null and v_net is not null then
        if v_t2 is not null and not v_t2_own then
          v_each := round(v_net / 2, 2);
          a_slot := a_slot || 1; a_name := a_name || v_t1; a_treat := a_treat || v_treat; a_cost := a_cost || v_each; a_pay := a_pay || v_p1;
          a_slot := a_slot || 5; a_name := a_name || v_t2; a_treat := a_treat || v_treat; a_cost := a_cost || (v_net - v_each); a_pay := a_pay || v_p2;
        else
          a_slot := a_slot || 1; a_name := a_name || v_t1; a_treat := a_treat || v_treat; a_cost := a_cost || v_net; a_pay := a_pay || v_p1;
        end if;
      end if;

      -- The other treatments: each with its own amount (without IVA).
      if jsonb_typeof(v_extra) = 'array' then
        for v_item in select x from jsonb_array_elements(v_extra) x loop
          continue when jsonb_typeof(v_item) <> 'object';
          v_t := case v_item ->> 't' when '1' then 1 when '2' then 2 else null end;
          v_s := case when (v_item ->> 'slot') ~ '^[0-9]{1,2}$' then (v_item ->> 'slot')::int else null end;
          v_tr := public.acc_list_label('treatment', public.acc_treatment_name(nullif(btrim(coalesce(v_item ->> 'treatment', '')), '')));
          v_am := case when (v_item ->> 'amount') ~ '^-?[0-9]+(\.[0-9]+)?$' then (v_item ->> 'amount')::numeric else null end;
          v_who := case v_t when 1 then v_t1 when 2 then v_t2 else null end;
          v_pay := case v_t when 1 then v_p1 else v_p2 end;
          continue when v_t is null or v_s is null or v_who is null or v_tr is null or v_am is null or v_am < 0;
          continue when (v_t = 1 and v_s not between 2 and 4) or (v_t = 2 and v_s not between 5 and 8);
          continue when v_s = any(a_slot);
          a_slot := a_slot || v_s; a_name := a_name || v_who; a_treat := a_treat || v_tr; a_cost := a_cost || round(v_am / 1.13, 2); a_pay := a_pay || v_pay;
        end loop;
      end if;
    elsif v_treat is not null and v_net is not null then
      -- Website booking: a couple = 2 rows, the amount split.
      if v_t2 is not null then
        v_each := round(v_net / 2, 2);
        a_slot := array[1, 2]; a_name := array[v_t1, v_t2]; a_treat := array[v_treat, v_treat];
        a_cost := array[v_each, v_net - v_each]; a_pay := array[v_p1, v_p2];
      else
        a_slot := array[1]; a_name := array[v_t1]; a_treat := array[v_treat]; a_cost := array[v_net]; a_pay := array[v_p1];
      end if;
    end if;
  end if;

  -- Rows no longer wanted (cleared treatment, entry no longer complete, cancelled…).
  delete from public.accounting_entries
   where ((_entry_id is not null and source_entry_id = _entry_id)
       or (_booking_id is not null and source_booking_id = _booking_id))
     and not (source_slot = any(a_slot));

  v_n := coalesce(array_length(a_slot, 1), 0);
  if v_n = 0 then return; end if;

  insert into public.accounting_years (year) values (extract(year from v_date)::int) on conflict do nothing;

  for v_i in 1..v_n loop
    -- 'pay' is not a column: it says which % rule the therapist had.
    v_want := jsonb_build_object(
      'year', extract(year from v_date)::int, 'month', extract(month from v_date)::int,
      'entry_date', v_date, 'client', v_client, 'treatment', a_treat[v_i], 'location', v_loc,
      'cost', a_cost[v_i], 'therapist', a_name[v_i], 'hotel', v_hotel, 'pay', a_pay[v_i]);

    select * into v_row from public.accounting_entries
     where source_slot = a_slot[v_i]
       and ((_entry_id is not null and source_entry_id = _entry_id)
         or (_booking_id is not null and source_booking_id = _booking_id));

    if not found then
      insert into public.accounting_entries
        (year, month, entry_date, client, treatment, location, cost, therapist, therapist_pct, hotel, hotel_pct,
         source_entry_id, source_booking_id, source_slot, source_snapshot)
      values
        ((v_want->>'year')::int, (v_want->>'month')::int, v_date, v_client, a_treat[v_i], v_loc, a_cost[v_i],
         a_name[v_i], public.acc_call_pct(a_name[v_i], a_pay[v_i]), v_hotel, public.acc_hotel_pct(v_hotel),
         _entry_id, _booking_id, a_slot[v_i], v_want);
    else
      -- Only what changed in the agenda since the last sync; hand edits stay.
      v_patch := '{}'::jsonb;
      for v_key in select jsonb_object_keys(v_want) loop
        if (v_want -> v_key) is distinct from (coalesce(v_row.source_snapshot, '{}'::jsonb) -> v_key) then
          v_patch := v_patch || jsonb_build_object(v_key, v_want -> v_key);
        end if;
      end loop;
      if v_patch <> '{}'::jsonb then
        if v_patch ? 'therapist' or v_patch ? 'pay' then
          v_patch := v_patch || jsonb_build_object('therapist_pct', public.acc_call_pct(a_name[v_i], a_pay[v_i]));
        end if;
        if v_patch ? 'hotel' then v_patch := v_patch || jsonb_build_object('hotel_pct', public.acc_hotel_pct(v_hotel)); end if;
        v_row := jsonb_populate_record(v_row, v_patch - 'pay');
        update public.accounting_entries set
          year = v_row.year, month = v_row.month, entry_date = v_row.entry_date, client = v_row.client,
          treatment = v_row.treatment, location = v_row.location, cost = v_row.cost,
          therapist = v_row.therapist, therapist_pct = v_row.therapist_pct,
          hotel = v_row.hotel, hotel_pct = v_row.hotel_pct, source_snapshot = v_want
        where id = v_row.id;
      end if;
    end if;
  end loop;
end;
$$;
revoke all on function public.accounting_sync_source(uuid, uuid) from public, anon, authenticated;

-- Until now "On / Out call" meant the therapist was called: keep that.
-- (The flag lets the bookings guard trigger accept this one-time change.)
select set_config('holis.card_auth_flow', '1', true);
update public.admin_calendar_entries
   set therapist_called = true, therapist2_called = (therapist2 is not null)
 where call_type in ('on', 'out') and therapist is not null and not therapist_called;
update public.bookings
   set therapist_called = true, therapist2_called = (therapist2 is not null)
 where call_type in ('on', 'out') and therapist is not null and not therapist_called;
select set_config('holis.card_auth_flow', '', true);

-- The rows already in Contabilidad: cost without IVA and % by the new rules.
do $$
declare r record;
begin
  for r in select distinct source_entry_id id from public.accounting_entries where source_entry_id is not null loop
    perform public.accounting_sync_source(r.id, null);
  end loop;
  for r in select distinct source_booking_id id from public.accounting_entries where source_booking_id is not null loop
    perform public.accounting_sync_source(null, r.id);
  end loop;
end $$;
