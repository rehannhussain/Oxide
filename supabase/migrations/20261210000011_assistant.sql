-- Phase 7: voice assistant.
-- The Edge Function `assistant` calls these ai_* functions with the caller's own JWT, so RLS and
-- has_perm() apply exactly as in the browser. Every function checks that the shop has the assistant
-- turned on, and that the caller has the Voice right plus the underlying right of the screen.
-- Nothing here posts, deletes, or changes master data or permissions. Drafts only.

-- ---------------------------------------------------------------- settings
alter table public.settings
  add constraint settings_free_models check (
    (openrouter_model is null or openrouter_model ~ ':free$' or openrouter_model = 'openrouter/free')
    and (openrouter_fallback_model ~ ':free$' or openrouter_fallback_model = 'openrouter/free'));

-- ---------------------------------------------------------------- log
create table public.assistant_log (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop_id() references public.shops(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  lang text,
  transcript text not null,
  reply text,
  tools jsonb not null default '[]'::jsonb,
  result text not null check (result in ('ok', 'need_info', 'refused', 'error', 'busy')),
  latency_ms int,
  model text,
  draft_doc_type text,
  draft_id uuid
);
create index assistant_log_shop on public.assistant_log (shop_id, created_at desc);

alter table public.assistant_log enable row level security;
create policy assistant_log_select on public.assistant_log for select to authenticated
  using (public.can_access_shop(shop_id) and public.has_perm('assistant_log', 'view'));
-- Anyone using the assistant writes their own rows, for their current shop only.
create policy assistant_log_insert on public.assistant_log for insert to authenticated
  with check (user_id = auth.uid() and shop_id = public.current_shop_id());
revoke update, delete on public.assistant_log from anon, authenticated;
revoke all on public.assistant_log from anon;

-- ---------------------------------------------------------------- guards
-- Raises unless the assistant is on for the shop and the caller has Voice + p_action on p_iface.
create or replace function public._ai_require(p_iface text, p_action public.perm_action)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare
  v_shop uuid := public.current_shop_id();
begin
  if v_shop is null then
    raise exception 'Pick a shop first' using errcode = '22023';
  end if;
  if not coalesce((select voice_enabled from public.settings where shop_id = v_shop), false) then
    raise exception 'The voice assistant is turned off for this shop' using errcode = '42501';
  end if;
  if not public.has_perm(p_iface, 'voice') or not public.has_perm(p_iface, p_action) then
    raise exception 'You do not have the right to do this by voice (%)', p_iface using errcode = '42501';
  end if;
  return v_shop;
end $$;

-- True if the caller may use Voice + p_action on p_iface (no exception).
create or replace function public._ai_can(p_iface text, p_action public.perm_action)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select voice_enabled from public.settings where shop_id = public.current_shop_id()), false)
     and public.has_perm(p_iface, 'voice') and public.has_perm(p_iface, p_action)
$$;

-- Who is asking, and what they may do. Used for the system prompt and to offer only allowed tools.
create or replace function public.ai_context()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  p public.profiles := public.my_profile();
  v_shop uuid := public.current_shop_id();
  s public.settings;
  v_tools text[] := '{}';
  v_screens text[];
begin
  if p.id is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  select * into s from public.settings where shop_id = v_shop;
  if public._ai_can('rpt_current_stock', 'view') then v_tools := v_tools || 'get_stock'::text; end if;
  if public._ai_can('rpt_low_stock', 'view') then v_tools := v_tools || 'get_low_stock'::text; end if;
  if public._ai_can('items', 'view') then v_tools := v_tools || 'get_item_price'::text; end if;
  if public._ai_can('customers', 'view') or public._ai_can('suppliers', 'view') then v_tools := v_tools || 'get_party_balance'::text; end if;
  if public._ai_can('rpt_sales_analysis', 'view') then v_tools := v_tools || 'get_sales_summary'::text; end if;
  if public._ai_can('rpt_purchase_analysis', 'view') then v_tools := v_tools || 'get_purchase_summary'::text; end if;
  if exists (select 1 from unnest(array['grn','purchase_return','sales_invoice','sales_return','stock_transfer',
                                         'stock_adjustment','supplier_payment','customer_receipt']) i where public._ai_can(i, 'view'))
    then v_tools := v_tools || 'find_document'::text; end if;
  if public._ai_can('rpt_customer_ledger', 'view') or public._ai_can('rpt_supplier_ledger', 'view') then v_tools := v_tools || 'get_ledger'::text; end if;
  if public._ai_can('grn', 'create') then v_tools := v_tools || 'create_draft_grn'::text; end if;
  if public._ai_can('sales_invoice', 'create') then v_tools := v_tools || 'create_draft_sales_invoice'::text; end if;
  if public._ai_can('stock_transfer', 'create') then v_tools := v_tools || 'create_draft_stock_transfer'::text; end if;
  select coalesce(array_agg(i.code order by i.sort), '{}') into v_screens
    from public.interfaces i where 'voice' = any(i.actions) and public._ai_can(i.code, 'view');
  if cardinality(v_screens) > 0 then v_tools := v_tools || 'open_screen'::text; end if;

  return jsonb_build_object(
    'user_id', p.id, 'username', p.username, 'full_name', p.full_name, 'level', p.level,
    'role', coalesce((select name from public.roles where id = p.role_id),
                     case p.level when 'super_admin' then 'Super Admin' when 'shop_admin' then 'Shop Admin' else 'User' end),
    'shop_id', v_shop,
    'shop_code', (select code from public.shops where id = v_shop),
    'shop_name', (select name from public.shops where id = v_shop),
    'currency', coalesce(s.currency, 'PKR'),
    'today', current_date,
    'voice_enabled', coalesce(s.voice_enabled, false),
    'speak_replies', coalesce(s.voice_speak_replies, true),
    'default_lang', coalesce(s.voice_default_lang, 'en-US'),
    'model', s.openrouter_model,
    'fallback_model', coalesce(s.openrouter_fallback_model, 'openrouter/free'),
    'tools', case when coalesce(s.voice_enabled, false) then to_jsonb(v_tools) else '[]'::jsonb end,
    'screens', case when coalesce(s.voice_enabled, false) then to_jsonb(v_screens) else '[]'::jsonb end);
