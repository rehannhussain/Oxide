-- Users, roles, permission matrix and audit logs.

-- Rows of the permission matrix. Kept in sync with src/lib/interfaces.ts.
create table public.interfaces (
  code text primary key,
  name text not null,
  grp text not null check (grp in ('General', 'Masters', 'Transactions', 'Reports', 'Administration')),
  sort int not null,
  -- Actions that make sense on this interface (e.g. reports have no Post).
  actions public.perm_action[] not null
);

insert into public.interfaces (code, name, grp, sort, actions) values
  ('dashboard',          'Dashboard',              'General',       10, '{view,voice}'),
  ('items',              'Items',                  'Masters',       20, '{view,create,edit,delete,print,export,voice}'),
  ('categories',         'Categories',             'Masters',       21, '{view,create,edit,delete,print,export}'),
  ('uoms',               'Units of Measure',       'Masters',       22, '{view,create,edit,delete,print,export}'),
  ('suppliers',          'Suppliers',              'Masters',       23, '{view,create,edit,delete,print,export,voice}'),
  ('customers',          'Customers',              'Masters',       24, '{view,create,edit,delete,print,export,voice}'),
  ('godowns',            'Godowns',                'Masters',       25, '{view,create,edit,delete,print,export}'),
  ('sub_locations',      'Sub-locations',          'Masters',       26, '{view,create,edit,delete,print,export}'),
  ('grn',                'GRN',                    'Transactions',  30, '{view,create,edit,delete,post,print,export,voice}'),
  ('purchase_return',    'Purchase Return',        'Transactions',  31, '{view,create,edit,delete,post,print,export,voice}'),
  ('sales_invoice',      'Sales Invoice',          'Transactions',  32, '{view,create,edit,delete,post,print,export,voice}'),
  ('sales_return',       'Sales Return',           'Transactions',  33, '{view,create,edit,delete,post,print,export,voice}'),
  ('stock_transfer',     'Stock Transfer',         'Transactions',  34, '{view,create,edit,delete,post,print,export,voice}'),
  ('stock_adjustment',   'Stock Adjustment',       'Transactions',  35, '{view,create,edit,delete,post,print,export,voice}'),
  ('supplier_payment',   'Supplier Payment',       'Transactions',  36, '{view,create,edit,delete,post,print,export,voice}'),
  ('customer_receipt',   'Customer Receipt',       'Transactions',  37, '{view,create,edit,delete,post,print,export,voice}'),
  ('rpt_current_stock',  'Current Stock',          'Reports',       50, '{view,print,export,voice}'),
  ('rpt_stock_ledger',   'Stock Ledger',           'Reports',       51, '{view,print,export,voice}'),
  ('rpt_stock_summary',  'Stock Summary',          'Reports',       52, '{view,print,export,voice}'),
  ('rpt_low_stock',      'Low Stock & Reorder',    'Reports',       53, '{view,print,export,voice}'),
  ('rpt_location_stock', 'Godown/Location Stock',  'Reports',       54, '{view,print,export,voice}'),
  ('rpt_stock_valuation','Stock Valuation',        'Reports',       55, '{view,print,export,voice}'),
  ('rpt_slow_moving',    'Non/Slow-moving Items',  'Reports',       56, '{view,print,export,voice}'),
  ('rpt_transfers',      'Transfer Register',      'Reports',       57, '{view,print,export,voice}'),
  ('rpt_adjustments',    'Adjustment Register',    'Reports',       58, '{view,print,export,voice}'),
  ('rpt_grn_register',   'GRN Register',           'Reports',       60, '{view,print,export,voice}'),
  ('rpt_purchase_returns','Purchase Return Register','Reports',     61, '{view,print,export,voice}'),
  ('rpt_purchase_analysis','Supplier/Item-wise Purchase','Reports', 62, '{view,print,export,voice}'),
  ('rpt_supplier_ledger','Supplier Ledger',        'Reports',       63, '{view,print,export,voice}'),
  ('rpt_payables_aging', 'Payables Aging',         'Reports',       64, '{view,print,export,voice}'),
  ('rpt_invoice_register','Invoice Register',      'Reports',       70, '{view,print,export,voice}'),
  ('rpt_sales_returns',  'Sales Return Register',  'Reports',       71, '{view,print,export,voice}'),
  ('rpt_sales_analysis', 'Customer/Item-wise Sales','Reports',      72, '{view,print,export,voice}'),
  ('rpt_customer_ledger','Customer Ledger',        'Reports',       73, '{view,print,export,voice}'),
  ('rpt_receivables_aging','Receivables Aging',    'Reports',       74, '{view,print,export,voice}'),
  ('rpt_daily_sales',    'Daily Sales / Cash Book','Reports',       75, '{view,print,export,voice}'),
  ('rpt_gross_profit',   'Gross Profit',           'Reports',       76, '{view,print,export,voice}'),
  ('users',              'Users',                  'Administration',90, '{view,create,edit,delete,print,export}'),
  ('roles',              'Roles & Permissions',    'Administration',91, '{view,create,edit,delete,print,export}'),
  ('settings',           'Settings',               'Administration',92, '{view,edit}'),
  ('login_audit',        'Login Audit',            'Administration',93, '{view,print,export}'),
  ('assistant_log',      'Assistant Log',          'Administration',94, '{view,print,export}');

