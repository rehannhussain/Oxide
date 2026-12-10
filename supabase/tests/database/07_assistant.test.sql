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

-- ---------- assistant fixtures ----------
select pg_temp.logout();
insert into public.items (shop_id, code, name, uom_id, sale_price)
  select u.shop_id, x.code, x.name, u.id, x.price from public.uoms u,
    (values ('CC-BL', 'Cotton Cloth Blue', 300), ('CC-RD', 'Cotton Cloth Red', 300), ('NOPRICE', 'Free Sample', 0)) x(code, name, price)
  where u.shop_id = pg_temp.id('shop_a');
insert into public.items (shop_id, code, name, uom_id, sale_price)
  select u.shop_id, 'SLK', 'Secret Silk', u.id, 900 from public.uoms u where u.shop_id = pg_temp.id('shop_b');
insert into public.customers (shop_id, code, name) values (pg_temp.id('shop_b'), 'CB1', 'Bilal Store');
update public.customers set credit_limit = 600 where id = pg_temp.id('cus_a');

-- ---------- context: who may use which tools ----------
select pg_temp.login('admin_a');
select ok((public.ai_context() -> 'tools') ?& array['get_stock', 'get_low_stock', 'get_item_price', 'get_party_balance',
  'get_sales_summary', 'get_purchase_summary', 'find_document', 'get_ledger', 'open_screen',
  'create_draft_grn', 'create_draft_sales_invoice', 'create_draft_stock_transfer'], 'shop admin gets every tool');
select is(public.ai_context() ->> 'shop_name', 'Shop A', 'context names the shop');
select is(public.ai_context() ->> 'currency', 'PKR', 'context has the currency');
select pg_temp.login('viewer_a');
select is(public.ai_context() -> 'tools', '[]'::jsonb, 'viewer has no Voice right, so no tools');
select pg_temp.login('sales_a');
select ok((public.ai_context() -> 'tools') ? 'create_draft_sales_invoice', 'sales user may draft invoices by voice');
select ok(not (public.ai_context() -> 'tools') ? 'create_draft_grn', 'sales user may not draft GRNs by voice');
select ok(not (public.ai_context() -> 'screens') ? 'rpt_gross_profit', 'sales user cannot open gross profit');
select pg_temp.login('store_a');
select ok((public.ai_context() -> 'tools') ?& array['create_draft_grn', 'create_draft_stock_transfer'], 'store keeper drafts GRNs and transfers');
select ok(not (public.ai_context() -> 'tools') ? 'create_draft_sales_invoice', 'store keeper may not draft invoices');

-- ---------- fuzzy matching ----------
select pg_temp.login('admin_a');
select is(public._ai_resolve('item', 'cloth') ->> 'code', 'IT1', 'exact name wins');
select is(public._ai_resolve('item', 'thred') ->> 'code', 'IT2', 'misspelt name still matches');
select is(public._ai_resolve('item', 'cotton cloth') ->> 'status', 'ambiguous', 'two close matches: ask which one');
select is(jsonb_array_length(public._ai_resolve('item', 'cotton cloth') -> 'choices'), 2, 'both choices offered');
select is(public._ai_resolve('item', 'cotton cloth red') ->> 'code', 'CC-RD', 'a fuller name picks one');
select is(public._ai_resolve('item', 'zebra crossing') ->> 'status', 'not_found', 'nothing is invented');
select isnt(public._ai_resolve('item', 'cotton candy') ->> 'status', 'ok', 'a name that only half matches is never picked on its own');
select is(public._ai_resolve('customer', 'ali garments') ->> 'status', 'ambiguous', 'a different party with one word in common is offered, not picked');
select is(public.ai_create_draft_sales_invoice(jsonb_build_object('godown', 'G1',
  'lines', jsonb_build_array(jsonb_build_object('item', 'cotton candy', 'qty', 1)))) ->> 'status', 'need_info', 'no draft from a half-matching item');
select is(public._ai_resolve('customer', 'ali') ->> 'code', 'CA1', 'customer by part of the name');
select is(public._ai_resolve('godown', 'second') ->> 'code', 'G2', 'godown by name');

