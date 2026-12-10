-- Phase 2: master data. Every table carries shop_id; references between
-- masters use (id, shop_id) composite keys so a row can never point at
-- another shop's data.

create type public.customer_type as enum ('walk_in', 'regular', 'wholesale');
create type public.balance_side as enum ('Dr', 'Cr');
create type public.location_kind as enum ('rack', 'shelf', 'bin', 'other');

-- ---------------------------------------------------------------- categories
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop_id() references public.shops(id) on delete cascade,
  parent_id uuid,
  name text not null check (length(trim(name)) > 0),
  is_active boolean not null default true,
  unique (id, shop_id),
  foreign key (parent_id, shop_id) references public.categories(id, shop_id) on delete restrict
);
create unique index categories_unique_name on public.categories (shop_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
select public.add_audit_columns('public.categories');

-- Only two levels: category > sub-category.
create or replace function public.trg_category_depth()
returns trigger language plpgsql as $$
begin
  if new.parent_id is not null then
    if new.parent_id = new.id then
      raise exception 'A category cannot be its own parent' using errcode = '22023';
    end if;
    if exists (select 1 from public.categories where id = new.parent_id and parent_id is not null) then
      raise exception 'Sub-categories cannot have their own sub-categories' using errcode = '22023';
    end if;
    if exists (select 1 from public.categories where parent_id = new.id) then
      raise exception 'This category has sub-categories, so it cannot become a sub-category' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
create trigger trg_category_depth before insert or update on public.categories
  for each row execute function public.trg_category_depth();

-- ---------------------------------------------------------------- UoM
create table public.uoms (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop_id() references public.shops(id) on delete cascade,
  code text not null check (length(trim(code)) > 0),
  name text not null,
  is_active boolean not null default true,
  unique (id, shop_id)
);
create unique index uoms_unique_code on public.uoms (shop_id, lower(code));
select public.add_audit_columns('public.uoms');

-- ---------------------------------------------------------------- godowns
create table public.godowns (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop_id() references public.shops(id) on delete cascade,
  code text not null check (length(trim(code)) > 0),
  name text not null,
  address text,
  is_active boolean not null default true,
  unique (id, shop_id)
);
create unique index godowns_unique_code on public.godowns (shop_id, lower(code));
select public.add_audit_columns('public.godowns');

create table public.sub_locations (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop_id() references public.shops(id) on delete cascade,
  godown_id uuid not null,
  code text not null check (length(trim(code)) > 0),
  name text not null,
  kind public.location_kind not null default 'rack',
  is_active boolean not null default true,
  unique (id, shop_id),
  unique (id, godown_id),
  foreign key (godown_id, shop_id) references public.godowns(id, shop_id) on delete restrict
);
create unique index sub_locations_unique_code on public.sub_locations (godown_id, lower(code));
select public.add_audit_columns('public.sub_locations');

-- Optional restriction of a user to specific godowns (no rows = all godowns).
create table public.user_godowns (
  user_id uuid not null references public.profiles(id) on delete cascade,
  shop_id uuid not null references public.shops(id) on delete cascade,
  godown_id uuid not null,
  primary key (user_id, godown_id),
  foreign key (godown_id, shop_id) references public.godowns(id, shop_id) on delete cascade
);
select public.add_audit_columns('public.user_godowns');

-- ---------------------------------------------------------------- items
create table public.items (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop_id() references public.shops(id) on delete cascade,
  code text not null check (length(trim(code)) > 0),
  name text not null check (length(trim(name)) > 0),
  category_id uuid,
  sub_category_id uuid,
  brand text,
  uom_id uuid not null,
  purchase_price numeric(18,2) not null default 0 check (purchase_price >= 0),
  sale_price numeric(18,2) not null default 0 check (sale_price >= 0),
  tax_pct numeric(5,2) not null default 0 check (tax_pct between 0 and 100),
  barcode text,
  image_path text,
  is_active boolean not null default true,
  unique (id, shop_id),
  foreign key (category_id, shop_id) references public.categories(id, shop_id) on delete restrict,
  foreign key (sub_category_id, shop_id) references public.categories(id, shop_id) on delete restrict,
  foreign key (uom_id, shop_id) references public.uoms(id, shop_id) on delete restrict
);
create unique index items_unique_code on public.items (shop_id, lower(code));
create unique index items_unique_barcode on public.items (shop_id, barcode) where barcode is not null and barcode <> '';
create index items_name_trgm on public.items using gin (name extensions.gin_trgm_ops);
create index items_code_trgm on public.items using gin (code extensions.gin_trgm_ops);
create index items_category on public.items (shop_id, category_id);
select public.add_audit_columns('public.items');

-- The sub-category must belong to the chosen category.
create or replace function public.trg_item_category()
returns trigger language plpgsql as $$
begin
  if new.sub_category_id is not null and (
       new.category_id is null
    or not exists (select 1 from public.categories where id = new.sub_category_id and parent_id = new.category_id)) then
    raise exception 'Sub-category does not belong to the selected category' using errcode = '22023';
  end if;
  if new.category_id is not null and exists (select 1 from public.categories where id = new.category_id and parent_id is not null) then
    raise exception 'Pick a top-level category, then the sub-category' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger trg_item_category before insert or update on public.items
  for each row execute function public.trg_item_category();

-- Reorder levels per item per godown.
create table public.item_thresholds (
  shop_id uuid not null references public.shops(id) on delete cascade,
  item_id uuid not null,
  godown_id uuid not null,
  min_level numeric(18,3) not null default 0 check (min_level >= 0),
  max_level numeric(18,3) not null default 0 check (max_level >= 0),
  reorder_qty numeric(18,3) not null default 0 check (reorder_qty >= 0),
  primary key (item_id, godown_id),
  constraint max_not_below_min check (max_level = 0 or max_level >= min_level),
  foreign key (item_id, shop_id) references public.items(id, shop_id) on delete cascade,
  foreign key (godown_id, shop_id) references public.godowns(id, shop_id) on delete cascade
);
create index on public.item_thresholds (shop_id, godown_id);
select public.add_audit_columns('public.item_thresholds');

-- ---------------------------------------------------------------- parties
create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop_id() references public.shops(id) on delete cascade,
  code text not null check (length(trim(code)) > 0),
  name text not null check (length(trim(name)) > 0),
  contact_person text,
  phone text,
  email text,
  address text,
  ntn text,
  strn text,
  opening_balance numeric(18,2) not null default 0 check (opening_balance >= 0),
  opening_balance_side public.balance_side not null default 'Cr',
  payment_terms_days int not null default 0 check (payment_terms_days between 0 and 365),
  credit_limit numeric(18,2) not null default 0 check (credit_limit >= 0),
  is_active boolean not null default true,
  unique (id, shop_id)
);
create unique index suppliers_unique_code on public.suppliers (shop_id, lower(code));
create index suppliers_name_trgm on public.suppliers using gin (name extensions.gin_trgm_ops);
select public.add_audit_columns('public.suppliers');

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop_id() references public.shops(id) on delete cascade,
  code text not null check (length(trim(code)) > 0),
  name text not null check (length(trim(name)) > 0),
  customer_type public.customer_type not null default 'regular',
  contact_person text,
  phone text,
  email text,
  address text,
  ntn text,
  strn text,
  opening_balance numeric(18,2) not null default 0 check (opening_balance >= 0),
  opening_balance_side public.balance_side not null default 'Dr',
  payment_terms_days int not null default 0 check (payment_terms_days between 0 and 365),
  credit_limit numeric(18,2) not null default 0 check (credit_limit >= 0),
  is_active boolean not null default true,
  unique (id, shop_id)
);
create unique index customers_unique_code on public.customers (shop_id, lower(code));
create index customers_name_trgm on public.customers using gin (name extensions.gin_trgm_ops);
select public.add_audit_columns('public.customers');

