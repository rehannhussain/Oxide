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
insert into public.items (shop_id, code, name, uom_id, sale_price, part_no, barcode)
  select u.shop_id, x.code, x.name, u.id, 100, x.part, x.bc
  from public.uoms u, (values ('BP-GEN', 'Brake pads Corolla genuine', '04465-02220', '111'),
                              ('BP-AFT', 'Brake pads Corolla aftermarket', null, null),
                              ('SPK', 'Spark plug NGK', 'BKR6E', null),
                              ('OLD', 'Old filter', 'F-100', null)) x(code, name, part, bc)
  where u.shop_id = pg_temp.id('shop_a');
update public.items set is_active = false where code = 'OLD';
insert into public.items (shop_id, code, name, uom_id, sale_price, part_no)
  select u.shop_id, 'B-SEC', 'Secret part', u.id, 100, 'ZZ-999' from public.uoms u where u.shop_id = pg_temp.id('shop_b');
insert into ids select 'gen', id from public.items where code = 'BP-GEN';
insert into ids select 'aft', id from public.items where code = 'BP-AFT';
insert into ids select 'spk', id from public.items where code = 'SPK';
insert into ids select 'sec', id from public.items where code = 'B-SEC';

-- ---------- normalising ----------
select is(public.norm_code(' 04465 02220 '), '0446502220', 'spaces are ignored');
select is(public.norm_code('04465-02220'), public.norm_code('04465.022/20'), 'dashes, dots and slashes are ignored');
select is(public.norm_code('  '), null, 'blank is no code');
select is((select part_no_norm from public.items where id = pg_temp.id('gen')), '0446502220', 'part number is stored normalised');
select is(public._alt_code_parse('OEM: 04465-0K090') ->> 'kind', 'oem', 'OEM: prefix sets the kind');
select is(public._alt_code_parse('OEM: 04465-0K090') ->> 'code', '04465-0K090', 'prefix is removed from the code');
select is(public._alt_code_parse('D2210') ->> 'kind', 'cross_ref', 'a plain code is a cross-reference');

-- ---------- alternate codes: rights and isolation ----------
select pg_temp.login('admin_a');
select lives_ok($$insert into public.item_alt_codes (item_id, code, kind) values (pg_temp.id('aft'), '04465-02220', 'oem'), (pg_temp.id('aft'), 'D2210', 'cross_ref')$$,
  'shop admin adds alternate codes (shop filled in)');
select is((select shop_id from public.item_alt_codes where code = 'D2210'), pg_temp.id('shop_a'), 'code belongs to the caller''s shop');
select throws_ok($$insert into public.item_alt_codes (item_id, code) values (pg_temp.id('aft'), 'd2210')$$, '23505', null, 'the same code twice on one item is refused');
select lives_ok($$insert into public.item_alt_codes (item_id, code) values (pg_temp.id('gen'), 'D2210')$$, 'two items may share a code');
select throws_ok($$insert into public.item_alt_codes (shop_id, item_id, code) values (pg_temp.id('shop_b'), pg_temp.id('sec'), 'X1')$$, '42501', null,
  'cannot add codes to another shop''s item');
select throws_ok($$insert into public.item_alt_codes (item_id, code) values (pg_temp.id('sec'), 'X1')$$, '23503', null,
  'cannot link a code to another shop''s item');
select pg_temp.logout();
insert into public.item_alt_codes (shop_id, item_id, code, kind) values (pg_temp.id('shop_b'), pg_temp.id('sec'), 'SECRET-ALT', 'oem');

select pg_temp.login('sales_a');
select throws_ok($$insert into public.item_alt_codes (item_id, code) values (pg_temp.id('spk'), 'X2')$$, '42501', null, 'a sales user cannot add codes');
select is((select count(*)::int from public.item_alt_codes), 3, 'shop members read their shop''s codes only');
select is((select count(*)::int from public.item_alt_codes where code = 'SECRET-ALT'), 0, 'Shop B codes are invisible');

-- ---------- search_items ----------
select set_eq($$select id from public.search_items('04465-02220')$$, $$values (pg_temp.id('gen')), (pg_temp.id('aft'))$$,
  'a shared OEM number finds both items');
