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
select pg_temp.mkuser('sales_a', 'test.sales.a', 'user', 'shop_a', 'Sales User');
select pg_temp.mkuser('sales_g2', 'test.sales.g2', 'user', 'shop_a', 'Sales User');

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
insert into public.sub_locations (shop_id, godown_id, code, name) values (pg_temp.id('shop_a'), pg_temp.id('g1_a'), 'R1', 'Rack 1');
insert into ids select 'r1', id from public.sub_locations where code = 'R1' and shop_id in (pg_temp.id('shop_a'), pg_temp.id('shop_b'));
insert into public.items (shop_id, code, name, uom_id, sale_price)
  select u.shop_id, x.code, x.name, u.id, x.price
  from public.uoms u, (values ('IT1', 'Cloth', 150), ('IT2', 'Thread', 70)) x(code, name, price)
  where u.shop_id = pg_temp.id('shop_a');
insert into public.items (shop_id, code, name, uom_id) select shop_id, 'BIT', 'Shop B item', id from public.uoms where shop_id = pg_temp.id('shop_b');
insert into ids select 'it1', id from public.items where code = 'IT1' and shop_id in (pg_temp.id('shop_a'), pg_temp.id('shop_b'));
insert into ids select 'it2', id from public.items where code = 'IT2' and shop_id in (pg_temp.id('shop_a'), pg_temp.id('shop_b'));
insert into ids select 'bit', id from public.items where code = 'BIT' and shop_id in (pg_temp.id('shop_a'), pg_temp.id('shop_b'));
insert into public.suppliers (shop_id, code, name) values (pg_temp.id('shop_a'), 'SA1', 'Supplier A');
insert into public.customers (shop_id, code, name, opening_balance, opening_balance_side, credit_limit)
  values (pg_temp.id('shop_a'), 'CA1', 'Ali Traders', 800, 'Dr', 1000), (pg_temp.id('shop_b'), 'CB1', 'Customer B', 0, 'Dr', 0);
insert into ids select 'cus_a', id from public.customers where code = 'CA1' and shop_id in (pg_temp.id('shop_a'), pg_temp.id('shop_b'));
insert into ids select 'cus_b', id from public.customers where code = 'CB1' and shop_id in (pg_temp.id('shop_a'), pg_temp.id('shop_b'));
insert into ids select 'walkin_a', id from public.customers where code = 'WALKIN' and shop_id = pg_temp.id('shop_a');
insert into public.user_godowns (user_id, shop_id, godown_id) values (pg_temp.id('sales_g2'), pg_temp.id('shop_a'), pg_temp.id('g2_a'));

select is((select count(*)::int from public.customers where code = 'WALKIN' and shop_id in (pg_temp.id('shop_a'), pg_temp.id('shop_b'))), 2,
  'every new shop gets a walk-in customer');

-- stock: IT1 10 @100 on rack R1, IT2 5 @50 without rack
select pg_temp.login('admin_a');
select public.post_grn(public.save_grn(
  jsonb_build_object('supplier_id', (select id from public.suppliers where code = 'SA1' and shop_id = pg_temp.id('shop_a')), 'godown_id', pg_temp.id('g1_a')),
  jsonb_build_array(
    jsonb_build_object('item_id', pg_temp.id('it1'), 'sub_location_id', pg_temp.id('r1'), 'qty', 10, 'unit_price', 100),
    jsonb_build_object('item_id', pg_temp.id('it2'), 'qty', 5, 'unit_price', 50))));