end $$;

-- ---------------------------------------------------------------- fuzzy matching (pg_trgm)
-- Candidates of the current shop that the caller can see (RLS applies: security invoker).
create or replace function public._ai_match(p_kind text, p_q text)
returns table (id uuid, code text, name text, score real)
language sql stable security invoker set search_path = public, extensions as $$
  with q as (select lower(trim(p_q)) as q, public.current_shop_id() as shop),
  src as (
    select i.id, i.code, i.name from public.items i, q where p_kind = 'item' and i.is_active and i.shop_id = q.shop
    union all
    select s.id, s.code, s.name from public.suppliers s, q where p_kind = 'supplier' and s.is_active and s.shop_id = q.shop
    union all
    select c.id, c.code, c.name from public.customers c, q where p_kind = 'customer' and c.is_active and c.shop_id = q.shop
    union all
    select g.id, g.code, g.name from public.godowns g, q
     where p_kind = 'godown' and g.is_active and g.shop_id = q.shop and public.can_use_godown(g.id)
  ),
  scored as (
    select s.id, s.code, s.name,
      case when lower(s.code) = q.q or lower(s.name) = q.q then 1.0::real
           else least(0.99::real, greatest(similarity(lower(s.name), q.q), word_similarity(q.q, lower(s.name)), similarity(lower(s.code), q.q),
                         case when lower(s.name) like '%' || q.q || '%' then 0.6::real else 0::real end)) end as score
    from src s, q
    where q.q <> ''
  )
  select id, code, name, score from scored where score >= 0.3 order by score desc, code limit 6
$$;

-- {status:'ok', id, code, name} | {status:'ambiguous', kind, query, choices} | {status:'not_found', kind, query}
create or replace function public._ai_resolve(p_kind text, p_q text)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  v jsonb;
  n int;
  s1 real;
  s2 real;
begin
  if p_q is null or trim(p_q) = '' then
    return jsonb_build_object('status', 'missing', 'kind', p_kind);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'code', m.code, 'name', m.name, 'score', round(m.score::numeric, 2))
                            order by m.score desc, m.code), '[]'::jsonb), count(*)
    into v, n from public._ai_match(p_kind, p_q) m;
  if n = 0 then
    return jsonb_build_object('status', 'not_found', 'kind', p_kind, 'query', p_q);
  end if;
  s1 := (v -> 0 ->> 'score')::real;
  s2 := coalesce((v -> 1 ->> 'score')::real, 0);
  if n = 1 or (s1 >= 1 and s2 < 1) or (s1 >= 0.5 and s1 - s2 >= 0.2) then
    return jsonb_build_object('status', 'ok', 'id', v -> 0 -> 'id', 'code', v -> 0 -> 'code', 'name', v -> 0 -> 'name');
  end if;
  return jsonb_build_object('status', 'ambiguous', 'kind', p_kind, 'query', p_q,
    'choices', (select jsonb_agg(e - 'id' - 'score') from jsonb_array_elements(v) e where (e ->> 'score')::real >= s1 - 0.2));
end $$;

-- A missing godown is fine when the caller can use only one.
create or replace function public._ai_godown(p_q text)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  v jsonb;
begin
  if p_q is not null and trim(p_q) <> '' then
    return public._ai_resolve('godown', p_q);
  end if;
  select jsonb_agg(jsonb_build_object('id', g.id, 'code', g.code, 'name', g.name) order by g.code) into v
  from public.godowns g
  where g.shop_id = public.current_shop_id() and g.is_active and public.can_use_godown(g.id);
  if jsonb_array_length(coalesce(v, '[]')) = 1 then
    return jsonb_build_object('status', 'ok') || (v -> 0);
  end if;
  return jsonb_build_object('status', 'missing', 'kind', 'godown',
    'choices', (select jsonb_agg(e - 'id') from jsonb_array_elements(coalesce(v, '[]')) e));
end $$;

-- ---------------------------------------------------------------- read tools
create or replace function public.ai_get_stock(p_item text, p_godown text default null)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  it jsonb;
  gd jsonb;
  v_g uuid;
  r jsonb;
begin
  perform public._ai_require('rpt_current_stock', 'view');
  it := public._ai_resolve('item', p_item);
  if it ->> 'status' <> 'ok' then return it; end if;
  if p_godown is not null and trim(p_godown) <> '' then
    gd := public._ai_resolve('godown', p_godown);
    if gd ->> 'status' <> 'ok' then return gd; end if;
    v_g := (gd ->> 'id')::uuid;
  end if;
  select jsonb_build_object(
      'status', 'ok',
      'item', jsonb_build_object('code', it ->> 'code', 'name', it ->> 'name',
                                 'uom', (select u.code from public.items i left join public.uoms u on u.id = i.uom_id where i.id = (it ->> 'id')::uuid)),
      'total_qty', coalesce(sum(v.qty), 0),
      'locations', coalesce(jsonb_agg(jsonb_build_object('godown', v.godown_code, 'rack', v.sub_location_code, 'qty', v.qty)
                                      order by v.godown_code, v.sub_location_code) filter (where v.qty <> 0), '[]'::jsonb))
    into r
  from public.v_current_stock v
  where v.item_id = (it ->> 'id')::uuid and (v_g is null or v.godown_id = v_g);
  return r;
