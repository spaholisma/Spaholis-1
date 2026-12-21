-- Agenda → Contabilidad: "Precio Nacional" (−25%), next to "Precio local" (−35%).
--
-- Precio local    = locales de Quepos (cédula que empieza con 6), −35%.
-- Precio Nacional = costarricenses que no son de Quepos, −25%.
-- Same logic for both: the form already applies the discount to every Cobrar,
-- and that price has no IVA in it. So in Contabilidad:
--   Precio local    → Costo = Cobrar (as it is), T/L = Local
--   Precio Nacional → Costo = Cobrar (as it is), T/L = Nacional
--   otherwise       → Costo = Cobrar ÷ 1.13 (unchanged), T/L left empty
-- An entry is never both. Website bookings are never local/nacional (unchanged).

alter table public.admin_calendar_entries
  add column if not exists national_price boolean not null default false;

comment on column public.admin_calendar_entries.national_price is
  'Precio Nacional: Cobrar already has the 25% national discount (no IVA in it); Contabilidad takes it as is and marks T/L = Nacional.';

alter table public.admin_calendar_entries
  drop constraint if exists admin_calendar_entries_one_price_kind;
alter table public.admin_calendar_entries
  add constraint admin_calendar_entries_one_price_kind check (not (local_price and national_price));

-- "Nacional" joins the T/L list (Tourist, Local, Nacional).
insert into public.accounting_lists (kind, label, sort_order)
select 'tl', 'Nacional', 3
where not exists (select 1 from public.accounting_lists where kind = 'tl' and lower(label) = 'nacional');