-- ---------- credit invoice ----------
insert into ids select 'si1', public.save_sales_invoice(
  jsonb_build_object('doc_date', '2026-12-05', 'customer_id', pg_temp.id('cus_a'), 'godown_id', pg_temp.id('g1_a'),
                     'payment_type', 'credit', 'amount_received', 100),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it1'), 'sub_location_id', pg_temp.id('r1'), 'qty', 4, 'unit_price', 150, 'discount_pct', 10, 'tax_pct', 17)));
select matches((select doc_no from public.sales_invoice_header where id = pg_temp.id('si1')), '^SI-TSA-2026-\d{5}$', 'draft gets an SI number');
select results_eq(
  $$select gross_amount, discount_amount, tax_amount, net_amount, amount_received, balance_amount from public.sales_invoice_header where id = pg_temp.id('si1')$$,
  $$values (600.00::numeric, 60.00::numeric, 91.80::numeric, 631.80::numeric, 100.00::numeric, 531.80::numeric)$$,
  'invoice totals and balance');
select is((select unit_cost from public.sales_invoice_lines where invoice_id = pg_temp.id('si1')), null, 'no cost before posting');
select results_eq($$select balance, exceeds from public.customer_credit_status(pg_temp.id('cus_a'), 531.80)$$,
  $$values (800.00::numeric, true)$$, 'credit status warns before posting');
select throws_ok(format($$select public.save_sales_invoice(%L, %L)$$,
  jsonb_build_object('id', pg_temp.id('si1'), 'customer_id', pg_temp.id('cus_a'), 'godown_id', pg_temp.id('g1_a'), 'payment_type', 'credit', 'amount_received', 5000),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it1'), 'sub_location_id', pg_temp.id('r1'), 'qty', 4, 'unit_price', 150))),
  '22023', null, 'cannot receive more than the invoice total');

select is(public.post_sales_invoice(pg_temp.id('si1')), (select doc_no from public.sales_invoice_header where id = pg_temp.id('si1')), 'invoice posts');
select results_eq($$select unit_cost, cost_amount from public.sales_invoice_lines where invoice_id = pg_temp.id('si1')$$,
  $$values (100.0000::numeric, 400.00::numeric)$$, 'line cost at moving average');
select is((select cost_amount from public.sales_invoice_header where id = pg_temp.id('si1')), 400.00, 'invoice cost total for gross profit');
select ok((select credit_limit_exceeded from public.sales_invoice_header where id = pg_temp.id('si1')), 'credit limit breach recorded (warning, not block)');
select is((select qty from public.stock_balance where item_id = pg_temp.id('it1') and sub_location_id = pg_temp.id('r1')), 6.000, 'stock out of rack R1');
select is((select avg_cost from public.item_costs where item_id = pg_temp.id('it1')), 100.0000, 'a sale does not change the average');
select is(public.get_party_balance('customer', pg_temp.id('cus_a')), 1331.80, 'customer: 800 + 631.80 - 100 received');
select is((select count(*)::int from public.party_ledger where doc_id = pg_temp.id('si1')), 2, 'debit for the sale and credit for the receipt');
select throws_ok($$select public.post_sales_invoice(pg_temp.id('si1'))$$, '55000', null, 'cannot post twice');
select pg_temp.logout();
select throws_ok($$update public.sales_invoice_header set remarks = 'x' where id = pg_temp.id('si1')$$, '55000', null, 'posted invoice is read-only');
select throws_ok($$delete from public.sales_invoice_lines where invoice_id = pg_temp.id('si1')$$, '55000', null, 'posted lines are read-only');
select pg_temp.login('admin_a');

-- ---------- walk-in cash sale ----------
insert into ids select 'si_walk', public.save_sales_invoice(
  jsonb_build_object('godown_id', pg_temp.id('g1_a'), 'payment_type', 'cash', 'walkin_name', 'Bilal'),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'qty', 2, 'unit_price', 70)));
select results_eq($$select customer_id, amount_received, balance_amount from public.sales_invoice_header where id = pg_temp.id('si_walk')$$,
  $$values (pg_temp.id('walkin_a'), 140.00::numeric, 0.00::numeric)$$, 'no customer = walk-in, cash received in full');
select lives_ok($$select public.post_sales_invoice(pg_temp.id('si_walk'))$$, 'walk-in cash sale posts');
select is(public.get_party_balance('customer', pg_temp.id('walkin_a')), 0.00, 'walk-in balance stays zero');
select throws_ok(format($$select public.save_sales_invoice(%L, '[]')$$, jsonb_build_object('godown_id', pg_temp.id('g1_a'), 'payment_type', 'credit')),
  '22023', null, 'walk-in sales must be cash');

-- ---------- stock blocking ----------
insert into ids select 'si_short', public.save_sales_invoice(
  jsonb_build_object('customer_id', pg_temp.id('cus_a'), 'godown_id', pg_temp.id('g1_a'), 'payment_type', 'credit'),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'qty', 4, 'unit_price', 70)));