end $$;

create or replace function public.ai_get_low_stock(p_godown text default null)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  gd jsonb;
  v_g uuid;
begin
  perform public._ai_require('rpt_low_stock', 'view');
  if p_godown is not null and trim(p_godown) <> '' then
    gd := public._ai_resolve('godown', p_godown);
    if gd ->> 'status' <> 'ok' then return gd; end if;
    v_g := (gd ->> 'id')::uuid;
  end if;
  return (
    select jsonb_build_object('status', 'ok', 'count', count(*),
      'items', coalesce(jsonb_agg(jsonb_build_object('code', l.item_code, 'name', l.item_name, 'godown', l.godown_code,
                 'qty', l.qty, 'min_level', l.min_level, 'state', l.status, 'suggested_order', l.suggested_qty,
                 'last_supplier', l.last_supplier)) filter (where l.rn <= 15), '[]'::jsonb))
    from (select x.*, row_number() over () as rn from public.rpt_low_stock(v_g) x where x.status in ('out', 'low')) l);
end $$;

create or replace function public.ai_get_item_price(p_item text)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  it jsonb;
  i public.items;
  r jsonb;
begin
  perform public._ai_require('items', 'view');
  it := public._ai_resolve('item', p_item);
  if it ->> 'status' <> 'ok' then return it; end if;
  select * into i from public.items where id = (it ->> 'id')::uuid;
  r := jsonb_build_object('status', 'ok', 'item', jsonb_build_object('code', i.code, 'name', i.name),
         'sale_price', i.sale_price, 'list_purchase_price', i.purchase_price, 'tax_pct', i.tax_pct);
  if public.has_perm('grn', 'view') then
    r := r || jsonb_build_object('last_purchase', (
      select jsonb_build_object('supplier', s.name, 'price', l.unit_price, 'date', h.doc_date, 'grn', h.doc_no)
      from public.grn_lines l join public.grn_header h on h.id = l.grn_id join public.suppliers s on s.id = h.supplier_id
      where l.item_id = i.id and h.status = 'posted' order by h.doc_date desc, h.posted_at desc limit 1));
  end if;
  if public.has_perm('rpt_gross_profit', 'view') then
    r := r || jsonb_build_object('average_cost', (select avg_cost from public.item_costs where item_id = i.id));
  end if;
  return r;
end $$;

-- p_type: 'customer', 'supplier' or null (search both).
create or replace function public.ai_get_party_balance(p_party text, p_type text default null)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  c jsonb;
  s jsonb;
  v_type text;
  v_id uuid;
  v_bal numeric;
  r jsonb;
begin
  if p_type is not null and p_type not in ('customer', 'supplier') then
    raise exception 'Party type must be customer or supplier' using errcode = '22023';
  end if;
  if p_type = 'customer' or (p_type is null and public._ai_can('customers', 'view')) then
    perform public._ai_require('customers', 'view');
    c := public._ai_resolve('customer', p_party);
  end if;
  if p_type = 'supplier' or (p_type is null and public._ai_can('suppliers', 'view')) then
    perform public._ai_require('suppliers', 'view');
    s := public._ai_resolve('supplier', p_party);
  end if;
  if c is null and s is null then
    perform public._ai_require('customers', 'view');
  end if;
  if c ->> 'status' = 'ok' and s ->> 'status' = 'ok' then
    return jsonb_build_object('status', 'ambiguous', 'kind', 'party', 'query', p_party,
      'choices', jsonb_build_array(jsonb_build_object('type', 'customer', 'code', c ->> 'code', 'name', c ->> 'name'),
                                   jsonb_build_object('type', 'supplier', 'code', s ->> 'code', 'name', s ->> 'name')));
  elsif c ->> 'status' = 'ok' then v_type := 'customer'; v_id := (c ->> 'id')::uuid; r := c;
  elsif s ->> 'status' = 'ok' then v_type := 'supplier'; v_id := (s ->> 'id')::uuid; r := s;
  elsif c ->> 'status' = 'ambiguous' then return c;
  elsif s ->> 'status' = 'ambiguous' then return s;
  else return coalesce(c, s);
  end if;
  v_bal := public.get_party_balance(v_type, v_id);
  r := jsonb_build_object('status', 'ok', 'type', v_type, 'code', r ->> 'code', 'name', r ->> 'name',
         'balance', abs(v_bal),
         'meaning', case when v_bal = 0 then 'settled'
                         when v_type = 'customer' and v_bal > 0 then 'customer owes us'
                         when v_type = 'customer' then 'we owe the customer (advance)'
                         when v_bal < 0 then 'we owe the supplier'
                         else 'supplier owes us (advance)' end);
  if v_type = 'customer' then
    r := r || (select jsonb_build_object('credit_limit', cs.credit_limit, 'available_credit', cs.available)
               from public.customer_credit_status(v_id, 0) cs);
  end if;
  return r;
end $$;