create table public.roles (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  name text not null,
  description text,
  is_predefined boolean not null default false,
  unique (shop_id, name)
);
select public.add_audit_columns('public.roles');

create table public.role_permissions (
  role_id uuid not null references public.roles(id) on delete cascade,
  shop_id uuid not null references public.shops(id) on delete cascade,
  interface_code text not null references public.interfaces(code),
  action public.perm_action not null,
  primary key (role_id, interface_code, action)
);
create index on public.role_permissions (shop_id);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username extensions.citext not null unique check (username ~* '^[a-z0-9._-]{3,30}$'),
  full_name text not null,
  level public.user_level not null default 'user',
  -- Null only for the Super Admin.
  shop_id uuid references public.shops(id) on delete restrict,
  role_id uuid references public.roles(id) on delete set null,
  -- Shop the Super Admin has switched into.
  active_shop_id uuid references public.shops(id) on delete set null,
  is_active boolean not null default true,
  is_locked boolean not null default false,
  failed_attempts int not null default 0,
  must_change_password boolean not null default true,
  last_login_at timestamptz,
  constraint profile_shop_matches_level check (
    (level = 'super_admin' and shop_id is null) or (level <> 'super_admin' and shop_id is not null)
  )
);
select public.add_audit_columns('public.profiles');
create index on public.profiles (shop_id);

-- Per-user grant (allowed = true) or revoke (allowed = false) on top of the role.
create table public.user_permission_overrides (
  user_id uuid not null references public.profiles(id) on delete cascade,
  shop_id uuid not null references public.shops(id) on delete cascade,
  interface_code text not null references public.interfaces(code),
  action public.perm_action not null,
  allowed boolean not null,
  primary key (user_id, interface_code, action)
);
select public.add_audit_columns('public.user_permission_overrides');
create index on public.user_permission_overrides (shop_id);

create table public.login_audit (
  id bigint generated always as identity primary key,
  username text not null,
  user_id uuid references auth.users(id) on delete set null,
  shop_id uuid references public.shops(id) on delete cascade,
  success boolean not null,
  reason text,
  ip text,
  user_agent text,
  created_at timestamptz not null default now()
);
create index on public.login_audit (shop_id, created_at desc);

create table public.permission_audit (
  id bigint generated always as identity primary key,
  shop_id uuid references public.shops(id) on delete cascade,
  changed_by uuid references auth.users(id) on delete set null,
  target_table text not null,
  target_id text not null,
  operation text not null,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz not null default now()
);
create index on public.permission_audit (shop_id, created_at desc);

------------------------------------------------------------------------------
-- Helper functions used by RLS. SECURITY DEFINER so they can read profiles
-- without recursing into profiles' own policies.
------------------------------------------------------------------------------