select throws_ok($$select public.post_sales_invoice(pg_temp.id('si_short'))$$, 'P0001', null, 'sale blocked when stock is short (3 left)');
select is((select status::text from public.sales_invoice_header where id = pg_temp.id('si_short')), 'draft', 'failed post leaves the draft');
insert into ids select 'si_norack', public.save_sales_invoice(
  jsonb_build_object('customer_id', pg_temp.id('cus_a'), 'godown_id', pg_temp.id('g1_a'), 'payment_type', 'credit'),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it1'), 'qty', 1, 'unit_price', 150)));
select throws_ok($$select public.post_sales_invoice(pg_temp.id('si_norack'))$$, 'P0001', null, 'stock is checked at the chosen rack');
select pg_temp.logout();
update public.settings set allow_negative_stock = true where shop_id = pg_temp.id('shop_a');
select pg_temp.login('admin_a');
select lives_ok($$select public.post_sales_invoice(pg_temp.id('si_short'))$$, 'allowed when the shop allows negative stock');
select is((select qty from public.stock_balance where item_id = pg_temp.id('it2') and sub_location_id is null), -1.000, 'stock went negative');
select pg_temp.logout();
update public.settings set allow_negative_stock = false where shop_id = pg_temp.id('shop_a');
select pg_temp.login('admin_a');
select lives_ok($$select public.cancel_document('SI', pg_temp.id('si_norack'))$$, 'admin cancels a draft invoice');
select throws_ok($$select public.post_sales_invoice(pg_temp.id('si_norack'))$$, '55000', null, 'cancelled invoice cannot be posted');
update public.sales_invoice_header set status = 'posted' where id = pg_temp.id('si_norack');
select is((select status::text from public.sales_invoice_header where id = pg_temp.id('si_norack')), 'cancelled', 'cancelled invoice cannot be changed through the API');
insert into ids select 'si_x', public.save_sales_invoice(jsonb_build_object('godown_id', pg_temp.id('g1_a'), 'payment_type', 'cash'), '[]');
select throws_ok($$update public.sales_invoice_header set status = 'posted' where id = pg_temp.id('si_x')$$, '42501', null, 'client cannot set status');

-- ---------- sales return ----------
insert into ids select 'sr1', public.save_sales_return(
  jsonb_build_object('doc_date', '2026-12-06', 'invoice_id', pg_temp.id('si1'), 'reason', 'Customer changed mind'),
  jsonb_build_array(jsonb_build_object('invoice_line_id', (select id from public.sales_invoice_lines where invoice_id = pg_temp.id('si1')), 'qty', 3)));
select matches((select doc_no from public.sales_return_header where id = pg_temp.id('sr1')), '^SR-TSA-2026-\d{5}$', 'return gets an SR number');
select results_eq($$select customer_id, net_amount, cost_amount from public.sales_return_header where id = pg_temp.id('sr1')$$,
  $$values (pg_temp.id('cus_a'), 473.85::numeric, 300.00::numeric)$$, 'return amount at invoice price, cost at invoice cost');
select throws_ok(format($$select public.save_sales_return(%L, '[]')$$, jsonb_build_object('invoice_id', pg_temp.id('si_norack'), 'reason', 'x')),
  '22023', null, 'cannot return against an invoice that is not posted');
select throws_ok(format($$select public.save_sales_return(%L, '[]')$$, jsonb_build_object('invoice_id', pg_temp.id('si1'), 'reason', '')),
  '23514', null, 'reason is required');
select throws_ok(format($$select public.save_sales_return(%L, %L)$$, jsonb_build_object('invoice_id', pg_temp.id('si1'), 'reason', 'x'),
  jsonb_build_array(jsonb_build_object('invoice_line_id', (select id from public.sales_invoice_lines where invoice_id = pg_temp.id('si1')), 'qty', 5))),
  '22023', null, 'cannot return more than sold');
select lives_ok($$select public.post_sales_return(pg_temp.id('sr1'))$$, 'return posts');
select is((select qty from public.stock_balance where item_id = pg_temp.id('it1') and sub_location_id = pg_temp.id('r1')), 9.000, 'stock back on rack R1');
select is(public.get_party_balance('customer', pg_temp.id('cus_a')), 1137.95, 'customer credited 473.85 (1331.80 + 280 credit sale - 473.85)');
select is((select returnable from public.invoice_returnable(pg_temp.id('si1'))), 1.000, 'one unit still returnable');
insert into ids select 'sr2', public.save_sales_return(jsonb_build_object('invoice_id', pg_temp.id('si1'), 'reason', 'x'),
  jsonb_build_array(jsonb_build_object('invoice_line_id', (select id from public.sales_invoice_lines where invoice_id = pg_temp.id('si1')), 'qty', 1)));
insert into ids select 'sr3', public.save_sales_return(jsonb_build_object('invoice_id', pg_temp.id('si1'), 'reason', 'x'),
  jsonb_build_array(jsonb_build_object('invoice_line_id', (select id from public.sales_invoice_lines where invoice_id = pg_temp.id('si1')), 'qty', 1)));
select lives_ok($$select public.post_sales_return(pg_temp.id('sr2'))$$, 'first of two drafts posts');
select throws_ok($$select public.post_sales_return(pg_temp.id('sr3'))$$, '22023', null, 'second over-return refused at posting');

select is((select count(*)::int from public.check_balances(pg_temp.id('shop_a'))), 0, 'ledgers and balances agree');
select is((select count(distinct doc_no)::int from public.sales_invoice_header), (select count(*)::int from public.sales_invoice_header), 'no duplicate invoice numbers');

-- ---------- rights ----------
select pg_temp.login('sales_a');
insert into ids select 'si_sales', public.save_sales_invoice(
  jsonb_build_object('customer_id', pg_temp.id('cus_a'), 'godown_id', pg_temp.id('g1_a'), 'payment_type', 'cash'),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it1'), 'sub_location_id', pg_temp.id('r1'), 'qty', 1, 'unit_price', 150)));
select throws_ok($$select public.cancel_document('SI', pg_temp.id('si_sales'))$$, '42501', null, 'Sales User cannot cancel (no Delete right)');
select lives_ok($$select public.post_sales_invoice(pg_temp.id('si_sales'))$$, 'Sales User posts an invoice');
select ok((select count(*) from public.party_ledger where party_type = 'customer') > 0, 'Sales User sees customer ledger');
select is((select count(*)::int from public.party_ledger where party_type = 'supplier'), 0, 'but not the supplier ledger');

select pg_temp.login('store_a');
select is((select count(*)::int from public.sales_invoice_header), 0, 'Store Keeper has no sales rights');
select throws_ok($$select public.post_sales_invoice(pg_temp.id('si_sales'))$$, '42501', null, 'Store Keeper cannot post sales');

select pg_temp.login('viewer_a');
select ok((select count(*) from public.sales_invoice_header) > 0, 'Viewer reads invoices');
select throws_ok(format($$select public.save_sales_invoice(%L, '[]')$$, jsonb_build_object('godown_id', pg_temp.id('g1_a'))),
  '42501', null, 'Viewer cannot create an invoice');

select pg_temp.login('sales_g2');
select is((select count(*)::int from public.sales_invoice_header), 0, 'user limited to G2 sees no G1 invoices');
select throws_ok(format($$select public.save_sales_invoice(%L, '[]')$$, jsonb_build_object('godown_id', pg_temp.id('g1_a'))),
  '42501', null, 'cannot invoice from G1');

-- ---------- cross-shop ----------
select pg_temp.login('admin_b');
select is((select count(*)::int from public.sales_invoice_header), 0, 'Shop B sees no Shop A invoices');
select is((select count(*)::int from public.sales_return_header), 0, 'no Shop A sales returns');
select is((select count(*)::int from public.party_ledger), 0, 'no Shop A customer ledger');
select throws_ok($$select public.post_sales_invoice(pg_temp.id('si_short'))$$, 'P0002', null, 'cannot post a Shop A invoice');
select throws_ok($$select public.cancel_document('SR', pg_temp.id('sr3'))$$, 'P0002', null, 'cannot cancel a Shop A return');
select throws_ok(format($$select public.save_sales_invoice(%L, '[]')$$,
  jsonb_build_object('customer_id', pg_temp.id('cus_a'), 'godown_id', pg_temp.id('g1_b'), 'payment_type', 'cash')),
  '23503', null, 'cannot sell to a Shop A customer');
select throws_ok(format($$select public.save_sales_invoice(%L, %L)$$,
  jsonb_build_object('customer_id', pg_temp.id('cus_b'), 'godown_id', pg_temp.id('g1_b'), 'payment_type', 'cash'),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it1'), 'qty', 1))),
  '22023', null, 'cannot sell a Shop A item');
select throws_ok(format($$select public.save_sales_return(%L, '[]')$$, jsonb_build_object('invoice_id', pg_temp.id('si1'), 'reason', 'x')),
  '22023', null, 'cannot return against a Shop A invoice');
select is((select count(*)::int from public.customer_credit_status(pg_temp.id('cus_a'))), 0, 'cannot read a Shop A customer credit status');
insert into ids select 'si_b', public.save_sales_invoice(
  jsonb_build_object('godown_id', pg_temp.id('g1_b'), 'payment_type', 'cash'), '[]');
select is((select doc_no from public.sales_invoice_header where id = pg_temp.id('si_b')), 'SI-TSB-2026-00001', 'Shop B numbering is separate');

select * from finish();
rollback;
