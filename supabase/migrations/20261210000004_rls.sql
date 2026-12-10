-- Row Level Security: a user only ever sees rows of their own shop.
-- Super Admin may reach every shop. Writes also need the matching permission.

alter table public.shops enable row level security;
alter table public.settings enable row level security;
alter table public.doc_sequences enable row level security;   -- no policies: functions only
alter table public.interfaces enable row level security;
alter table public.roles enable row level security;
alter table public.role_permissions enable row level security;
alter table public.profiles enable row level security;
alter table public.user_permission_overrides enable row level security;
alter table public.login_audit enable row level security;
alter table public.permission_audit enable row level security;

-- shops
create policy shops_select on public.shops for select to authenticated
  using (public.can_access_shop(id));
create policy shops_insert on public.shops for insert to authenticated
  with check (public.is_super_admin());
create policy shops_update on public.shops for update to authenticated
  using (public.can_access_shop(id) and public.has_perm('settings', 'edit'))
  with check (public.can_access_shop(id) and public.has_perm('settings', 'edit'));
create policy shops_delete on public.shops for delete to authenticated
  using (public.is_super_admin());

-- Only the Super Admin may change a shop's code, document prefix or status.
create or replace function public.trg_shops_guard()
returns trigger
language plpgsql
as $$
begin
  if not public.is_super_admin() and auth.role() = 'authenticated' and (
       new.code is distinct from old.code
    or new.doc_prefix is distinct from old.doc_prefix
    or new.status is distinct from old.status) then
    raise exception 'Only the Super Admin can change shop code, prefix or status' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger trg_shops_guard before update on public.shops
  for each row execute function public.trg_shops_guard();

-- settings
create policy settings_select on public.settings for select to authenticated
  using (public.can_access_shop(shop_id));
create policy settings_update on public.settings for update to authenticated
  using (public.can_access_shop(shop_id) and public.has_perm('settings', 'edit'))
  with check (public.can_access_shop(shop_id) and public.has_perm('settings', 'edit'));

-- interfaces: a read-only catalog
create policy interfaces_select on public.interfaces for select to authenticated using (true);

-- roles: any shop member can read role names; changes need Roles rights
create policy roles_select on public.roles for select to authenticated
  using (public.can_access_shop(shop_id));
create policy roles_insert on public.roles for insert to authenticated
  with check (public.can_access_shop(shop_id) and public.has_perm('roles', 'create'));
create policy roles_update on public.roles for update to authenticated
  using (public.can_access_shop(shop_id) and public.has_perm('roles', 'edit'))
  with check (public.can_access_shop(shop_id) and public.has_perm('roles', 'edit'));
create policy roles_delete on public.roles for delete to authenticated
  using (public.can_access_shop(shop_id) and public.has_perm('roles', 'delete'));

-- role_permissions
create policy role_perms_select on public.role_permissions for select to authenticated
  using (public.can_access_shop(shop_id));
create policy role_perms_insert on public.role_permissions for insert to authenticated
  with check (public.can_access_shop(shop_id) and public.has_perm('roles', 'edit'));
create policy role_perms_delete on public.role_permissions for delete to authenticated
  using (public.can_access_shop(shop_id) and public.has_perm('roles', 'edit'));

-- shop_id on child rows must match the parent's shop, so it can't be spoofed.
create or replace function public.trg_role_perm_shop()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.shop_id is distinct from (select shop_id from public.roles where id = new.role_id) then
    raise exception 'Role belongs to another shop' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger trg_role_perm_shop before insert or update on public.role_permissions
  for each row execute function public.trg_role_perm_shop();

-- profiles: everyone sees their own; user managers see their shop's users.
-- No direct writes from the browser: see the admin_* functions below and the admin-users Edge Function.
create policy profiles_select on public.profiles for select to authenticated
  using (
    id = auth.uid()
    or public.is_super_admin()
    or (shop_id = public.current_shop_id() and public.has_perm('users', 'view'))
  );

-- user_permission_overrides
create policy overrides_select on public.user_permission_overrides for select to authenticated
  using (user_id = auth.uid() or (public.can_access_shop(shop_id) and public.has_perm('users', 'view')));
create policy overrides_insert on public.user_permission_overrides for insert to authenticated
  with check (public.can_access_shop(shop_id) and public.has_perm('users', 'edit'));
create policy overrides_update on public.user_permission_overrides for update to authenticated
  using (public.can_access_shop(shop_id) and public.has_perm('users', 'edit'))
  with check (public.can_access_shop(shop_id) and public.has_perm('users', 'edit'));
create policy overrides_delete on public.user_permission_overrides for delete to authenticated
  using (public.can_access_shop(shop_id) and public.has_perm('users', 'edit'));

