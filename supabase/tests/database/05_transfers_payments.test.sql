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

-- purchases: GRN1 2026-09-01 = 2000 (IT1 10@100 on R1, IT2 20@50 loose), GRN2 2026-11-20 = 200 (IT2 4@50)
select pg_temp.login('admin_a');
insert into ids select 'grn1', public.save_grn(
  jsonb_build_object('doc_date', '2026-09-01', 'supplier_id', pg_temp.id('sup_a'), 'godown_id', pg_temp.id('g1_a')),
  jsonb_build_array(
    jsonb_build_object('item_id', pg_temp.id('it1'), 'sub_location_id', pg_temp.id('r1'), 'qty', 10, 'unit_price', 100),
    jsonb_build_object('item_id', pg_temp.id('it2'), 'qty', 20, 'unit_price', 50)));
select public.post_grn(pg_temp.id('grn1'));
insert into ids select 'grn2', public.save_grn(
  jsonb_build_object('doc_date', '2026-11-20', 'supplier_id', pg_temp.id('sup_a'), 'godown_id', pg_temp.id('g1_a')),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'qty', 4, 'unit_price', 50)));
select public.post_grn(pg_temp.id('grn2'));

create function pg_temp.qty(p_item text, p_godown text, p_rack text default null) returns numeric language sql as $$
  select coalesce(sum(qty), 0) from public.stock_balance
  where item_id = pg_temp.id(p_item) and godown_id = pg_temp.id(p_godown)
    and sub_location_id is not distinct from pg_temp.id(p_rack)
$$;
grant execute on function pg_temp.qty(text, text, text) to authenticated;

-- ---------- stock transfer, single step ----------
select pg_temp.login('store_a');
insert into ids select 'st1', public.save_stock_transfer(
  jsonb_build_object('doc_date', '2026-12-02', 'from_godown_id', pg_temp.id('g1_a'), 'to_godown_id', pg_temp.id('g2_a')),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it1'), 'from_sub_location_id', pg_temp.id('r1'),
                                       'to_sub_location_id', pg_temp.id('r2'), 'qty', 4)));
select matches((select doc_no from public.stock_transfer_header where id = pg_temp.id('st1')), '^ST-TSA-2026-\d{5}$', 'draft gets an ST number');
select is((select total_qty from public.stock_transfer_header where id = pg_temp.id('st1')), 4.000, 'header total qty from lines');
select is(public.post_stock_transfer(pg_temp.id('st1')), (select doc_no from public.stock_transfer_header where id = pg_temp.id('st1')),
  'store keeper posts a transfer');
select is(pg_temp.qty('it1', 'g1_a', 'r1'), 6.000, 'out of G1 rack R1');
select is(pg_temp.qty('it1', 'g2_a', 'r2'), 4.000, 'into G2 rack R2');
select results_eq($$select unit_cost from public.stock_transfer_lines where transfer_id = pg_temp.id('st1')$$,
  $$values (100.0000::numeric)$$, 'moves at average cost');
select results_eq($$select total_value, received_at is not null from public.stock_transfer_header where id = pg_temp.id('st1')$$,
  $$values (400.00::numeric, true)$$, 'value recorded, single step is received at once');
select is((select avg_cost from public.item_costs where item_id = pg_temp.id('it1')), 100.0000, 'a transfer does not change the average');
select throws_ok($$select public.post_stock_transfer(pg_temp.id('st1'))$$, '55000', null, 'cannot post twice');
select pg_temp.logout();
select throws_ok($$update public.stock_transfer_header set remarks = 'x' where id = pg_temp.id('st1')$$, '55000', null, 'posted transfer is read-only');
select throws_ok($$delete from public.stock_transfer_lines where transfer_id = pg_temp.id('st1')$$, '55000', null, 'posted transfer lines are read-only');
select pg_temp.login('store_a');