-- ---------------------------------------------------------------- godown restriction helper
-- True if the caller may work in this godown (no user_godowns rows = all godowns).
create or replace function public.can_use_godown(p_godown uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.godowns g where g.id = p_godown and public.can_access_shop(g.shop_id))
     and (
       not exists (select 1 from public.user_godowns where user_id = auth.uid())
       or exists (select 1 from public.user_godowns where user_id = auth.uid() and godown_id = p_godown)
     )
$$;

-- ---------------------------------------------------------------- RLS
-- Masters are readable by every member of the shop (transactions need them as
-- lookups); the master screens themselves are gated by the View right in the UI.
-- Writes need Create / Edit / Delete on the matching interface.
create or replace function public.apply_master_rls(p_table text, p_iface text)
returns void language plpgsql as $$
begin
  execute format('alter table public.%I enable row level security', p_table);
  execute format($p$create policy %1$s_select on public.%1$I for select to authenticated
    using (public.can_access_shop(shop_id))$p$, p_table);
  execute format($p$create policy %1$s_insert on public.%1$I for insert to authenticated
    with check (public.can_access_shop(shop_id) and public.has_perm(%2$L, 'create'))$p$, p_table, p_iface);
  execute format($p$create policy %1$s_update on public.%1$I for update to authenticated
    using (public.can_access_shop(shop_id) and public.has_perm(%2$L, 'edit'))
    with check (public.can_access_shop(shop_id) and public.has_perm(%2$L, 'edit'))$p$, p_table, p_iface);
  execute format($p$create policy %1$s_delete on public.%1$I for delete to authenticated
    using (public.can_access_shop(shop_id) and public.has_perm(%2$L, 'delete'))$p$, p_table, p_iface);
