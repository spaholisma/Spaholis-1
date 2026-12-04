-- Agenda: up to 4 treatments per therapist in one entry.
--
-- The entry's first treatment stays where it was (treatment_label + Cobrar,
-- for the Terapeuta). The others go in extra_treatments, a list of
--   { "slot": 2..8, "t": 1 | 2, "treatment": "…", "amount": 97 }
--   t = 1 → Terapeuta (slots 2–4: her 2nd, 3rd and 4th treatment)
--   t = 2 → 2º terapeuta (slots 5–8: up to 4 of his own)
-- The slot never changes once given, so a row of Contabilidad stays tied to
-- the same treatment (and keeps what was edited there by hand).
--
-- Contabilidad: one row per treatment, with that treatment's own amount.
-- A 2º terapeuta without treatments of his own shares the first one, the
-- amount split in half (as before: the couple).
--
-- Website bookings work exactly as before. Additive: one new column with an
-- empty list by default; the 21 entries already passing to Contabilidad give
-- the very same rows (their first treatment is still slot 1).

alter table public.admin_calendar_entries
  add column if not exists extra_treatments jsonb not null default '[]'::jsonb;
alter table public.admin_calendar_entries drop constraint if exists admin_calendar_entries_extra_treatments_check;
alter table public.admin_calendar_entries
  add constraint admin_calendar_entries_extra_treatments_check
  check (jsonb_typeof(extra_treatments) = 'array' and jsonb_array_length(extra_treatments) <= 7);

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
  v_extra jsonb := '[]'::jsonb;
  -- The rows wanted: slot, therapist, treatment, amount.
  a_slot int[] := '{}'; a_name text[] := '{}'; a_treat text[] := '{}'; a_cost numeric[] := '{}';
  v_item jsonb; v_s int; v_t int; v_tr text; v_am numeric; v_who text; v_t2_own boolean := false;
  v_n int; v_i int; v_each numeric;
  v_want jsonb; v_patch jsonb; v_key text;
  v_row public.accounting_entries;
begin
  if _entry_id is not null then
    select e.client_name, e.treatment_label, e.entry_date, e.charge_amount,
           e.therapist, e.therapist2, e.call_type, e.call_place, e.commission_to, e.is_all_day,
           coalesce(e.extra_treatments, '[]'::jsonb)
      into v_client, v_treat, v_date, v_cost, v_t1, v_t2, v_call, v_place, v_hotel, v_skip, v_extra
      from public.admin_calendar_entries e where e.id = _entry_id;
    v_found := found;
  else
    select b.guest_name, coalesce(nullif(btrim(b.treatment_label), ''), m.treatment), b.booking_date, b.total_price,
           b.therapist, b.therapist2, b.call_type, b.call_place, b.commission_to, b.status = 'cancelled'
      into v_client, v_treat, v_date, v_cost, v_t1, v_t2, v_call, v_place, v_hotel, v_skip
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

  if not (coalesce(v_skip, false) or v_client is null or v_t1 is null or v_date is null) then
    if _entry_id is not null then
      -- The 2º terapeuta's own treatments (if any).
      if v_t2 is not null and jsonb_typeof(v_extra) = 'array' then
        select exists (select 1 from jsonb_array_elements(v_extra) x where x ->> 't' = '2') into v_t2_own;
      end if;

      -- 1st treatment of the Terapeuta (shared with the 2º terapeuta when he has none).
      if v_treat is not null and v_cost is not null then
        if v_t2 is not null and not v_t2_own then
          v_each := round(v_cost / 2, 2);
          a_slot := a_slot || 1; a_name := a_name || v_t1; a_treat := a_treat || v_treat; a_cost := a_cost || v_each;
          a_slot := a_slot || 5; a_name := a_name || v_t2; a_treat := a_treat || v_treat; a_cost := a_cost || (v_cost - v_each);
        else
          a_slot := a_slot || 1; a_name := a_name || v_t1; a_treat := a_treat || v_treat; a_cost := a_cost || v_cost;
        end if;
      end if;

      -- The other treatments: each with its own amount.
      if jsonb_typeof(v_extra) = 'array' then
        for v_item in select x from jsonb_array_elements(v_extra) x loop
          continue when jsonb_typeof(v_item) <> 'object';
          v_t := case v_item ->> 't' when '1' then 1 when '2' then 2 else null end;
          v_s := case when (v_item ->> 'slot') ~ '^[0-9]{1,2}$' then (v_item ->> 'slot')::int else null end;
          v_tr := public.acc_list_label('treatment', public.acc_treatment_name(nullif(btrim(coalesce(v_item ->> 'treatment', '')), '')));
          v_am := case when (v_item ->> 'amount') ~ '^-?[0-9]+(\.[0-9]+)?$' then (v_item ->> 'amount')::numeric else null end;
          v_who := case v_t when 1 then v_t1 when 2 then v_t2 else null end;
          continue when v_t is null or v_s is null or v_who is null or v_tr is null or v_am is null or v_am < 0;
          continue when (v_t = 1 and v_s not between 2 and 4) or (v_t = 2 and v_s not between 5 and 8);
          continue when v_s = any(a_slot);
          a_slot := a_slot || v_s; a_name := a_name || v_who; a_treat := a_treat || v_tr; a_cost := a_cost || v_am;
        end loop;
      end if;
    elsif v_treat is not null and v_cost is not null then
      -- Website booking: as before (a couple = 2 rows, the amount split).
      if v_t2 is not null then
        v_each := round(v_cost / 2, 2);
        a_slot := array[1, 2]; a_name := array[v_t1, v_t2]; a_treat := array[v_treat, v_treat]; a_cost := array[v_each, v_cost - v_each];
      else
        a_slot := array[1]; a_name := array[v_t1]; a_treat := array[v_treat]; a_cost := array[v_cost];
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
    v_want := jsonb_build_object(
      'year', extract(year from v_date)::int, 'month', extract(month from v_date)::int,
      'entry_date', v_date, 'client', v_client, 'treatment', a_treat[v_i], 'location', v_loc,
      'cost', a_cost[v_i], 'therapist', a_name[v_i], 'hotel', v_hotel);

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
         a_name[v_i], public.acc_therapist_pct(a_name[v_i]), v_hotel, public.acc_hotel_pct(v_hotel),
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
        if v_patch ? 'therapist' then v_patch := v_patch || jsonb_build_object('therapist_pct', public.acc_therapist_pct(a_name[v_i])); end if;
        if v_patch ? 'hotel' then v_patch := v_patch || jsonb_build_object('hotel_pct', public.acc_hotel_pct(v_hotel)); end if;
        v_row := jsonb_populate_record(v_row, v_patch);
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