-- rack to loose in the same godown is fine; the same place is not
insert into ids select 'st_rack', public.save_stock_transfer(
  jsonb_build_object('doc_date', '2026-12-02', 'from_godown_id', pg_temp.id('g1_a'), 'to_godown_id', pg_temp.id('g1_a')),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it1'), 'from_sub_location_id', pg_temp.id('r1'), 'qty', 1)));
select lives_ok($$select public.post_stock_transfer(pg_temp.id('st_rack'))$$, 'rack to loose within a godown');
select is(pg_temp.qty('it1', 'g1_a', 'r1'), 5.000, 'rack R1 down by 1');
select is(pg_temp.qty('it1', 'g1_a'), 1.000, 'loose stock up by 1');
select throws_ok(format($$select public.save_stock_transfer(%L, %L)$$,
  jsonb_build_object('from_godown_id', pg_temp.id('g1_a'), 'to_godown_id', pg_temp.id('g1_a')),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it1'), 'qty', 1))),
  '22023', null, 'source and destination cannot be the same place');
select throws_ok(format($$select public.save_stock_transfer(%L, %L)$$,
  jsonb_build_object('from_godown_id', pg_temp.id('g1_a'), 'to_godown_id', pg_temp.id('g2_a')),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it1'), 'to_sub_location_id', pg_temp.id('r1'), 'qty', 1))),
  '22023', null, 'destination rack must be in the destination godown');
insert into ids select 'st_short', public.save_stock_transfer(
  jsonb_build_object('from_godown_id', pg_temp.id('g1_a'), 'to_godown_id', pg_temp.id('g2_a')),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it1'), 'from_sub_location_id', pg_temp.id('r1'), 'qty', 50)));
select throws_ok($$select public.post_stock_transfer(pg_temp.id('st_short'))$$, 'P0001', null, 'transfer blocked when stock is short');
select is((select status::text from public.stock_transfer_header where id = pg_temp.id('st_short')), 'draft', 'failed post leaves the draft');

-- ---------- two-step transfer ----------
insert into ids select 'st2', public.save_stock_transfer(
  jsonb_build_object('doc_date', '2026-12-03', 'from_godown_id', pg_temp.id('g1_a'), 'to_godown_id', pg_temp.id('g2_a'), 'two_step', true),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'qty', 5)));
select lives_ok($$select public.post_stock_transfer(pg_temp.id('st2'))$$, 'dispatch a two-step transfer');
select is(pg_temp.qty('it2', 'g1_a'), 19.000, 'dispatched stock leaves G1');
select is(pg_temp.qty('it2', 'g2_a'), 0.000, 'not in G2 until received');
select is((select received_at from public.stock_transfer_header where id = pg_temp.id('st2')), null, 'in transit');
select pg_temp.login('admin_a');
select is((select count(*)::int from public.check_balances(pg_temp.id('shop_a'))), 0, 'balances agree while in transit');
select pg_temp.login('store_g1');
select throws_ok($$select public.receive_stock_transfer(pg_temp.id('st2'))$$, '42501', null, 'user without G2 cannot receive');
select pg_temp.login('store_a');
select lives_ok($$select public.receive_stock_transfer(pg_temp.id('st2'))$$, 'receive at G2');
select is(pg_temp.qty('it2', 'g2_a'), 5.000, 'received into G2');
select throws_ok($$select public.receive_stock_transfer(pg_temp.id('st2'))$$, '55000', null, 'cannot receive twice');
select throws_ok($$select public.receive_stock_transfer(pg_temp.id('st1'))$$, '55000', null, 'single-step transfer has nothing to receive');

-- ---------- godown rights ----------
select pg_temp.login('store_g1');
select throws_ok(format($$select public.save_stock_transfer(%L, '[]')$$,
  jsonb_build_object('from_godown_id', pg_temp.id('g2_a'), 'to_godown_id', pg_temp.id('g1_a'))),
  '42501', null, 'cannot transfer out of a godown you cannot use');
insert into ids select 'st_g1', public.save_stock_transfer(
  jsonb_build_object('from_godown_id', pg_temp.id('g1_a'), 'to_godown_id', pg_temp.id('g2_a')),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'qty', 1)));
