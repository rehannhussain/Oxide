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
select pg_temp.mkuser('store_g2', 'test.store.g2', 'user', 'shop_a', 'Store Keeper');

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
insert into public.sub_locations (shop_id, godown_id, code, name) values (pg_temp.id('shop_a'), pg_temp.id('g2_a'), 'R9', 'Rack 9');
insert into ids select 'r1', id from public.sub_locations where code = 'R1' and shop_id in (pg_temp.id('shop_a'), pg_temp.id('shop_b'));
insert into ids select 'r9', id from public.sub_locations where code = 'R9' and shop_id in (pg_temp.id('shop_a'), pg_temp.id('shop_b'));
insert into public.items (shop_id, code, name, uom_id, purchase_price, tax_pct)
  select u.shop_id, x.code, x.name, u.id, x.price, x.tax
  from public.uoms u, (values ('IT1', 'Cloth', 100, 17), ('IT2', 'Thread', 50, 0)) x(code, name, price, tax)
  where u.shop_id = pg_temp.id('shop_a');
insert into public.items (shop_id, code, name, uom_id) select shop_id, 'BIT', 'Shop B item', id from public.uoms where shop_id = pg_temp.id('shop_b');
insert into ids select 'it1', id from public.items where code = 'IT1' and shop_id in (pg_temp.id('shop_a'), pg_temp.id('shop_b'));
insert into ids select 'it2', id from public.items where code = 'IT2' and shop_id in (pg_temp.id('shop_a'), pg_temp.id('shop_b'));
insert into ids select 'bit', id from public.items where code = 'BIT' and shop_id in (pg_temp.id('shop_a'), pg_temp.id('shop_b'));
insert into public.suppliers (shop_id, code, name, opening_balance, opening_balance_side)
  values (pg_temp.id('shop_a'), 'SA1', 'Supplier A', 1000, 'Cr'), (pg_temp.id('shop_b'), 'SB1', 'Supplier B', 0, 'Cr');
insert into ids select 'sup_a', id from public.suppliers where code = 'SA1' and shop_id in (pg_temp.id('shop_a'), pg_temp.id('shop_b'));
insert into ids select 'sup_b', id from public.suppliers where code = 'SB1' and shop_id in (pg_temp.id('shop_a'), pg_temp.id('shop_b'));
insert into public.user_godowns (user_id, shop_id, godown_id) values (pg_temp.id('store_g2'), pg_temp.id('shop_a'), pg_temp.id('g2_a'));

-- ---------- GRN 1: line maths, freight, posting ----------
select pg_temp.login('admin_a');
insert into ids select 'grn1', public.save_grn(
  jsonb_build_object('doc_date', '2026-12-01', 'supplier_id', pg_temp.id('sup_a'), 'godown_id', pg_temp.id('g1_a'),
                     'supplier_invoice_no', 'INV-77', 'freight_amount', 135),
  jsonb_build_array(
    jsonb_build_object('item_id', pg_temp.id('it1'), 'sub_location_id', pg_temp.id('r1'), 'qty', 10, 'unit_price', 100, 'discount_pct', 10, 'tax_pct', 17),
    jsonb_build_object('item_id', pg_temp.id('it2'), 'qty', 5, 'unit_price', 50)));

select matches((select doc_no from public.grn_header where id = pg_temp.id('grn1')), '^GRN-TSA-2026-\d{5}$', 'draft gets a GRN number');
select results_eq(
  $$select gross_amount, discount_amount, tax_amount, amount from public.grn_lines where grn_id = pg_temp.id('grn1') order by line_no$$,
  $$values (1000.00::numeric, 100.00::numeric, 153.00::numeric, 1053.00::numeric), (250.00, 0.00, 0.00, 250.00)$$,
  'line gross, discount, tax and amount');
select results_eq(
  $$select gross_amount, discount_amount, tax_amount, freight_amount, net_amount, status::text from public.grn_header where id = pg_temp.id('grn1')$$,
  $$values (1250.00::numeric, 100.00::numeric, 153.00::numeric, 135.00::numeric, 1438.00::numeric, 'draft')$$,
  'header totals include freight');
select is((select count(*)::int from public.stock_ledger), 0, 'a draft moves no stock');
select is((select uom_id from public.grn_lines where grn_id = pg_temp.id('grn1') limit 1),
          (select uom_id from public.items where id = pg_temp.id('it1')), 'unit defaults to the item unit');

