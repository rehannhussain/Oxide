-- Phase 9: part numbers and alternate codes.
-- items.part_no is the main part or model number; item_alt_codes holds any number of extra codes
-- (OEM, cross-reference, supplier code, old code). Neither is unique: a genuine and an aftermarket
-- part often share one OEM number, so a search by code can return several items.
-- Codes are only for finding items. Stock, prices and reports stay per item.

-- Lower case without spaces, dashes, dots or slashes: "04465 02220" = "04465-02220" = "0446502220".
create or replace function public.norm_code(p text)
returns text language sql immutable parallel safe as $$
  select nullif(lower(regexp_replace(coalesce(p, ''), '[\s\-./_]+', '', 'g')), '')
$$;

alter table public.items add column part_no text check (part_no is null or length(part_no) <= 60);
alter table public.items add column part_no_norm text generated always as (public.norm_code(part_no)) stored;
create index items_part_no_norm on public.items (shop_id, part_no_norm) where part_no_norm is not null;
create index items_part_no_trgm on public.items using gin (part_no extensions.gin_trgm_ops);

create type public.alt_code_kind as enum ('oem', 'cross_ref', 'supplier', 'old');

create table public.item_alt_codes (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop_id() references public.shops(id) on delete cascade,
  item_id uuid not null,
  code text not null check (length(trim(code)) between 1 and 60),
  code_norm text generated always as (public.norm_code(code)) stored,
  kind public.alt_code_kind not null default 'cross_ref',
  note text check (note is null or length(note) <= 200),
  foreign key (item_id, shop_id) references public.items(id, shop_id) on delete cascade
);
-- The same code once per item; different items may share it.
create unique index item_alt_codes_unique on public.item_alt_codes (item_id, lower(code));
create index item_alt_codes_norm on public.item_alt_codes (shop_id, code_norm);
create index item_alt_codes_trgm on public.item_alt_codes using gin (code extensions.gin_trgm_ops);
select public.add_audit_columns('public.item_alt_codes');

-- Alternate codes are part of the item form: like thresholds, Create or Edit on Items covers them.
alter table public.item_alt_codes enable row level security;
create policy item_alt_codes_select on public.item_alt_codes for select to authenticated
  using (public.can_access_shop(shop_id));
create policy item_alt_codes_write on public.item_alt_codes for all to authenticated
  using (public.can_access_shop(shop_id) and (public.has_perm('items', 'edit') or public.has_perm('items', 'create')))
  with check (public.can_access_shop(shop_id) and (public.has_perm('items', 'edit') or public.has_perm('items', 'create')));
grant select, insert, update, delete on public.item_alt_codes to authenticated;

-- Item search for pickers: code, name, barcode, part number or any alternate code.
-- Exact matches (code, barcode, part number, alternate code; spaces and dashes ignored) come first.
-- SECURITY INVOKER: RLS limits it to the caller's shop.
create or replace function public.search_items(p_term text default '', p_limit int default 12, p_active_only boolean default true)
returns table (id uuid, matched_code text, matched_kind text, exact boolean)
language sql stable security invoker set search_path = public, extensions as $$
  with q as (
    select trim(coalesce(p_term, '')) as t, lower(trim(coalesce(p_term, ''))) as l, public.norm_code(p_term) as n,
           public.current_shop_id() as shop, least(greatest(coalesce(p_limit, 12), 1), 50) as lim
  ),
  hits as (
    -- exact code or barcode
    select i.id, null::text as matched_code, null::text as matched_kind, 0 as rnk
      from items i, q where i.shop_id = q.shop and q.l <> '' and (lower(i.code) = q.l or i.barcode = q.t)
    union all
    -- exact part number
    select i.id, i.part_no, 'part_no', 1 from items i, q where i.shop_id = q.shop and q.n is not null and i.part_no_norm = q.n
    union all
    -- exact alternate code
    select a.item_id, a.code, a.kind::text, 1 from item_alt_codes a, q where a.shop_id = q.shop and q.n is not null and a.code_norm = q.n
    union all
    -- partial code, name or part number
    select i.id, case when i.part_no ilike '%' || q.l || '%' then i.part_no end,
           case when i.part_no ilike '%' || q.l || '%' then 'part_no' end, 2
      from items i, q
     where i.shop_id = q.shop and q.l <> ''
       and (i.code ilike '%' || q.l || '%' or i.name ilike '%' || q.l || '%' or i.part_no ilike '%' || q.l || '%'
            or (q.n is not null and length(q.n) >= 3 and i.part_no_norm like '%' || q.n || '%'))
    union all
    -- partial alternate code
    select a.item_id, a.code, a.kind::text, 3 from item_alt_codes a, q
     where a.shop_id = q.shop and q.n is not null and length(q.n) >= 3 and a.code_norm like '%' || q.n || '%'
    union all
    -- empty search: everything, by code
    select i.id, null, null, 4 from items i, q where i.shop_id = q.shop and q.l = ''
  ),
  best as (
    select distinct on (h.id) h.id, h.matched_code, h.matched_kind, h.rnk
      from hits h order by h.id, h.rnk, h.matched_code nulls last
  )
  select b.id, b.matched_code, b.matched_kind, b.rnk <= 1
    from best b join items i on i.id = b.id, q
   where (not p_active_only or i.is_active)
   order by b.rnk, i.code
   limit (select lim from q)
