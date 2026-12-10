begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ---------- fixtures (as postgres) ----------
create temp table ids (k text primary key, v uuid);
grant select on ids to authenticated, anon;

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

select pg_temp.mkuser('super', 'test.owner', 'super_admin', null);
select pg_temp.mkuser('admin_a', 'test.admin.a', 'shop_admin', 'shop_a');
select pg_temp.mkuser('admin_b', 'test.admin.b', 'shop_admin', 'shop_b');
select pg_temp.mkuser('viewer_a', 'test.viewer.a', 'user', 'shop_a', 'Viewer');
select pg_temp.mkuser('store_b', 'test.store.b', 'user', 'shop_b', 'Store Keeper');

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
grant execute on function pg_temp.login(text), pg_temp.logout() to authenticated, anon;


-- ---------- master data fixtures (as postgres) ----------
insert into public.uoms (shop_id, code, name) select v, 'PCS', 'Pieces' from ids where k in ('shop_a', 'shop_b');
insert into public.categories (shop_id, name) select v, 'Fabric' from ids where k in ('shop_a', 'shop_b');
insert into public.categories (shop_id, parent_id, name)
  select c.shop_id, c.id, 'Denim' from public.categories c where c.name = 'Fabric' and c.shop_id in (select v from ids where k in ('shop_a','shop_b'));
insert into public.godowns (shop_id, code, name) select v, 'G1', 'Main godown' from ids where k in ('shop_a', 'shop_b');
insert into public.godowns (shop_id, code, name) select v, 'G2', 'Second godown' from ids where k = 'shop_a';
insert into public.items (shop_id, code, name, uom_id)
  select u.shop_id, 'B-001', 'Shop B secret item', u.id from public.uoms u where u.shop_id = (select v from ids where k = 'shop_b');
insert into public.suppliers (shop_id, code, name) select v, 'SB1', 'Shop B supplier' from ids where k = 'shop_b';
insert into public.customers (shop_id, code, name) select v, 'CB1', 'Shop B customer' from ids where k = 'shop_b';
insert into public.item_thresholds (shop_id, item_id, godown_id, min_level)
  select i.shop_id, i.id, g.id, 5 from public.items i join public.godowns g on g.shop_id = i.shop_id where i.code = 'B-001';

create temp table refs as
  select (select id from public.uoms where shop_id = (select v from ids where k='shop_a')) uom_a,
         (select id from public.uoms where shop_id = (select v from ids where k='shop_b')) uom_b,
         (select id from public.categories where name='Fabric' and shop_id = (select v from ids where k='shop_a')) cat_a,
         (select id from public.categories where name='Denim' and shop_id = (select v from ids where k='shop_a')) sub_a,
         (select id from public.categories where name='Fabric' and shop_id = (select v from ids where k='shop_b')) cat_b,
         (select id from public.godowns where code='G1' and shop_id = (select v from ids where k='shop_a')) g1_a,
         (select id from public.godowns where code='G2' and shop_id = (select v from ids where k='shop_a')) g2_a,
         (select id from public.godowns where shop_id = (select v from ids where k='shop_b')) g_b;
grant select on refs to authenticated;

-- ---------- reads ----------
select pg_temp.login('admin_a');
select is((select count(*)::int from public.items), 0, 'Shop A admin sees no Shop B items');
select is((select count(*)::int from public.suppliers), 0, 'no Shop B suppliers');
select is((select count(*)::int from public.customers where shop_id <> (select v from ids where k = 'shop_a')), 0, 'no Shop B customers');
select is((select count(*)::int from public.item_thresholds), 0, 'no Shop B thresholds');
select is((select count(*)::int from public.godowns), 2, 'sees only own godowns');
select is((select count(*)::int from public.categories), 2, 'sees only own categories');
select is((select count(*)::int from public.uoms), 1, 'sees only own UoM');

-- ---------- writes into Shop B ----------
select throws_ok(
  format($$insert into public.items (shop_id, code, name, uom_id) values (%L, 'X', 'X', %L)$$, (select v from ids where k='shop_b'), (select uom_b from refs)),
  '42501', null, 'cannot insert an item into Shop B');
select throws_ok(
  format($$insert into public.customers (shop_id, code, name) values (%L, 'X', 'X')$$, (select v from ids where k='shop_b')),
  '42501', null, 'cannot insert a customer into Shop B');
update public.items set name = 'pwned' where code = 'B-001';
delete from public.suppliers where code = 'SB1';

-- ---------- cross-shop references inside own shop ----------
select throws_ok(
  format($$insert into public.items (code, name, uom_id) values ('A-X', 'X', %L)$$, (select uom_b from refs)),
  '23503', null, 'an item cannot use another shop''s unit');
select throws_ok(
  format($$insert into public.items (code, name, uom_id, category_id) values ('A-Y', 'Y', %L, %L)$$, (select uom_a from refs), (select cat_b from refs)),
  '23503', null, 'an item cannot use another shop''s category');
select throws_ok(
  format($$insert into public.sub_locations (godown_id, code, name) values (%L, 'R1', 'Rack 1')$$, (select g_b from refs)),
  '23503', null, 'a rack cannot be added to another shop''s godown');

-- ---------- normal use in own shop ----------
select lives_ok(
  format($$insert into public.items (code, name, uom_id, category_id, sub_category_id, sale_price) values ('A-001', 'Indigo Denim', %L, %L, %L, 950)$$,
         (select uom_a from refs), (select cat_a from refs), (select sub_a from refs)),
  'Shop A admin creates an item (shop_id defaults to their shop)');