select is(public.post_grn(pg_temp.id('grn1')), (select doc_no from public.grn_header where id = pg_temp.id('grn1')), 'post_grn returns the number');
select is((select status::text from public.grn_header where id = pg_temp.id('grn1')), 'posted', 'GRN is posted');
select is((select posted_by from public.grn_header where id = pg_temp.id('grn1')), pg_temp.id('admin_a'), 'posted_by recorded');
select results_eq(
  $$select unit_cost from public.grn_lines where grn_id = pg_temp.id('grn1') order by line_no$$,
  $$values (100.5652::numeric), (55.8696::numeric)$$,
  'landed unit cost: net of discount, tax excluded, freight spread by value');
select is((select qty from public.stock_balance where item_id = pg_temp.id('it1') and sub_location_id = pg_temp.id('r1')), 10.000, 'stock in at rack R1');
select is((select qty from public.stock_balance where item_id = pg_temp.id('it2') and sub_location_id is null), 5.000, 'stock in without rack');
select is((select avg_cost from public.item_costs where item_id = pg_temp.id('it1')), 100.5652, 'first receipt sets average cost');
select is(public.get_party_balance('supplier', pg_temp.id('sup_a')), -2438.00, 'supplier credited: opening Cr 1000 + 1438');
select is((select count(*)::int from public.party_ledger where doc_id = pg_temp.id('grn1') and credit = 1438), 1, 'one supplier ledger credit');

-- ---------- read-only after posting ----------
select throws_ok($$select public.post_grn(pg_temp.id('grn1'))$$, '55000', null, 'cannot post twice');
update public.grn_header set remarks = 'changed' where id = pg_temp.id('grn1');
select is((select remarks from public.grn_header where id = pg_temp.id('grn1')), null, 'posted GRN cannot be edited through the API');
select throws_ok(
  format($$select public.save_grn(%L, '[]')$$, jsonb_build_object('id', pg_temp.id('grn1'), 'supplier_id', pg_temp.id('sup_a'), 'godown_id', pg_temp.id('g1_a'))),
  '42501', null, 'save_grn refuses a posted GRN');
select pg_temp.logout();
select throws_ok($$update public.grn_header set remarks = 'x' where id = pg_temp.id('grn1')$$, '55000', null, 'trigger blocks edits even without RLS');
select throws_ok($$delete from public.grn_lines where grn_id = pg_temp.id('grn1')$$, '55000', null, 'trigger blocks line deletes');
select throws_ok($$delete from public.grn_header where id = pg_temp.id('grn1')$$, '42501', null, 'documents are never deleted');

-- ---------- status can only change through Post / Cancel ----------
select pg_temp.login('admin_a');
insert into ids select 'grn_x', public.save_grn(
  jsonb_build_object('supplier_id', pg_temp.id('sup_a'), 'godown_id', pg_temp.id('g1_a')),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'qty', 1, 'unit_price', 1)));
select throws_ok($$update public.grn_header set status = 'posted' where id = pg_temp.id('grn_x')$$, '42501', null, 'client cannot set status');
insert into public.grn_header (supplier_id, godown_id, status) values (pg_temp.id('sup_a'), pg_temp.id('g1_a'), 'posted');
select is((select count(*)::int from public.grn_header where status = 'posted'), 1, 'inserting as posted is forced to draft');

-- editing a draft recomputes totals
select lives_ok(format($$select public.save_grn(%L, %L)$$,
  jsonb_build_object('id', pg_temp.id('grn_x'), 'supplier_id', pg_temp.id('sup_a'), 'godown_id', pg_temp.id('g1_a')),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'qty', 3, 'unit_price', 10, 'tax_pct', 10))), 'draft can be re-saved');
select is((select net_amount from public.grn_header where id = pg_temp.id('grn_x')), 33.00, 'totals follow the new lines');
select throws_ok(format($$select public.save_grn(%L, %L)$$,
  jsonb_build_object('id', pg_temp.id('grn_x'), 'supplier_id', pg_temp.id('sup_a'), 'godown_id', pg_temp.id('g1_a')),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'sub_location_id', pg_temp.id('r9'), 'qty', 1))),
  '22023', null, 'rack must belong to the GRN godown');

