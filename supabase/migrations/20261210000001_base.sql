-- ShopStock ERP: base extensions, enums and shared helpers.

create extension if not exists pg_trgm with schema extensions;
create extension if not exists citext with schema extensions;

create type public.user_level as enum ('super_admin', 'shop_admin', 'user');
create type public.shop_status as enum ('active', 'suspended');
create type public.perm_action as enum ('view', 'create', 'edit', 'delete', 'post', 'print', 'export', 'voice');

-- Maintains updated_at / updated_by and fills created_by on insert.
create or replace function public.set_audit_columns()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := coalesce(new.created_at, now());
    new.created_by := coalesce(new.created_by, auth.uid());
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

-- Adds the four audit columns and the trigger to a table.
create or replace function public.add_audit_columns(p_table regclass)
returns void
language plpgsql
as $$
begin
  execute format('alter table %s
      add column if not exists created_by uuid references auth.users(id) on delete set null,
      add column if not exists created_at timestamptz not null default now(),
      add column if not exists updated_by uuid references auth.users(id) on delete set null,
      add column if not exists updated_at timestamptz not null default now()', p_table);
  execute format('create trigger trg_audit_columns before insert or update on %s
      for each row execute function public.set_audit_columns()', p_table);
end;
$$;