end $$;

select public.apply_master_rls('categories', 'categories');
select public.apply_master_rls('uoms', 'uoms');
select public.apply_master_rls('godowns', 'godowns');
select public.apply_master_rls('sub_locations', 'sub_locations');
select public.apply_master_rls('items', 'items');
select public.apply_master_rls('suppliers', 'suppliers');
select public.apply_master_rls('customers', 'customers');

-- Thresholds are part of the item form: create or edit on Items covers them.
alter table public.item_thresholds enable row level security;
create policy item_thresholds_select on public.item_thresholds for select to authenticated
  using (public.can_access_shop(shop_id));
create policy item_thresholds_write on public.item_thresholds for all to authenticated
  using (public.can_access_shop(shop_id) and (public.has_perm('items', 'edit') or public.has_perm('items', 'create')))
  with check (public.can_access_shop(shop_id) and (public.has_perm('items', 'edit') or public.has_perm('items', 'create')));

-- Godown restrictions are user administration.
alter table public.user_godowns enable row level security;
create policy user_godowns_select on public.user_godowns for select to authenticated
  using (user_id = auth.uid() or (public.can_access_shop(shop_id) and public.has_perm('users', 'view')));
create policy user_godowns_write on public.user_godowns for all to authenticated
  using (public.can_access_shop(shop_id) and public.has_perm('users', 'edit') and public.can_manage_user(user_id))
  with check (public.can_access_shop(shop_id) and public.has_perm('users', 'edit') and public.can_manage_user(user_id));

-- Audit trigger also understands user_godowns.
create or replace function public.trg_permission_audit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row jsonb := to_jsonb(coalesce(new, old));
  v_shop uuid := (v_row ->> 'shop_id')::uuid;
  v_id text;
begin
  v_id := case tg_table_name
    when 'roles' then v_row ->> 'id'
    when 'profiles' then v_row ->> 'id'
    when 'role_permissions' then concat_ws('/', v_row ->> 'role_id', v_row ->> 'interface_code', v_row ->> 'action')
    when 'user_permission_overrides' then concat_ws('/', v_row ->> 'user_id', v_row ->> 'interface_code', v_row ->> 'action')
    when 'user_godowns' then concat_ws('/', v_row ->> 'user_id', v_row ->> 'godown_id')
    else coalesce(v_row ->> 'id', '?')
  end;

  -- For profiles only log permission-relevant changes, not logins or name edits.
  if tg_table_name = 'profiles' and tg_op = 'UPDATE' then
    if (to_jsonb(old) ->> 'level') is not distinct from (to_jsonb(new) ->> 'level')
       and (to_jsonb(old) ->> 'role_id') is not distinct from (to_jsonb(new) ->> 'role_id')
       and (to_jsonb(old) ->> 'is_active') is not distinct from (to_jsonb(new) ->> 'is_active')
       and (to_jsonb(old) ->> 'is_locked') is not distinct from (to_jsonb(new) ->> 'is_locked') then
      return new;
    end if;
  end if;

  insert into public.permission_audit (shop_id, changed_by, target_table, target_id, operation, old_data, new_data)
  values (
    v_shop, auth.uid(), tg_table_name, v_id, tg_op,
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end
  );
  return coalesce(new, old);
end;
$$;

create trigger trg_audit after insert or update or delete on public.user_godowns
  for each row execute function public.trg_permission_audit();

revoke execute on function public.apply_master_rls(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- storage
-- Private bucket; first folder of every object path is the shop id.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shop-files', 'shop-files', false, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy shop_files_select on storage.objects for select to authenticated
  using (bucket_id = 'shop-files' and public.can_access_shop(((storage.foldername(name))[1])::uuid));
create policy shop_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'shop-files' and public.can_access_shop(((storage.foldername(name))[1])::uuid)
    and (public.has_perm('items', 'create') or public.has_perm('items', 'edit') or public.has_perm('settings', 'edit')));
create policy shop_files_update on storage.objects for update to authenticated
  using (bucket_id = 'shop-files' and public.can_access_shop(((storage.foldername(name))[1])::uuid)
    and (public.has_perm('items', 'edit') or public.has_perm('settings', 'edit')));
create policy shop_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'shop-files' and public.can_access_shop(((storage.foldername(name))[1])::uuid)
    and (public.has_perm('items', 'edit') or public.has_perm('settings', 'edit')));