-- cancel
select lives_ok($$select public.cancel_document('GRN', pg_temp.id('grn_x'))$$, 'admin cancels a draft');
select is((select status::text from public.grn_header where id = pg_temp.id('grn_x')), 'cancelled', 'draft cancelled');
select throws_ok($$select public.post_grn(pg_temp.id('grn_x'))$$, '55000', null, 'cancelled GRN cannot be posted');
select throws_ok($$select public.cancel_document('GRN', pg_temp.id('grn1'))$$, '55000', null, 'posted GRN cannot be cancelled');

-- ---------- GRN 2: moving average ----------
insert into ids select 'grn2', public.save_grn(
  jsonb_build_object('doc_date', '2026-12-02', 'supplier_id', pg_temp.id('sup_a'), 'godown_id', pg_temp.id('g1_a')),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it1'), 'qty', 10, 'unit_price', 120)));
select lives_ok($$select public.post_grn(pg_temp.id('grn2'))$$, 'second GRN posts');
select is((select avg_cost from public.item_costs where item_id = pg_temp.id('it1')), 110.2826, 'weighted average after second receipt');
select is((select qty from public.item_costs where item_id = pg_temp.id('it1')), 20.000, 'total qty 20');
select is((select balance_qty from public.stock_ledger where doc_id = pg_temp.id('grn2')), 20.000, 'ledger keeps the godown balance');

-- doc numbers are sequential and unique
select is((select count(distinct doc_no)::int from public.grn_header), (select count(*)::int from public.grn_header), 'no duplicate GRN numbers');

-- ---------- Purchase return ----------
insert into ids select 'pr1', public.save_purchase_return(
  jsonb_build_object('doc_date', '2026-12-03', 'grn_id', pg_temp.id('grn1'), 'reason', 'Damaged'),
  jsonb_build_array(jsonb_build_object('grn_line_id', (select id from public.grn_lines where grn_id = pg_temp.id('grn1') and line_no = 1), 'qty', 4)));
select matches((select doc_no from public.purchase_return_header where id = pg_temp.id('pr1')), '^PR-TSA-2026-\d{5}$', 'return gets a PR number');
select results_eq(
  $$select supplier_id, godown_id, net_amount from public.purchase_return_header where id = pg_temp.id('pr1')$$,
  $$values (pg_temp.id('sup_a'), pg_temp.id('g1_a'), 421.20::numeric)$$,
  'supplier, godown and amounts come from the GRN');
select throws_ok($$select public.save_purchase_return('{"grn_id": null, "reason": ""}', '[]')$$, '22023', null, 'GRN is required');
select throws_ok(format($$select public.save_purchase_return(%L, '[]')$$, jsonb_build_object('grn_id', pg_temp.id('grn1'), 'reason', ' ')),
  '23514', null, 'reason is required');
select throws_ok(format($$select public.save_purchase_return(%L, '[]')$$, jsonb_build_object('grn_id', pg_temp.id('grn_x'), 'reason', 'x')),
  '22023', null, 'cannot return against a GRN that is not posted');
select throws_ok(format($$select public.save_purchase_return(%L, %L)$$,
  jsonb_build_object('grn_id', pg_temp.id('grn1'), 'reason', 'x'),
  jsonb_build_array(jsonb_build_object('grn_line_id', (select id from public.grn_lines where grn_id = pg_temp.id('grn1') and line_no = 1), 'qty', 11))),
  '22023', null, 'cannot return more than received');

select lives_ok($$select public.post_purchase_return(pg_temp.id('pr1'))$$, 'return posts');
select is((select qty from public.stock_balance where item_id = pg_temp.id('it1') and sub_location_id = pg_temp.id('r1')), 6.000, 'stock out of the original rack');
select is((select avg_cost from public.item_costs where item_id = pg_temp.id('it1')), 112.7120, 'average re-computed after returning at GRN cost');
select is((select rate from public.stock_ledger where doc_id = pg_temp.id('pr1')), 100.5652, 'return goes out at the GRN unit cost');
select is(public.get_party_balance('supplier', pg_temp.id('sup_a')), -1016.80 - 1200 - 1000, 'supplier debited by the return');

-- two drafts for the remaining 6: the second one must fail at posting
insert into ids select 'pr2', public.save_purchase_return(
  jsonb_build_object('grn_id', pg_temp.id('grn1'), 'reason', 'Wrong colour'),
  jsonb_build_array(jsonb_build_object('grn_line_id', (select id from public.grn_lines where grn_id = pg_temp.id('grn1') and line_no = 1), 'qty', 6)));
insert into ids select 'pr3', public.save_purchase_return(
  jsonb_build_object('grn_id', pg_temp.id('grn1'), 'reason', 'Wrong colour'),
  jsonb_build_array(jsonb_build_object('grn_line_id', (select id from public.grn_lines where grn_id = pg_temp.id('grn1') and line_no = 1), 'qty', 6)));
select lives_ok($$select public.post_purchase_return(pg_temp.id('pr2'))$$, 'first of two returns posts');
select throws_ok($$select public.post_purchase_return(pg_temp.id('pr3'))$$, '22023', null, 'second return over the received qty is refused');
select is((select returnable from public.grn_returnable(pg_temp.id('grn1')) where line_no = 1), 0.000, 'nothing left to return on line 1');

-- negative stock is refused (simulate stock that already left the godown)
select pg_temp.logout();
update public.stock_balance set qty = 1 where item_id = pg_temp.id('it2');
select pg_temp.login('admin_a');
insert into ids select 'pr4', public.save_purchase_return(
  jsonb_build_object('grn_id', pg_temp.id('grn1'), 'reason', 'Short'),
  jsonb_build_array(jsonb_build_object('grn_line_id', (select id from public.grn_lines where grn_id = pg_temp.id('grn1') and line_no = 2), 'qty', 2)));
select throws_ok($$select public.post_purchase_return(pg_temp.id('pr4'))$$, 'P0001', null, 'return refused when stock is short');
select is((select status::text from public.purchase_return_header where id = pg_temp.id('pr4')), 'draft', 'failed post leaves the draft untouched');

-- ---------- check & rebuild ----------
select is((select count(*)::int from public.check_balances(pg_temp.id('shop_a'))), 1, 'check finds the tampered balance');
select is((select check_name from public.check_balances(pg_temp.id('shop_a'))), 'stock_balance', 'mismatch reported as stock_balance');
select lives_ok($$select public.rebuild_stock(pg_temp.id('shop_a'))$$, 'rebuild from ledger');
select is((select count(*)::int from public.check_balances(pg_temp.id('shop_a'))), 0, 'balances match the ledger after rebuild');
select is((select qty from public.stock_balance where item_id = pg_temp.id('it2')), 5.000, 'rebuilt quantity');

-- ---------- rights ----------
select pg_temp.login('viewer_a');
select ok((select count(*)::int from public.grn_header) > 0, 'Viewer can read GRNs (view right)');
select throws_ok(format($$select public.save_grn(%L, '[]')$$, jsonb_build_object('supplier_id', pg_temp.id('sup_a'), 'godown_id', pg_temp.id('g1_a'))),
  '42501', null, 'Viewer cannot create a GRN');
select throws_ok($$select public.post_grn(pg_temp.id('grn1'))$$, '42501', null, 'Viewer cannot post');
select throws_ok($$select public.check_balances(pg_temp.id('shop_a'))$$, '42501', null, 'only admins run the balance check');

select pg_temp.login('store_a');
insert into ids select 'grn3', public.save_grn(
  jsonb_build_object('supplier_id', pg_temp.id('sup_a'), 'godown_id', pg_temp.id('g1_a')),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'qty', 1, 'unit_price', 5)));
