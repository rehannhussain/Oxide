-- Proves a Shop A user can never read or write Shop B data, through tables or RPCs.
begin;
create extension if not exists pgtap with schema extensions;
select plan(43);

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
select pg_temp.mkuser('test.admin.a', 'admin.a', 'shop_admin', 'shop_a');
select pg_temp.mkuser('test.admin.b', 'admin.b', 'shop_admin', 'shop_b');
select pg_temp.mkuser('test.viewer.a', 'viewer.a', 'user', 'shop_a', 'Viewer');
select pg_temp.mkuser('test.store.b', 'test.store.b', 'user', 'shop_b', 'Store Keeper');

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

-- ---------- Shop A admin: reads ----------
select pg_temp.login('test.admin.a');
select is((select count(*)::int from public.shops), 1, 'Shop A admin sees exactly one shop');
select is((select code from public.shops), 'TSHOPA', '...and it is Shop A');
select is((select count(*)::int from public.settings where shop_id = (select v from ids where k = 'shop_b')), 0, 'cannot read Shop B settings');
select is((select count(*)::int from public.roles where shop_id = (select v from ids where k = 'shop_b')), 0, 'cannot read Shop B roles');
select is((select count(*)::int from public.role_permissions where shop_id = (select v from ids where k = 'shop_b')), 0, 'cannot read Shop B role permissions');
select is((select count(*)::int from public.profiles where shop_id = (select v from ids where k = 'shop_b')), 0, 'cannot read Shop B users');
select is((select count(*)::int from public.profiles where level = 'super_admin'), 0, 'cannot read the Super Admin profile');
select is((select count(*)::int from public.permission_audit where shop_id = (select v from ids where k = 'shop_b')), 0, 'cannot read Shop B permission audit');
select ok((select count(*) from public.profiles) = 2, 'sees own shop users (admin + viewer)');

-- ---------- Shop A admin: writes into Shop B ----------
select throws_ok(
  format($$insert into public.roles (shop_id, name) values (%L, 'Hacker')$$, (select v from ids where k = 'shop_b')),
  '42501', null, 'cannot create a role in Shop B');

update public.settings set allow_negative_stock = true where shop_id = (select v from ids where k = 'shop_b');
update public.shops set name = 'pwned' where code = 'TSHOPB';
update public.roles set name = 'pwned' where shop_id = (select v from ids where k = 'shop_b');
delete from public.roles where shop_id = (select v from ids where k = 'shop_b');

select throws_ok(
  format($$insert into public.role_permissions (role_id, shop_id, interface_code, action)
           values ((select id from public.roles where shop_id = %L limit 1), %L, 'users', 'edit')$$,
         (select v from ids where k = 'shop_b'), (select v from ids where k = 'shop_b')),
  '42501', null, 'cannot add permissions to a Shop B role (RLS)');

select throws_ok(
  format($$select public.admin_update_user(%L, 'x', null, false)$$, (select v from ids where k = 'test.store.b')),
  '42501', null, 'admin_update_user rejects a Shop B user');
select throws_ok(
  format($$select public.admin_unlock_user(%L)$$, (select v from ids where k = 'test.store.b')),
  '42501', null, 'admin_unlock_user rejects a Shop B user');
select throws_ok(
  format($$select public.set_user_overrides(%L, '[{"interface_code":"users","action":"view","allowed":true}]')$$, (select v from ids where k = 'test.store.b')),
  '42501', null, 'set_user_overrides rejects a Shop B user');
select throws_ok(
  format($$insert into public.user_permission_overrides (user_id, shop_id, interface_code, action, allowed)
           values (%L, %L, 'users', 'view', true)$$, (select v from ids where k = 'test.store.b'), (select v from ids where k = 'shop_a')),
  '42501', null, 'cannot attach an override to a Shop B user by spoofing shop_id');
select throws_ok(
  format($$select public.set_role_permissions((select id from public.roles where shop_id = %L limit 1), '[]')$$, (select v from ids where k = 'shop_b')),
  '42501', null, 'set_role_permissions rejects a Shop B role');
select throws_ok($$select public.switch_shop(null)$$, '42501', null, 'a Shop Admin cannot switch shops');
select throws_ok(
  format($$select public.next_doc_no(%L, 'GRN')$$, (select v from ids where k = 'shop_b')),
  '42501', null, 'next_doc_no is not callable from the API');