select throws_ok($$select public.post_stock_transfer(pg_temp.id('st_g1'))$$, '42501', null, 'single step needs the receiving godown too');
select throws_ok($$select public.cancel_document('ST', pg_temp.id('st_g1'))$$, '42501', null, 'store keeper has no Delete right');
select pg_temp.login('admin_a');
select lives_ok($$select public.cancel_document('ST', pg_temp.id('st_g1'))$$, 'admin cancels the draft');
select is((select status::text from public.stock_transfer_header where id = pg_temp.id('st_g1')), 'cancelled', 'transfer cancelled');

-- ---------- stock adjustment ----------
select pg_temp.login('store_a');
select throws_ok(format($$select public.save_stock_adjustment(%L, '[]')$$,
  jsonb_build_object('godown_id', pg_temp.id('g1_a'), 'kind', 'count', 'reason', ' ')),
  '23514', null, 'a reason is required');
insert into ids select 'sa_count', public.save_stock_adjustment(
  jsonb_build_object('doc_date', '2026-12-04', 'godown_id', pg_temp.id('g1_a'), 'kind', 'count', 'reason', 'Monthly count'),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it1'), 'sub_location_id', pg_temp.id('r1'), 'counted_qty', 4)));
select matches((select doc_no from public.stock_adjustment_header where id = pg_temp.id('sa_count')), '^SA-TSA-2026-\d{5}$', 'draft gets an SA number');
select throws_ok($$select public.post_stock_adjustment(pg_temp.id('sa_count'))$$, '42501', null, 'store keeper cannot approve an adjustment');
select pg_temp.login('admin_a');
select lives_ok($$select public.post_stock_adjustment(pg_temp.id('sa_count'))$$, 'admin approves (posts) the count');
select results_eq($$select system_qty, qty_change, value from public.stock_adjustment_lines where adjustment_id = pg_temp.id('sa_count')$$,
  $$values (5.000::numeric, -1.000::numeric, -100.00::numeric)$$, 'count works out the difference from system stock');
select is(pg_temp.qty('it1', 'g1_a', 'r1'), 4.000, 'rack R1 now matches the count');
select is((select total_value from public.stock_adjustment_header where id = pg_temp.id('sa_count')), -100.00, 'loss value on the header');

insert into ids select 'sa_damage', public.save_stock_adjustment(
  jsonb_build_object('doc_date', '2026-12-04', 'godown_id', pg_temp.id('g1_a'), 'kind', 'damage', 'reason', 'Water damage'),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'qty_change', -2)));
select lives_ok($$select public.post_stock_adjustment(pg_temp.id('sa_damage'))$$, 'damage write-off');
select is(pg_temp.qty('it2', 'g1_a'), 17.000, 'damaged stock removed');
insert into ids select 'sa_open', public.save_stock_adjustment(
  jsonb_build_object('doc_date', '2026-12-04', 'godown_id', pg_temp.id('g1_a'), 'kind', 'opening', 'reason', 'Opening stock'),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'qty_change', 10, 'unit_cost', 80)));
select lives_ok($$select public.post_stock_adjustment(pg_temp.id('sa_open'))$$, 'opening stock in at a given cost');
select results_eq($$select qty_change, unit_cost, value from public.stock_adjustment_lines where adjustment_id = pg_temp.id('sa_open')$$,
  $$values (10.000::numeric, 80.0000::numeric, 800.00::numeric)$$, 'opening line value');
