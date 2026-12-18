-- Local discount: only for Quepos locals (2026-12-18).
--
-- The 35% local discount was given for ANY Costa Rican cédula. It is for
-- locals of Quepos only: a cédula that starts with 6 (Puntarenas, the
-- province Quepos is in — the number cannot say the canton, so 6 is the rule
-- the team chose). Any other cédula is still a valid ID, but pays the normal
-- price (and may use a coupon). Passports / other IDs: unchanged.
--
-- holis_price() (the studio, online + cash) and teacher_price() (teacher
-- panel, off for now) are the only places that decide it; everything else —
-- PayPal orders, cash bookings, passes, private classes — asks them.

create or replace function public.is_quepos_local_cedula(_doc text)
 returns boolean
 language sql
 immutable
 set search_path to 'public'
as $$
  select coalesce(left(public.normalize_cr_cedula(_doc), 1) = '6', false)
$$;

grant execute on function public.is_quepos_local_cedula(text) to anon, authenticated, service_role;

create or replace function public.holis_price(_base numeric, _id_document text, _coupon text, _class_id uuid default null::uuid, _offering_id uuid default null::uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  base numeric := round(coalesce(_base, 0), 2);
  pct numeric := 0;
  wanted text := upper(btrim(coalesce(_coupon, '')));
  c record;
  full_price boolean := false;
  restricted boolean;
  disc numeric := 0;
begin
  if base <= 0 then
    return jsonb_build_object('price', greatest(base, 0), 'base', greatest(base, 0), 'discount', 0,
      'local', false, 'local_pct', 0, 'coupon', null, 'coupon_status', null);
  end if;

  select coalesce(sp.local_discount_pct, 0) into pct from public.studio_pricing sp where sp.id = 1;
  pct := coalesce(pct, 0);

  -- Quepos locals only: a cédula starting with 6.
  if pct > 0 and public.is_quepos_local_cedula(_id_document) then
    disc := round(base * pct / 100, 2);
    return jsonb_build_object('price', greatest(base - disc, 0), 'base', base, 'discount', disc,
      'local', true, 'local_pct', pct, 'coupon', null,
      'coupon_status', case when wanted <> '' then 'ignored_local' end);
  end if;

  if wanted = '' then
    return jsonb_build_object('price', base, 'base', base, 'discount', 0,
      'local', false, 'local_pct', pct, 'coupon', null, 'coupon_status', null);
  end if;

  if _class_id is not null then
    select coalesce(cl.full_price_only, false) into full_price from public.classes cl where cl.id = _class_id;
  end if;
  if coalesce(full_price, false) then
    return jsonb_build_object('price', base, 'base', base, 'discount', 0,
      'local', false, 'local_pct', pct, 'coupon', null, 'coupon_status', 'full_price_only');
  end if;

  select cp.id, cp.code, cp.discount_type, cp.discount_value, cp.is_active, cp.expires_at, cp.max_uses,
         coalesce(cp.current_uses, 0) as current_uses,
         coalesce(cp.restricted_service_ids, '{}') as rs, coalesce(cp.restricted_class_ids, '{}') as rc,
         coalesce(cp.restricted_product_ids, '{}') as rp, coalesce(cp.restricted_package_ids, '{}') as rk,
         coalesce(cp.restricted_offering_ids, '{}') as ro
    into c
  from public.coupons cp
  where upper(btrim(cp.code)) = wanted
  limit 1;

  if not found or not c.is_active
     or (c.expires_at is not null and c.expires_at < now())
     or (c.max_uses is not null and c.current_uses >= c.max_uses) then
    return jsonb_build_object('price', base, 'base', base, 'discount', 0,
      'local', false, 'local_pct', pct, 'coupon', null,
      'coupon_status', case when not found then 'not_found' else 'not_valid' end);
  end if;

  restricted := cardinality(c.rs) > 0 or cardinality(c.rc) > 0 or cardinality(c.rp) > 0
             or cardinality(c.rk) > 0 or cardinality(c.ro) > 0;
  if restricted and not ((_class_id is not null and _class_id = any(c.rc))
                         or (_offering_id is not null and _offering_id = any(c.ro))) then
    return jsonb_build_object('price', base, 'base', base, 'discount', 0,
      'local', false, 'local_pct', pct, 'coupon', null, 'coupon_status', 'not_for_this');
  end if;

  disc := case when c.discount_type = 'percentage'
            then round(base * least(greatest(c.discount_value, 0), 100) / 100, 2)
            else least(base, greatest(c.discount_value, 0)) end;
  return jsonb_build_object('price', greatest(base - disc, 0), 'base', base, 'discount', disc,
    'local', false, 'local_pct', pct, 'coupon', upper(btrim(c.code)), 'coupon_id', c.id,
    'coupon_status', 'applied', 'coupon_type', c.discount_type, 'coupon_value', c.discount_value);
end $function$;

create or replace function public.teacher_price(_teacher_id uuid, _base numeric, _id_document text, _coupon text)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  base numeric := round(coalesce(_base, 0), 2);
  pct numeric := 0;
  wanted text := upper(btrim(coalesce(_coupon, '')));
  c record;
  disc numeric := 0;
begin
  if base <= 0 then
    return jsonb_build_object('price', greatest(base, 0), 'base', greatest(base, 0), 'discount', 0,
      'local', false, 'local_pct', 0, 'coupon', null, 'coupon_status', null);
  end if;

  select coalesce(t.local_discount_pct, 0) into pct
  from public.teachers t where t.id = _teacher_id and t.active;
  pct := coalesce(pct, 0);

  -- Quepos locals only: a cédula starting with 6.
  if pct > 0 and public.is_quepos_local_cedula(_id_document) then
    disc := round(base * pct / 100, 2);
    return jsonb_build_object('price', greatest(base - disc, 0), 'base', base, 'discount', disc,
      'local', true, 'local_pct', pct, 'coupon', null,
      'coupon_status', case when wanted <> '' then 'ignored_local' end);
  end if;

  if wanted <> '' then
    select tc.code, tc.discount_type, tc.discount_value into c
    from public.teacher_coupons tc
    where tc.teacher_id = _teacher_id and tc.is_active and upper(btrim(tc.code)) = wanted
    order by tc.created_at desc
    limit 1;
    if found then
      disc := case when c.discount_type = 'percentage'
                then round(base * least(greatest(c.discount_value, 0), 100) / 100, 2)
                else least(base, greatest(c.discount_value, 0)) end;
      return jsonb_build_object('price', greatest(base - disc, 0), 'base', base, 'discount', disc,
        'local', false, 'local_pct', pct, 'coupon', upper(btrim(c.code)), 'coupon_status', 'applied',
        'coupon_type', c.discount_type, 'coupon_value', c.discount_value);
    end if;
    return jsonb_build_object('price', base, 'base', base, 'discount', 0,
      'local', false, 'local_pct', pct, 'coupon', null, 'coupon_status', 'not_found');
  end if;

  return jsonb_build_object('price', base, 'base', base, 'discount', 0,
    'local', false, 'local_pct', pct, 'coupon', null, 'coupon_status', null);
end $function$;