-- Profile of the caller, only if the account and its shop are usable.
create or replace function public.my_profile()
returns public.profiles
language sql
stable
security definer
set search_path = public
as $$
  select p.*
  from public.profiles p
  left join public.shops s on s.id = p.shop_id
  where p.id = auth.uid()
    and p.is_active
    and not p.is_locked
    and (p.level = 'super_admin' or s.status = 'active')
$$;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select (public.my_profile()).level = 'super_admin'), false)
$$;

-- The shop the caller works in: their own shop, or the one a Super Admin switched into.
create or replace function public.current_shop_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select case when p.level = 'super_admin' then p.active_shop_id else p.shop_id end
  from public.my_profile() p
  where p.id is not null
$$;

-- True if the caller may act on rows of p_shop.
create or replace function public.can_access_shop(p_shop uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_shop is not null and (public.is_super_admin() or p_shop = public.current_shop_id())
$$;

-- Permission check: Super Admin and Shop Admin have every right; others get
-- their role's rights with per-user overrides applied.
create or replace function public.has_perm(p_interface text, p_action public.perm_action)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile public.profiles;
  v_override boolean;
begin
  v_profile := public.my_profile();
  if v_profile.id is null then
    return false;
  end if;
  if v_profile.level in ('super_admin', 'shop_admin') then
    return true;
  end if;

  select o.allowed into v_override
  from public.user_permission_overrides o
  where o.user_id = v_profile.id and o.interface_code = p_interface and o.action = p_action;
  if found then
    return v_override;
  end if;

  return exists (
    select 1 from public.role_permissions rp
    where rp.role_id = v_profile.role_id and rp.interface_code = p_interface and rp.action = p_action
  );
end;
$$;

-- Effective permissions of the caller, for the UI (sidebar, buttons, routes).
create or replace function public.my_permissions()
returns table (interface_code text, action public.perm_action)
language sql
stable
security definer
set search_path = public
as $$
  select i.code, a.action
  from public.interfaces i
  cross join lateral unnest(i.actions) as a(action)
  where public.has_perm(i.code, a.action)
$$;

------------------------------------------------------------------------------
-- Predefined roles, created for every new shop. Editable afterwards.
------------------------------------------------------------------------------
create or replace function public.seed_default_roles(p_shop uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role uuid;
  v_masters text[] := '{items,categories,uoms,suppliers,customers,godowns,sub_locations}';
  v_inv_reports text[] := '{rpt_current_stock,rpt_stock_ledger,rpt_stock_summary,rpt_low_stock,rpt_location_stock,rpt_slow_moving,rpt_transfers,rpt_adjustments}';
  v_purchase_reports text[] := '{rpt_grn_register,rpt_purchase_returns,rpt_purchase_analysis,rpt_supplier_ledger,rpt_payables_aging}';
  v_sales_reports text[] := '{rpt_invoice_register,rpt_sales_returns,rpt_sales_analysis,rpt_customer_ledger,rpt_receivables_aging,rpt_daily_sales}';
begin
  -- Store Keeper: stock-side documents and inventory reports.
  insert into public.roles (shop_id, name, description, is_predefined)
  values (p_shop, 'Store Keeper', 'Receives, returns, transfers and adjusts stock', true)
  returning id into v_role;
  insert into public.role_permissions (role_id, shop_id, interface_code, action)
  select v_role, p_shop, i.code, a.action
  from public.interfaces i cross join lateral unnest(i.actions) a(action)
  where (i.code = 'dashboard')
     or (i.code = any (v_masters) and a.action in ('view', 'print', 'export'))
     or (i.code in ('items', 'godowns', 'sub_locations') and a.action in ('create', 'edit'))
     or (i.code in ('grn', 'purchase_return', 'stock_transfer') and a.action <> 'delete')
     or (i.code = 'stock_adjustment' and a.action not in ('delete', 'post'))
     or (i.code = any (v_inv_reports));

  -- Sales User: invoices, returns and sales reports.
  insert into public.roles (shop_id, name, description, is_predefined)
  values (p_shop, 'Sales User', 'Creates and posts sales invoices and returns', true)
  returning id into v_role;
  insert into public.role_permissions (role_id, shop_id, interface_code, action)
  select v_role, p_shop, i.code, a.action
  from public.interfaces i cross join lateral unnest(i.actions) a(action)
  where (i.code = 'dashboard')
     or (i.code in ('items', 'customers') and a.action in ('view', 'print', 'export', 'voice'))
     or (i.code = 'customers' and a.action in ('create', 'edit'))
     or (i.code in ('sales_invoice', 'sales_return', 'customer_receipt') and a.action <> 'delete')
     or (i.code in ('rpt_current_stock', 'rpt_low_stock') or i.code = any (v_sales_reports));

  -- Accountant: payments, receipts, ledgers and all reports; read-only elsewhere.
  insert into public.roles (shop_id, name, description, is_predefined)
  values (p_shop, 'Accountant', 'Payments, receipts, ledgers and financial reports', true)
  returning id into v_role;
  insert into public.role_permissions (role_id, shop_id, interface_code, action)
  select v_role, p_shop, i.code, a.action
  from public.interfaces i cross join lateral unnest(i.actions) a(action)
  where (i.code = 'dashboard')
     or (i.grp in ('Masters', 'Transactions') and a.action in ('view', 'print', 'export', 'voice'))
     or (i.code in ('suppliers', 'customers') and a.action in ('create', 'edit'))
     or (i.code in ('supplier_payment', 'customer_receipt') and a.action <> 'delete')
     or (i.grp = 'Reports');

  -- Viewer: read, print and export everything outside administration.
  insert into public.roles (shop_id, name, description, is_predefined)
  values (p_shop, 'Viewer', 'Read-only access', true)
  returning id into v_role;
  insert into public.role_permissions (role_id, shop_id, interface_code, action)
  select v_role, p_shop, i.code, a.action
  from public.interfaces i cross join lateral unnest(i.actions) a(action)
  where i.grp <> 'Administration' and a.action in ('view', 'print', 'export');
end;
$$;

create or replace function public.trg_seed_default_roles()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.seed_default_roles(new.id);
  return new;
end;
$$;

create trigger trg_shop_roles after insert on public.shops
  for each row execute function public.trg_seed_default_roles();

------------------------------------------------------------------------------
-- Permission audit trail (who changed what, when).
------------------------------------------------------------------------------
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

create trigger trg_audit after insert or update or delete on public.roles
  for each row execute function public.trg_permission_audit();
create trigger trg_audit after insert or update or delete on public.role_permissions
  for each row execute function public.trg_permission_audit();
create trigger trg_audit after insert or update or delete on public.user_permission_overrides
  for each row execute function public.trg_permission_audit();
create trigger trg_audit after insert or update or delete on public.profiles
  for each row execute function public.trg_permission_audit();

------------------------------------------------------------------------------
-- Document numbers: GRN-SAD-2026-00001. Row lock on doc_sequences means two
-- concurrent posts can never receive the same number.
------------------------------------------------------------------------------
create or replace function public.next_doc_no(p_shop uuid, p_doc_type text, p_date date default current_date)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_year int := extract(year from p_date)::int;
  v_no int;
  v_shop_prefix text;
  v_type_prefix text;
begin
  if not public.can_access_shop(p_shop) then
    raise exception 'Access denied to this shop' using errcode = '42501';
  end if;

  select s.doc_prefix, coalesce(st.doc_type_prefixes ->> p_doc_type, p_doc_type)
    into v_shop_prefix, v_type_prefix
  from public.shops s join public.settings st on st.shop_id = s.id
  where s.id = p_shop;

  insert into public.doc_sequences (shop_id, doc_type, year, last_no)
  values (p_shop, p_doc_type, v_year, 1)
  on conflict (shop_id, doc_type, year)
    do update set last_no = public.doc_sequences.last_no + 1
  returning last_no into v_no;

  return format('%s-%s-%s-%s', v_type_prefix, v_shop_prefix, v_year, lpad(v_no::text, 5, '0'));
end;
$$;
