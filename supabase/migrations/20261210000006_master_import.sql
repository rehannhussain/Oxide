-- Excel import for items (with optional thresholds), suppliers and customers.
-- All-or-nothing: every row is validated first; if any row has an error,
-- nothing is written and the errors are returned. Existing codes are updated.
-- SECURITY INVOKER, so RLS and permissions apply exactly as in the UI.

create or replace function public._num(p jsonb, k text, def numeric default 0)
returns numeric language plpgsql immutable as $$
declare v text := nullif(trim(p ->> k), '');
begin
  if v is null then return def; end if;
  return replace(v, ',', '')::numeric;
exception when others then
  raise exception 'not a number' using errcode = '22P02';
end $$;

create or replace function public.import_items(p_rows jsonb, p_thresholds jsonb default '[]', p_dry_run boolean default false)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_shop uuid := public.current_shop_id();
  r jsonb;
  i int := 0;
  v_errors jsonb := '[]';
  v_err text;
  v_cat uuid; v_sub uuid; v_uom uuid; v_item uuid; v_godown uuid;
  v_inserted int := 0; v_updated int := 0; v_thresholds int := 0;
  v_codes text[] := '{}';
  v_valid jsonb := '[]';
begin
  if v_shop is null then raise exception 'No shop selected' using errcode = '42501'; end if;
  if not (public.has_perm('items', 'create') and public.has_perm('items', 'edit')) then
    raise exception 'Importing items needs Create and Edit rights on Items' using errcode = '42501';
  end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    v_err := null; v_cat := null; v_sub := null; v_uom := null;
    begin
      if coalesce(trim(r ->> 'code'), '') = '' then v_err := 'Code is required';
      elsif coalesce(trim(r ->> 'name'), '') = '' then v_err := 'Name is required';
      elsif lower(trim(r ->> 'code')) = any (v_codes) then v_err := 'Code appears twice in the file';
      end if;

      if v_err is null then
        select id into v_uom from uoms where shop_id = v_shop and lower(code) = lower(trim(r ->> 'uom'));
        if v_uom is null then v_err := format('Unit "%s" not found. Add it under Units of Measure first', r ->> 'uom'); end if;
      end if;
      if v_err is null and coalesce(trim(r ->> 'category'), '') <> '' then
        select id into v_cat from categories where shop_id = v_shop and parent_id is null and lower(name) = lower(trim(r ->> 'category'));
        if v_cat is null then v_err := format('Category "%s" not found', r ->> 'category'); end if;
      end if;
      if v_err is null and coalesce(trim(r ->> 'sub_category'), '') <> '' then
        select id into v_sub from categories where shop_id = v_shop and parent_id = v_cat and lower(name) = lower(trim(r ->> 'sub_category'));
        if v_sub is null then v_err := format('Sub-category "%s" not found under "%s"', r ->> 'sub_category', r ->> 'category'); end if;
      end if;
      if v_err is null then
        if _num(r, 'purchase_price') < 0 or _num(r, 'sale_price') < 0 then v_err := 'Prices cannot be negative';
        elsif _num(r, 'tax_pct') not between 0 and 100 then v_err := 'Tax % must be between 0 and 100';
        end if;
      end if;
      if v_err is null and coalesce(trim(r ->> 'barcode'), '') <> '' and exists (
          select 1 from items where shop_id = v_shop and barcode = trim(r ->> 'barcode') and lower(code) <> lower(trim(r ->> 'code'))) then
        v_err := format('Barcode %s already belongs to another item', r ->> 'barcode');
      end if;
    exception when invalid_text_representation then
      v_err := 'Price or tax is not a number';
    end;

    if v_err is not null then
      v_errors := v_errors || jsonb_build_object('row', coalesce((r ->> '_row')::int, i + 1), 'message', v_err);
    else
      v_codes := v_codes || lower(trim(r ->> 'code'));
      v_valid := v_valid || (r || jsonb_build_object('_cat', v_cat, '_sub', v_sub, '_uom', v_uom));
    end if;
  end loop;

  -- Thresholds sheet: item_code, godown_code, min_level, max_level, reorder_qty
  i := 0;
  for r in select * from jsonb_array_elements(coalesce(p_thresholds, '[]')) loop
    i := i + 1;
    v_err := null;
    begin
      if not (lower(trim(r ->> 'item_code')) = any (v_codes))
         and not exists (select 1 from items where shop_id = v_shop and lower(code) = lower(trim(r ->> 'item_code'))) then
        v_err := format('Item %s is not in the file or the shop', r ->> 'item_code');
      elsif not exists (select 1 from godowns where shop_id = v_shop and lower(code) = lower(trim(r ->> 'godown_code'))) then
        v_err := format('Godown %s not found', r ->> 'godown_code');
      elsif _num(r, 'max_level') > 0 and _num(r, 'max_level') < _num(r, 'min_level') then
        v_err := 'Max level is below min level';
      elsif _num(r, 'min_level') < 0 or _num(r, 'reorder_qty') < 0 then
        v_err := 'Levels cannot be negative';
      end if;
    exception when invalid_text_representation then
      v_err := 'Levels must be numbers';
    end;
    if v_err is not null then
      v_errors := v_errors || jsonb_build_object('sheet', 'Thresholds', 'row', coalesce((r ->> '_row')::int, i + 1), 'message', v_err);
    end if;
  end loop;

  if jsonb_array_length(v_errors) > 0 or p_dry_run then
    return jsonb_build_object('ok', jsonb_array_length(v_errors) = 0, 'errors', v_errors,
                              'rows', jsonb_array_length(v_valid), 'thresholds', jsonb_array_length(coalesce(p_thresholds, '[]')));
  end if;

  for r in select * from jsonb_array_elements(v_valid) loop
    select id into v_item from items where shop_id = v_shop and lower(code) = lower(trim(r ->> 'code'));
    if v_item is null then
      insert into items (shop_id, code, name, category_id, sub_category_id, brand, uom_id, purchase_price, sale_price, tax_pct, barcode, is_active)
      values (v_shop, trim(r ->> 'code'), trim(r ->> 'name'), (r ->> '_cat')::uuid, (r ->> '_sub')::uuid, nullif(trim(r ->> 'brand'), ''),
              (r ->> '_uom')::uuid, _num(r, 'purchase_price'), _num(r, 'sale_price'), _num(r, 'tax_pct'), nullif(trim(r ->> 'barcode'), ''),
              coalesce(lower(r ->> 'active') not in ('no', 'n', 'false', '0'), true));
      v_inserted := v_inserted + 1;
    else
      update items set name = trim(r ->> 'name'), category_id = (r ->> '_cat')::uuid, sub_category_id = (r ->> '_sub')::uuid,
             brand = nullif(trim(r ->> 'brand'), ''), uom_id = (r ->> '_uom')::uuid, purchase_price = _num(r, 'purchase_price'),
             sale_price = _num(r, 'sale_price'), tax_pct = _num(r, 'tax_pct'), barcode = nullif(trim(r ->> 'barcode'), ''),
             is_active = coalesce(lower(r ->> 'active') not in ('no', 'n', 'false', '0'), true)
       where id = v_item;
      v_updated := v_updated + 1;
    end if;
  end loop;

  for r in select * from jsonb_array_elements(coalesce(p_thresholds, '[]')) loop
    select id into v_item from items where shop_id = v_shop and lower(code) = lower(trim(r ->> 'item_code'));
    select id into v_godown from godowns where shop_id = v_shop and lower(code) = lower(trim(r ->> 'godown_code'));
    insert into item_thresholds (shop_id, item_id, godown_id, min_level, max_level, reorder_qty)
    values (v_shop, v_item, v_godown, _num(r, 'min_level'), _num(r, 'max_level'), _num(r, 'reorder_qty'))
    on conflict (item_id, godown_id) do update
      set min_level = excluded.min_level, max_level = excluded.max_level, reorder_qty = excluded.reorder_qty;
    v_thresholds := v_thresholds + 1;
  end loop;

  return jsonb_build_object('ok', true, 'errors', '[]'::jsonb, 'inserted', v_inserted, 'updated', v_updated, 'thresholds', v_thresholds);
