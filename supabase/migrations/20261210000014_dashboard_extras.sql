-- Phase 10: dashboard extras.
-- * dashboard_extras: totals and top items for a chosen date range, a 12-month sales vs purchases
--   series, and stock value by godown and by category.
-- * all_shops_summary: one row per shop for the Super Admin.
-- * Daily low-stock email: email_log, low_stock_digest (for the Edge Function) and a pg_cron job.

-- ---------------------------------------------------------------- dashboard for a date range
-- Each section is null when the caller lacks the right to see it, as in dashboard_summary.
create or replace function public.dashboard_extras(p_from date, p_to date, p_today date default current_date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_shop uuid := public.current_shop_id();
  v jsonb := '{}'::jsonb;
  v_godowns uuid[];
  v_first date := (date_trunc('month', p_today) - interval '11 months')::date;
  v_sales boolean := public.has_perm('sales_invoice', 'view') or public.has_perm('rpt_daily_sales', 'view');
  v_grn boolean := public.has_perm('grn', 'view');
begin
  if v_shop is null then
    raise exception 'Pick a shop first' using errcode = '22023';
  end if;
  if not public.has_perm('dashboard', 'view') then
    raise exception 'You do not have access to the dashboard' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'The start date must be on or before the end date' using errcode = '22023';
  end if;
  if p_to - p_from > 3660 then
    raise exception 'Pick a range of at most 10 years' using errcode = '22023';
  end if;
  select array_agg(g) into v_godowns from public._my_godowns(v_shop) g;
  v_godowns := coalesce(v_godowns, '{}');

  v := v || jsonb_build_object('from', p_from, 'to', p_to);

  if v_sales then
    v := v || jsonb_build_object('sales', (
      select jsonb_build_object('amount', coalesce(sum(net_amount), 0), 'count', count(*))
      from public.sales_invoice_header
      where shop_id = v_shop and status = 'posted' and doc_date between p_from and p_to and godown_id = any (v_godowns)));
    v := v || jsonb_build_object('top_items', (
      select coalesce(jsonb_agg(t order by t.amount desc), '[]'::jsonb) from (
        select i.code, i.name, sum(l.qty) as qty, sum(l.amount) as amount
        from public.sales_invoice_lines l join public.sales_invoice_header h on h.id = l.invoice_id join public.items i on i.id = l.item_id
        where h.shop_id = v_shop and h.status = 'posted' and h.doc_date between p_from and p_to and h.godown_id = any (v_godowns)
        group by i.code, i.name order by sum(l.amount) desc limit 5) t));
  end if;
  if v_grn then
    v := v || jsonb_build_object('purchases', (
      select jsonb_build_object('amount', coalesce(sum(net_amount), 0), 'count', count(*))
      from public.grn_header
      where shop_id = v_shop and status = 'posted' and doc_date between p_from and p_to and godown_id = any (v_godowns)));
  end if;
  if public.has_perm('customer_receipt', 'view') then
    v := v || jsonb_build_object('received', (
      select coalesce(sum(amount), 0) from public.customer_receipts
      where shop_id = v_shop and status = 'posted' and not is_refund and doc_date between p_from and p_to));
  end if;
  if public.has_perm('supplier_payment', 'view') then
    v := v || jsonb_build_object('paid', (
      select coalesce(sum(amount), 0) from public.supplier_payments
      where shop_id = v_shop and status = 'posted' and not is_refund and doc_date between p_from and p_to));
  end if;

  -- 12 months ending with p_today's month; a series is null without its right.
  if v_sales or v_grn then
    v := v || jsonb_build_object('monthly', (
      select jsonb_agg(jsonb_build_object(
               'month', to_char(m.m, 'YYYY-MM'),
               'sales', case when v_sales then coalesce(s.amt, 0) end,
               'purchases', case when v_grn then coalesce(p.amt, 0) end) order by m.m)
      from generate_series(v_first, date_trunc('month', p_today)::date, interval '1 month') m(m)
      left join (select date_trunc('month', doc_date) as m, sum(net_amount) as amt from public.sales_invoice_header
                 where v_sales and shop_id = v_shop and status = 'posted' and doc_date >= v_first and doc_date <= p_today
                   and godown_id = any (v_godowns) group by 1) s on s.m = m.m
      left join (select date_trunc('month', doc_date) as m, sum(net_amount) as amt from public.grn_header
                 where v_grn and shop_id = v_shop and status = 'posted' and doc_date >= v_first and doc_date <= p_today
                   and godown_id = any (v_godowns) group by 1) p on p.m = m.m));
  end if;

  -- Stock value needs the cost right (Gross Profit), like cost columns in reports.
  if public.has_perm('rpt_gross_profit', 'view') then
    v := v || jsonb_build_object('stock_by_godown', (
      select coalesce(jsonb_agg(jsonb_build_object('code', x.code, 'name', x.name, 'qty', x.qty, 'value', x.value) order by x.value desc, x.code), '[]'::jsonb)
      from (select g.code, g.name, coalesce(sum(b.qty), 0) as qty, coalesce(sum(round(b.qty * coalesce(c.avg_cost, 0), 2)), 0) as value
            from public.godowns g
            left join public.stock_balance b on b.godown_id = g.id
            left join public.item_costs c on c.item_id = b.item_id
            where g.shop_id = v_shop and g.id = any (v_godowns)
            group by g.code, g.name) x));
    v := v || jsonb_build_object('stock_by_category', (
      select coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'qty', x.qty, 'value', x.value) order by x.value desc, x.name), '[]'::jsonb)
      from (select coalesce(cat.name, 'No category') as name, sum(b.qty) as qty, sum(round(b.qty * coalesce(c.avg_cost, 0), 2)) as value
            from public.stock_balance b
            join public.items i on i.id = b.item_id
            left join public.categories cat on cat.id = i.category_id
            left join public.item_costs c on c.item_id = b.item_id
            where b.shop_id = v_shop and b.godown_id = any (v_godowns) and b.qty <> 0
            group by 1) x));
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------- all shops (Super Admin)
create or replace function public.all_shops_summary(p_from date, p_to date)
returns table (shop_id uuid, code text, name text, status text, sales numeric, sales_count bigint, purchases numeric,
               stock_value numeric, receivables numeric, payables numeric, low_stock bigint, users bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can see all shops' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'The start date must be on or before the end date' using errcode = '22023';
  end if;
  return query
  select s.id, s.code, s.name, s.status::text,
    coalesce((select sum(h.net_amount) from public.sales_invoice_header h where h.shop_id = s.id and h.status = 'posted' and h.doc_date between p_from and p_to), 0),
    (select count(*) from public.sales_invoice_header h where h.shop_id = s.id and h.status = 'posted' and h.doc_date between p_from and p_to),
    coalesce((select sum(h.net_amount) from public.grn_header h where h.shop_id = s.id and h.status = 'posted' and h.doc_date between p_from and p_to), 0),
    coalesce((select sum(round(b.qty * coalesce(c.avg_cost, 0), 2)) from public.stock_balance b left join public.item_costs c on c.item_id = b.item_id
              where b.shop_id = s.id), 0),
    coalesce((select sum(x.bal) from (
       select (case when cu.opening_balance_side = 'Dr' then cu.opening_balance else -cu.opening_balance end)
              + coalesce((select sum(l.debit - l.credit) from public.party_ledger l where l.party_type = 'customer' and l.party_id = cu.id and l.doc_date <= p_to), 0) as bal
       from public.customers cu where cu.shop_id = s.id) x where x.bal > 0), 0),
    coalesce((select sum(x.bal) from (
       select -((case when su.opening_balance_side = 'Dr' then su.opening_balance else -su.opening_balance end)
              + coalesce((select sum(l.debit - l.credit) from public.party_ledger l where l.party_type = 'supplier' and l.party_id = su.id and l.doc_date <= p_to), 0)) as bal
       from public.suppliers su where su.shop_id = s.id) x where x.bal > 0), 0),
    (select count(*) from public.item_thresholds t join public.items i on i.id = t.item_id and i.is_active
      where t.shop_id = s.id and t.min_level > 0
        and coalesce((select sum(b.qty) from public.stock_balance b where b.item_id = t.item_id and b.godown_id = t.godown_id), 0) <= t.min_level),
    (select count(*) from public.profiles p where p.shop_id = s.id and p.is_active)
  from public.shops s
  order by s.code;
end $$;

-- ---------------------------------------------------------------- low-stock email
create table public.email_log (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  kind text not null default 'low_stock',
  sent_to text,
  status text not null check (status in ('sent', 'skipped', 'failed')),
  items int not null default 0,
  detail text,
  created_at timestamptz not null default now()
);
create index on public.email_log (shop_id, created_at desc);
alter table public.email_log enable row level security;
-- Shop members with the Settings right read their shop's log. Only the service role writes it.
create policy email_log_select on public.email_log for select to authenticated
  using (public.can_access_shop(shop_id) and public.has_perm('settings', 'view'));
revoke all on public.email_log from anon;
revoke insert, update, delete on public.email_log from authenticated;
grant select on public.email_log to authenticated;

-- Items at or below their min level, per shop, for the daily email. Service role only.
create or replace function public.low_stock_digest()
returns table (shop_id uuid, shop_code text, shop_name text, email_to text, currency text, items jsonb)
language sql stable security definer set search_path = public as $$
  select s.id, s.code, s.name, st.low_stock_email_to, st.currency,
    coalesce((
      select jsonb_agg(jsonb_build_object('code', q.code, 'name', q.name, 'godown', q.godown, 'qty', q.qty, 'min', q.min_level,
                                          'reorder', q.reorder_qty, 'uom', q.uom) order by q.qty <= 0 desc, q.code, q.godown)
      from (select i.code, i.name, g.code as godown, u.code as uom, t.min_level, t.reorder_qty,
                   coalesce((select sum(b.qty) from public.stock_balance b where b.item_id = t.item_id and b.godown_id = t.godown_id), 0) as qty
            from public.item_thresholds t
            join public.items i on i.id = t.item_id and i.is_active
            join public.godowns g on g.id = t.godown_id and g.is_active
            left join public.uoms u on u.id = i.uom_id
            where t.shop_id = s.id and t.min_level > 0) q
      where q.qty <= q.min_level), '[]'::jsonb)
  from public.shops s join public.settings st on st.shop_id = s.id
  where s.status = 'active' and st.low_stock_email_enabled and coalesce(trim(st.low_stock_email_to), '') <> ''
$$;
revoke execute on function public.low_stock_digest() from public, anon, authenticated;
grant execute on function public.low_stock_digest() to service_role;

grant select, insert on public.email_log to service_role;

-- Daily at 03:00 UTC = 08:00 Pakistan time. The job calls the low-stock-email Edge Function with
-- the project URL and service role key kept in Supabase Vault (secrets "project_url" and
-- "service_role_key"); without them it does nothing. See README, "Daily low-stock email".
do $do$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_cron;
    create extension if not exists pg_net;

    create or replace function public.run_low_stock_email()
    returns void language plpgsql security definer set search_path = public as $f$
    declare
      v_url text;
      v_key text;
    begin
      select decrypted_secret into v_url from vault.decrypted_secrets where name = 'project_url';
      select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key';
      if v_url is null or v_key is null then
        raise notice 'low-stock email: add project_url and service_role_key to Vault first';
        return;
      end if;
      perform net.http_post(
        url := rtrim(v_url, '/') || '/functions/v1/low-stock-email',
        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
        body := '{}'::jsonb);
    end $f$;
    revoke execute on function public.run_low_stock_email() from public, anon, authenticated;

    perform cron.schedule('low-stock-email', '0 3 * * *', 'select public.run_low_stock_email()');
  end if;
end
$do$;

revoke execute on function public.dashboard_extras(date, date, date), public.all_shops_summary(date, date) from public, anon;
grant execute on function public.dashboard_extras(date, date, date), public.all_shops_summary(date, date) to authenticated;