create or replace function public.accounting_sync_source(_entry_id uuid, _booking_id uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_found boolean;
  v_skip boolean := false;
  v_client text; v_treat text; v_date date; v_cost numeric;
  v_t1 text; v_t2 text; v_call text; v_place text; v_hotel text; v_loc text;
  v_c1 boolean := false; v_c2 boolean := false; v_p1 text; v_p2 text;
  v_local boolean := false; v_nat boolean := false; v_asis boolean := false; v_tl text;
  v_extra jsonb := '[]'::jsonb;
  a_slot int[] := '{}'; a_name text[] := '{}'; a_treat text[] := '{}'; a_cost numeric[] := '{}'; a_pay text[] := '{}';
  v_item jsonb; v_s int; v_t int; v_tr text; v_am numeric; v_who text; v_pay text; v_t2_own boolean := false;
  v_n int; v_i int; v_each numeric; v_net numeric;
  v_want jsonb; v_patch jsonb; v_key text;
  v_row public.accounting_entries;
begin
  if _entry_id is not null then
    select e.client_name, e.treatment_label, e.entry_date, e.charge_amount,
           e.therapist, e.therapist2, e.call_type, e.call_place, e.commission_to, e.is_all_day,
           coalesce(e.extra_treatments, '[]'::jsonb), e.therapist_called, e.therapist2_called,
           coalesce(e.local_price, false), coalesce(e.national_price, false)
      into v_client, v_treat, v_date, v_cost, v_t1, v_t2, v_call, v_place, v_hotel, v_skip, v_extra, v_c1, v_c2,
           v_local, v_nat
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
    v_local := false;
    v_nat := false;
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
  v_p1 := case when coalesce(v_c1, false) then case when v_call = 'out' then 'out' else 'on' end else 'normal' end;
  v_p2 := case when coalesce(v_c2, false) then case when v_call = 'out' then 'out' else 'on' end else 'normal' end;
  -- Precio local (−35%) / Precio Nacional (−25%): Cobrar already has the
  -- discount and no IVA → as it is.
  v_local := coalesce(v_local, false);
  v_nat := coalesce(v_nat, false) and not v_local;
  v_asis := v_local or v_nat;
  v_tl := case when v_local then coalesce(public.acc_list_label('tl', 'Local'), 'Local')
               when v_nat then coalesce(public.acc_list_label('tl', 'Nacional'), 'Nacional')
               else null end;
  v_net := case when v_cost is null then null
                when v_asis then round(v_cost, 2)
                else round(v_cost / 1.13, 2) end;

  if not (coalesce(v_skip, false) or v_client is null or v_t1 is null or v_date is null) then
    if _entry_id is not null then
      if v_t2 is not null and jsonb_typeof(v_extra) = 'array' then
        select exists (select 1 from jsonb_array_elements(v_extra) x where x ->> 't' = '2') into v_t2_own;
      end if;
      if v_treat is not null and v_net is not null then
        if v_t2 is not null and not v_t2_own then
          v_each := round(v_net / 2, 2);
          a_slot := a_slot || 1; a_name := a_name || v_t1; a_treat := a_treat || v_treat; a_cost := a_cost || v_each; a_pay := a_pay || v_p1;
          a_slot := a_slot || 5; a_name := a_name || v_t2; a_treat := a_treat || v_treat; a_cost := a_cost || (v_net - v_each); a_pay := a_pay || v_p2;
        else
          a_slot := a_slot || 1; a_name := a_name || v_t1; a_treat := a_treat || v_treat; a_cost := a_cost || v_net; a_pay := a_pay || v_p1;
        end if;
      end if;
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
          a_slot := a_slot || v_s; a_name := a_name || v_who; a_treat := a_treat || v_tr;
          a_cost := a_cost || (case when v_asis then round(v_am, 2) else round(v_am / 1.13, 2) end);
          a_pay := a_pay || v_pay;
        end loop;
      end if;
    elsif v_treat is not null and v_net is not null then
      if v_t2 is not null then
        v_each := round(v_net / 2, 2);
        a_slot := array[1, 2]; a_name := array[v_t1, v_t2]; a_treat := array[v_treat, v_treat];
        a_cost := array[v_each, v_net - v_each]; a_pay := array[v_p1, v_p2];
      else
        a_slot := array[1]; a_name := array[v_t1]; a_treat := array[v_treat]; a_cost := array[v_net]; a_pay := array[v_p1];
      end if;
    end if;
  end if;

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
      'cost', a_cost[v_i], 'therapist', a_name[v_i], 'hotel', v_hotel, 'pay', a_pay[v_i]);
    -- T/L only joins the snapshot once an entry is local or nacional, so rows
    -- that never were keep whatever T/L was typed in Contabilidad.
    if v_asis or (_entry_id is not null and exists (
         select 1 from public.accounting_entries x
          where x.source_entry_id = _entry_id and x.source_slot = a_slot[v_i]
            and x.source_snapshot ? 'tl')) then
      v_want := v_want || jsonb_build_object('tl', v_tl);
    end if;

    select * into v_row from public.accounting_entries
     where source_slot = a_slot[v_i]
       and ((_entry_id is not null and source_entry_id = _entry_id)
         or (_booking_id is not null and source_booking_id = _booking_id));

    if not found then
      insert into public.accounting_entries
        (year, month, entry_date, client, tl, treatment, location, cost, therapist, therapist_pct, hotel, hotel_pct,
         source_entry_id, source_booking_id, source_slot, source_snapshot)
      values
        ((v_want->>'year')::int, (v_want->>'month')::int, v_date, v_client, v_tl, a_treat[v_i], v_loc, a_cost[v_i],
         a_name[v_i], public.acc_call_pct(a_name[v_i], a_pay[v_i]), v_hotel, public.acc_hotel_pct(v_hotel),
         _entry_id, _booking_id, a_slot[v_i], v_want);
    else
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
          tl = v_row.tl, treatment = v_row.treatment, location = v_row.location, cost = v_row.cost,
          therapist = v_row.therapist, therapist_pct = v_row.therapist_pct,
          hotel = v_row.hotel, hotel_pct = v_row.hotel_pct, source_snapshot = v_want
        where id = v_row.id;
      end if;
    end if;
  end loop;
end;
$function$;