select is(public.can_manage_user((select v from ids where k = 'test.admin.b')), false, 'cannot manage the Shop B admin');
select is(public.can_manage_user((select v from ids where k = 'super')), false, 'cannot manage the Super Admin');

-- Shop A admin may not change protected shop fields of its own shop.
select throws_ok($$update public.shops set status = 'suspended' where code = 'TSHOPA'$$, '42501', null,
  'a Shop Admin cannot suspend their own shop');

select pg_temp.logout();
select is((select name from public.shops where code = 'TSHOPB'), 'Shop B', 'Shop B name unchanged');
select is((select allow_negative_stock from public.settings where shop_id = (select v from ids where k = 'shop_b')), false, 'Shop B settings unchanged');
select is((select count(*)::int from public.roles where shop_id = (select v from ids where k = 'shop_b')), 4, 'Shop B roles all still there');
select is((select count(*)::int from public.roles where name = 'pwned'), 0, 'no Shop B role renamed');

-- ---------- Shop B store keeper sees nothing of Shop A ----------
select pg_temp.login('test.store.b');
select is((select count(*)::int from public.shops), 1, 'Shop B user sees one shop');
select is((select count(*)::int from public.profiles), 1, 'without Users right a user sees only their own profile');
select is((select count(*)::int from public.roles where shop_id = (select v from ids where k = 'shop_a')), 0, 'Shop B user cannot read Shop A roles');
select throws_ok(
  format($$insert into public.roles (shop_id, name) values (%L, 'X')$$, (select v from ids where k = 'shop_b')),
  '42501', null, 'without Roles/Create a user cannot create a role even in their own shop');
select is(public.has_perm('grn', 'post'), true, 'Store Keeper can post GRN');
select is(public.has_perm('users', 'view'), false, 'Store Keeper cannot see Users');
select pg_temp.logout();

-- ---------- per-user override ----------
select pg_temp.login('test.admin.a');
select lives_ok(
  format($$select public.set_user_overrides(%L, '[{"interface_code":"items","action":"create","allowed":true},{"interface_code":"items","action":"view","allowed":false}]')$$,
         (select v from ids where k = 'test.viewer.a')),
  'Shop A admin sets overrides for a Shop A user');
select pg_temp.login('test.viewer.a');
select is(public.has_perm('items', 'create'), true, 'override grants a right the role lacks');
select is(public.has_perm('items', 'view'), false, 'override revokes a right the role has');
select pg_temp.logout();

-- ---------- suspended shop and locked user ----------
update public.shops set status = 'suspended' where code = 'TSHOPB';
select pg_temp.login('test.store.b');
select is((select count(*)::int from public.shops), 0, 'user of a suspended shop sees nothing');
select is(public.current_shop_id(), null, 'user of a suspended shop has no current shop');
select pg_temp.logout();
update public.shops set status = 'active' where code = 'TSHOPB';

update public.profiles set is_locked = true where username = 'test.store.b';
select pg_temp.login('test.store.b');
select is((select count(*)::int from public.roles), 0, 'locked user sees nothing');
select pg_temp.logout();

-- ---------- anon ----------
set local role anon;
select throws_ok($$select count(*) from public.shops$$, '42501', null, 'anon cannot read shops');
reset role;

-- ---------- Super Admin ----------
create temp table shop_total as select count(*)::int n from public.shops;
grant select on shop_total to authenticated;
select pg_temp.login('super');
select is((select count(*)::int from public.shops), (select n from shop_total), 'Super Admin sees all shops');
select lives_ok(format($$select public.switch_shop(%L)$$, (select v from ids where k = 'shop_b')), 'Super Admin switches into Shop B');
select is(public.current_shop_id(), (select v from ids where k = 'shop_b'), 'current shop is Shop B after switching');
select pg_temp.logout();

-- ---------- document numbers ----------
select is(public.next_doc_no((select v from ids where k = 'shop_a'), 'GRN', '2026-03-01'), 'GRN-TSA-2026-00001', 'first GRN number');
select is(public.next_doc_no((select v from ids where k = 'shop_a'), 'GRN', '2026-03-02'), 'GRN-TSA-2026-00002', 'numbers increase per shop');

select * from finish();
rollback;