select is(pg_temp.qty('it2', 'g1_a'), 27.000, 'opening stock added');
insert into ids select 'sa_big', public.save_stock_adjustment(
  jsonb_build_object('godown_id', pg_temp.id('g1_a'), 'kind', 'expiry', 'reason', 'Expired'),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it1'), 'qty_change', -100)));
select throws_ok($$select public.post_stock_adjustment(pg_temp.id('sa_big'))$$, 'P0001', null, 'cannot write off more than in stock');
select throws_ok(format($$select public.save_stock_adjustment(%L, %L)$$,
  jsonb_build_object('godown_id', pg_temp.id('g1_a'), 'reason', 'x'),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it1'), 'qty_change', 0))),
  '23514', null, 'a line needs a count or a change');

-- ---------- sales for the customer side ----------
insert into ids select 'si1', public.save_sales_invoice(
  jsonb_build_object('doc_date', '2026-10-01', 'customer_id', pg_temp.id('cus_a'), 'godown_id', pg_temp.id('g1_a'), 'payment_type', 'credit'),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'qty', 2, 'unit_price', 100)));
select public.post_sales_invoice(pg_temp.id('si1'));
insert into ids select 'si2', public.save_sales_invoice(
  jsonb_build_object('doc_date', '2026-12-01', 'customer_id', pg_temp.id('cus_a'), 'godown_id', pg_temp.id('g1_a'),
                     'payment_type', 'credit', 'amount_received', 50),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'qty', 3, 'unit_price', 100)));
select public.post_sales_invoice(pg_temp.id('si2'));

-- ---------- supplier payment ----------
select pg_temp.login('acct_a');
select results_eq($$select doc_no, outstanding from public.open_documents('supplier', pg_temp.id('sup_a'))$$,
  $$select doc_no, net_amount from public.grn_header where id in (pg_temp.id('grn1'), pg_temp.id('grn2')) order by doc_date$$,
  'open GRNs, oldest first');
select throws_ok(format($$select public.save_supplier_payment(%L, '[]')$$,
  jsonb_build_object('party_id', pg_temp.id('sup_a'), 'method', 'cheque', 'amount', 100)),
  '23514', null, 'a cheque needs its number');
select throws_ok(format($$select public.save_supplier_payment(%L, %L)$$,
  jsonb_build_object('party_id', pg_temp.id('sup_a'), 'amount', 100),
  jsonb_build_array(jsonb_build_object('doc_id', pg_temp.id('grn1'), 'amount', 150))),
  '22023', null, 'cannot allocate more than the payment');
insert into ids select 'sp_over', public.save_supplier_payment(
  jsonb_build_object('party_id', pg_temp.id('sup_a'), 'amount', 3000),
  jsonb_build_array(jsonb_build_object('doc_id', pg_temp.id('grn2'), 'amount', 250)));
select throws_ok($$select public.post_payment(pg_temp.id('sp_over'))$$, '22023', null, 'cannot allocate more than the GRN still owes');
insert into ids select 'sp1', public.save_supplier_payment(
  jsonb_build_object('doc_date', '2026-12-05', 'party_id', pg_temp.id('sup_a'), 'method', 'cheque', 'cheque_no', '000123',
                     'cheque_date', '2026-12-05', 'bank_name', 'HBL', 'amount', 1500),
  jsonb_build_array(jsonb_build_object('doc_id', pg_temp.id('grn1'), 'amount', 1200)));
select matches((select doc_no from public.supplier_payments where id = pg_temp.id('sp1')), '^SP-TSA-2026-\d{5}$', 'payment gets an SP number');
select is(public.post_payment(pg_temp.id('sp1')), (select doc_no from public.supplier_payments where id = pg_temp.id('sp1')), 'accountant posts the payment');
select is(public.grn_outstanding(pg_temp.id('grn1')), 800.00, 'GRN1 still owes 800');
select is(public.get_party_balance('supplier', pg_temp.id('sup_a')), -1700.00, 'supplier: -1000 - 2000 - 200 + 1500');
select pg_temp.logout();
select throws_ok($$delete from public.payment_allocations where payment_id = pg_temp.id('sp1')$$, '55000', null, 'posted allocations are read-only');
select throws_ok($$update public.supplier_payments set amount = 1 where id = pg_temp.id('sp1')$$, '55000', null, 'posted payment is read-only');
select pg_temp.login('acct_a');
select throws_ok(format($$select public.save_supplier_payment(%L, %L)$$,
  jsonb_build_object('party_id', pg_temp.id('sup_a'), 'amount', 100, 'is_refund', true),
  jsonb_build_array(jsonb_build_object('doc_id', pg_temp.id('grn2'), 'amount', 100))),
  '22023', null, 'a refund is not allocated');

