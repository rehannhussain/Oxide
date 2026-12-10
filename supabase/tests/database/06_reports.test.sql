begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ---------- fixtures (as postgres) ----------
create temp table ids (k text primary key, v uuid);
grant select, insert on ids to authenticated, anon;

insert into public.shops (code, name, doc_prefix) values ('TSHOPA', 'Shop A', 'TSA'), ('TSHOPB', 'Shop B', 'TSB');
insert into ids select 'shop_a', id from public.shops where code = 'TSHOPA';
insert into ids select 'shop_b', id from public.shops where code = 'TSHOPB';

create function pg_temp.mkuser(p_key text, p_username text, p_level public.user_level, p_shop text, p_role text default null)
returns void language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_username || '@shopstock.local', '', now(), now(), now());
  insert into public.profiles (id, username, full_name, level, shop_id, role_id, must_change_password)
  values (v, p_username, initcap(p_username), p_level,
          (select ids.v from ids where k = p_shop),
          (select r.id from public.roles r where r.name = p_role and r.shop_id = (select ids.v from ids where k = p_shop)),
          false);
  insert into ids values (p_key, v);
end $$;

select pg_temp.mkuser('admin_a', 'test.admin.a', 'shop_admin', 'shop_a');
select pg_temp.mkuser('admin_b', 'test.admin.b', 'shop_admin', 'shop_b');
select pg_temp.mkuser('viewer_a', 'test.viewer.a', 'user', 'shop_a', 'Viewer');
select pg_temp.mkuser('store_a', 'test.store.a', 'user', 'shop_a', 'Store Keeper');
select pg_temp.mkuser('store_g1', 'test.store.g1', 'user', 'shop_a', 'Store Keeper');
select pg_temp.mkuser('acct_a', 'test.acct.a', 'user', 'shop_a', 'Accountant');
select pg_temp.mkuser('sales_a', 'test.sales.a', 'user', 'shop_a', 'Sales User');