create or replace function public.ai_get_sales_summary(p_from date, p_to date)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  r jsonb;
begin
  perform public._ai_require('rpt_sales_analysis', 'view');
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'Give a valid date range' using errcode = '22023';
  end if;
  select jsonb_build_object('status', 'ok', 'from', p_from, 'to', p_to,
           'invoices', coalesce(sum(docs), 0), 'sales', coalesce(sum(sales), 0), 'returns', coalesce(sum(returns), 0),
           'net_sales', coalesce(sum(net), 0),
           'profit', case when public.has_perm('rpt_gross_profit', 'view') then coalesce(sum(profit), 0) end)
    into r
  from public.rpt_sales_analysis(p_from, p_to, 'day');
  r := r || jsonb_build_object('top_items', (
    select coalesce(jsonb_agg(jsonb_build_object('code', key_code, 'name', key_name, 'qty', qty, 'net', net)), '[]'::jsonb)
    from (select * from public.rpt_sales_analysis(p_from, p_to, 'item') order by net desc limit 5) t));
  return r;
end $$;

create or replace function public.ai_get_purchase_summary(p_from date, p_to date)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  r jsonb;
begin
  perform public._ai_require('rpt_purchase_analysis', 'view');
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'Give a valid date range' using errcode = '22023';
  end if;
  select jsonb_build_object('status', 'ok', 'from', p_from, 'to', p_to,
           'purchases', coalesce(sum(purchases), 0), 'returns', coalesce(sum(returns), 0), 'net_purchases', coalesce(sum(net), 0),
           'top_suppliers', coalesce(jsonb_agg(jsonb_build_object('code', key_code, 'name', key_name, 'grns', docs, 'net', net)
                                               order by net desc) filter (where rn <= 5), '[]'::jsonb))
    into r
  from (select a.*, row_number() over (order by a.net desc) as rn from public.rpt_purchase_analysis(p_from, p_to, 'supplier') a) x;
  return r;
end $$;

-- Search document numbers (and party names) across the document types the caller may see by voice.
create or replace function public.ai_find_document(p_query text, p_type text default null)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  q text := '%' || lower(trim(coalesce(p_query, ''))) || '%';
  t text := upper(nullif(trim(p_type), ''));
  r jsonb;
begin
  if trim(coalesce(p_query, '')) = '' then
    return jsonb_build_object('status', 'missing', 'kind', 'document number');
  end if;
  if t is not null and t not in ('GRN', 'PR', 'SI', 'SR', 'ST', 'SA', 'SP', 'CR') then
    raise exception 'Unknown document type %', p_type using errcode = '22023';
  end if;
  if not exists (select 1 from (values ('GRN','grn'),('PR','purchase_return'),('SI','sales_invoice'),('SR','sales_return'),
                   ('ST','stock_transfer'),('SA','stock_adjustment'),('SP','supplier_payment'),('CR','customer_receipt')) v(c, i)
                 where (t is null or v.c = t) and public._ai_can(v.i, 'view')) then
    -- Raises with the reason (no shop, assistant off, or no right).
    perform public._ai_require(case t when 'PR' then 'purchase_return' when 'SI' then 'sales_invoice' when 'SR' then 'sales_return'
      when 'ST' then 'stock_transfer' when 'SA' then 'stock_adjustment' when 'SP' then 'supplier_payment'
      when 'CR' then 'customer_receipt' else 'grn' end, 'view');
  end if;
  with d as (
    select 'GRN' as type, h.id, h.doc_no, h.doc_date, h.status::text, s.name as party, h.net_amount as amount
      from public.grn_header h join public.suppliers s on s.id = h.supplier_id
     where (t is null or t = 'GRN') and public._ai_can('grn', 'view') and (lower(h.doc_no) like q or lower(s.name) like q)
    union all
    select 'PR', h.id, h.doc_no, h.doc_date, h.status::text, s.name, h.net_amount
      from public.purchase_return_header h join public.suppliers s on s.id = h.supplier_id
     where (t is null or t = 'PR') and public._ai_can('purchase_return', 'view') and (lower(h.doc_no) like q or lower(s.name) like q)
    union all
    select 'SI', h.id, h.doc_no, h.doc_date, h.status::text, c.name, h.net_amount
      from public.sales_invoice_header h join public.customers c on c.id = h.customer_id
     where (t is null or t = 'SI') and public._ai_can('sales_invoice', 'view') and (lower(h.doc_no) like q or lower(c.name) like q)
    union all
    select 'SR', h.id, h.doc_no, h.doc_date, h.status::text, c.name, h.net_amount
      from public.sales_return_header h join public.customers c on c.id = h.customer_id
     where (t is null or t = 'SR') and public._ai_can('sales_return', 'view') and (lower(h.doc_no) like q or lower(c.name) like q)
    union all
    select 'ST', h.id, h.doc_no, h.doc_date, h.status::text, null, h.total_value
      from public.stock_transfer_header h
     where (t is null or t = 'ST') and public._ai_can('stock_transfer', 'view') and lower(h.doc_no) like q
    union all
    select 'SA', h.id, h.doc_no, h.doc_date, h.status::text, null, h.total_value
      from public.stock_adjustment_header h
     where (t is null or t = 'SA') and public._ai_can('stock_adjustment', 'view') and lower(h.doc_no) like q
    union all
    select 'SP', h.id, h.doc_no, h.doc_date, h.status::text, s.name, h.amount
      from public.supplier_payments h join public.suppliers s on s.id = h.supplier_id
     where (t is null or t = 'SP') and public._ai_can('supplier_payment', 'view') and (lower(h.doc_no) like q or lower(s.name) like q)
    union all
    select 'CR', h.id, h.doc_no, h.doc_date, h.status::text, c.name, h.amount
      from public.customer_receipts h join public.customers c on c.id = h.customer_id
     where (t is null or t = 'CR') and public._ai_can('customer_receipt', 'view') and (lower(h.doc_no) like q or lower(c.name) like q)
  )
  select jsonb_build_object('status', case when count(*) = 0 then 'not_found' else 'ok' end, 'count', count(*),
           'documents', coalesce(jsonb_agg(to_jsonb(x)) filter (where x.rn <= 10), '[]'::jsonb))
    into r
  from (select d.*, row_number() over (order by d.doc_date desc, d.doc_no desc) as rn from d) x;
  return r;