select throws_ok($$select public.cancel_document('GRN', pg_temp.id('grn3'))$$, '42501', null, 'Store Keeper has no Delete right, so cannot cancel');
select lives_ok($$select public.post_grn(pg_temp.id('grn3'))$$, 'Store Keeper can post a GRN');

-- godown restriction
select pg_temp.login('store_g2');
select is((select count(*)::int from public.grn_header), 0, 'user limited to G2 sees no G1 GRNs');
select is((select count(*)::int from public.stock_balance), 0, 'and no G1 stock');
select throws_ok(format($$select public.save_grn(%L, '[]')$$, jsonb_build_object('supplier_id', pg_temp.id('sup_a'), 'godown_id', pg_temp.id('g1_a'))),
  '42501', null, 'cannot create a GRN in G1');
select pg_temp.login('admin_a');
insert into ids select 'grn4', public.save_grn(
  jsonb_build_object('supplier_id', pg_temp.id('sup_a'), 'godown_id', pg_temp.id('g1_a')),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'qty', 1, 'unit_price', 5)));
select pg_temp.login('store_g2');
select throws_ok($$select public.post_grn(pg_temp.id('grn4'))$$, '42501', null, 'cannot post a G1 GRN');
select lives_ok(format($$select public.save_grn(%L, %L)$$, jsonb_build_object('supplier_id', pg_temp.id('sup_a'), 'godown_id', pg_temp.id('g2_a')),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it2'), 'sub_location_id', pg_temp.id('r9'), 'qty', 2, 'unit_price', 5))),
  'can work in G2');

-- ---------- cross-shop ----------
select pg_temp.login('admin_b');
select is((select count(*)::int from public.grn_header), 0, 'Shop B sees no Shop A GRNs');
select is((select count(*)::int from public.purchase_return_header), 0, 'no Shop A returns');
select is((select count(*)::int from public.stock_ledger), 0, 'no Shop A stock ledger');
select is((select count(*)::int from public.party_ledger), 0, 'no Shop A supplier ledger');
select is((select count(*)::int from public.item_costs), 0, 'no Shop A costs');
select throws_ok($$select public.post_grn(pg_temp.id('grn4'))$$, 'P0002', null, 'cannot post a Shop A GRN');
select throws_ok($$select public.cancel_document('GRN', pg_temp.id('grn4'))$$, 'P0002', null, 'cannot cancel a Shop A GRN');
select throws_ok(format($$select public.save_grn(%L, '[]')$$, jsonb_build_object('supplier_id', pg_temp.id('sup_a'), 'godown_id', pg_temp.id('g1_b'))),
  '23503', null, 'cannot use a Shop A supplier');
insert into ids select 'grn_b', public.save_grn(
  jsonb_build_object('supplier_id', pg_temp.id('sup_b'), 'godown_id', pg_temp.id('g1_b')),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('bit'), 'qty', 1, 'unit_price', 5)));