create function pg_temp.login(p_key text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', (select v from ids where k = p_key), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
create function pg_temp.id(p_key text) returns uuid language sql as $$ select v from ids where k = p_key $$;
grant execute on function pg_temp.login(text), pg_temp.logout(), pg_temp.id(text) to authenticated, anon;

-- masters
insert into public.uoms (shop_id, code, name) select v, 'PCS', 'Pieces' from ids where k in ('shop_a', 'shop_b');
insert into public.godowns (shop_id, code, name) select v, 'G1', 'Main' from ids where k in ('shop_a', 'shop_b');
insert into public.godowns (shop_id, code, name) select v, 'G2', 'Second' from ids where k = 'shop_a';
insert into ids select 'g1_a', id from public.godowns where code = 'G1' and shop_id = pg_temp.id('shop_a');
insert into ids select 'g2_a', id from public.godowns where code = 'G2' and shop_id = pg_temp.id('shop_a');
insert into ids select 'g1_b', id from public.godowns where code = 'G1' and shop_id = pg_temp.id('shop_b');
insert into public.sub_locations (shop_id, godown_id, code, name) values
  (pg_temp.id('shop_a'), pg_temp.id('g1_a'), 'R1', 'Rack 1'), (pg_temp.id('shop_a'), pg_temp.id('g2_a'), 'R2', 'Rack 2');
insert into ids select 'r1', id from public.sub_locations where code = 'R1' and shop_id = pg_temp.id('shop_a');
insert into ids select 'r2', id from public.sub_locations where code = 'R2' and shop_id = pg_temp.id('shop_a');
insert into public.items (shop_id, code, name, uom_id, sale_price)
  select u.shop_id, x.code, x.name, u.id, x.price
  from public.uoms u, (values ('IT1', 'Cloth', 150), ('IT2', 'Thread', 100)) x(code, name, price)
  where u.shop_id = pg_temp.id('shop_a');
insert into ids select 'it1', id from public.items where code = 'IT1' and shop_id = pg_temp.id('shop_a');
insert into ids select 'it2', id from public.items where code = 'IT2' and shop_id = pg_temp.id('shop_a');
insert into public.suppliers (shop_id, code, name, opening_balance, opening_balance_side, payment_terms_days)
  values (pg_temp.id('shop_a'), 'SA1', 'Supplier A', 1000, 'Cr', 30);
insert into ids select 'sup_a', id from public.suppliers where code = 'SA1' and shop_id = pg_temp.id('shop_a');
insert into public.customers (shop_id, code, name, opening_balance, opening_balance_side, payment_terms_days)
  values (pg_temp.id('shop_a'), 'CA1', 'Ali Traders', 500, 'Dr', 15);
insert into ids select 'cus_a', id from public.customers where code = 'CA1' and shop_id = pg_temp.id('shop_a');
insert into public.user_godowns (user_id, shop_id, godown_id) values (pg_temp.id('store_g1'), pg_temp.id('shop_a'), pg_temp.id('g1_a'));


insert into public.item_thresholds (shop_id, item_id, godown_id, min_level, max_level, reorder_qty) values
  (pg_temp.id('shop_a'), pg_temp.id('it1'), pg_temp.id('g1_a'), 5, 20, 10),
  (pg_temp.id('shop_a'), pg_temp.id('it2'), pg_temp.id('g1_a'), 50, 0, 0),
  (pg_temp.id('shop_a'), pg_temp.id('it1'), pg_temp.id('g2_a'), 0, 2, 0);

-- ---------- transactions (December 2026) ----------
select pg_temp.login('admin_a');
select public.post_grn(public.save_grn(
  jsonb_build_object('doc_date', '2026-12-01', 'supplier_id', pg_temp.id('sup_a'), 'godown_id', pg_temp.id('g1_a')),
  jsonb_build_array(
    jsonb_build_object('item_id', pg_temp.id('it1'), 'sub_location_id', pg_temp.id('r1'), 'qty', 10, 'unit_price', 100),
    jsonb_build_object('item_id', pg_temp.id('it2'), 'qty', 20, 'unit_price', 50))));
select public.post_sales_invoice(public.save_sales_invoice(
  jsonb_build_object('doc_date', '2026-12-02', 'godown_id', pg_temp.id('g1_a'), 'payment_type', 'cash'),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it1'), 'sub_location_id', pg_temp.id('r1'), 'qty', 3, 'unit_price', 150))));
insert into ids select 'si2', public.save_sales_invoice(
  jsonb_build_object('doc_date', '2026-12-03', 'customer_id', pg_temp.id('cus_a'), 'godown_id', pg_temp.id('g1_a'),
                     'payment_type', 'credit', 'amount_received', 100),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'qty', 4, 'unit_price', 100)));
select public.post_sales_invoice(pg_temp.id('si2'));
select public.post_sales_return(public.save_sales_return(
  jsonb_build_object('doc_date', '2026-12-04', 'invoice_id', pg_temp.id('si2'), 'reason', 'Faulty'),
  jsonb_build_array(jsonb_build_object('invoice_line_id', (select id from public.sales_invoice_lines where invoice_id = pg_temp.id('si2')), 'qty', 1))));
select public.post_stock_transfer(public.save_stock_transfer(
  jsonb_build_object('doc_date', '2026-12-05', 'from_godown_id', pg_temp.id('g1_a'), 'to_godown_id', pg_temp.id('g2_a')),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it1'), 'from_sub_location_id', pg_temp.id('r1'), 'qty', 4))));
select public.post_stock_adjustment(public.save_stock_adjustment(
  jsonb_build_object('doc_date', '2026-12-06', 'godown_id', pg_temp.id('g1_a'), 'kind', 'damage', 'reason', 'Wet'),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'qty_change', -1))));
select public.post_receipt(public.save_customer_receipt(
  jsonb_build_object('doc_date', '2026-12-07', 'party_id', pg_temp.id('cus_a'), 'amount', 200), '[]'));
select public.post_payment(public.save_supplier_payment(
  jsonb_build_object('doc_date', '2026-12-08', 'party_id', pg_temp.id('sup_a'), 'amount', 500), '[]'));
select public.post_payment(public.save_supplier_payment(
  jsonb_build_object('doc_date', '2026-12-08', 'party_id', pg_temp.id('sup_a'), 'amount', 300, 'method', 'cheque',
                     'cheque_no', '777', 'cheque_date', '2026-12-12'), '[]'));
select pg_temp.login('store_a');
select public.save_stock_adjustment(
  jsonb_build_object('doc_date', '2026-12-09', 'godown_id', pg_temp.id('g1_a'), 'kind', 'count', 'reason', 'Count'),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'counted_qty', 15)));

-- ---------- stock summary & ledger ----------
select pg_temp.login('admin_a');
select results_eq(
  $$select item_code, opening, purchased, sold, transfer_in, transfer_out, adjusted, closing, closing_value
    from public.rpt_stock_summary('2026-12-01', '2026-12-31') order by item_code$$,
  $$values ('IT1'::text, 0::numeric, 10.000::numeric, 3.000::numeric, 4.000::numeric, 4.000::numeric, 0::numeric, 7.000::numeric, 700.00::numeric),
           ('IT2', 0, 20.000, 3.000, 0, 0, -1.000, 16.000, 800.00)$$,
  'stock summary: movements by kind and closing value');
select is((select sum(closing) from public.rpt_stock_summary('2026-12-01', '2026-12-31')),
  (select sum(qty) from public.stock_balance where shop_id = pg_temp.id('shop_a')), 'summary closing equals stock on hand');