select ok((select bool_and(exact) from public.search_items('0446502220')), 'without the dash it is still an exact match');
select is((select matched_kind from public.search_items('04465 02220') where id = pg_temp.id('aft')), 'oem', 'shows that the match was an OEM code');
select is((select matched_kind from public.search_items('04465 02220') where id = pg_temp.id('gen')), 'part_no', 'shows that the match was the part number');
select is((select id from public.search_items('bkr6e') limit 1), pg_temp.id('spk'), 'part number is case-insensitive');
select is((select id from public.search_items('111') limit 1), pg_temp.id('gen'), 'barcode still works');
select set_eq($$select id from public.search_items('d2210')$$, $$values (pg_temp.id('gen')), (pg_temp.id('aft'))$$, 'cross-reference code finds items');
select set_eq($$select id from public.search_items('corolla')$$, $$values (pg_temp.id('gen')), (pg_temp.id('aft'))$$, 'names still match');
select ok((select not bool_or(exact) from public.search_items('corolla')), 'a name match is not exact');
select is((select id from public.search_items('02220') limit 1), pg_temp.id('gen'), 'part of a part number matches');
select is((select count(*)::int from public.search_items('F-100')), 0, 'inactive items are left out');
select is((select count(*)::int from public.search_items('F-100', 12, false)), 1, '... unless asked for');
select is((select count(*)::int from public.search_items('')), 3, 'empty search lists active items');
select is((select count(*)::int from public.search_items('', 2)), 2, 'limit applies');
select is((select count(*)::int from public.search_items('ZZ-999')), 0, 'Shop B part number is not found from Shop A');
select is((select count(*)::int from public.search_items('SECRET-ALT')), 0, 'Shop B alternate code is not found from Shop A');

-- ---------- assistant ----------
select is(public._ai_resolve('item', 'BKR6E') ->> 'code', 'SPK', 'assistant picks an item by part number');
select is(public._ai_resolve('item', 'bkr 6e') ->> 'code', 'SPK', '... ignoring spaces');
select is(public._ai_resolve('item', '04465-02220') ->> 'status', 'ambiguous', 'a shared code makes the assistant ask');
select is(jsonb_array_length(public._ai_resolve('item', '04465-02220') -> 'choices'), 2, 'both items offered');
select is((public.ai_get_stock('bkr6e') ->> 'status'), 'ok', 'stock question by part number works');
select is(public._ai_resolve('item', 'ZZ-999') ->> 'status', 'not_found', 'assistant cannot reach Shop B part numbers');
select is(public._ai_resolve('item', 'SECRET-ALT') ->> 'status', 'not_found', 'assistant cannot reach Shop B alternate codes');
select pg_temp.logout();

select pg_temp.login('admin_b');
select is((select count(*)::int from public.search_items('04465-02220')), 0, 'Shop B cannot find Shop A items by code');
select is((select id from public.search_items('secret-alt') limit 1), pg_temp.id('sec'), 'Shop B finds its own alternate code');
select is((select count(*)::int from public.item_alt_codes), 1, 'Shop B reads only its own codes');
select pg_temp.logout();

-- ---------- import ----------
select pg_temp.login('admin_a');
select is(public.import_items('[{"_row":2,"code":"NEW-1","name":"Air filter","uom":"PCS","part_no":"17801-0D060","alt_codes":"OEM: 17801-21050, A-1234; old:AF9"}]') ->> 'ok', 'true',
  'import with part number and alternate codes');
select is((select part_no from public.items where code = 'NEW-1'), '17801-0D060', 'part number imported');
select set_eq($$select a.code, a.kind::text from public.item_alt_codes a join public.items i on i.id = a.item_id where i.code = 'NEW-1'$$,
  $$values ('17801-21050', 'oem'), ('A-1234', 'cross_ref'), ('AF9', 'old')$$, 'alternate codes imported with kinds');
select is(public.import_items('[{"_row":2,"code":"NEW-1","name":"Air filter","uom":"PCS","alt_codes":"A-1234"}]') ->> 'ok', 'true', 'reimport replaces codes');
select is((select count(*)::int from public.item_alt_codes a join public.items i on i.id = a.item_id where i.code = 'NEW-1'), 1, 'only the codes in the file remain');
select is((select part_no from public.items where code = 'NEW-1'), '17801-0D060', 'part number kept when the column is missing');
select is(public.import_items('[{"_row":2,"code":"NEW-1","name":"Air filter","uom":"PCS"}]') ->> 'ok', 'true', 'file without the codes column');
select is((select count(*)::int from public.item_alt_codes a join public.items i on i.id = a.item_id where i.code = 'NEW-1'), 1, 'codes left alone');
select is(public.import_items(jsonb_build_array(jsonb_build_object('_row', 2, 'code', 'NEW-2', 'name', 'X', 'uom', 'PCS', 'part_no', repeat('9', 61)))) -> 'errors' -> 0 ->> 'message',
  'Part number is longer than 60 characters', 'over-long part number is reported');
select pg_temp.logout();

select * from finish();
rollback;