end $$;

create or replace function public.ai_get_ledger(p_party text, p_type text, p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  m jsonb;
  v_from date := coalesce(p_from, date_trunc('month', current_date)::date);
  v_to date := coalesce(p_to, current_date);
  v_open numeric;
  r jsonb;
begin
  if p_type not in ('customer', 'supplier') then
    raise exception 'Party type must be customer or supplier' using errcode = '22023';
  end if;
  perform public._ai_require(case p_type when 'customer' then 'rpt_customer_ledger' else 'rpt_supplier_ledger' end, 'view');
  m := public._ai_resolve(p_type, p_party);
  if m ->> 'status' <> 'ok' then return m; end if;
  select (public.get_party_balance(p_type, (m ->> 'id')::uuid)
          - coalesce((select sum(debit - credit) from public.party_ledger
                      where party_type = p_type and party_id = (m ->> 'id')::uuid and doc_date >= v_from), 0)) into v_open;
  select jsonb_build_object('status', 'ok', 'party', jsonb_build_object('type', p_type, 'code', m ->> 'code', 'name', m ->> 'name'),
           'from', v_from, 'to', v_to, 'opening_balance_dr', v_open,
           'closing_balance_dr', coalesce((array_agg(l.balance order by l.doc_date desc, l.seq desc nulls last))[1], v_open),
           'entries', count(*) filter (where l.seq is not null),
           'last_entries', coalesce(jsonb_agg(jsonb_build_object('date', l.doc_date, 'doc', l.doc_no, 'type', l.doc_type,
                             'debit', l.debit, 'credit', l.credit, 'balance', l.balance) order by l.doc_date desc, l.seq desc)
                             filter (where l.seq is not null and l.rn <= 10), '[]'::jsonb),
           'note', 'Balances are Dr-positive: for a customer positive means they owe us; for a supplier negative means we owe them.')
    into r
  from (select x.*, row_number() over (order by x.doc_date desc, x.seq desc nulls last) as rn
        from public.party_ledger_report(p_type, (m ->> 'id')::uuid, v_from, v_to) x) l;
  return r;
end $$;

-- ---------------------------------------------------------------- draft helpers
-- Splits p_qty of an item over the racks of a godown that hold it (most stock first).
-- Returns [{sub_location_id, rack, qty}] and the shortfall (> 0 when stock is not enough).
create or replace function public._ai_pick_racks(p_item uuid, p_godown uuid, p_qty numeric)
returns table (sub_location_id uuid, rack text, qty numeric, available numeric)
language plpgsql stable security invoker set search_path = public as $$
declare
  v_left numeric := p_qty;
  v_total numeric := 0;
  b record;
  v_first uuid;
  v_first_code text;
  v_any boolean := false;
begin
  for b in
    select sb.sub_location_id, sl.code, sb.qty from public.stock_balance sb
    left join public.sub_locations sl on sl.id = sb.sub_location_id
    where sb.item_id = p_item and sb.godown_id = p_godown and sb.qty > 0
    order by sb.qty desc, sl.code nulls last
  loop
    v_total := v_total + b.qty;
    if not v_any then v_first := b.sub_location_id; v_first_code := b.code; end if;
    if v_left > 0 then
      sub_location_id := b.sub_location_id; rack := b.code; qty := least(b.qty, v_left); available := null;
      v_left := v_left - qty; v_any := true;
      return next;
    end if;
    v_any := true;
  end loop;
  if v_left > 0 then
    -- Not enough: the rest goes on a line of its own so the user can see and fix it before posting.
    sub_location_id := v_first; rack := v_first_code; qty := v_left; available := v_total;
    return next;
  end if;
end $$;

-- Rack where the item already sits in a godown (most stock), else null.
create or replace function public._ai_home_rack(p_item uuid, p_godown uuid)
returns uuid language sql stable security invoker set search_path = public as $$
  select sb.sub_location_id from public.stock_balance sb
  where sb.item_id = p_item and sb.godown_id = p_godown and sb.sub_location_id is not null
  order by sb.qty desc limit 1
$$;

create or replace function public._ai_rack(p_godown uuid, p_q text)
returns uuid language sql stable security invoker set search_path = public as $$
  select id from public.sub_locations where godown_id = p_godown and is_active
    and (lower(code) = lower(trim(p_q)) or lower(name) = lower(trim(p_q))) limit 1
$$;

create or replace function public._ai_problem(p_line int, p_what text, p_res jsonb)
returns jsonb language sql immutable as $$
  select jsonb_build_object('line', p_line, 'field', p_what) || (p_res - 'id')
$$;

-- Card shown in the chat panel for a saved draft.
create or replace function public._ai_card(p_type text, p_id uuid, p_warnings jsonb)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  r jsonb;
begin
  if p_type = 'GRN' then
    select jsonb_build_object('doc_no', h.doc_no, 'party', s.name, 'godown', g.code, 'total', h.net_amount,
             'lines', (select jsonb_agg(jsonb_build_object('item', i.code, 'name', i.name, 'rack', sl.code, 'qty', l.qty,
                         'price', l.unit_price, 'amount', l.amount) order by l.line_no)
                       from public.grn_lines l join public.items i on i.id = l.item_id
                       left join public.sub_locations sl on sl.id = l.sub_location_id where l.grn_id = h.id))
      into r
    from public.grn_header h join public.suppliers s on s.id = h.supplier_id join public.godowns g on g.id = h.godown_id
    where h.id = p_id;
  elsif p_type = 'SI' then
    select jsonb_build_object('doc_no', h.doc_no, 'party', c.name, 'godown', g.code, 'total', h.net_amount,
             'payment_type', h.payment_type,
             'lines', (select jsonb_agg(jsonb_build_object('item', i.code, 'name', i.name, 'rack', sl.code, 'qty', l.qty,
                         'price', l.unit_price, 'amount', l.amount) order by l.line_no)
                       from public.sales_invoice_lines l join public.items i on i.id = l.item_id
                       left join public.sub_locations sl on sl.id = l.sub_location_id where l.invoice_id = h.id))
      into r
    from public.sales_invoice_header h join public.customers c on c.id = h.customer_id join public.godowns g on g.id = h.godown_id
    where h.id = p_id;
  else
    select jsonb_build_object('doc_no', h.doc_no, 'party', fg.code || ' → ' || tg.code, 'godown', fg.code, 'total', null,
             'lines', (select jsonb_agg(jsonb_build_object('item', i.code, 'name', i.name,
                         'rack', coalesce(fs.code, '-') || ' → ' || coalesce(ts.code, '-'), 'qty', l.qty) order by l.line_no)
                       from public.stock_transfer_lines l join public.items i on i.id = l.item_id
                       left join public.sub_locations fs on fs.id = l.from_sub_location_id
                       left join public.sub_locations ts on ts.id = l.to_sub_location_id where l.transfer_id = h.id))
      into r
    from public.stock_transfer_header h join public.godowns fg on fg.id = h.from_godown_id join public.godowns tg on tg.id = h.to_godown_id
    where h.id = p_id;
  end if;
  return jsonb_build_object('status', 'created', 'doc_type', p_type, 'id', p_id) || r
         || jsonb_build_object('warnings', coalesce(p_warnings, '[]'::jsonb),
                               'note', 'Saved as a draft only. A user with Post rights must open it, check it and post it.');
end $$;

-- ---------------------------------------------------------------- draft tools
-- p: {supplier, godown, doc_date?, supplier_invoice_no?, lines: [{item, qty, price?, rack?}], transcript}
create or replace function public.ai_create_draft_grn(p jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = public as $$
declare
  sup jsonb;
  gd jsonb;
  v_g uuid;
  probs jsonb := '[]';
  lines jsonb := '[]';
  l jsonb;
  n int := 0;
  it jsonb;
  v_item public.items;
  v_qty numeric;
  v_price numeric;
  v_rack uuid;
  v_id uuid;
begin
  perform public._ai_require('grn', 'create');
  sup := public._ai_resolve('supplier', p ->> 'supplier');
  if sup ->> 'status' <> 'ok' then probs := probs || public._ai_problem(0, 'supplier', sup); end if;
  gd := public._ai_godown(p ->> 'godown');
  if gd ->> 'status' <> 'ok' then probs := probs || public._ai_problem(0, 'godown', gd); else v_g := (gd ->> 'id')::uuid; end if;
  if jsonb_array_length(coalesce(p -> 'lines', '[]')) = 0 then
    probs := probs || jsonb_build_object('line', 0, 'field', 'lines', 'status', 'missing');
  end if;
  for l in select * from jsonb_array_elements(coalesce(p -> 'lines', '[]')) loop
    n := n + 1;
    it := public._ai_resolve('item', l ->> 'item');
    v_qty := nullif(l ->> 'qty', '')::numeric;
    if it ->> 'status' <> 'ok' then probs := probs || public._ai_problem(n, 'item', it); continue; end if;
    if v_qty is null or v_qty <= 0 then
      probs := probs || jsonb_build_object('line', n, 'field', 'qty', 'status', 'missing', 'item', it ->> 'code');
      continue;
    end if;
    select * into v_item from public.items where id = (it ->> 'id')::uuid;
    v_price := nullif(l ->> 'price', '')::numeric;
    if v_price is null and sup ->> 'status' = 'ok' then
      select gl.unit_price into v_price from public.grn_lines gl join public.grn_header h on h.id = gl.grn_id
      where gl.item_id = v_item.id and h.supplier_id = (sup ->> 'id')::uuid and h.status = 'posted'
      order by h.doc_date desc, h.posted_at desc limit 1;
    end if;
    v_price := coalesce(v_price, nullif(v_item.purchase_price, 0));
    if v_price is null then
      probs := probs || jsonb_build_object('line', n, 'field', 'price', 'status', 'missing', 'item', v_item.code);
      continue;
    end if;
    if v_g is not null then
      v_rack := case when nullif(trim(l ->> 'rack'), '') is not null then public._ai_rack(v_g, l ->> 'rack')
                     else public._ai_home_rack(v_item.id, v_g) end;
      if nullif(trim(l ->> 'rack'), '') is not null and v_rack is null then
        probs := probs || jsonb_build_object('line', n, 'field', 'rack', 'status', 'not_found', 'query', l ->> 'rack');
        continue;
      end if;
    end if;
    lines := lines || jsonb_build_object('item_id', v_item.id, 'sub_location_id', v_rack, 'qty', v_qty,
                                         'uom_id', v_item.uom_id, 'unit_price', v_price, 'tax_pct', v_item.tax_pct);
  end loop;
  if jsonb_array_length(probs) > 0 then
    return jsonb_build_object('status', 'need_info', 'problems', probs);
  end if;
  v_id := public.save_grn(jsonb_build_object('supplier_id', sup ->> 'id', 'godown_id', v_g,
            'doc_date', coalesce(nullif(p ->> 'doc_date', ''), current_date::text),
            'supplier_invoice_no', p ->> 'supplier_invoice_no',
            'created_by_voice', true, 'voice_transcript', p ->> 'transcript'), lines);
  return public._ai_card('GRN', v_id, '[]');
end $$;

-- p: {customer? (empty = walk-in), godown, payment_type? cash|credit, lines: [{item, qty, price?, discount_pct?}], transcript}
create or replace function public.ai_create_draft_sales_invoice(p jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = public as $$
declare
  cu jsonb;
  v_cust uuid;
  v_walkin boolean := false;
  gd jsonb;
  v_g uuid;
  v_pt text := lower(coalesce(nullif(p ->> 'payment_type', ''), 'cash'));
  probs jsonb := '[]';
  warns jsonb := '[]';
  lines jsonb := '[]';
  l jsonb;
  n int := 0;
  it jsonb;
  v_item public.items;
  v_qty numeric;
  v_price numeric;
  rk record;
  v_id uuid;
  v_total numeric;
  cs record;
begin
  perform public._ai_require('sales_invoice', 'create');
  if v_pt not in ('cash', 'credit') then
    raise exception 'Payment type must be cash or credit' using errcode = '22023';
  end if;
  if nullif(trim(p ->> 'customer'), '') is null or lower(trim(p ->> 'customer')) in ('walk-in', 'walkin', 'walk in', 'cash customer') then
    select id into v_cust from public.customers where shop_id = public.current_shop_id() and lower(code) = 'walkin';
    v_walkin := true;
    if v_pt = 'credit' then
      probs := probs || jsonb_build_object('line', 0, 'field', 'customer', 'status', 'missing',
                                           'reason', 'A credit sale needs a named customer');
    end if;
  else
    cu := public._ai_resolve('customer', p ->> 'customer');
    if cu ->> 'status' <> 'ok' then probs := probs || public._ai_problem(0, 'customer', cu); else v_cust := (cu ->> 'id')::uuid; end if;
  end if;
  gd := public._ai_godown(p ->> 'godown');
  if gd ->> 'status' <> 'ok' then probs := probs || public._ai_problem(0, 'godown', gd); else v_g := (gd ->> 'id')::uuid; end if;
  if jsonb_array_length(coalesce(p -> 'lines', '[]')) = 0 then
    probs := probs || jsonb_build_object('line', 0, 'field', 'lines', 'status', 'missing');
  end if;
  for l in select * from jsonb_array_elements(coalesce(p -> 'lines', '[]')) loop
    n := n + 1;
    it := public._ai_resolve('item', l ->> 'item');
    v_qty := nullif(l ->> 'qty', '')::numeric;
    if it ->> 'status' <> 'ok' then probs := probs || public._ai_problem(n, 'item', it); continue; end if;
    if v_qty is null or v_qty <= 0 then
      probs := probs || jsonb_build_object('line', n, 'field', 'qty', 'status', 'missing', 'item', it ->> 'code');
      continue;
    end if;
    select * into v_item from public.items where id = (it ->> 'id')::uuid;
    v_price := coalesce(nullif(l ->> 'price', '')::numeric, nullif(v_item.sale_price, 0));
    if v_price is null then
      probs := probs || jsonb_build_object('line', n, 'field', 'price', 'status', 'missing', 'item', v_item.code);
      continue;
    end if;
    if v_g is null then continue; end if;
    for rk in select * from public._ai_pick_racks(v_item.id, v_g, v_qty) loop
      if rk.available is not null then
        warns := warns || jsonb_build_object('kind', 'stock', 'item', v_item.code,
          'message', format('Only %s of %s in stock in %s, %s asked', rk.available, v_item.code, gd ->> 'code', v_qty));
      end if;
      lines := lines || jsonb_build_object('item_id', v_item.id, 'sub_location_id', rk.sub_location_id, 'qty', rk.qty,
                         'uom_id', v_item.uom_id, 'unit_price', v_price,
                         'discount_pct', coalesce(nullif(l ->> 'discount_pct', '')::numeric, 0), 'tax_pct', v_item.tax_pct);
    end loop;
  end loop;
  if jsonb_array_length(probs) > 0 then
    return jsonb_build_object('status', 'need_info', 'problems', probs);
  end if;
  v_id := public.save_sales_invoice(jsonb_build_object('customer_id', v_cust, 'godown_id', v_g, 'payment_type', v_pt,
            'amount_received', 0, 'doc_date', coalesce(nullif(p ->> 'doc_date', ''), current_date::text),
            'created_by_voice', true, 'voice_transcript', p ->> 'transcript'), lines);
  if v_pt = 'credit' then
    select net_amount into v_total from public.sales_invoice_header where id = v_id;
    select * into cs from public.customer_credit_status(v_cust, v_total);
    if cs.exceeds then
      warns := warns || jsonb_build_object('kind', 'credit', 'message',
        format('This sale takes the customer over the credit limit of %s (balance before this sale %s)', cs.credit_limit, cs.balance));
    end if;
  end if;
  return public._ai_card('SI', v_id, warns);
end $$;

-- p: {from_godown, to_godown, two_step?, lines: [{item, qty}], transcript}
create or replace function public.ai_create_draft_stock_transfer(p jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = public as $$
declare
  fg jsonb;
  tg jsonb;
  v_f uuid;
  v_t uuid;
  probs jsonb := '[]';
  warns jsonb := '[]';
  lines jsonb := '[]';
  l jsonb;
  n int := 0;
  it jsonb;
  v_item uuid;
  v_code text;
  v_qty numeric;
  rk record;
  v_to_rack uuid;
  v_id uuid;
begin
  perform public._ai_require('stock_transfer', 'create');
  fg := public._ai_resolve('godown', p ->> 'from_godown');
  tg := public._ai_resolve('godown', p ->> 'to_godown');
  if fg ->> 'status' <> 'ok' then probs := probs || public._ai_problem(0, 'from_godown', fg); else v_f := (fg ->> 'id')::uuid; end if;
  if tg ->> 'status' <> 'ok' then probs := probs || public._ai_problem(0, 'to_godown', tg); else v_t := (tg ->> 'id')::uuid; end if;
  if v_f is not null and v_f = v_t then
    probs := probs || jsonb_build_object('line', 0, 'field', 'to_godown', 'status', 'invalid', 'reason', 'From and to godown are the same');
  end if;
  if jsonb_array_length(coalesce(p -> 'lines', '[]')) = 0 then
    probs := probs || jsonb_build_object('line', 0, 'field', 'lines', 'status', 'missing');
  end if;
  for l in select * from jsonb_array_elements(coalesce(p -> 'lines', '[]')) loop
    n := n + 1;
    it := public._ai_resolve('item', l ->> 'item');
    v_qty := nullif(l ->> 'qty', '')::numeric;
    if it ->> 'status' <> 'ok' then probs := probs || public._ai_problem(n, 'item', it); continue; end if;
    if v_qty is null or v_qty <= 0 then
      probs := probs || jsonb_build_object('line', n, 'field', 'qty', 'status', 'missing', 'item', it ->> 'code');
      continue;
    end if;
    v_item := (it ->> 'id')::uuid; v_code := it ->> 'code';
    if v_f is null or v_t is null then continue; end if;
    for rk in select * from public._ai_pick_racks(v_item, v_f, v_qty) loop
      if rk.available is not null then
        warns := warns || jsonb_build_object('kind', 'stock', 'item', v_code,
          'message', format('Only %s of %s in stock in %s, %s asked', rk.available, v_code, fg ->> 'code', v_qty));
      end if;
      v_to_rack := coalesce(
        (select s2.id from public.sub_locations s1 join public.sub_locations s2 on lower(s2.code) = lower(s1.code)
          where s1.id = rk.sub_location_id and s2.godown_id = v_t and s2.is_active limit 1),
        public._ai_home_rack(v_item, v_t));
      lines := lines || jsonb_build_object('item_id', v_item, 'from_sub_location_id', rk.sub_location_id,
                                           'to_sub_location_id', v_to_rack, 'qty', rk.qty);
    end loop;
  end loop;
  if jsonb_array_length(probs) > 0 then
    return jsonb_build_object('status', 'need_info', 'problems', probs);
  end if;
  v_id := public.save_stock_transfer(jsonb_build_object('from_godown_id', v_f, 'to_godown_id', v_t,
            'two_step', coalesce((p ->> 'two_step')::boolean, false),
            'doc_date', coalesce(nullif(p ->> 'doc_date', ''), current_date::text),
            'created_by_voice', true, 'voice_transcript', p ->> 'transcript'), lines);
  return public._ai_card('ST', v_id, warns);
end $$;

-- ---------------------------------------------------------------- navigation
-- The assistant may open a screen only if the caller has View + Voice on it.
create or replace function public.ai_check_screen(p_screen text)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
begin
  if not exists (select 1 from public.interfaces where code = p_screen and 'voice' = any(actions)) then
    return jsonb_build_object('status', 'not_found', 'kind', 'screen', 'query', p_screen);
  end if;
  perform public._ai_require(p_screen, 'view');
  return jsonb_build_object('status', 'ok', 'screen', p_screen);
end $$;

-- ---------------------------------------------------------------- grants
revoke execute on function public._ai_require(text, public.perm_action), public._ai_can(text, public.perm_action),
  public.ai_context(), public._ai_match(text, text), public._ai_resolve(text, text), public._ai_godown(text),
  public.ai_get_stock(text, text), public.ai_get_low_stock(text), public.ai_get_item_price(text),
  public.ai_get_party_balance(text, text), public.ai_get_sales_summary(date, date), public.ai_get_purchase_summary(date, date),
  public.ai_find_document(text, text), public.ai_get_ledger(text, text, date, date),
  public._ai_pick_racks(uuid, uuid, numeric), public._ai_home_rack(uuid, uuid), public._ai_rack(uuid, text),
  public._ai_card(text, uuid, jsonb), public.ai_create_draft_grn(jsonb), public.ai_create_draft_sales_invoice(jsonb),
  public.ai_create_draft_stock_transfer(jsonb), public.ai_check_screen(text)
  from public, anon;
grant execute on function public._ai_require(text, public.perm_action), public._ai_can(text, public.perm_action),
  public.ai_context(), public._ai_match(text, text), public._ai_resolve(text, text), public._ai_godown(text),
  public.ai_get_stock(text, text), public.ai_get_low_stock(text), public.ai_get_item_price(text),
  public.ai_get_party_balance(text, text), public.ai_get_sales_summary(date, date), public.ai_get_purchase_summary(date, date),
  public.ai_find_document(text, text), public.ai_get_ledger(text, text, date, date),
  public._ai_pick_racks(uuid, uuid, numeric), public._ai_home_rack(uuid, uuid), public._ai_rack(uuid, text),
  public._ai_card(text, uuid, jsonb), public.ai_create_draft_grn(jsonb), public.ai_create_draft_sales_invoice(jsonb),
  public.ai_create_draft_stock_transfer(jsonb), public.ai_check_screen(text)
  to authenticated;
grant select, insert on public.assistant_log to authenticated;