select results_eq($$select opening, closing from public.rpt_stock_summary('2026-12-03', '2026-12-31', pg_temp.id('g2_a'))$$,
  $$values (0::numeric, 4.000::numeric)$$, 'summary for one godown');
select results_eq($$select opening from public.rpt_stock_summary('2026-12-03', '2026-12-31') where item_code = 'IT1'$$,
  $$values (7.000::numeric)$$, 'opening is the stock before the period');
select is((select balance from public.rpt_stock_ledger(pg_temp.id('it1'), null, '2026-12-01', '2026-12-31') order by doc_date desc, seq desc limit 1),
  7.000, 'stock ledger closes at stock on hand');
select is((select balance from public.rpt_stock_ledger(pg_temp.id('it1'), pg_temp.id('g1_a'), '2026-12-03', '2026-12-31') where doc_type = 'OPEN'),
  7.000, 'stock ledger opening row for one godown');
select is((select count(*)::int from public.rpt_stock_ledger(pg_temp.id('it1'), pg_temp.id('g1_a'), '2026-12-01', '2026-12-31')), 4,
  'opening + GRN + sale + transfer out');

-- ---------- low stock & slow moving ----------
select results_eq($$select item_code, godown_code, qty, status, suggested_qty from public.rpt_low_stock() order by item_code, godown_code$$,
  $$values ('IT1'::text, 'G1'::text, 3.000::numeric, 'low'::text, 17.000::numeric), ('IT1', 'G2', 4.000, 'over', 0), ('IT2', 'G1', 16.000, 'low', 34.000)$$,
  'low stock: below min with suggested order (to max, or to min), and above max');
select is((select last_supplier from public.rpt_low_stock() where item_code = 'IT2'), 'Supplier A', 'last supplier for reordering');
select results_eq($$select item_code, sold_qty, last_sale from public.rpt_slow_moving(30, '2026-12-10') order by item_code$$,
  $$values ('IT1'::text, 3.000::numeric, '2026-12-02'::date), ('IT2', 3.000, '2026-12-03')$$, 'sales net of returns over the period');
select is((select count(*)::int from public.rpt_slow_moving(30, '2027-03-01') where sold_qty = 0), 2, 'nothing sold in the last 30 days of February');

-- ---------- purchase & sales analysis ----------
select results_eq($$select key_name, docs, purchases, net from public.rpt_purchase_analysis('2026-12-01', '2026-12-31', 'supplier')$$,
  $$values ('Supplier A'::text, 1::bigint, 2000.00::numeric, 2000.00::numeric)$$, 'purchases by supplier');
select results_eq($$select key_code, qty, net from public.rpt_purchase_analysis('2026-12-01', '2026-12-31', 'item') order by key_code$$,
  $$values ('IT1'::text, 10.000::numeric, 1000.00::numeric), ('IT2', 20.000, 1000.00)$$, 'purchases by item');
select results_eq(
  $$select key_code, sales, returns, net, revenue, cost, profit from public.rpt_sales_analysis('2026-12-01', '2026-12-31', 'customer', 'rpt_gross_profit') order by key_code$$,
  $$values ('CA1'::text, 400.00::numeric, 100.00::numeric, 300.00::numeric, 300.00::numeric, 150.00::numeric, 150.00::numeric),
           ('WALKIN', 450.00, 0, 450.00, 450.00, 300.00, 150.00)$$,
  'sales and gross profit by customer, net of returns');
select is((select sum(net) from public.rpt_sales_analysis('2026-12-01', '2026-12-31', 'item')),
  (select sum(net_amount) from public.sales_invoice_header where shop_id = pg_temp.id('shop_a') and status = 'posted')
  - (select sum(net_amount) from public.sales_return_header where shop_id = pg_temp.id('shop_a') and status = 'posted'),
  'item totals match the documents');
select results_eq($$select key_date, net from public.rpt_sales_analysis('2026-12-01', '2026-12-31', 'day') order by key_date$$,
  $$values ('2026-12-02'::date, 450.00::numeric), ('2026-12-03', 400.00), ('2026-12-04', -100.00)$$, 'sales by day (returns on their own day)');
select is((select margin_pct from public.rpt_sales_analysis('2026-12-01', '2026-12-31', 'invoice', 'rpt_gross_profit') where key_name = 'Ali Traders'), 50.00,
  'margin per invoice includes its returns');

-- ---------- daily sales / cash book ----------
select results_eq(
  $$select day, cash_sales, credit_sales, received_on_invoices, sales_returns, receipts_cash, payments_cash, payments_bank, net_cash
    from public.rpt_daily_sales('2026-12-01', '2026-12-08') where day in ('2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08') order by day$$,
  $$values ('2026-12-02'::date, 450.00::numeric, 0::numeric, 0::numeric, 0::numeric, 0::numeric, 0::numeric, 0::numeric, 450.00::numeric),
           ('2026-12-03', 0, 400.00, 100.00, 0, 0, 0, 0, 100.00),
           ('2026-12-04', 0, 0, 0, 100.00, 0, 0, 0, 0),
           ('2026-12-07', 0, 0, 0, 0, 200.00, 0, 0, 200.00),
           ('2026-12-08', 0, 0, 0, 0, 0, 500.00, 300.00, -500.00)$$,
  'cash book: cheques are not cash');