select is((select shop_id from public.items where code = 'A-001'), (select v from ids where k='shop_a'), 'item landed in Shop A');
select throws_ok(
  format($$insert into public.items (code, name, uom_id) values ('a-001', 'dup', %L)$$, (select uom_a from refs)),
  '23505', null, 'item codes are unique per shop, ignoring case');
select throws_ok(
  format($$insert into public.items (code, name, uom_id, sub_category_id) values ('A-002', 'bad', %L, %L)$$, (select uom_a from refs), (select sub_a from refs)),
  '22023', null, 'a sub-category needs its parent category');
select throws_ok(
  format($$insert into public.item_thresholds (shop_id, item_id, godown_id, min_level) values (%L, (select id from public.items where code='A-001'), %L, 1)$$,
         (select v from ids where k='shop_a'), (select g_b from refs)),
  '23503', null, 'a threshold cannot point at another shop''s godown');
select lives_ok(
  format($$insert into public.item_thresholds (shop_id, item_id, godown_id, min_level, max_level, reorder_qty) values (%L, (select id from public.items where code='A-001'), %L, 10, 50, 40)$$,
         (select v from ids where k='shop_a'), (select g1_a from refs)),
  'threshold per item per godown');
select throws_ok(
  format($$insert into public.item_thresholds (shop_id, item_id, godown_id, min_level, max_level) values (%L, (select id from public.items where code='A-001'), %L, 10, 5)$$,
         (select v from ids where k='shop_a'), (select g2_a from refs)),
  '23514', null, 'max level below min level is rejected');

-- ---------- storage ----------
select throws_ok(
  format($$insert into storage.objects (bucket_id, name) values ('shop-files', %L)$$, (select v from ids where k='shop_b')::text || '/items/x.png'),
  '42501', null, 'cannot upload into Shop B''s folder');
select lives_ok(
  format($$insert into storage.objects (bucket_id, name) values ('shop-files', %L)$$, (select v from ids where k='shop_a')::text || '/items/x.png'),
  'can upload into own shop folder');
select pg_temp.logout();

select is((select name from public.items where code = 'B-001'), 'Shop B secret item', 'Shop B item unchanged');
select is((select count(*)::int from public.suppliers where code = 'SB1'), 1, 'Shop B supplier not deleted');

-- ---------- rights inside own shop ----------
select pg_temp.login('viewer_a');
select is((select count(*)::int from public.items), 1, 'Viewer can read own shop items');
select throws_ok(
  format($$insert into public.items (code, name, uom_id) values ('V-1', 'V', %L)$$, (select uom_a from refs)),
  '42501', null, 'Viewer cannot create items');
update public.items set sale_price = 1 where code = 'A-001';
select throws_ok($$select public.import_items('[]')$$, '42501', null, 'Viewer cannot import items');
select pg_temp.logout();
select is((select sale_price from public.items where code = 'A-001'), 950.00::numeric, 'Viewer update had no effect');

-- ---------- godown restriction ----------
insert into public.user_godowns (user_id, shop_id, godown_id) select (select v from ids where k='viewer_a'), (select v from ids where k='shop_a'), (select g1_a from refs);
select pg_temp.login('viewer_a');
select is(public.can_use_godown((select g1_a from refs)), true, 'restricted user can use the allowed godown');
select is(public.can_use_godown((select g2_a from refs)), false, 'restricted user cannot use other godowns');
select pg_temp.login('admin_a');
select is(public.can_use_godown((select g2_a from refs)), true, 'unrestricted user can use every own godown');
select is(public.can_use_godown((select g_b from refs)), false, 'nobody in Shop A can use a Shop B godown');

-- ---------- import ----------
select is(
  public.import_items('[{"_row":2,"code":"A-010","name":"Khaddar","uom":"pcs","purchase_price":"100"},
                        {"_row":3,"code":"A-011","name":"Lawn","uom":"KG"},
                        {"_row":4,"code":"A-010","name":"dup","uom":"PCS"}]') -> 'errors',
  '[{"row":3,"message":"Unit \"KG\" not found. Add it under Units of Measure first"},{"row":4,"message":"Code appears twice in the file"}]'::jsonb,
  'import reports every bad row');
select is((select count(*)::int from public.items where code = 'A-010'), 0, 'a failed import writes nothing');
select is(
  (public.import_items(
     '[{"code":"A-010","name":"Khaddar","uom":"PCS","category":"fabric","sub_category":"DENIM","sale_price":"1,250"},{"code":"A-001","name":"Indigo Denim 14oz","uom":"PCS","sale_price":"990"}]',
     '[{"item_code":"A-010","godown_code":"g2","min_level":"3","max_level":"30","reorder_qty":"20"}]') - 'errors'),
  '{"ok":true,"inserted":1,"updated":1,"thresholds":1}'::jsonb,
  'import inserts new codes, updates existing ones, and sets thresholds');
select is((select sale_price from public.items where code = 'A-010'), 1250.00::numeric, 'imported price parsed with thousands separator');
select is(
  public.import_parties('customers', '[{"code":"C1","name":"Ali Traders","customer_type":"Wholesale","opening_balance":"5000","credit_limit":"100000"}]') ->> 'inserted',
  '1', 'customer import');
select is((select customer_type::text from public.customers where code = 'C1'), 'wholesale', 'customer type normalised');
select pg_temp.logout();

select * from finish();
rollback;