$$;
revoke execute on function public.search_items(text, int, boolean) from public, anon;
grant execute on function public.search_items(text, int, boolean) to authenticated;

-- "OEM: 04465-02220" -> {code: "04465-02220", kind: "oem"}; a plain code is a cross-reference.
create or replace function public._alt_code_parse(p text)
returns jsonb language sql immutable as $$
  select case
    when p ~* '^\s*(oem|cross|cross_ref|crossref|supplier|old)\s*:\s*\S' then jsonb_build_object(
      'code', trim(regexp_replace(p, '^\s*[A-Za-z_]+\s*:\s*', '')),
      'kind', case lower(substring(p from '^\s*([A-Za-z_]+)'))
                when 'oem' then 'oem' when 'supplier' then 'supplier' when 'old' then 'old' else 'cross_ref' end)
    else jsonb_build_object('code', trim(p), 'kind', 'cross_ref') end
$$;

-- Item import learns Part Number and Alternate Codes.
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
  v_alt text;
  v_alts jsonb;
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
      if v_err is null and length(trim(coalesce(r ->> 'part_no', ''))) > 60 then
        v_err := 'Part number is longer than 60 characters';
      end if;
      -- Alternate codes: comma-separated; a code may start with OEM:, CROSS:, SUPPLIER: or OLD: to set its kind.
      v_alts := '[]';
      if v_err is null and coalesce(trim(r ->> 'alt_codes'), '') <> '' then
        for v_alt in select trim(x) from regexp_split_to_table(r ->> 'alt_codes', '[,;\n]') x where trim(x) <> '' loop
          if length(v_alt) > 60 then v_err := format('Alternate code "%s" is longer than 60 characters', left(v_alt, 20)); exit; end if;
          v_alts := v_alts || public._alt_code_parse(v_alt);
        end loop;
        if v_err is null and jsonb_array_length(v_alts) > 30 then v_err := 'At most 30 alternate codes per item'; end if;
      end if;
    exception when invalid_text_representation then
      v_err := 'Price or tax is not a number';
    end;

    if v_err is not null then
      v_errors := v_errors || jsonb_build_object('row', coalesce((r ->> '_row')::int, i + 1), 'message', v_err);
    else
      v_codes := v_codes || lower(trim(r ->> 'code'));
      v_valid := v_valid || (r || jsonb_build_object('_cat', v_cat, '_sub', v_sub, '_uom', v_uom, '_alts', v_alts));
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
      insert into items (shop_id, code, name, category_id, sub_category_id, brand, uom_id, purchase_price, sale_price, tax_pct, barcode, is_active, part_no)
      values (v_shop, trim(r ->> 'code'), trim(r ->> 'name'), (r ->> '_cat')::uuid, (r ->> '_sub')::uuid, nullif(trim(r ->> 'brand'), ''),
              (r ->> '_uom')::uuid, _num(r, 'purchase_price'), _num(r, 'sale_price'), _num(r, 'tax_pct'), nullif(trim(r ->> 'barcode'), ''),
              coalesce(lower(r ->> 'active') not in ('no', 'n', 'false', '0'), true), nullif(trim(r ->> 'part_no'), ''))
      returning id into v_item;
      v_inserted := v_inserted + 1;
    else
      update items set name = trim(r ->> 'name'), category_id = (r ->> '_cat')::uuid, sub_category_id = (r ->> '_sub')::uuid,
             brand = nullif(trim(r ->> 'brand'), ''), uom_id = (r ->> '_uom')::uuid, purchase_price = _num(r, 'purchase_price'),
             sale_price = _num(r, 'sale_price'), tax_pct = _num(r, 'tax_pct'), barcode = nullif(trim(r ->> 'barcode'), ''),
             is_active = coalesce(lower(r ->> 'active') not in ('no', 'n', 'false', '0'), true),
             part_no = case when r ? 'part_no' then nullif(trim(r ->> 'part_no'), '') else part_no end
       where id = v_item;
      v_updated := v_updated + 1;
    end if;
    -- A file with an Alternate Codes column replaces the item's codes; without the column they are left alone.
    if r ? 'alt_codes' then
      delete from item_alt_codes where item_id = v_item;
      insert into item_alt_codes (shop_id, item_id, code, kind)
      select distinct on (lower(e ->> 'code')) v_shop, v_item, e ->> 'code', (e ->> 'kind')::public.alt_code_kind
        from jsonb_array_elements(r -> '_alts') e;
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