select is((select count(*)::int from public.rpt_daily_sales('2026-12-01', '2026-12-08')), 8, 'one row per day, empty days included');

-- ---------- dashboard & alerts ----------
select pg_temp.login('admin_a');
select ok(public.dashboard_summary('2026-12-10') ?& array['sales', 'purchases', 'money', 'stock', 'receivables', 'payables', 'pending'], 'admin sees every section');
select results_eq($$select (d -> 'stock' ->> 'value')::numeric, (d -> 'stock' ->> 'low')::int, (d -> 'stock' ->> 'over')::int,
                           (d -> 'sales' ->> 'month')::numeric, (d -> 'pending' ->> 'adjustments')::int
                    from public.dashboard_summary('2026-12-10') d$$,
  $$values (1500.00::numeric, 2, 1, 850.00::numeric, 1)$$, 'dashboard figures');
select is(jsonb_array_length(public.dashboard_summary('2026-12-10') -> 'sales_trend'), 30, '30-day trend');
select results_eq($$select kind, count(*)::int from public.my_alerts('2026-12-10') group by kind order by kind$$,
  $$values ('adjustment_pending'::text, 1), ('cheque_due', 1), ('low_stock', 2), ('over_max', 1), ('overdue_customer', 1), ('overdue_supplier', 1)$$, 'admin alerts');

select pg_temp.login('sales_a');
select ok(not (public.dashboard_summary('2026-12-10') ? 'purchases'), 'sales user does not see purchases');
select ok(public.dashboard_summary('2026-12-10') ? 'sales', 'sales user sees sales');
select is((select cost from public.rpt_sales_analysis('2026-12-01', '2026-12-31', 'customer') limit 1), null, 'sales user does not see cost');
select throws_ok($$select * from public.rpt_sales_analysis('2026-12-01', '2026-12-31', 'customer', 'rpt_gross_profit')$$, '42501', null,
  'gross profit report needs its own right');
select throws_ok($$select * from public.rpt_stock_summary('2026-12-01', '2026-12-31')$$, '42501', null, 'sales user has no stock summary');
select is((select count(*)::int from public.my_alerts('2026-12-10') where kind = 'adjustment_pending'), 0, 'no approval alerts without the Post right');

select pg_temp.login('store_g1');
select is((select sum(closing) from public.rpt_stock_summary('2026-12-01', '2026-12-31')), 19.000, 'G1-only user: summary leaves out G2');
select is((select count(*)::int from public.rpt_stock_ledger(pg_temp.id('it1'), pg_temp.id('g2_a'), '2026-12-01', '2026-12-31') where doc_type <> 'OPEN'), 0,
  'G1-only user cannot read the G2 stock ledger');
select ok(not (public.dashboard_summary('2026-12-10') ? 'sales'), 'store keeper does not see sales');
select is((public.dashboard_summary('2026-12-10') -> 'stock' ->> 'value')::numeric, 1100.00, 'stock value only for G1');

-- ---------- cross-shop ----------
select pg_temp.login('admin_b');
select is((select count(*)::int from public.rpt_stock_summary('2026-01-01', '2026-12-31')), 0, 'Shop B sees no Shop A stock');
select is((select count(*)::int from public.rpt_stock_ledger(pg_temp.id('it1'), null, '2026-01-01', '2026-12-31') where doc_type <> 'OPEN'), 0, 'no Shop A ledger');
select is((select count(*)::int from public.rpt_sales_analysis('2026-01-01', '2026-12-31', 'customer')), 0, 'no Shop A sales');
select is((select count(*)::int from public.rpt_purchase_analysis('2026-01-01', '2026-12-31', 'supplier')), 0, 'no Shop A purchases');
select is((select count(*)::int from public.rpt_low_stock()), 0, 'no Shop A low stock');
select is((select sum(cash_in)::numeric from public.rpt_daily_sales('2026-12-01', '2026-12-31')), 0::numeric, 'no Shop A cash');
select is((public.dashboard_summary('2026-12-10') -> 'stock' ->> 'value')::numeric, 0::numeric, 'no Shop A stock value');
select is((select count(*)::int from public.my_alerts('2026-12-10')), 0, 'no Shop A alerts');
select pg_temp.logout();
select throws_ok($$select public.dashboard_summary()$$, '22023', null, 'no shop, no dashboard');

select * from finish();
rollback;
