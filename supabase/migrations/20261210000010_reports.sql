-- Phase 6: dashboard, alerts and reports.
-- Report functions are SECURITY DEFINER with explicit checks: the caller needs View on the report,
-- sees only the current shop, and only the godowns they may use. Nothing here writes data.

-- ---------------------------------------------------------------- guards
-- Shop for a report, after checking the report right.
create or replace function public._rpt_shop(p_iface text)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare
  v_shop uuid := public.current_shop_id();
begin
  if v_shop is null then
    raise exception 'Pick a shop first' using errcode = '22023';
  end if;
  if not public.has_perm(p_iface, 'view') then
    raise exception 'You do not have access to this report' using errcode = '42501';
  end if;
  return v_shop;
end $$;

-- Godowns of the shop the caller may use.
create or replace function public._my_godowns(p_shop uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  select g.id from public.godowns g
  where g.shop_id = p_shop and public.can_access_shop(p_shop)
    and (not exists (select 1 from public.user_godowns where user_id = auth.uid())
         or exists (select 1 from public.user_godowns u where u.user_id = auth.uid() and u.godown_id = g.id))
$$;

-- ---------------------------------------------------------------- stock ledger
-- Movements of one item (optionally one godown) with an opening row and running balance.
create or replace function public.rpt_stock_ledger(p_item uuid, p_godown uuid, p_from date, p_to date)
returns table (seq bigint, doc_date date, doc_type text, doc_id uuid, doc_no text, godown_code text, sub_location_code text,
               qty_in numeric, qty_out numeric, rate numeric, value numeric, balance numeric)
language plpgsql stable security definer set search_path = public as $$
declare
  v_shop uuid := public._rpt_shop('rpt_stock_ledger');
  v_open numeric;
begin
  select coalesce(sum(l.qty_in - l.qty_out), 0) into v_open
  from public.stock_ledger l
  where l.shop_id = v_shop and l.item_id = p_item and l.doc_date < p_from
    and (p_godown is null or l.godown_id = p_godown) and l.godown_id in (select public._my_godowns(v_shop));
  return query
  select 0::bigint, p_from, 'OPEN'::text, null::uuid, null::text, null::text, null::text, null::numeric, null::numeric, null::numeric, null::numeric, v_open
  union all
  select l.seq, l.doc_date, l.doc_type, l.doc_id, l.doc_no, g.code, s.code, l.qty_in, l.qty_out, l.rate, l.value,
         v_open + sum(l.qty_in - l.qty_out) over (order by l.doc_date, l.seq)
  from public.stock_ledger l
  join public.godowns g on g.id = l.godown_id
  left join public.sub_locations s on s.id = l.sub_location_id
  where l.shop_id = v_shop and l.item_id = p_item and l.doc_date between p_from and p_to
    and (p_godown is null or l.godown_id = p_godown) and l.godown_id in (select public._my_godowns(v_shop))
  order by 2, 1;
end $$;

-- ---------------------------------------------------------------- stock summary
-- Opening, movements by kind and closing per item for a period. Closing value uses the moving
-- average after the last movement up to the end date.
-- purchased = GRN in - purchase returns out; sold = sales out - sales returns in; adjusted = net of adjustments.
create or replace function public.rpt_stock_summary(p_from date, p_to date, p_godown uuid default null)
returns table (item_id uuid, item_code text, item_name text, category_name text, uom text,
               opening numeric, purchased numeric, sold numeric, transfer_in numeric, transfer_out numeric, adjusted numeric,
               closing numeric, avg_cost numeric, closing_value numeric)
language sql stable security definer set search_path = public as $$
  with s as (select public._rpt_shop('rpt_stock_summary') as shop),
  mv as (
    select l.item_id,
           sum(l.qty_in - l.qty_out) filter (where l.doc_date < p_from) as opening,
           coalesce(sum(l.qty_in - l.qty_out) filter (where l.doc_date >= p_from and l.doc_type in ('GRN', 'PR')), 0) as purchased,
           coalesce(sum(l.qty_out - l.qty_in) filter (where l.doc_date >= p_from and l.doc_type in ('SI', 'SR')), 0) as sold,
           coalesce(sum(l.qty_in) filter (where l.doc_date >= p_from and l.doc_type = 'ST'), 0) as transfer_in,
           coalesce(sum(l.qty_out) filter (where l.doc_date >= p_from and l.doc_type = 'ST'), 0) as transfer_out,
           coalesce(sum(l.qty_in - l.qty_out) filter (where l.doc_date >= p_from and l.doc_type not in ('GRN', 'PR', 'SI', 'SR', 'ST')), 0) as adjusted,
           sum(l.qty_in - l.qty_out) as closing
    from public.stock_ledger l, s
    where l.shop_id = s.shop and l.doc_date <= p_to
      and (p_godown is null or l.godown_id = p_godown) and l.godown_id in (select public._my_godowns(s.shop))
    group by l.item_id
  )
  select i.id, i.code, i.name, c.name, u.code, coalesce(mv.opening, 0), mv.purchased, mv.sold, mv.transfer_in, mv.transfer_out, mv.adjusted,
         mv.closing, coalesce(lc.avg_cost_after, 0), round(mv.closing * coalesce(lc.avg_cost_after, 0), 2)
  from mv
  join public.items i on i.id = mv.item_id
  left join public.categories c on c.id = i.category_id
  left join public.uoms u on u.id = i.uom_id
  left join lateral (
    select x.avg_cost_after from public.stock_ledger x
    where x.item_id = mv.item_id and x.doc_date <= p_to order by x.doc_date desc, x.seq desc limit 1
  ) lc on true
  where coalesce(mv.opening, 0) <> 0 or mv.closing <> 0 or mv.purchased <> 0 or mv.sold <> 0 or mv.transfer_in <> 0 or mv.adjusted <> 0
  order by i.code
$$;

-- ---------------------------------------------------------------- low stock & reorder
-- Items at or below their minimum (or above max) in each godown, with a suggested order quantity.
create or replace function public.rpt_low_stock(p_godown uuid default null)
returns table (item_id uuid, item_code text, item_name text, uom text, godown_id uuid, godown_code text,
               qty numeric, min_level numeric, max_level numeric, reorder_qty numeric, status text, suggested_qty numeric,
               last_supplier text, last_price numeric)
language sql stable security definer set search_path = public as $$
  with s as (select public._rpt_shop('rpt_low_stock') as shop),
  q as (
    select t.item_id, t.godown_id, t.min_level, t.max_level, t.reorder_qty,
           coalesce((select sum(b.qty) from public.stock_balance b where b.item_id = t.item_id and b.godown_id = t.godown_id), 0) as qty
    from public.item_thresholds t, s
    where t.shop_id = s.shop and (p_godown is null or t.godown_id = p_godown)
      and t.godown_id in (select public._my_godowns(s.shop))
      and (t.min_level > 0 or t.max_level > 0)
  )
  select i.id, i.code, i.name, u.code, g.id, g.code, q.qty, q.min_level, q.max_level, q.reorder_qty,
         case when q.qty <= 0 then 'out' when q.qty <= q.min_level then 'low' else 'over' end,
         case when q.qty <= q.min_level
              then greatest(q.reorder_qty, case when q.max_level > 0 then q.max_level - q.qty else q.min_level - q.qty end, 0)
              else 0 end,
         lp.supplier_name, lp.unit_price
  from q
  join public.items i on i.id = q.item_id and i.is_active
  join public.godowns g on g.id = q.godown_id
  left join public.uoms u on u.id = i.uom_id
  left join lateral (
    select sp.name as supplier_name, gl.unit_price
    from public.grn_lines gl join public.grn_header h on h.id = gl.grn_id join public.suppliers sp on sp.id = h.supplier_id
    where gl.item_id = q.item_id and h.status = 'posted' order by h.doc_date desc, h.posted_at desc limit 1
  ) lp on true
  where q.qty <= q.min_level or (q.max_level > 0 and q.qty > q.max_level)
  order by case when q.qty <= 0 then 0 when q.qty <= q.min_level then 1 else 2 end, i.code, g.code
$$;

-- ---------------------------------------------------------------- slow / non-moving
-- Items in stock with their last sale and sales over the last p_days days.
create or replace function public.rpt_slow_moving(p_days int default 90, p_as_of date default current_date, p_godown uuid default null)
returns table (item_id uuid, item_code text, item_name text, category_name text, uom text, qty numeric, value numeric,
               last_sale date, last_receipt date, sold_qty numeric, days_idle int)
language sql stable security definer set search_path = public as $$
  with s as (select public._rpt_shop('rpt_slow_moving') as shop),
  st as (
    select b.item_id, sum(b.qty) as qty
    from public.stock_balance b, s
    where b.shop_id = s.shop and (p_godown is null or b.godown_id = p_godown) and b.godown_id in (select public._my_godowns(s.shop))
    group by b.item_id having sum(b.qty) > 0
  ),
  mv as (
    select l.item_id,
           max(l.doc_date) filter (where l.doc_type = 'SI') as last_sale,
           max(l.doc_date) filter (where l.doc_type in ('GRN', 'SA') and l.qty_in > 0) as last_receipt,
           coalesce(sum(l.qty_out) filter (where l.doc_type = 'SI' and l.doc_date > p_as_of - p_days), 0)
             - coalesce(sum(l.qty_in) filter (where l.doc_type = 'SR' and l.doc_date > p_as_of - p_days), 0) as sold
    from public.stock_ledger l, s
    where l.shop_id = s.shop and l.doc_date <= p_as_of and l.item_id in (select st.item_id from st)
      and (p_godown is null or l.godown_id = p_godown)
    group by l.item_id
  )
  select i.id, i.code, i.name, c.name, u.code, st.qty, round(st.qty * coalesce(ic.avg_cost, 0), 2),
         mv.last_sale, mv.last_receipt, coalesce(mv.sold, 0),
         (p_as_of - coalesce(mv.last_sale, mv.last_receipt, i.created_at::date))::int
  from st
  join public.items i on i.id = st.item_id
  left join mv on mv.item_id = st.item_id
  left join public.item_costs ic on ic.item_id = st.item_id
  left join public.categories c on c.id = i.category_id
  left join public.uoms u on u.id = i.uom_id
  order by 11 desc, i.code
$$;

-- ---------------------------------------------------------------- purchase analysis
-- Posted purchases less posted returns for a period, by supplier, item or category.
create or replace function public.rpt_purchase_analysis(p_from date, p_to date, p_group text default 'supplier')
returns table (key_id uuid, key_code text, key_name text, docs bigint, qty numeric, gross numeric, discount numeric, tax numeric,
               purchases numeric, returns numeric, net numeric)
language sql stable security definer set search_path = public as $$
  with s as (select public._rpt_shop('rpt_purchase_analysis') as shop),
  lines as (
    select h.id as doc_id, h.supplier_id, l.item_id, l.qty, l.gross_amount, l.discount_amount, l.tax_amount, l.amount, 1 as sign
    from public.grn_lines l join public.grn_header h on h.id = l.grn_id, s
    where h.shop_id = s.shop and h.status = 'posted' and h.doc_date between p_from and p_to
      and h.godown_id in (select public._my_godowns(s.shop))
    union all
    select null, h.supplier_id, l.item_id, -l.qty, 0, 0, 0, l.amount, -1
    from public.purchase_return_lines l join public.purchase_return_header h on h.id = l.return_id, s
    where h.shop_id = s.shop and h.status = 'posted' and h.doc_date between p_from and p_to
      and h.godown_id in (select public._my_godowns(s.shop))
  ),
  k as (
    select case p_group when 'supplier' then x.supplier_id when 'item' then x.item_id else i.category_id end as key_id, x.*
    from lines x join public.items i on i.id = x.item_id
  )
  select k.key_id,
         coalesce(sp.code, it.code, ''),
         coalesce(sp.name, it.name, ct.name, 'No category'),
         count(distinct k.doc_id), sum(k.qty), sum(k.gross_amount), sum(k.discount_amount), sum(k.tax_amount),
         sum(k.amount) filter (where k.sign = 1), coalesce(sum(k.amount) filter (where k.sign = -1), 0),
         coalesce(sum(k.amount) filter (where k.sign = 1), 0) - coalesce(sum(k.amount) filter (where k.sign = -1), 0)
  from k
  left join public.suppliers sp on p_group = 'supplier' and sp.id = k.key_id
  left join public.items it on p_group = 'item' and it.id = k.key_id
  left join public.categories ct on p_group = 'category' and ct.id = k.key_id
  group by 1, 2, 3
  order by 11 desc
$$;

-- ---------------------------------------------------------------- sales analysis / gross profit
-- Posted sales less posted returns, grouped by customer, item, category, day or invoice.
-- revenue = gross - discount (tax excluded). Cost and profit are shown only to users with the Gross Profit report.
create or replace function public.rpt_sales_analysis(p_from date, p_to date, p_group text default 'customer', p_report text default 'rpt_sales_analysis')
returns table (key_id uuid, key_code text, key_name text, key_date date, docs bigint, qty numeric, gross numeric, discount numeric, tax numeric,
               sales numeric, returns numeric, net numeric, revenue numeric, cost numeric, profit numeric, margin_pct numeric)
language plpgsql stable security definer set search_path = public as $$
declare
  v_shop uuid;
  v_cost boolean := public.has_perm('rpt_gross_profit', 'view');
begin
  if p_report not in ('rpt_sales_analysis', 'rpt_gross_profit') then
    raise exception 'Unknown report %', p_report using errcode = '22023';
  end if;
  if p_group not in ('customer', 'item', 'category', 'day', 'invoice') then
    raise exception 'Unknown grouping %', p_group using errcode = '22023';
  end if;
  v_shop := public._rpt_shop(p_report);
  return query
  with lines as (
    select h.id as doc_id, h.doc_no, h.doc_date, h.customer_id, h.id as invoice_id, l.item_id, l.qty, l.gross_amount, l.discount_amount, l.tax_amount,
           l.amount, coalesce(l.cost_amount, 0) as cost_amount, 1 as sign
    from public.sales_invoice_lines l join public.sales_invoice_header h on h.id = l.invoice_id
    where h.shop_id = v_shop and h.status = 'posted' and h.doc_date between p_from and p_to
      and h.godown_id in (select public._my_godowns(v_shop))
    union all
    select null, null, h.doc_date, h.customer_id, h.invoice_id, l.item_id, -l.qty, -l.gross_amount, -l.discount_amount, -l.tax_amount,
           l.amount, -coalesce(l.cost_amount, 0), -1
    from public.sales_return_lines l join public.sales_return_header h on h.id = l.return_id
    where h.shop_id = v_shop and h.status = 'posted' and h.doc_date between p_from and p_to
      and h.godown_id in (select public._my_godowns(v_shop))
  ),
  k as (
    select case p_group when 'customer' then x.customer_id when 'item' then x.item_id when 'category' then i.category_id
                        when 'invoice' then x.invoice_id end as kid,
           case when p_group = 'day' then x.doc_date end as kdate, x.*
    from lines x join public.items i on i.id = x.item_id
  ),
  g as (
    select k.kid, k.kdate, count(distinct k.doc_id) as docs, sum(k.qty) as qty, sum(k.gross_amount) as gross, sum(k.discount_amount) as discount,
           sum(k.tax_amount) as tax,
           coalesce(sum(k.amount) filter (where k.sign = 1), 0) as sales,
           coalesce(sum(k.amount) filter (where k.sign = -1), 0) as returns,
           sum(k.gross_amount - k.discount_amount) as revenue,
           sum(k.cost_amount) as cost
    from k group by 1, 2
  )
  select g.kid,
         coalesce(cu.code, it.code, si.doc_no, ''),
         coalesce(cu.name, it.name, ct.name, case when p_group = 'invoice' then coalesce(sic.name, '') when p_group = 'category' then 'No category' end, ''),
         coalesce(g.kdate, si.doc_date),
         g.docs, g.qty, g.gross, g.discount, g.tax, g.sales, g.returns, g.sales - g.returns, g.revenue,
         case when v_cost then g.cost end,
         case when v_cost then g.revenue - g.cost end,
         case when v_cost and g.revenue <> 0 then round((g.revenue - g.cost) * 100 / g.revenue, 2) end
  from g
  left join public.customers cu on p_group = 'customer' and cu.id = g.kid
  left join public.items it on p_group = 'item' and it.id = g.kid
  left join public.categories ct on p_group = 'category' and ct.id = g.kid
  left join public.sales_invoice_header si on p_group = 'invoice' and si.id = g.kid
  left join public.customers sic on sic.id = si.customer_id
  order by case when p_group in ('day', 'invoice') then coalesce(g.kdate, si.doc_date) end, case when p_group = 'invoice' then si.doc_no end,
           g.sales - g.returns desc;
end $$;

-- ---------------------------------------------------------------- daily sales / cash book
-- One row per day: sales split by cash/credit, returns, money in and out by method, and net cash.
-- Money received on a credit invoice at the counter counts as cash.
create or replace function public.rpt_daily_sales(p_from date, p_to date)
returns table (day date, invoices bigint, cash_sales numeric, credit_sales numeric, received_on_invoices numeric, sales_returns numeric,
               receipts_cash numeric, receipts_bank numeric, refunds_paid numeric, payments_cash numeric, payments_bank numeric,
               supplier_refunds numeric, cash_in numeric, cash_out numeric, net_cash numeric)
language sql stable security definer set search_path = public as $$
  with s as (select public._rpt_shop('rpt_daily_sales') as shop),
  d as (select generate_series(p_from, p_to, interval '1 day')::date as day),
  si as (
    select h.doc_date, count(*) as n,
           sum(h.net_amount) filter (where h.payment_type = 'cash') as cash_sales,
           sum(h.net_amount) filter (where h.payment_type = 'credit') as credit_sales,
           sum(h.amount_received) filter (where h.payment_type = 'credit') as recv
    from public.sales_invoice_header h, s
    where h.shop_id = s.shop and h.status = 'posted' and h.doc_date between p_from and p_to
      and h.godown_id in (select public._my_godowns(s.shop))
    group by 1
  ),
  sr as (
    select h.doc_date, sum(h.net_amount) as amt from public.sales_return_header h, s
    where h.shop_id = s.shop and h.status = 'posted' and h.doc_date between p_from and p_to
      and h.godown_id in (select public._my_godowns(s.shop))
    group by 1
  ),
  cr as (
    select r.doc_date,
           sum(r.amount) filter (where not r.is_refund and r.method = 'cash') as cash,
           sum(r.amount) filter (where not r.is_refund and r.method <> 'cash') as bank,
           sum(r.amount) filter (where r.is_refund and r.method = 'cash') as refund_cash,
           sum(r.amount) filter (where r.is_refund) as refunds
    from public.customer_receipts r, s
    where r.shop_id = s.shop and r.status = 'posted' and r.doc_date between p_from and p_to group by 1
  ),
  sp as (
    select p.doc_date,
           sum(p.amount) filter (where not p.is_refund and p.method = 'cash') as cash,
           sum(p.amount) filter (where not p.is_refund and p.method <> 'cash') as bank,
           sum(p.amount) filter (where p.is_refund and p.method = 'cash') as refund_cash,
           sum(p.amount) filter (where p.is_refund) as refunds
    from public.supplier_payments p, s
    where p.shop_id = s.shop and p.status = 'posted' and p.doc_date between p_from and p_to group by 1
  )
  select d.day, coalesce(si.n, 0), coalesce(si.cash_sales, 0), coalesce(si.credit_sales, 0), coalesce(si.recv, 0), coalesce(sr.amt, 0),
         coalesce(cr.cash, 0), coalesce(cr.bank, 0), coalesce(cr.refunds, 0), coalesce(sp.cash, 0), coalesce(sp.bank, 0), coalesce(sp.refunds, 0),
         coalesce(si.cash_sales, 0) + coalesce(si.recv, 0) + coalesce(cr.cash, 0) + coalesce(sp.refund_cash, 0),
         coalesce(sp.cash, 0) + coalesce(cr.refund_cash, 0),
         coalesce(si.cash_sales, 0) + coalesce(si.recv, 0) + coalesce(cr.cash, 0) + coalesce(sp.refund_cash, 0) - coalesce(sp.cash, 0) - coalesce(cr.refund_cash, 0)
  from d
  left join si on si.doc_date = d.day
  left join sr on sr.doc_date = d.day
  left join cr on cr.doc_date = d.day
  left join sp on sp.doc_date = d.day
  order by d.day
$$;

-- ---------------------------------------------------------------- dashboard
-- One call for the dashboard. Each section is null when the caller lacks the right to see it.
create or replace function public.dashboard_summary(p_today date default current_date)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_shop uuid := public.current_shop_id();
  v_month date := date_trunc('month', p_today)::date;
  v jsonb := '{}'::jsonb;
  v_godowns uuid[];
begin
  if v_shop is null then
    raise exception 'Pick a shop first' using errcode = '22023';
  end if;
  if not public.has_perm('dashboard', 'view') then
    raise exception 'You do not have access to the dashboard' using errcode = '42501';
  end if;
  select array_agg(g) into v_godowns from public._my_godowns(v_shop) g;
  v_godowns := coalesce(v_godowns, '{}');

  if public.has_perm('sales_invoice', 'view') or public.has_perm('rpt_daily_sales', 'view') then
    v := v || jsonb_build_object('sales', (
      select jsonb_build_object(
        'today', coalesce(sum(net_amount) filter (where doc_date = p_today), 0),
        'today_count', count(*) filter (where doc_date = p_today),
        'month', coalesce(sum(net_amount) filter (where doc_date >= v_month), 0),
        'month_count', count(*) filter (where doc_date >= v_month))
      from public.sales_invoice_header
      where shop_id = v_shop and status = 'posted' and doc_date between v_month and p_today and godown_id = any (v_godowns)));
    v := v || jsonb_build_object('sales_trend', (
      select coalesce(jsonb_agg(jsonb_build_object('day', d.day::date, 'amount', coalesce(x.amt, 0)) order by d.day), '[]'::jsonb)
      from generate_series(p_today - 29, p_today, interval '1 day') d(day)
      left join (select doc_date, sum(net_amount) as amt from public.sales_invoice_header
                 where shop_id = v_shop and status = 'posted' and doc_date between p_today - 29 and p_today and godown_id = any (v_godowns)
                 group by 1) x on x.doc_date = d.day::date));
    v := v || jsonb_build_object('top_items', (
      select coalesce(jsonb_agg(t order by t.amount desc), '[]'::jsonb) from (
        select i.code, i.name, sum(l.qty) as qty, sum(l.amount) as amount
        from public.sales_invoice_lines l join public.sales_invoice_header h on h.id = l.invoice_id join public.items i on i.id = l.item_id
        where h.shop_id = v_shop and h.status = 'posted' and h.doc_date between p_today - 29 and p_today and h.godown_id = any (v_godowns)
        group by i.code, i.name order by sum(l.amount) desc limit 5) t));
  end if;

  if public.has_perm('grn', 'view') then
    v := v || jsonb_build_object('purchases', (
      select jsonb_build_object(
        'today', coalesce(sum(net_amount) filter (where doc_date = p_today), 0),
        'month', coalesce(sum(net_amount), 0))
      from public.grn_header
      where shop_id = v_shop and status = 'posted' and doc_date between v_month and p_today and godown_id = any (v_godowns)));
  end if;

  if public.has_perm('customer_receipt', 'view') or public.has_perm('supplier_payment', 'view') then
    v := v || jsonb_build_object('money', jsonb_build_object(
      'received_today', case when public.has_perm('customer_receipt', 'view') then (
         select coalesce(sum(amount), 0) from public.customer_receipts
         where shop_id = v_shop and status = 'posted' and not is_refund and doc_date = p_today) end,
      'paid_today', case when public.has_perm('supplier_payment', 'view') then (
         select coalesce(sum(amount), 0) from public.supplier_payments
         where shop_id = v_shop and status = 'posted' and not is_refund and doc_date = p_today) end));
  end if;

  if public.has_perm('rpt_current_stock', 'view') or public.has_perm('items', 'view') then
    v := v || jsonb_build_object('stock', (
      select jsonb_build_object(
        'value', coalesce((select sum(round(b.qty * coalesce(c.avg_cost, 0), 2)) from public.stock_balance b
                           left join public.item_costs c on c.item_id = b.item_id
                           where b.shop_id = v_shop and b.godown_id = any (v_godowns)), 0),
        'low', count(*) filter (where q.qty > 0 and q.qty <= q.min_level),
        'out', count(*) filter (where q.qty <= 0),
        'over', count(*) filter (where q.max_level > 0 and q.qty > q.max_level))
      from (select t.min_level, t.max_level,
                   coalesce((select sum(b.qty) from public.stock_balance b where b.item_id = t.item_id and b.godown_id = t.godown_id), 0) as qty
            from public.item_thresholds t join public.items i on i.id = t.item_id and i.is_active
            where t.shop_id = v_shop and t.godown_id = any (v_godowns) and (t.min_level > 0 or t.max_level > 0)) q));
  end if;

  if public.has_perm('rpt_receivables_aging', 'view') then
    v := v || jsonb_build_object('receivables', (
      select jsonb_build_object('total', coalesce(sum(balance) filter (where balance > 0), 0), 'overdue', coalesce(sum(overdue), 0),
                                'customers_overdue', count(*) filter (where overdue > 0))
      from public.party_aging('customer', p_today)));
  end if;
  if public.has_perm('rpt_payables_aging', 'view') then
    v := v || jsonb_build_object('payables', (
      select jsonb_build_object('total', coalesce(sum(balance) filter (where balance > 0), 0), 'overdue', coalesce(sum(overdue), 0),
                                'due_7_days', coalesce(sum(due_7_days), 0))
      from public.party_aging('supplier', p_today)));
  end if;

  v := v || jsonb_build_object('pending', jsonb_build_object(
    'in_transit', case when public.has_perm('stock_transfer', 'view') then (
       select count(*) from public.stock_transfer_header
       where shop_id = v_shop and status = 'posted' and received_at is null
         and (from_godown_id = any (v_godowns) or to_godown_id = any (v_godowns))) end,
    'adjustments', case when public.has_perm('stock_adjustment', 'view') then (
       select count(*) from public.stock_adjustment_header where shop_id = v_shop and status = 'draft' and godown_id = any (v_godowns)) end,
    'drafts', (
       select coalesce(sum(n), 0) from (
         select count(*) n from public.grn_header where public.has_perm('grn', 'view') and shop_id = v_shop and status = 'draft' and godown_id = any (v_godowns)
         union all select count(*) from public.sales_invoice_header where public.has_perm('sales_invoice', 'view') and shop_id = v_shop and status = 'draft' and godown_id = any (v_godowns)
         union all select count(*) from public.purchase_return_header where public.has_perm('purchase_return', 'view') and shop_id = v_shop and status = 'draft' and godown_id = any (v_godowns)
         union all select count(*) from public.sales_return_header where public.has_perm('sales_return', 'view') and shop_id = v_shop and status = 'draft' and godown_id = any (v_godowns)
         union all select count(*) from public.stock_transfer_header where public.has_perm('stock_transfer', 'view') and shop_id = v_shop and status = 'draft' and from_godown_id = any (v_godowns)
         union all select count(*) from public.supplier_payments where public.has_perm('supplier_payment', 'view') and shop_id = v_shop and status = 'draft'
         union all select count(*) from public.customer_receipts where public.has_perm('customer_receipt', 'view') and shop_id = v_shop and status = 'draft'
       ) x)));
  return v;
end $$;

-- ---------------------------------------------------------------- alerts
-- Live alerts for the bell. Worked out on each call; nothing is stored.
create or replace function public.my_alerts(p_today date default current_date)
returns table (kind text, severity text, title text, detail text, link text, ref_date date)
language plpgsql volatile security definer set search_path = public as $$
declare
  v_shop uuid := public.current_shop_id();
  v_godowns uuid[];
begin
  if v_shop is null then
    return;
  end if;
  select array_agg(g) into v_godowns from public._my_godowns(v_shop) g;
  v_godowns := coalesce(v_godowns, '{}');

  if public.has_perm('rpt_low_stock', 'view') or public.has_perm('rpt_current_stock', 'view') then
    return query
    select case when q.qty <= 0 then 'out_of_stock' when q.qty <= q.min_level then 'low_stock' else 'over_max' end,
           case when q.qty <= 0 then 'danger' else 'warn' end,
           i.code || ' ' || i.name,
           case when q.qty <= 0 then 'Out of stock in ' || g.code
                when q.qty <= q.min_level then 'Only ' || trim(to_char(q.qty, 'FM999999990.###')) || ' left in ' || g.code || ' (min ' || trim(to_char(q.min_level, 'FM999999990.###')) || ')'
                else trim(to_char(q.qty, 'FM999999990.###')) || ' in ' || g.code || ' is above max ' || trim(to_char(q.max_level, 'FM999999990.###')) end,
           case when public.has_perm('rpt_low_stock', 'view') then '/reports/low-stock' else '/reports/current-stock' end,
           null::date
    from (select t.item_id, t.godown_id, t.min_level, t.max_level,
                 coalesce((select sum(b.qty) from public.stock_balance b where b.item_id = t.item_id and b.godown_id = t.godown_id), 0) as qty
          from public.item_thresholds t
          where t.shop_id = v_shop and t.godown_id = any (v_godowns) and (t.min_level > 0 or t.max_level > 0)) q
    join public.items i on i.id = q.item_id and i.is_active
    join public.godowns g on g.id = q.godown_id
    where q.qty <= q.min_level or (q.max_level > 0 and q.qty > q.max_level)
    order by q.qty <= 0 desc, i.code
    limit 100;
  end if;

  if public.has_perm('rpt_receivables_aging', 'view') then
    return query
    select 'overdue_customer', 'warn', a.party_name, 'Overdue ' || to_char(a.overdue, 'FM999,999,999,990.00'),
           '/reports/customer-ledger?party=' || a.party_id, null::date
    from public.party_aging('customer', p_today) a where a.overdue > 0 order by a.overdue desc limit 50;
  end if;
  if public.has_perm('rpt_payables_aging', 'view') then
    return query
    select 'overdue_supplier', 'warn', a.party_name, 'You owe ' || to_char(a.overdue, 'FM999,999,999,990.00') || ' past due',
           '/reports/supplier-ledger?party=' || a.party_id, null::date
    from public.party_aging('supplier', p_today) a where a.overdue > 0 order by a.overdue desc limit 50;
  end if;

  if public.has_perm('supplier_payment', 'view') then
    return query
    select 'cheque_due', 'info', 'Cheque ' || p.cheque_no || ' to ' || s.name,
           to_char(p.amount, 'FM999,999,999,990.00') || ' clears ' || to_char(p.cheque_date, 'DD-Mon'),
           '/txn/supplier-payments/' || p.id, p.cheque_date
    from public.supplier_payments p join public.suppliers s on s.id = p.supplier_id
    where p.shop_id = v_shop and p.status = 'posted' and p.method = 'cheque' and p.cheque_date between p_today and p_today + 7
    order by p.cheque_date;
  end if;
  if public.has_perm('customer_receipt', 'view') then
    return query
    select 'cheque_due', 'info', 'Cheque ' || r.cheque_no || ' from ' || c.name,
           to_char(r.amount, 'FM999,999,999,990.00') || ' to deposit ' || to_char(r.cheque_date, 'DD-Mon'),
           '/txn/customer-receipts/' || r.id, r.cheque_date
    from public.customer_receipts r join public.customers c on c.id = r.customer_id
    where r.shop_id = v_shop and r.status = 'posted' and r.method = 'cheque' and r.cheque_date between p_today and p_today + 7
    order by r.cheque_date;
  end if;

  if public.has_perm('stock_adjustment', 'post') then
    return query
    select 'adjustment_pending', 'info', 'Adjustment ' || h.doc_no || ' waits for approval', h.reason,
           '/txn/adjustments/' || h.id, h.doc_date
    from public.stock_adjustment_header h
    where h.shop_id = v_shop and h.status = 'draft' and h.godown_id = any (v_godowns)
    order by h.doc_date;
  end if;
  if public.has_perm('stock_transfer', 'post') then
    return query
    select 'transfer_in_transit', 'info', 'Transfer ' || h.doc_no || ' is in transit',
           'From ' || gf.code || ' to ' || gt.code || ', dispatched ' || to_char(h.posted_at, 'DD-Mon'),
           '/txn/transfers/' || h.id, h.doc_date
    from public.stock_transfer_header h
    join public.godowns gf on gf.id = h.from_godown_id join public.godowns gt on gt.id = h.to_godown_id
    where h.shop_id = v_shop and h.status = 'posted' and h.received_at is null and h.to_godown_id = any (v_godowns)
    order by h.doc_date;
  end if;
end $$;

-- ---------------------------------------------------------------- grants
revoke execute on function public._rpt_shop(text), public._my_godowns(uuid) from public, anon, authenticated;
revoke execute on function
  public.rpt_stock_ledger(uuid, uuid, date, date), public.rpt_stock_summary(date, date, uuid), public.rpt_low_stock(uuid),
  public.rpt_slow_moving(int, date, uuid), public.rpt_purchase_analysis(date, date, text), public.rpt_sales_analysis(date, date, text, text),
  public.rpt_daily_sales(date, date), public.dashboard_summary(date), public.my_alerts(date)
  from public, anon;
grant execute on function
  public.rpt_stock_ledger(uuid, uuid, date, date), public.rpt_stock_summary(date, date, uuid), public.rpt_low_stock(uuid),
  public.rpt_slow_moving(int, date, uuid), public.rpt_purchase_analysis(date, date, text), public.rpt_sales_analysis(date, date, text, text),
  public.rpt_daily_sales(date, date), public.dashboard_summary(date), public.my_alerts(date)
  to authenticated;