-- ---------- read tools ----------
select is((public.ai_get_stock('cloth') ->> 'total_qty')::numeric, 7.000, 'stock over all godowns');
select is((public.ai_get_stock('cloth', 'G2') ->> 'total_qty')::numeric, 4.000, 'stock in one godown');
select is(public.ai_get_stock('cotton') ->> 'status', 'ambiguous', 'stock question with an unclear item asks back');
select is((public.ai_get_low_stock() ->> 'count')::int, 2, 'low stock items');
select is(public.ai_get_item_price('thread') ->> 'sale_price', '100.00', 'sale price');
select is(public.ai_get_item_price('cloth') -> 'last_purchase' ->> 'supplier', 'Supplier A', 'last purchase for GRN viewers');
select ok(public.ai_get_item_price('cloth') ? 'average_cost', 'average cost for gross-profit viewers');
select is((public.ai_get_party_balance('ali traders') ->> 'balance')::numeric,
  public.get_party_balance('customer', pg_temp.id('cus_a')), 'customer balance matches the ledger');
select is(public.ai_get_party_balance('supplier a', 'supplier') ->> 'meaning', 'we owe the supplier', 'supplier balance explained');
select is((public.ai_get_sales_summary('2026-12-01', '2026-12-31') ->> 'net_sales')::numeric,
  (select sum(net) from public.rpt_sales_analysis('2026-12-01', '2026-12-31', 'day')), 'sales summary total');
select ok(public.ai_get_sales_summary('2026-12-01', '2026-12-31') ->> 'profit' is not null, 'admin sees profit');
select is((public.ai_get_purchase_summary('2026-12-01', '2026-12-31') ->> 'net_purchases')::numeric, 2000.00, 'purchase summary total');
select is((public.ai_find_document('supplier a') ->> 'count')::int, 1, 'find documents by party name');
select is((public.ai_find_document((select doc_no from public.grn_header where shop_id = pg_temp.id('shop_a') limit 1), 'GRN') ->> 'count')::int, 1,
  'find a document by number');
select is((public.ai_get_ledger('ali', 'customer', '2026-12-01', '2026-12-31') ->> 'closing_balance_dr')::numeric,
  public.get_party_balance('customer', pg_temp.id('cus_a')), 'ledger closes at the balance');
select is(public.ai_check_screen('rpt_gross_profit') ->> 'status', 'ok', 'admin may open gross profit');
select is(public.ai_check_screen('settings') ->> 'status', 'not_found', 'settings cannot be opened by voice');

select pg_temp.login('store_g1');
select is((public.ai_get_stock('cloth') ->> 'total_qty')::numeric, 3.000, 'godown-limited user sees only their godown');
select pg_temp.login('sales_a');
select ok(not public.ai_get_item_price('cloth') ? 'average_cost', 'no cost without the gross profit right');
select ok(public.ai_get_sales_summary('2026-12-01', '2026-12-31') ->> 'profit' is null, 'no profit without the gross profit right');
select throws_ok($$select public.ai_check_screen('rpt_gross_profit')$$, '42501', null, 'sales user cannot open gross profit by voice');
select throws_ok($$select public.ai_get_purchase_summary('2026-12-01', '2026-12-31')$$, '42501', null, 'no purchase summary for sales user');
select throws_ok($$select public.ai_find_document('x', 'GRN')$$, '42501', null, 'no GRN search for sales user');
select is((public.ai_find_document('supplier a') ->> 'count')::int, 0, 'document search skips types the user cannot see');
select pg_temp.login('viewer_a');
select throws_ok($$select public.ai_get_stock('cloth')$$, '42501', null, 'View without Voice is refused');

-- ---------- shop isolation through the assistant ----------
select pg_temp.login('admin_b');
select is(public._ai_resolve('item', 'cloth') ->> 'status', 'not_found', 'Shop B cannot match Shop A items');
select is(public.ai_get_stock('IT1') ->> 'status', 'not_found', 'Shop B cannot read Shop A stock');
select is(public.ai_get_party_balance('ali traders') ->> 'status', 'not_found', 'Shop B cannot read Shop A balances');
select is((public.ai_find_document('TSA') ->> 'count')::int, 0, 'Shop B cannot find Shop A documents');
select is(public.ai_get_ledger('ali', 'customer') ->> 'status', 'not_found', 'Shop B cannot read Shop A ledgers');
select is(public.ai_create_draft_sales_invoice(jsonb_build_object('customer', 'Ali Traders', 'godown', 'G1',
  'lines', jsonb_build_array(jsonb_build_object('item', 'Cloth', 'qty', 1)))) ->> 'status', 'need_info', 'Shop B cannot draft with Shop A data');