-- ---------- customer receipt ----------
select pg_temp.login('sales_a');
select is(public.invoice_outstanding(pg_temp.id('si2')), 250.00, 'invoice 2 owes 300 - 50 received');
insert into ids select 'cr_over', public.save_customer_receipt(
  jsonb_build_object('party_id', pg_temp.id('cus_a'), 'amount', 400),
  jsonb_build_array(jsonb_build_object('doc_id', pg_temp.id('si2'), 'amount', 300)));
select throws_ok($$select public.post_receipt(pg_temp.id('cr_over'))$$, '22023', null, 'cannot allocate more than the invoice still owes');
insert into ids select 'cr1', public.save_customer_receipt(
  jsonb_build_object('doc_date', '2026-12-08', 'party_id', pg_temp.id('cus_a'), 'method', 'cash', 'amount', 400),
  jsonb_build_array(jsonb_build_object('doc_id', pg_temp.id('si1'), 'amount', 200)));
select lives_ok($$select public.post_receipt(pg_temp.id('cr1'))$$, 'sales user posts a receipt');
select is(public.invoice_outstanding(pg_temp.id('si1')), 0.00, 'invoice 1 settled');
select is(public.get_party_balance('customer', pg_temp.id('cus_a')), 550.00, 'customer: 500 + 200 + 300 - 50 - 400');
select is((select count(*)::int from public.open_documents('customer', pg_temp.id('cus_a'))), 1, 'only invoice 2 is still open');
select throws_ok($$select public.cancel_document('CR', pg_temp.id('cr_over'))$$, '42501', null, 'sales user cannot cancel');
select pg_temp.login('admin_a');
select lives_ok($$select public.cancel_document('CR', pg_temp.id('cr_over'))$$, 'admin cancels a draft receipt');
select throws_ok($$select public.cancel_document('CR', pg_temp.id('cr1'))$$, '55000', null, 'a posted receipt cannot be cancelled');

-- ---------- aging (as of 2026-12-10) ----------
select results_eq($$select balance, d0_30, d31_60, d61_90, d90_plus, overdue, due_7_days from public.party_aging('supplier', '2026-12-10')
                    where party_id = pg_temp.id('sup_a')$$,
  $$values (1700.00::numeric, 200.00::numeric, 0::numeric, 0::numeric, 1500.00::numeric, 1500.00::numeric, 0::numeric)$$,
  'payables aging: on-account 300 clears the opening first; buckets add to the balance');
select results_eq($$select balance, d0_30, d31_60, d61_90, d90_plus, overdue, due_7_days from public.party_aging('customer', '2026-12-10')
                    where party_id = pg_temp.id('cus_a')$$,
  $$values (550.00::numeric, 250.00::numeric, 0::numeric, 0::numeric, 300.00::numeric, 300.00::numeric, 250.00::numeric)$$,
  'receivables aging with due-in-7-days');
select is((select count(*)::int from public.party_aging('customer', '2026-12-10') where balance <> d0_30 + d31_60 + d61_90 + d90_plus), 0,
  'buckets always add up');
select results_eq($$select d0_30, d90_plus from public.party_aging('customer', '2026-10-31') where party_id = pg_temp.id('cus_a')$$,
  $$values (200.00::numeric, 500.00::numeric)$$, 'aging as of an earlier date ignores later documents');

-- refund to the customer
insert into ids select 'cr_ref', public.save_customer_receipt(
  jsonb_build_object('doc_date', '2026-12-09', 'party_id', pg_temp.id('cus_a'), 'amount', 100, 'is_refund', true), '[]');