end;
$$;

-- Suppliers and customers share one importer.
create or replace function public.import_parties(p_kind text, p_rows jsonb, p_dry_run boolean default false)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_shop uuid := public.current_shop_id();
  v_table text;
  r jsonb;
  i int := 0;
  v_err text;
  v_errors jsonb := '[]';
  v_codes text[] := '{}';
  v_exists boolean;
  v_inserted int := 0;
  v_updated int := 0;
  v_side text;
  v_type text;
begin
  if p_kind not in ('suppliers', 'customers') then raise exception 'Unknown import type' using errcode = '22023'; end if;
  if v_shop is null then raise exception 'No shop selected' using errcode = '42501'; end if;
  if not (public.has_perm(p_kind, 'create') and public.has_perm(p_kind, 'edit')) then
    raise exception 'Importing % needs Create and Edit rights', p_kind using errcode = '42501';
  end if;
  v_table := p_kind;

  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    v_err := null;
    v_side := upper(left(coalesce(nullif(trim(r ->> 'opening_balance_side'), ''), case when p_kind = 'suppliers' then 'Cr' else 'Dr' end), 1)) ||
              lower(substr(coalesce(nullif(trim(r ->> 'opening_balance_side'), ''), case when p_kind = 'suppliers' then 'Cr' else 'Dr' end), 2, 1));
    v_type := lower(replace(replace(coalesce(nullif(trim(r ->> 'customer_type'), ''), 'regular'), '-', '_'), ' ', '_'));
    begin
      if coalesce(trim(r ->> 'code'), '') = '' then v_err := 'Code is required';
      elsif coalesce(trim(r ->> 'name'), '') = '' then v_err := 'Name is required';
      elsif lower(trim(r ->> 'code')) = any (v_codes) then v_err := 'Code appears twice in the file';
      elsif v_side not in ('Dr', 'Cr') then v_err := 'Opening balance side must be Dr or Cr';
      elsif p_kind = 'customers' and v_type not in ('walk_in', 'regular', 'wholesale') then v_err := 'Type must be walk-in, regular or wholesale';
      elsif _num(r, 'opening_balance') < 0 or _num(r, 'credit_limit') < 0 then v_err := 'Amounts cannot be negative';
      elsif _num(r, 'payment_terms_days') not between 0 and 365 then v_err := 'Payment terms must be 0 to 365 days';
      elsif coalesce(r ->> 'email', '') <> '' and (r ->> 'email') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_err := 'Email is not valid';
      end if;
    exception when invalid_text_representation then
      v_err := 'Balance, credit limit or terms is not a number';
    end;
    if v_err is not null then
      v_errors := v_errors || jsonb_build_object('row', coalesce((r ->> '_row')::int, i + 1), 'message', v_err);
    else
      v_codes := v_codes || lower(trim(r ->> 'code'));
    end if;
  end loop;

  if jsonb_array_length(v_errors) > 0 or p_dry_run then
    return jsonb_build_object('ok', jsonb_array_length(v_errors) = 0, 'errors', v_errors, 'rows', jsonb_array_length(p_rows));
  end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    v_side := case when upper(left(coalesce(nullif(trim(r ->> 'opening_balance_side'), ''), case when p_kind = 'suppliers' then 'C' else 'D' end), 1)) = 'D' then 'Dr' else 'Cr' end;
    v_type := lower(replace(replace(coalesce(nullif(trim(r ->> 'customer_type'), ''), 'regular'), '-', '_'), ' ', '_'));
    execute format('select exists (select 1 from public.%I where shop_id = $1 and lower(code) = lower($2))', v_table)
      into v_exists using v_shop, trim(r ->> 'code');
    if p_kind = 'suppliers' then
      insert into suppliers as t (shop_id, code, name, contact_person, phone, email, address, ntn, strn,
                                  opening_balance, opening_balance_side, payment_terms_days, credit_limit)
      values (v_shop, trim(r ->> 'code'), trim(r ->> 'name'), nullif(trim(r ->> 'contact_person'), ''), nullif(trim(r ->> 'phone'), ''),
              nullif(trim(r ->> 'email'), ''), nullif(trim(r ->> 'address'), ''), nullif(trim(r ->> 'ntn'), ''), nullif(trim(r ->> 'strn'), ''),
              _num(r, 'opening_balance'), v_side::balance_side, _num(r, 'payment_terms_days')::int, _num(r, 'credit_limit'))
      on conflict (shop_id, lower(code)) do update set
        name = excluded.name, contact_person = excluded.contact_person, phone = excluded.phone, email = excluded.email,
        address = excluded.address, ntn = excluded.ntn, strn = excluded.strn, opening_balance = excluded.opening_balance,
        opening_balance_side = excluded.opening_balance_side, payment_terms_days = excluded.payment_terms_days,
        credit_limit = excluded.credit_limit;
    else
      insert into customers as t (shop_id, code, name, customer_type, contact_person, phone, email, address, ntn, strn,
                                  opening_balance, opening_balance_side, payment_terms_days, credit_limit)
      values (v_shop, trim(r ->> 'code'), trim(r ->> 'name'), v_type::customer_type, nullif(trim(r ->> 'contact_person'), ''),
              nullif(trim(r ->> 'phone'), ''), nullif(trim(r ->> 'email'), ''), nullif(trim(r ->> 'address'), ''),
              nullif(trim(r ->> 'ntn'), ''), nullif(trim(r ->> 'strn'), ''),
              _num(r, 'opening_balance'), v_side::balance_side, _num(r, 'payment_terms_days')::int, _num(r, 'credit_limit'))
      on conflict (shop_id, lower(code)) do update set
        name = excluded.name, customer_type = excluded.customer_type, contact_person = excluded.contact_person, phone = excluded.phone,
        email = excluded.email, address = excluded.address, ntn = excluded.ntn, strn = excluded.strn,
        opening_balance = excluded.opening_balance, opening_balance_side = excluded.opening_balance_side,
        payment_terms_days = excluded.payment_terms_days, credit_limit = excluded.credit_limit;
    end if;
    if v_exists then v_updated := v_updated + 1; else v_inserted := v_inserted + 1; end if;
  end loop;

  return jsonb_build_object('ok', true, 'errors', '[]'::jsonb, 'inserted', v_inserted, 'updated', v_updated);
end;
$$;

revoke execute on function public._num(jsonb, text, numeric) from anon;