select pg_temp.login('admin_a');
select is(public._ai_resolve('item', 'secret silk') ->> 'status', 'not_found', 'Shop A cannot match Shop B items');
select is(public._ai_resolve('customer', 'bilal') ->> 'status', 'not_found', 'Shop A cannot match Shop B customers');

-- ---------- drafts ----------
create temp table r (k text primary key, v jsonb);
grant all on r to authenticated;
insert into r values ('grn', public.ai_create_draft_grn(jsonb_build_object('supplier', 'supplier a', 'godown', 'main',
  'lines', jsonb_build_array(jsonb_build_object('item', 'cloth', 'qty', 5)), 'transcript', 'receive 5 cloth from supplier a')));
select is((select v ->> 'status' from r where k = 'grn'), 'created', 'GRN draft created');
select is((select (v ->> 'total')::numeric from r where k = 'grn'), 500.00, 'price defaults to the last price from this supplier');
select is((select v -> 'lines' -> 0 ->> 'rack' from r where k = 'grn'), 'R1', 'rack defaults to where the item already sits');
select results_eq($$select status::text, created_by_voice, voice_transcript from public.grn_header where id = (select (v ->> 'id')::uuid from r where k = 'grn')$$,
  $$values ('draft'::text, true, 'receive 5 cloth from supplier a'::text)$$, 'saved as a voice draft with the transcript, not posted');
select is(public.ai_create_draft_grn(jsonb_build_object('supplier', 'supplier a', 'godown', 'G1',
  'lines', jsonb_build_array(jsonb_build_object('item', 'cotton cloth', 'qty', 5)))) -> 'problems' -> 0 ->> 'status', 'ambiguous',
  'unclear item: asks instead of guessing');
select is(public.ai_create_draft_grn(jsonb_build_object('supplier', 'supplier a', 'godown', 'G1',
  'lines', jsonb_build_array(jsonb_build_object('item', 'thread')))) -> 'problems' -> 0 ->> 'field', 'qty', 'missing quantity: asks');
select is(public.ai_create_draft_grn(jsonb_build_object('supplier', 'supplier a',
  'lines', jsonb_build_array(jsonb_build_object('item', 'thread', 'qty', 1)))) -> 'problems' -> 0 ->> 'field', 'godown',
  'two godowns and none named: asks which');
select is(public.ai_create_draft_grn(jsonb_build_object('supplier', 'supplier a', 'godown', 'G1',
  'lines', jsonb_build_array(jsonb_build_object('item', 'free sample', 'qty', 1)))) -> 'problems' -> 0 ->> 'field', 'price',
  'no price known: asks');
select is((select count(*)::int from public.grn_header where created_by_voice), 1, 'nothing saved when information is missing');

insert into r values ('si', public.ai_create_draft_sales_invoice(jsonb_build_object('customer', 'ali traders', 'godown', 'G1',
  'payment_type', 'credit', 'lines', jsonb_build_array(jsonb_build_object('item', 'cloth', 'qty', 5)), 'transcript', 'ali ko 5 cloth udhaar')));
select is((select v ->> 'status' from r where k = 'si'), 'created', 'invoice draft created');
select is((select (v ->> 'total')::numeric from r where k = 'si'), 750.00, 'sale price from the item');
select ok((select v -> 'warnings' @> '[{"kind":"stock"}]' from r where k = 'si'), 'short stock is warned, not hidden');
select ok((select v -> 'warnings' @> '[{"kind":"credit"}]' from r where k = 'si'), 'credit limit is warned');
select is((select status::text from public.sales_invoice_header where id = (select (v ->> 'id')::uuid from r where k = 'si')), 'draft', 'invoice not posted');
select is(public.ai_create_draft_sales_invoice(jsonb_build_object('godown', 'G1', 'payment_type', 'credit',
  'lines', jsonb_build_array(jsonb_build_object('item', 'thread', 'qty', 1)))) ->> 'status', 'need_info', 'walk-in cannot buy on credit');