-- The assistant finds items by part number or alternate code too (an exact code match is confident).
create or replace function public._ai_match(p_kind text, p_q text)
returns table (id uuid, code text, name text, score real, confident boolean)
language sql stable security invoker set search_path = public, extensions as $$
  with q as (select lower(trim(p_q)) as q, public.norm_code(p_q) as n, public.current_shop_id() as shop),
  words as (select w from q, regexp_split_to_table(q.q, '\s+') w where length(w) >= 2),
  src as (
    select i.id, i.code, i.name,
           coalesce(q.n is not null and (i.part_no_norm = q.n or exists (select 1 from public.item_alt_codes a where a.item_id = i.id and a.code_norm = q.n))
                    or lower(i.barcode) = q.q, false) as hit
      from public.items i, q where p_kind = 'item' and i.is_active and i.shop_id = q.shop
    union all
    select s.id, s.code, s.name, false from public.suppliers s, q where p_kind = 'supplier' and s.is_active and s.shop_id = q.shop
    union all
    select c.id, c.code, c.name, false from public.customers c, q where p_kind = 'customer' and c.is_active and c.shop_id = q.shop
    union all
    select g.id, g.code, g.name, false from public.godowns g, q
     where p_kind = 'godown' and g.is_active and g.shop_id = q.shop and public.can_use_godown(g.id)
  ),
  scored as (
    select s.id, s.code, s.name,
      case when lower(s.code) = q.q or lower(s.name) = q.q or s.hit then 1.0::real
           else least(0.99::real, greatest(similarity(lower(s.name), q.q), word_similarity(q.q, lower(s.name)), similarity(lower(s.code), q.q),
                         case when lower(s.name) like '%' || q.q || '%' then 0.6::real else 0::real end)) end as score,
      -- Confident only when every word the user said is found (loosely) in the name or code, or a code matches exactly.
      lower(s.code) = q.q or s.hit or coalesce((select bool_and(greatest(word_similarity(w.w, lower(s.name)), word_similarity(w.w, lower(s.code))) >= 0.6)
                                       from words w), false) as confident
    from src s, q
    where q.q <> ''
  )
  select id, code, name, score, confident from scored where score >= 0.3 order by confident desc, score desc, code limit 6
$$;
