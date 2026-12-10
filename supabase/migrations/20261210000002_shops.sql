-- Shops are the tenants: each shop is its own business with fully isolated data.

create table public.shops (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{2,10}$'),
  name text not null,
  address text,
  phone text,
  ntn text,
  strn text,
  logo_path text,
  doc_prefix text not null check (doc_prefix ~ '^[A-Z0-9]{2,10}$'),
  status public.shop_status not null default 'active'
);
select public.add_audit_columns('public.shops');

-- One settings row per shop.
create table public.settings (
  shop_id uuid primary key references public.shops(id) on delete cascade,
  currency text not null default 'PKR',
  default_tax_pct numeric(5,2) not null default 0 check (default_tax_pct between 0 and 100),
  allow_negative_stock boolean not null default false,
  low_stock_email_enabled boolean not null default false,
  low_stock_email_to text,
  session_timeout_minutes int not null default 30 check (session_timeout_minutes between 5 and 480),
  fy_start_month int not null default 7 check (fy_start_month between 1 and 12),
  -- Per document-type prefixes, e.g. {"GRN":"GRN","SI":"SI"}.
  doc_type_prefixes jsonb not null default
    '{"GRN":"GRN","PR":"PR","SI":"SI","SR":"SR","ST":"ST","SA":"SA","SP":"SP","CR":"CR"}'::jsonb,
  voice_enabled boolean not null default true,
  voice_speak_replies boolean not null default true,
  voice_default_lang text not null default 'en-US' check (voice_default_lang in ('en-US', 'ur-PK')),
  openrouter_model text,
  openrouter_fallback_model text not null default 'openrouter/free'
);
select public.add_audit_columns('public.settings');

-- Per-shop document number sequences, locked per row so numbers never duplicate.
create table public.doc_sequences (
  shop_id uuid not null references public.shops(id) on delete cascade,
  doc_type text not null,
  year int not null,
  last_no int not null default 0,
  primary key (shop_id, doc_type, year)
);

create or replace function public.create_shop_settings()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.settings (shop_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;

create trigger trg_shop_settings after insert on public.shops
  for each row execute function public.create_shop_settings();