select throws_ok(format($$select public.save_grn(%L, %L)$$,
  jsonb_build_object('id', pg_temp.id('grn_b'), 'supplier_id', pg_temp.id('sup_b'), 'godown_id', pg_temp.id('g1_b')),
  jsonb_build_array(jsonb_build_object('item_id', pg_temp.id('it1'), 'qty', 1))),
  '22023', null, 'cannot put a Shop A item on a Shop B GRN');
select throws_ok(format($$select public.save_purchase_return(%L, '[]')$$, jsonb_build_object('grn_id', pg_temp.id('grn1'), 'reason', 'x')),
  '22023', null, 'cannot return against a Shop A GRN');
select matches((select doc_no from public.grn_header where id = pg_temp.id('grn_b')), '^GRN-TSB-2026-00001$', 'Shop B numbering starts at 1');
select throws_ok($$select public._stock_move(null, null, null, null, 1, 1, 'X', null, 'X', current_date, null, true)$$,
  '42501', null, 'internal stock function is not callable');

-- ---------- attachments ----------
select pg_temp.login('admin_a');
select lives_ok(format($$insert into storage.objects (bucket_id, name) values ('shop-files', %L)$$,
  pg_temp.id('shop_a')::text || '/grn/' || pg_temp.id('grn1')::text || '/invoice.pdf'), 'attach to a posted GRN');
select ok(not public.storage_can_write(pg_temp.id('shop_a')::text || '/grn/' || pg_temp.id('grn1')::text || '/invoice.pdf', true),
  'attachments of a posted GRN cannot be removed');
select ok(public.storage_can_write(pg_temp.id('shop_a')::text || '/grn/' || pg_temp.id('grn4')::text || '/x.pdf', true),
  'attachments of a draft can be removed');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('shop-files', %L)$$,
  pg_temp.id('shop_a')::text || '/grn/not-a-uuid/x.pdf'), '42501', null, 'attachment path must name a document');
select pg_temp.login('admin_b');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('shop-files', %L)$$,
  pg_temp.id('shop_a')::text || '/grn/' || pg_temp.id('grn1')::text || '/x.pdf'), '42501', null, 'Shop B cannot attach to Shop A');

select * from finish();
rollback;