create or replace function public.trg_override_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target public.profiles;
begin
  select * into v_target from public.profiles where id = new.user_id;
  if new.shop_id is distinct from v_target.shop_id then
    raise exception 'User belongs to another shop' using errcode = '42501';
  end if;
  if v_target.level <> 'user' then
    raise exception 'Admins already have every right; overrides apply to shop users only' using errcode = '22023';
  end if;
  if new.user_id = auth.uid() then
    raise exception 'You cannot change your own permissions' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger trg_override_guard before insert or update on public.user_permission_overrides
  for each row execute function public.trg_override_guard();

-- login_audit: written by the auth-login Edge Function (service role) only.
create policy login_audit_select on public.login_audit for select to authenticated
  using (public.can_access_shop(shop_id) and public.has_perm('login_audit', 'view')
         or (shop_id is null and public.is_super_admin()));

-- permission_audit: written by triggers only.
create policy permission_audit_select on public.permission_audit for select to authenticated
  using (public.can_access_shop(shop_id) and public.has_perm('roles', 'view'));

------------------------------------------------------------------------------
-- Admin functions (run as definer, but check the caller's rights first).
------------------------------------------------------------------------------

-- True if the caller may manage p_user (same shop + Users right; only the
-- Super Admin may manage Shop Admins; nobody manages the Super Admin here).
create or replace function public.can_manage_user(p_user uuid, p_action public.perm_action default 'edit')
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_target public.profiles;
begin
  select * into v_target from public.profiles where id = p_user;
  if v_target.id is null or v_target.level = 'super_admin' then
    return false;
  end if;
  if public.is_super_admin() then
    return true;
  end if;
  return v_target.shop_id = public.current_shop_id()
     and v_target.level = 'user'
     and public.has_perm('users', p_action);
end;
$$;

create or replace function public.admin_update_user(
  p_user uuid, p_full_name text, p_role_id uuid, p_is_active boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target public.profiles;
begin
  if not public.can_manage_user(p_user) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  select * into v_target from public.profiles where id = p_user;
  if p_role_id is not null and not exists (
      select 1 from public.roles where id = p_role_id and shop_id = v_target.shop_id) then
    raise exception 'Role belongs to another shop' using errcode = '42501';
  end if;
  update public.profiles
     set full_name = coalesce(nullif(trim(p_full_name), ''), full_name),
         role_id = p_role_id,
         is_active = p_is_active
   where id = p_user;
end;
$$;

create or replace function public.admin_unlock_user(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.can_manage_user(p_user) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  update public.profiles set is_locked = false, failed_attempts = 0 where id = p_user;
end;
$$;

-- Super Admin switches into a shop (null = all shops / no shop).
create or replace function public.switch_shop(p_shop uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can switch shops' using errcode = '42501';
  end if;
  if p_shop is not null and not exists (select 1 from public.shops where id = p_shop) then
    raise exception 'Shop not found' using errcode = 'P0002';
  end if;
  update public.profiles set active_shop_id = p_shop where id = auth.uid();
end;
$$;

-- Replace a role's whole permission set in one call (one audited transaction).
create or replace function public.set_role_permissions(p_role uuid, p_perms jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_shop uuid;
begin
  select shop_id into v_shop from public.roles where id = p_role;
  if v_shop is null or not public.can_access_shop(v_shop) or not public.has_perm('roles', 'edit') then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  delete from public.role_permissions where role_id = p_role;
  insert into public.role_permissions (role_id, shop_id, interface_code, action)
  select p_role, v_shop, i.code, (x ->> 'action')::public.perm_action
  from jsonb_array_elements(p_perms) x
  join public.interfaces i on i.code = x ->> 'interface_code'
  where (x ->> 'action')::public.perm_action = any (i.actions);
end;
$$;

-- Replace a user's overrides in one call.
create or replace function public.set_user_overrides(p_user uuid, p_overrides jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_shop uuid;
begin
  if not public.can_manage_user(p_user) then
    raise exception 'Access denied' using errcode = '42501';
  end if;
  select shop_id into v_shop from public.profiles where id = p_user;
  delete from public.user_permission_overrides where user_id = p_user;
  insert into public.user_permission_overrides (user_id, shop_id, interface_code, action, allowed)
  select p_user, v_shop, i.code, (x ->> 'action')::public.perm_action, (x ->> 'allowed')::boolean
  from jsonb_array_elements(p_overrides) x
  join public.interfaces i on i.code = x ->> 'interface_code'
  where (x ->> 'action')::public.perm_action = any (i.actions);
end;
$$;

-- Internal helpers are not callable from the API.
revoke execute on function public.add_audit_columns(regclass) from public, anon, authenticated;
revoke execute on function public.seed_default_roles(uuid) from public, anon, authenticated;
revoke execute on function public.next_doc_no(uuid, text, date) from public, anon, authenticated;
revoke all on public.doc_sequences from anon, authenticated;
revoke insert, update, delete on public.profiles, public.login_audit, public.permission_audit, public.interfaces from anon, authenticated;
revoke all on all tables in schema public from anon;