select is(public.ai_create_draft_sales_invoice(jsonb_build_object('godown', 'G1',
  'lines', jsonb_build_array(jsonb_build_object('item', 'thread', 'qty', 2)))) ->> 'party', 'Walk-in customer', 'no customer named: walk-in cash sale');

insert into r values ('st', public.ai_create_draft_stock_transfer(jsonb_build_object('from_godown', 'G1', 'to_godown', 'G2',
  'lines', jsonb_build_array(jsonb_build_object('item', 'cloth', 'qty', 2)), 'transcript', 'move 2 cloth to second')));
select is((select v ->> 'status' from r where k = 'st'), 'created', 'transfer draft created');
select is((select v -> 'lines' -> 0 ->> 'rack' from r where k = 'st'), 'R1 → -', 'transfer takes from the rack holding stock');
select is(public.ai_create_draft_stock_transfer(jsonb_build_object('from_godown', 'G1', 'to_godown', 'main',
  'lines', jsonb_build_array(jsonb_build_object('item', 'cloth', 'qty', 1)))) -> 'problems' -> 0 ->> 'status', 'invalid', 'same godown refused');

select pg_temp.login('store_g1');
select is(public.ai_create_draft_stock_transfer(jsonb_build_object('from_godown', 'G2', 'to_godown', 'G1',
  'lines', jsonb_build_array(jsonb_build_object('item', 'cloth', 'qty', 1)))) -> 'problems' -> 0 ->> 'status', 'not_found',
  'godown-limited user cannot move stock out of another godown');
select pg_temp.login('store_a');
select throws_ok($$select public.ai_create_draft_sales_invoice('{"lines":[{"item":"cloth","qty":1}]}')$$, '42501', null,
  'store keeper cannot draft invoices by voice');
select pg_temp.login('sales_a');
select throws_ok($$select public.ai_create_draft_grn('{"supplier":"supplier a","lines":[{"item":"cloth","qty":1}]}')$$, '42501', null,
  'sales user cannot draft GRNs by voice');
select pg_temp.login('viewer_a');
select throws_ok($$select public.ai_create_draft_stock_transfer('{"from_godown":"G1","to_godown":"G2"}')$$, '42501', null,
  'viewer cannot draft anything');

-- ---------- turned off per shop ----------
select pg_temp.logout();
update public.settings set voice_enabled = false where shop_id = pg_temp.id('shop_a');
select pg_temp.login('admin_a');
select throws_ok($$select public.ai_get_stock('cloth')$$, '42501', 'The voice assistant is turned off for this shop', 'assistant off: refused');
select is(public.ai_context() -> 'tools', '[]'::jsonb, 'assistant off: no tools offered');
select pg_temp.logout();
update public.settings set voice_enabled = true where shop_id = pg_temp.id('shop_a');

-- ---------- assistant log ----------
select pg_temp.login('sales_a');
select lives_ok($$insert into public.assistant_log (transcript, result, tools) values ('stock of cloth', 'ok', '[]')$$, 'user logs own request');
select throws_ok($$insert into public.assistant_log (user_id, transcript, result) values (pg_temp.id('admin_a'), 'x', 'ok')$$, '42501', null,
  'cannot log as someone else');
select throws_ok($$insert into public.assistant_log (shop_id, transcript, result) values (pg_temp.id('shop_b'), 'x', 'ok')$$, '42501', null,
  'cannot log into another shop');
select is((select count(*)::int from public.assistant_log), 0, 'users without the right cannot read the log');
select pg_temp.login('admin_a');
select is((select count(*)::int from public.assistant_log), 1, 'shop admin reads the log');
select throws_ok($$update public.assistant_log set reply = 'x' where true$$, '42501', null, 'log rows cannot be changed');
select pg_temp.login('admin_b');
select is((select count(*)::int from public.assistant_log), 0, 'Shop B admin cannot read Shop A log');

-- ---------- free models only ----------
select pg_temp.logout();
select throws_ok($$update public.settings set openrouter_model = 'openai/gpt-4o' where shop_id = pg_temp.id('shop_a')$$, '23514', null,
  'a paid model cannot be set');
select lives_ok($$update public.settings set openrouter_model = 'meta-llama/llama-3.3-70b-instruct:free' where shop_id = pg_temp.id('shop_a')$$,
  'a free model can be set');

select * from finish();
rollback;