select lives_ok($$select public.post_receipt(pg_temp.id('cr_ref'))$$, 'refund paid to the customer');
select is(public.get_party_balance('customer', pg_temp.id('cus_a')), 650.00, 'a refund debits the customer');

-- ---------- ledger report ----------
select results_eq($$select doc_type, debit, credit, balance from public.party_ledger_report('supplier', pg_temp.id('sup_a'), '2026-11-01', '2026-12-31') order by doc_date, seq$$,
  $$values ('OPEN'::text, null::numeric, null::numeric, -3000.00::numeric), ('GRN', 0.00, 200.00, -3200.00), ('SP', 1500.00, 0.00, -1700.00)$$,
  'supplier ledger: opening, running balance, closing');
select is((select balance from public.party_ledger_report('customer', pg_temp.id('cus_a'), '2026-01-01', '2026-12-31') order by doc_date desc, seq desc limit 1),
  650.00, 'customer ledger closes at the balance');

select is((select count(*)::int from public.check_balances(pg_temp.id('shop_a'))), 0, 'all balance checks pass');

select pg_temp.login('store_a');
select throws_ok($$select * from public.party_aging('customer', '2026-12-10')$$, '42501', null, 'aging needs the report right');
select pg_temp.login('store_g1');
select throws_ok($$select * from public.party_aging('supplier', '2026-12-10')$$, '42501', null, 'payables aging needs the report right');

-- ---------- viewer ----------
select pg_temp.login('viewer_a');
select is((select count(*)::int from public.stock_transfer_header), 5, 'viewer sees transfers');
select throws_ok(format($$select public.save_customer_receipt(%L, '[]')$$, jsonb_build_object('party_id', pg_temp.id('cus_a'), 'amount', 1)),
  '42501', null, 'viewer cannot create a receipt');

-- ---------- cross-shop ----------
select pg_temp.login('admin_b');
select is((select count(*)::int from public.stock_transfer_header), 0, 'Shop B sees no Shop A transfers');
select is((select count(*)::int from public.stock_adjustment_header), 0, 'no Shop A adjustments');
select is((select count(*)::int from public.supplier_payments), 0, 'no Shop A payments');
select is((select count(*)::int from public.customer_receipts), 0, 'no Shop A receipts');
select is((select count(*)::int from public.payment_allocations), 0, 'no Shop A allocations');
select is((select count(*)::int from public.party_aging('customer', '2026-12-10') where party_id = pg_temp.id('cus_a')), 0, 'no Shop A aging');
select is((select count(*)::int from public.party_ledger_report('customer', pg_temp.id('cus_a'), '2026-01-01', '2026-12-31') where doc_type <> 'OPEN'), 0,
  'no Shop A ledger rows');
select is((select count(*)::int from public.open_documents('customer', pg_temp.id('cus_a'))), 0, 'no Shop A open invoices');
select throws_ok($$select public.post_stock_transfer(pg_temp.id('st_short'))$$, 'P0002', null, 'cannot post a Shop A transfer');
select throws_ok($$select public.post_stock_adjustment(pg_temp.id('sa_big'))$$, 'P0002', null, 'cannot post a Shop A adjustment');
select throws_ok($$select public.post_payment(pg_temp.id('sp_over'))$$, 'P0002', null, 'cannot post a Shop A payment');
select throws_ok(format($$select public.save_customer_receipt(%L, '[]')$$, jsonb_build_object('party_id', pg_temp.id('cus_a'), 'amount', 1)),
  '23503', null, 'cannot receive from a Shop A customer');
select throws_ok(format($$select public.save_stock_transfer(%L, '[]')$$,
  jsonb_build_object('from_godown_id', pg_temp.id('g1_a'), 'to_godown_id', pg_temp.id('g1_b'))),
  '42501', null, 'cannot transfer between shops');

select * from finish();
rollback;
