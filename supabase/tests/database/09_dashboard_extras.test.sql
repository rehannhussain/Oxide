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

select pg_temp.mkuser('owner', 'test.owner', 'super_admin', 'none');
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

-- ---------- dashboard for a range ----------
select pg_temp.login('admin_a');
select is((public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') -> 'sales'), '{"amount": 850.00, "count": 2}'::jsonb, 'sales in range');
select is((public.dashboard_extras('2026-12-03', '2026-12-31', '2026-12-31') -> 'sales'), '{"amount": 400.00, "count": 1}'::jsonb, 'range start is respected');
select is((public.dashboard_extras('2026-12-01', '2026-12-02', '2026-12-31') -> 'sales' ->> 'amount')::numeric, 450.00, 'range end is respected');
select is((public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') -> 'purchases'), '{"amount": 2000.00, "count": 1}'::jsonb, 'purchases in range');
select is((public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') ->> 'received')::numeric, 200.00, 'received in range');
select is((public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') ->> 'paid')::numeric, 800.00, 'paid in range');
select is((public.dashboard_extras('2026-11-01', '2026-11-30', '2026-12-31') -> 'sales' ->> 'count')::int, 0, 'empty range has no sales');
select is((select jsonb_agg(t ->> 'code') from jsonb_array_elements(public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') -> 'top_items') t),
  '["IT1", "IT2"]'::jsonb, 'top items in range, by amount');
select throws_ok($$select public.dashboard_extras('2026-12-31', '2026-12-01')$$, '22023', null, 'start after end is refused');

-- 12 months
select is(jsonb_array_length(public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') -> 'monthly'), 12, '12 months');
select is((public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') -> 'monthly' -> 0 ->> 'month'), '2026-01', 'starts 11 months back');
select is((public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') -> 'monthly' -> 11), '{"month": "2026-12", "sales": 850.00, "purchases": 2000.00}'::jsonb,
  'this month: sales and purchases');
select is((public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') -> 'monthly' -> 10 ->> 'sales')::numeric, 0::numeric, 'months without sales are zero');

-- stock charts
select is((public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') -> 'stock_by_godown'),
  '[{"code": "G1", "name": "Main", "qty": 19.000, "value": 1100.00}, {"code": "G2", "name": "Second", "qty": 4.000, "value": 400.00}]'::jsonb, 'stock value by godown');
select is((public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') -> 'stock_by_category'),
  '[{"name": "No category", "qty": 23.000, "value": 1500.00}]'::jsonb, 'stock value by category');
select is((select sum((g ->> 'value')::numeric) from jsonb_array_elements(public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') -> 'stock_by_godown') g),
  (public.dashboard_summary('2026-12-31') -> 'stock' ->> 'value')::numeric, 'godown values add up to the stock value tile');

-- rights
select pg_temp.login('sales_a');
select ok(public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') ? 'sales', 'sales user sees sales');
select ok(not public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') ? 'purchases', 'sales user does not see purchases');
select is((public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') -> 'monthly' -> 11 -> 'purchases'), 'null'::jsonb, 'no purchase series without the GRN right');
select ok(not public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') ? 'stock_by_godown', 'no stock value without the cost right');
select pg_temp.login('store_g1');
select ok(not public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') ? 'sales', 'store keeper does not see sales');
select pg_temp.login('admin_b');
select is((public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') -> 'sales' ->> 'count')::int, 0, 'Shop B sees none of Shop A sales');
select is((public.dashboard_extras('2026-12-01', '2026-12-31', '2026-12-31') -> 'stock_by_godown'), '[{"code": "G1", "name": "Main", "qty": 0, "value": 0}]'::jsonb,
  'Shop B sees only its own godown');

-- ---------- all shops ----------
select throws_ok($$select * from public.all_shops_summary('2026-12-01', '2026-12-31')$$, '42501', null, 'a Shop Admin cannot see all shops');
select pg_temp.login('owner');
select results_eq($$select code, sales, sales_count, purchases, stock_value, payables, low_stock from public.all_shops_summary('2026-12-01', '2026-12-31')
                    where code in ('TSHOPA', 'TSHOPB') order by code$$,
  $$values ('TSHOPA'::text, 850.00::numeric, 2::bigint, 2000.00::numeric, 1500.00::numeric, 2200.00::numeric, 2::bigint),
           ('TSHOPB', 0, 0, 0, 0, 0, 0)$$, 'one row per shop with its totals');
select is((select receivables from public.all_shops_summary('2026-12-01', '2026-12-31') where code = 'TSHOPA'), 500.00, 'receivables per shop');
select pg_temp.logout();
select pg_temp.login('admin_a');
select is((select sum(balance) filter (where balance > 0) from public.party_aging('customer', '2026-12-31')), 500.00, 'matches the receivables aging report');
select is((select sum(balance) filter (where balance > 0) from public.party_aging('supplier', '2026-12-31')), 2200.00, 'matches the payables aging report');

-- ---------- low-stock email ----------
select throws_ok($$select * from public.low_stock_digest()$$, '42501', null, 'users cannot read the email digest');
select is((select count(*)::int from public.email_log), 0, 'shop admin reads the email log');
select throws_ok($$insert into public.email_log (shop_id, status) values (pg_temp.id('shop_a'), 'sent')$$, '42501', null, 'users cannot write the email log');
select pg_temp.logout();
update public.settings set low_stock_email_enabled = true, low_stock_email_to = 'owner@example.com' where shop_id = pg_temp.id('shop_a');
select is((select jsonb_array_length(items) from public.low_stock_digest() where shop_id = pg_temp.id('shop_a')), 2, 'digest lists the items at or below min');
select is((select items -> 0 ->> 'code' from public.low_stock_digest() where shop_id = pg_temp.id('shop_a')), 'IT1', '... in code order');
select is((select count(*)::int from public.low_stock_digest() where shop_id = pg_temp.id('shop_b')), 0, 'shops without the email switched on are skipped');
select is((select schedule from cron.job where jobname = 'low-stock-email'), '0 3 * * *', 'scheduled daily at 08:00 Pakistan time');
insert into public.email_log (shop_id, status, sent_to, items) values (pg_temp.id('shop_b'), 'sent', 'b@example.com', 1);
select pg_temp.login('admin_a');
select is((select count(*)::int from public.email_log), 0, 'Shop A cannot read Shop B email log');
select pg_temp.login('acct_a');
select is((select count(*)::int from public.email_log), 0, 'a user without the Settings right sees no email log');

select * from finish();
rollback;
