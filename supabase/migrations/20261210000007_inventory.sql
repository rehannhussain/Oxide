-- Phase 3: purchase & stock.
-- Documents (GRN, Purchase Return) are edited as drafts under RLS, then posted
-- by SECURITY DEFINER functions that check rights explicitly and write the
-- stock ledger, stock balances, average cost and the supplier ledger in one
-- transaction. Posted and cancelled documents are read-only.

create type public.doc_status as enum ('draft', 'posted', 'cancelled');

-- Cost policy (per shop).
alter table public.settings
  add column cost_includes_tax boolean not null default false,  -- input tax is normally reclaimable
  add column freight_in_cost boolean not null default true;     -- GRN freight spread over lines by value

-- ---------------------------------------------------------------- posting flag
-- Inside a posting function we set shopstock.posting = on for the transaction.
-- Guards only honour it when running as the function owner, never as a client role.
create or replace function public.posting_on()
returns boolean language sql stable as $$
  select coalesce(current_setting('shopstock.posting', true), '') = 'on'
     and current_user not in ('authenticated', 'anon')
$$;

-- ---------------------------------------------------------------- GRN
create table public.grn_header (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop_id() references public.shops(id) on delete cascade,
  doc_no text,
  doc_date date not null default current_date,
  supplier_id uuid not null,
  godown_id uuid not null,
  supplier_invoice_no text,
  supplier_invoice_date date,
  remarks text,
  status public.doc_status not null default 'draft',
  gross_amount numeric(18,2) not null default 0,
  discount_amount numeric(18,2) not null default 0,
  tax_amount numeric(18,2) not null default 0,
  freight_amount numeric(18,2) not null default 0 check (freight_amount >= 0),
  net_amount numeric(18,2) not null default 0,
  posted_at timestamptz,
  posted_by uuid references auth.users(id) on delete set null,
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users(id) on delete set null,
  created_by_voice boolean not null default false,
  voice_transcript text,
  unique (id, shop_id),
  foreign key (supplier_id, shop_id) references public.suppliers(id, shop_id) on delete restrict,
  foreign key (godown_id, shop_id) references public.godowns(id, shop_id) on delete restrict
);
create unique index grn_header_doc_no on public.grn_header (shop_id, doc_no);
create index grn_header_list on public.grn_header (shop_id, doc_date desc);
create index grn_header_supplier on public.grn_header (shop_id, supplier_id);
select public.add_audit_columns('public.grn_header');

create table public.grn_lines (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  grn_id uuid not null,
  line_no int not null,
  item_id uuid not null,
  godown_id uuid not null,
  sub_location_id uuid,
  qty numeric(18,3) not null check (qty > 0),
  uom_id uuid,
  unit_price numeric(18,4) not null default 0 check (unit_price >= 0),
  discount_pct numeric(5,2) not null default 0 check (discount_pct between 0 and 100),
  tax_pct numeric(5,2) not null default 0 check (tax_pct between 0 and 100),
  gross_amount numeric(18,2) not null default 0,
  discount_amount numeric(18,2) not null default 0,
  tax_amount numeric(18,2) not null default 0,
  amount numeric(18,2) not null default 0,
  unit_cost numeric(18,4),            -- landed cost per unit, set at posting
  unique (id, shop_id),
  foreign key (grn_id, shop_id) references public.grn_header(id, shop_id) on delete cascade,
  foreign key (item_id, shop_id) references public.items(id, shop_id) on delete restrict,
  foreign key (uom_id, shop_id) references public.uoms(id, shop_id) on delete restrict,
  foreign key (sub_location_id, godown_id) references public.sub_locations(id, godown_id) on delete restrict
);
create index grn_lines_grn on public.grn_lines (grn_id, line_no);
create index grn_lines_item on public.grn_lines (shop_id, item_id);
select public.add_audit_columns('public.grn_lines');

-- ---------------------------------------------------------------- Purchase Return
create table public.purchase_return_header (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop_id() references public.shops(id) on delete cascade,
  doc_no text,
  doc_date date not null default current_date,
  grn_id uuid not null,
  supplier_id uuid,
  godown_id uuid,
  reason text not null check (length(trim(reason)) > 0),
  remarks text,
  status public.doc_status not null default 'draft',
  gross_amount numeric(18,2) not null default 0,
  discount_amount numeric(18,2) not null default 0,
  tax_amount numeric(18,2) not null default 0,
  net_amount numeric(18,2) not null default 0,
  posted_at timestamptz,
  posted_by uuid references auth.users(id) on delete set null,
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users(id) on delete set null,
  created_by_voice boolean not null default false,
  voice_transcript text,
  unique (id, shop_id),
  foreign key (grn_id, shop_id) references public.grn_header(id, shop_id) on delete restrict,
  foreign key (supplier_id, shop_id) references public.suppliers(id, shop_id) on delete restrict,
  foreign key (godown_id, shop_id) references public.godowns(id, shop_id) on delete restrict
);
create unique index purchase_return_doc_no on public.purchase_return_header (shop_id, doc_no);
create index purchase_return_list on public.purchase_return_header (shop_id, doc_date desc);
create index purchase_return_grn on public.purchase_return_header (grn_id);
select public.add_audit_columns('public.purchase_return_header');

create table public.purchase_return_lines (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  return_id uuid not null,
  line_no int not null,
  grn_line_id uuid not null,
  item_id uuid,
  godown_id uuid,
  sub_location_id uuid,
  qty numeric(18,3) not null check (qty > 0),
  uom_id uuid,
  unit_price numeric(18,4) not null default 0,
  discount_pct numeric(5,2) not null default 0,
  tax_pct numeric(5,2) not null default 0,
  gross_amount numeric(18,2) not null default 0,
  discount_amount numeric(18,2) not null default 0,
  tax_amount numeric(18,2) not null default 0,
  amount numeric(18,2) not null default 0,
  unit_cost numeric(18,4),
  unique (id, shop_id),
  foreign key (return_id, shop_id) references public.purchase_return_header(id, shop_id) on delete cascade,
  foreign key (grn_line_id, shop_id) references public.grn_lines(id, shop_id) on delete restrict,
  foreign key (item_id, shop_id) references public.items(id, shop_id) on delete restrict
);
create index purchase_return_lines_doc on public.purchase_return_lines (return_id, line_no);
create index purchase_return_lines_grn_line on public.purchase_return_lines (grn_line_id);
select public.add_audit_columns('public.purchase_return_lines');

-- ---------------------------------------------------------------- stock & ledgers
create table public.item_costs (
  item_id uuid primary key,
  shop_id uuid not null,
  qty numeric(18,3) not null default 0,
  avg_cost numeric(18,4) not null default 0,
  foreign key (item_id, shop_id) references public.items(id, shop_id) on delete cascade
);
create index on public.item_costs (shop_id);

create table public.stock_balance (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  item_id uuid not null,
  godown_id uuid not null,
  sub_location_id uuid,
  loc_key uuid generated always as (coalesce(sub_location_id, '00000000-0000-0000-0000-000000000000'::uuid)) stored,
  qty numeric(18,3) not null default 0,
  updated_at timestamptz not null default now(),
  unique (item_id, godown_id, loc_key),
  foreign key (item_id, shop_id) references public.items(id, shop_id) on delete restrict,
  foreign key (godown_id, shop_id) references public.godowns(id, shop_id) on delete restrict,
  foreign key (sub_location_id, godown_id) references public.sub_locations(id, godown_id) on delete restrict
);
create index stock_balance_shop on public.stock_balance (shop_id, godown_id);

create table public.stock_ledger (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  shop_id uuid not null references public.shops(id) on delete cascade,
  doc_type text not null,
  doc_id uuid not null,
  doc_no text not null,
  doc_date date not null,
  line_id uuid,
  item_id uuid not null,
  godown_id uuid not null,
  sub_location_id uuid,
  qty_in numeric(18,3) not null default 0 check (qty_in >= 0),
  qty_out numeric(18,3) not null default 0 check (qty_out >= 0),
  rate numeric(18,4) not null default 0,       -- cost per unit of this movement
  value numeric(18,2) not null default 0,      -- (qty_in - qty_out) * rate
  balance_qty numeric(18,3) not null,          -- item qty in this godown after the movement
  avg_cost_after numeric(18,4) not null,       -- shop-wide average cost after the movement
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  foreign key (item_id, shop_id) references public.items(id, shop_id) on delete restrict,
  foreign key (godown_id, shop_id) references public.godowns(id, shop_id) on delete restrict
);
create index stock_ledger_item on public.stock_ledger (shop_id, item_id, doc_date, seq);
create index stock_ledger_doc on public.stock_ledger (doc_id);

-- Party ledger: Dr positive. Supplier opening balances live on the master.
create table public.party_ledger (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  shop_id uuid not null references public.shops(id) on delete cascade,
  party_type text not null check (party_type in ('supplier', 'customer')),
  party_id uuid not null,
  doc_type text not null,
  doc_id uuid not null,
  doc_no text not null,
  doc_date date not null,
  debit numeric(18,2) not null default 0 check (debit >= 0),
  credit numeric(18,2) not null default 0 check (credit >= 0),
  narration text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);
create index party_ledger_party on public.party_ledger (shop_id, party_type, party_id, doc_date, seq);
create index party_ledger_doc on public.party_ledger (doc_id);

-- ---------------------------------------------------------------- line maths
create or replace function public._line_amounts(p_qty numeric, p_price numeric, p_disc_pct numeric, p_tax_pct numeric,
  out gross numeric, out disc numeric, out tax numeric, out amount numeric)
language plpgsql immutable as $$
begin
  gross := round(coalesce(p_qty, 0) * coalesce(p_price, 0), 2);
  disc := round(gross * coalesce(p_disc_pct, 0) / 100, 2);
  tax := round((gross - disc) * coalesce(p_tax_pct, 0) / 100, 2);
  amount := gross - disc + tax;
end $$;

-- ---------------------------------------------------------------- GRN guards
create or replace function public.trg_grn_header()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if not public.posting_on() then
      new.status := 'draft';
      new.posted_at := null; new.posted_by := null;
      new.cancelled_at := null; new.cancelled_by := null;
    end if;
    if not exists (select 1 from public.suppliers where id = new.supplier_id and is_active) then
      raise exception 'Supplier is inactive or not found' using errcode = '22023';
    end if;
    if not exists (select 1 from public.godowns where id = new.godown_id and is_active) then
      raise exception 'Godown is inactive or not found' using errcode = '22023';
    end if;
    new.doc_no := public.next_doc_no(new.shop_id, 'GRN', new.doc_date);
    new.gross_amount := 0; new.discount_amount := 0; new.tax_amount := 0;
    new.net_amount := new.freight_amount;
    return new;
  end if;

  if tg_op = 'DELETE' then
    raise exception 'Documents cannot be deleted; cancel the draft instead' using errcode = '42501';
  end if;

  -- UPDATE
  if not public.posting_on() then
    if old.status <> 'draft' then
      raise exception 'GRN % is % and cannot be changed', old.doc_no, old.status using errcode = '55000';
    end if;
    if new.status is distinct from old.status or new.posted_at is distinct from old.posted_at
       or new.posted_by is distinct from old.posted_by or new.cancelled_at is distinct from old.cancelled_at then
      raise exception 'Use Post or Cancel to change the status' using errcode = '42501';
    end if;
    if new.supplier_id is distinct from old.supplier_id
       and not exists (select 1 from public.suppliers where id = new.supplier_id and is_active) then
      raise exception 'Supplier is inactive or not found' using errcode = '22023';
    end if;
    if new.godown_id is distinct from old.godown_id
       and not exists (select 1 from public.godowns where id = new.godown_id and is_active) then
      raise exception 'Godown is inactive or not found' using errcode = '22023';
    end if;
  end if;
  if new.shop_id is distinct from old.shop_id then
    raise exception 'A document cannot move between shops' using errcode = '42501';
  end if;
  new.doc_no := old.doc_no;

  select coalesce(sum(gross_amount), 0), coalesce(sum(discount_amount), 0), coalesce(sum(tax_amount), 0)
    into new.gross_amount, new.discount_amount, new.tax_amount
  from public.grn_lines where grn_id = new.id;
  new.net_amount := new.gross_amount - new.discount_amount + new.tax_amount + new.freight_amount;
  return new;
end $$;
create trigger trg_grn_header before insert or update or delete on public.grn_header
  for each row execute function public.trg_grn_header();

-- When a draft's godown changes, move its lines and drop racks of the old godown.
create or replace function public.trg_grn_header_godown()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.grn_lines set godown_id = new.godown_id, sub_location_id = null
   where grn_id = new.id and godown_id <> new.godown_id;
  return null;
end $$;
create trigger trg_grn_header_godown after update of godown_id on public.grn_header
  for each row when (old.godown_id is distinct from new.godown_id)
  execute function public.trg_grn_header_godown();

create or replace function public.trg_grn_line()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  h public.grn_header;
  a record;
begin
  select * into h from public.grn_header where id = coalesce(new.grn_id, old.grn_id);
  if not public.posting_on() and h.status <> 'draft' then
    raise exception 'GRN % is % and cannot be changed', h.doc_no, h.status using errcode = '55000';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if tg_op = 'UPDATE' and new.grn_id <> old.grn_id then
    raise exception 'A line cannot move to another document' using errcode = '42501';
  end if;

  new.shop_id := h.shop_id;
  new.godown_id := h.godown_id;
  if new.line_no is null then
    select coalesce(max(line_no), 0) + 1 into new.line_no from public.grn_lines where grn_id = h.id;
  end if;
  if not public.posting_on() then
    if not exists (select 1 from public.items where id = new.item_id and shop_id = h.shop_id and is_active) then
      raise exception 'Item is inactive or not found (line %)', new.line_no using errcode = '22023';
    end if;
    if new.sub_location_id is not null
       and not exists (select 1 from public.sub_locations where id = new.sub_location_id and godown_id = h.godown_id) then
      raise exception 'Rack/shelf does not belong to the GRN godown (line %)', new.line_no using errcode = '22023';
    end if;
    new.unit_cost := null;
  end if;
  if new.uom_id is null then
    select uom_id into new.uom_id from public.items where id = new.item_id;
  end if;

  a := public._line_amounts(new.qty, new.unit_price, new.discount_pct, new.tax_pct);
  new.gross_amount := a.gross; new.discount_amount := a.disc; new.tax_amount := a.tax; new.amount := a.amount;
  return new;
end $$;
create trigger trg_grn_line before insert or update or delete on public.grn_lines
  for each row execute function public.trg_grn_line();

-- Keep header totals in step with the lines (the header trigger does the sums).
create or replace function public.trg_grn_line_totals()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.grn_header set updated_at = now()
   where id = coalesce(new.grn_id, old.grn_id) and status = 'draft';
  return null;
end $$;
create trigger trg_grn_line_totals after insert or update or delete on public.grn_lines
  for each row execute function public.trg_grn_line_totals();

-- ---------------------------------------------------------------- Purchase Return guards
create or replace function public.trg_pr_header()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  g public.grn_header;
begin
  if tg_op = 'DELETE' then
    raise exception 'Documents cannot be deleted; cancel the draft instead' using errcode = '42501';
  end if;

  if tg_op = 'UPDATE' then
    if not public.posting_on() then
      if old.status <> 'draft' then
        raise exception 'Purchase return % is % and cannot be changed', old.doc_no, old.status using errcode = '55000';
      end if;
      if new.status is distinct from old.status or new.posted_at is distinct from old.posted_at
         or new.posted_by is distinct from old.posted_by or new.cancelled_at is distinct from old.cancelled_at then
        raise exception 'Use Post or Cancel to change the status' using errcode = '42501';
      end if;
    end if;
    if new.shop_id is distinct from old.shop_id then
      raise exception 'A document cannot move between shops' using errcode = '42501';
    end if;
    if new.grn_id is distinct from old.grn_id
       and exists (select 1 from public.purchase_return_lines where return_id = new.id) then
      raise exception 'Remove the lines before choosing another GRN' using errcode = '22023';
    end if;
    new.doc_no := old.doc_no;
  end if;

  select * into g from public.grn_header where id = new.grn_id and shop_id = new.shop_id;
  if g.id is null or g.status <> 'posted' then
    raise exception 'Returns can only be made against a posted GRN' using errcode = '22023';
  end if;
  new.supplier_id := g.supplier_id;
  new.godown_id := g.godown_id;

  if tg_op = 'INSERT' then
    if not public.posting_on() then
      new.status := 'draft';
      new.posted_at := null; new.posted_by := null;
      new.cancelled_at := null; new.cancelled_by := null;
    end if;
    new.doc_no := public.next_doc_no(new.shop_id, 'PR', new.doc_date);
    new.gross_amount := 0; new.discount_amount := 0; new.tax_amount := 0; new.net_amount := 0;
    return new;
  end if;

  select coalesce(sum(gross_amount), 0), coalesce(sum(discount_amount), 0), coalesce(sum(tax_amount), 0)
    into new.gross_amount, new.discount_amount, new.tax_amount
  from public.purchase_return_lines where return_id = new.id;
  new.net_amount := new.gross_amount - new.discount_amount + new.tax_amount;
  return new;
end $$;
create trigger trg_pr_header before insert or update or delete on public.purchase_return_header
  for each row execute function public.trg_pr_header();

-- Quantity of a GRN line already returned by posted returns.
create or replace function public.grn_line_returned(p_grn_line uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(l.qty), 0)
  from public.purchase_return_lines l
  join public.purchase_return_header h on h.id = l.return_id
  where l.grn_line_id = p_grn_line and h.status = 'posted'
$$;

create or replace function public.trg_pr_line()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  h public.purchase_return_header;
  gl public.grn_lines;
  a record;
  v_left numeric;
begin
  select * into h from public.purchase_return_header where id = coalesce(new.return_id, old.return_id);
  if not public.posting_on() and h.status <> 'draft' then
    raise exception 'Purchase return % is % and cannot be changed', h.doc_no, h.status using errcode = '55000';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if tg_op = 'UPDATE' and new.return_id <> old.return_id then
    raise exception 'A line cannot move to another document' using errcode = '42501';
  end if;

  select * into gl from public.grn_lines where id = new.grn_line_id;
  if gl.id is null or gl.grn_id <> h.grn_id then
    raise exception 'The line is not part of the selected GRN' using errcode = '22023';
  end if;
  if not public.posting_on() then
    v_left := gl.qty - public.grn_line_returned(gl.id);
    if new.qty > v_left then
      raise exception 'Return quantity % is more than the % still returnable (line %)', new.qty, v_left, coalesce(new.line_no, 0)
        using errcode = '22023';
    end if;
  end if;

  new.shop_id := h.shop_id;
  if new.line_no is null then
    select coalesce(max(line_no), 0) + 1 into new.line_no from public.purchase_return_lines where return_id = h.id;
  end if;
  new.item_id := gl.item_id;
  new.godown_id := gl.godown_id;
  new.sub_location_id := gl.sub_location_id;
  new.uom_id := gl.uom_id;
  new.unit_price := gl.unit_price;
  new.discount_pct := gl.discount_pct;
  new.tax_pct := gl.tax_pct;
  new.unit_cost := gl.unit_cost;
  a := public._line_amounts(new.qty, new.unit_price, new.discount_pct, new.tax_pct);
  new.gross_amount := a.gross; new.discount_amount := a.disc; new.tax_amount := a.tax; new.amount := a.amount;
  return new;
end $$;
create trigger trg_pr_line before insert or update or delete on public.purchase_return_lines
  for each row execute function public.trg_pr_line();

create or replace function public.trg_pr_line_totals()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.purchase_return_header set updated_at = now()
   where id = coalesce(new.return_id, old.return_id) and status = 'draft';
  return null;
end $$;
create trigger trg_pr_line_totals after insert or update or delete on public.purchase_return_lines
  for each row execute function public.trg_pr_line_totals();

-- ---------------------------------------------------------------- stock movement helpers
-- Internal only (revoked below). Callers are posting functions that already checked rights.
create or replace function public._stock_balance_add(p_shop uuid, p_item uuid, p_godown uuid, p_subloc uuid, p_delta numeric,
  p_allow_negative boolean)
returns numeric language plpgsql security definer set search_path = public as $$
declare
  v_qty numeric;
  v_godown_qty numeric;
begin
  insert into public.stock_balance (shop_id, item_id, godown_id, sub_location_id, qty)
  values (p_shop, p_item, p_godown, p_subloc, 0)
  on conflict (item_id, godown_id, loc_key) do nothing;

  select qty into v_qty from public.stock_balance
   where item_id = p_item and godown_id = p_godown
     and loc_key = coalesce(p_subloc, '00000000-0000-0000-0000-000000000000'::uuid)
   for update;

  if p_delta < 0 and not p_allow_negative and v_qty + p_delta < 0 then
    raise exception 'Not enough stock of % in % (available %, needed %)',
      (select code || ' ' || name from public.items where id = p_item),
      (select g.code || coalesce(' / ' || s.code, '') from public.godowns g
         left join public.sub_locations s on s.id = p_subloc where g.id = p_godown),
      v_qty, -p_delta
      using errcode = 'P0001', hint = 'stock';
  end if;

  update public.stock_balance set qty = qty + p_delta, updated_at = now()
   where item_id = p_item and godown_id = p_godown
     and loc_key = coalesce(p_subloc, '00000000-0000-0000-0000-000000000000'::uuid);

  select sum(qty) into v_godown_qty from public.stock_balance where item_id = p_item and godown_id = p_godown;
  return v_godown_qty;
end $$;

-- Moves stock and keeps the moving average cost.
--   p_qty > 0: receipt at p_rate.
--   p_qty < 0: issue at p_rate (null = current average). Issuing at a specific
--              cost (e.g. a purchase return at the GRN cost) re-computes the average.
create or replace function public._stock_move(p_shop uuid, p_item uuid, p_godown uuid, p_subloc uuid, p_qty numeric,
  p_rate numeric, p_doc_type text, p_doc_id uuid, p_doc_no text, p_doc_date date, p_line uuid, p_allow_negative boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  c public.item_costs;
  v_new_qty numeric;
  v_new_avg numeric;
  v_rate numeric;
  v_godown_qty numeric;
begin
  insert into public.item_costs (item_id, shop_id) values (p_item, p_shop) on conflict do nothing;
  select * into c from public.item_costs where item_id = p_item for update;

  v_rate := coalesce(p_rate, c.avg_cost);
  v_new_qty := c.qty + p_qty;
  if p_qty > 0 then
    v_new_avg := case when c.qty <= 0 then v_rate
                      else round((c.qty * c.avg_cost + p_qty * v_rate) / v_new_qty, 4) end;
  else
    v_new_avg := case when v_new_qty > 0 then greatest(0, round((c.qty * c.avg_cost + p_qty * v_rate) / v_new_qty, 4))
                      else c.avg_cost end;
  end if;
  update public.item_costs set qty = v_new_qty, avg_cost = v_new_avg where item_id = p_item;

  v_godown_qty := public._stock_balance_add(p_shop, p_item, p_godown, p_subloc, p_qty, p_allow_negative);

  insert into public.stock_ledger (shop_id, doc_type, doc_id, doc_no, doc_date, line_id, item_id, godown_id, sub_location_id,
    qty_in, qty_out, rate, value, balance_qty, avg_cost_after, created_by)
  values (p_shop, p_doc_type, p_doc_id, p_doc_no, p_doc_date, p_line, p_item, p_godown, p_subloc,
    greatest(p_qty, 0), greatest(-p_qty, 0), v_rate, round(p_qty * v_rate, 2), v_godown_qty, v_new_avg, auth.uid());
end $$;

-- ---------------------------------------------------------------- save drafts (one transaction, RLS applies)
-- p_doc: {id?, doc_date, supplier_id, godown_id, supplier_invoice_no, supplier_invoice_date, remarks,
--         freight_amount, created_by_voice, voice_transcript}
-- p_lines: [{item_id, sub_location_id, qty, uom_id, unit_price, discount_pct, tax_pct}]
create or replace function public.save_grn(p_doc jsonb, p_lines jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_id uuid := nullif(p_doc ->> 'id', '')::uuid;
begin
  if v_id is null then
    insert into public.grn_header (doc_date, supplier_id, godown_id, supplier_invoice_no, supplier_invoice_date, remarks,
      freight_amount, created_by_voice, voice_transcript)
    values (coalesce((p_doc ->> 'doc_date')::date, current_date), (p_doc ->> 'supplier_id')::uuid, (p_doc ->> 'godown_id')::uuid,
      nullif(trim(p_doc ->> 'supplier_invoice_no'), ''), nullif(p_doc ->> 'supplier_invoice_date', '')::date,
      nullif(trim(p_doc ->> 'remarks'), ''), coalesce((p_doc ->> 'freight_amount')::numeric, 0),
      coalesce((p_doc ->> 'created_by_voice')::boolean, false), p_doc ->> 'voice_transcript')
    returning id into v_id;
  else
    update public.grn_header set
      doc_date = coalesce((p_doc ->> 'doc_date')::date, doc_date),
      supplier_id = (p_doc ->> 'supplier_id')::uuid,
      godown_id = (p_doc ->> 'godown_id')::uuid,
      supplier_invoice_no = nullif(trim(p_doc ->> 'supplier_invoice_no'), ''),
      supplier_invoice_date = nullif(p_doc ->> 'supplier_invoice_date', '')::date,
      remarks = nullif(trim(p_doc ->> 'remarks'), ''),
      freight_amount = coalesce((p_doc ->> 'freight_amount')::numeric, 0)
    where id = v_id and status = 'draft';
    if not found then
      raise exception 'Draft not found, or you cannot edit it' using errcode = '42501';
    end if;
    delete from public.grn_lines where grn_id = v_id;
  end if;

  insert into public.grn_lines (grn_id, line_no, item_id, sub_location_id, qty, uom_id, unit_price, discount_pct, tax_pct)
  select v_id, l.ord, (l.v ->> 'item_id')::uuid, nullif(l.v ->> 'sub_location_id', '')::uuid, (l.v ->> 'qty')::numeric,
         nullif(l.v ->> 'uom_id', '')::uuid, coalesce((l.v ->> 'unit_price')::numeric, 0),
         coalesce((l.v ->> 'discount_pct')::numeric, 0), coalesce((l.v ->> 'tax_pct')::numeric, 0)
  from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as l(v, ord);
  return v_id;
end $$;

-- p_doc: {id?, doc_date, grn_id, reason, remarks, created_by_voice, voice_transcript}
-- p_lines: [{grn_line_id, qty}]
create or replace function public.save_purchase_return(p_doc jsonb, p_lines jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_id uuid := nullif(p_doc ->> 'id', '')::uuid;
begin
  if v_id is null then
    insert into public.purchase_return_header (doc_date, grn_id, reason, remarks, created_by_voice, voice_transcript)
    values (coalesce((p_doc ->> 'doc_date')::date, current_date), (p_doc ->> 'grn_id')::uuid, coalesce(p_doc ->> 'reason', ''),
      nullif(trim(p_doc ->> 'remarks'), ''), coalesce((p_doc ->> 'created_by_voice')::boolean, false), p_doc ->> 'voice_transcript')
    returning id into v_id;
  else
    delete from public.purchase_return_lines
     where return_id = v_id and exists (select 1 from public.purchase_return_header where id = v_id and status = 'draft');
    update public.purchase_return_header set
      doc_date = coalesce((p_doc ->> 'doc_date')::date, doc_date),
      grn_id = (p_doc ->> 'grn_id')::uuid,
      reason = coalesce(p_doc ->> 'reason', ''),
      remarks = nullif(trim(p_doc ->> 'remarks'), '')
    where id = v_id and status = 'draft';
    if not found then
      raise exception 'Draft not found, or you cannot edit it' using errcode = '42501';
    end if;
  end if;

  insert into public.purchase_return_lines (return_id, line_no, grn_line_id, qty)
  select v_id, l.ord, (l.v ->> 'grn_line_id')::uuid, (l.v ->> 'qty')::numeric
  from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as l(v, ord)
  where coalesce((l.v ->> 'qty')::numeric, 0) > 0;
  return v_id;
end $$;

-- ---------------------------------------------------------------- posting
create or replace function public.post_grn(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  h public.grn_header;
  s public.settings;
  l record;
  v_base_total numeric;
  v_qty_total numeric;
  v_cost_value numeric;
  v_unit_cost numeric;
begin
  select * into h from public.grn_header where id = p_id for update;
  if h.id is null or not public.can_access_shop(h.shop_id) then
    raise exception 'GRN not found' using errcode = 'P0002';
  end if;
  if not public.has_perm('grn', 'post') then
    raise exception 'You do not have the Post right for GRN' using errcode = '42501';
  end if;
  if not public.can_use_godown(h.godown_id) then
    raise exception 'You do not have access to this godown' using errcode = '42501';
  end if;
  if h.status <> 'draft' then
    raise exception 'GRN % is already %', h.doc_no, h.status using errcode = '55000';
  end if;
  if not exists (select 1 from public.grn_lines where grn_id = p_id) then
    raise exception 'Add at least one line before posting' using errcode = '22023';
  end if;
  if not exists (select 1 from public.suppliers where id = h.supplier_id and is_active) then
    raise exception 'Supplier is inactive' using errcode = '22023';
  end if;
  if exists (select 1 from public.grn_lines gl join public.items i on i.id = gl.item_id where gl.grn_id = p_id and not i.is_active) then
    raise exception 'One or more items are inactive' using errcode = '22023';
  end if;

  select * into s from public.settings where shop_id = h.shop_id;
  perform set_config('shopstock.posting', 'on', true);

  select sum(gross_amount - discount_amount), sum(qty) into v_base_total, v_qty_total
  from public.grn_lines where grn_id = p_id;

  -- Lock item cost rows in a fixed order to avoid deadlocks between postings.
  for l in select * from public.grn_lines where grn_id = p_id order by item_id, line_no loop
    v_cost_value := l.gross_amount - l.discount_amount
      + case when s.cost_includes_tax then l.tax_amount else 0 end
      + case when not s.freight_in_cost or h.freight_amount = 0 then 0
             when v_base_total > 0 then h.freight_amount * (l.gross_amount - l.discount_amount) / v_base_total
             else h.freight_amount * l.qty / v_qty_total end;
    v_unit_cost := round(v_cost_value / l.qty, 4);
    update public.grn_lines set unit_cost = v_unit_cost where id = l.id;
    perform public._stock_move(h.shop_id, l.item_id, h.godown_id, l.sub_location_id, l.qty, v_unit_cost,
      'GRN', h.id, h.doc_no, h.doc_date, l.id, true);
  end loop;

  update public.grn_header set status = 'posted', posted_at = now(), posted_by = auth.uid() where id = p_id
  returning * into h;

  if h.net_amount <> 0 then
    insert into public.party_ledger (shop_id, party_type, party_id, doc_type, doc_id, doc_no, doc_date, credit, narration, created_by)
    values (h.shop_id, 'supplier', h.supplier_id, 'GRN', h.id, h.doc_no, h.doc_date, h.net_amount,
      concat_ws(' ', 'Goods received', 'inv ' || h.supplier_invoice_no), auth.uid());
  end if;

  perform set_config('shopstock.posting', 'off', true);
  return h.doc_no;
end $$;

create or replace function public.post_purchase_return(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  h public.purchase_return_header;
  s public.settings;
  l record;
  v_left numeric;
begin
  select * into h from public.purchase_return_header where id = p_id for update;
  if h.id is null or not public.can_access_shop(h.shop_id) then
    raise exception 'Purchase return not found' using errcode = 'P0002';
  end if;
  if not public.has_perm('purchase_return', 'post') then
    raise exception 'You do not have the Post right for Purchase Return' using errcode = '42501';
  end if;
  if not public.can_use_godown(h.godown_id) then
    raise exception 'You do not have access to this godown' using errcode = '42501';
  end if;
  if h.status <> 'draft' then
    raise exception 'Purchase return % is already %', h.doc_no, h.status using errcode = '55000';
  end if;
  if not exists (select 1 from public.purchase_return_lines where return_id = p_id) then
    raise exception 'Add at least one line before posting' using errcode = '22023';
  end if;

  -- Serialise returns against the same GRN so the returnable check is exact.
  perform 1 from public.grn_header where id = h.grn_id and status = 'posted' for update;
  if not found then
    raise exception 'The GRN is not posted' using errcode = '22023';
  end if;

  select * into s from public.settings where shop_id = h.shop_id;
  perform set_config('shopstock.posting', 'on', true);

  for l in
    select r.*, g.qty as grn_qty, g.unit_cost as grn_cost
    from public.purchase_return_lines r join public.grn_lines g on g.id = r.grn_line_id
    where r.return_id = p_id order by r.item_id, r.line_no
  loop
    v_left := l.grn_qty - public.grn_line_returned(l.grn_line_id);
    if l.qty > v_left then
      raise exception 'Line %: return quantity % is more than the % still returnable', l.line_no, l.qty, v_left
        using errcode = '22023';
    end if;
    update public.purchase_return_lines set unit_cost = l.grn_cost where id = l.id;
    perform public._stock_move(h.shop_id, l.item_id, l.godown_id, l.sub_location_id, -l.qty, l.grn_cost,
      'PR', h.id, h.doc_no, h.doc_date, l.id, s.allow_negative_stock);
  end loop;

  update public.purchase_return_header set status = 'posted', posted_at = now(), posted_by = auth.uid() where id = p_id
  returning * into h;

  if h.net_amount <> 0 then
    insert into public.party_ledger (shop_id, party_type, party_id, doc_type, doc_id, doc_no, doc_date, debit, narration, created_by)
    values (h.shop_id, 'supplier', h.supplier_id, 'PR', h.id, h.doc_no, h.doc_date, h.net_amount,
      'Goods returned: ' || h.reason, auth.uid());
  end if;

  perform set_config('shopstock.posting', 'off', true);
  return h.doc_no;
end $$;

-- Cancel a draft (needs the Delete right on that document type).
create or replace function public.cancel_document(p_doc_type text, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_shop uuid;
  v_status public.doc_status;
  v_godown uuid;
  v_iface text;
begin
  if p_doc_type = 'GRN' then
    v_iface := 'grn';
    select shop_id, status, godown_id into v_shop, v_status, v_godown from public.grn_header where id = p_id for update;
  elsif p_doc_type = 'PR' then
    v_iface := 'purchase_return';
    select shop_id, status, godown_id into v_shop, v_status, v_godown from public.purchase_return_header where id = p_id for update;
  else
    raise exception 'Unknown document type %', p_doc_type using errcode = '22023';
  end if;
  if v_shop is null or not public.can_access_shop(v_shop) then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  if not public.has_perm(v_iface, 'delete') then
    raise exception 'You do not have the right to cancel this document' using errcode = '42501';
  end if;
  if not public.can_use_godown(v_godown) then
    raise exception 'You do not have access to this godown' using errcode = '42501';
  end if;
  if v_status <> 'draft' then
    raise exception 'Only drafts can be cancelled' using errcode = '55000';
  end if;

  perform set_config('shopstock.posting', 'on', true);
  if p_doc_type = 'GRN' then
    update public.grn_header set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid() where id = p_id;
  else
    update public.purchase_return_header set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid() where id = p_id;
  end if;
  perform set_config('shopstock.posting', 'off', true);
end $$;

-- ---------------------------------------------------------------- read helpers
-- Balance of a party, Dr positive (a supplier we owe shows negative).
create or replace function public.get_party_balance(p_party_type text, p_party_id uuid)
returns numeric language sql stable security invoker set search_path = public as $$
  select coalesce((
      select case when opening_balance_side = 'Dr' then opening_balance else -opening_balance end
      from public.suppliers where p_party_type = 'supplier' and id = p_party_id
      union all
      select case when opening_balance_side = 'Dr' then opening_balance else -opening_balance end
      from public.customers where p_party_type = 'customer' and id = p_party_id), 0)
    + coalesce((select sum(debit - credit) from public.party_ledger
                where party_type = p_party_type and party_id = p_party_id), 0)
$$;

-- What can still be returned from a GRN.
create or replace function public.grn_returnable(p_grn uuid)
returns table (grn_line_id uuid, line_no int, item_id uuid, item_code text, item_name text, uom text,
               sub_location_id uuid, sub_location_code text, qty numeric, returned numeric, returnable numeric,
               unit_price numeric, discount_pct numeric, tax_pct numeric)
language sql stable security invoker set search_path = public as $$
  select gl.id, gl.line_no, gl.item_id, i.code, i.name, u.code, gl.sub_location_id, sl.code, gl.qty,
         public.grn_line_returned(gl.id), gl.qty - public.grn_line_returned(gl.id),
         gl.unit_price, gl.discount_pct, gl.tax_pct
  from public.grn_lines gl
  join public.items i on i.id = gl.item_id
  left join public.uoms u on u.id = gl.uom_id
  left join public.sub_locations sl on sl.id = gl.sub_location_id
  where gl.grn_id = p_grn
  order by gl.line_no
$$;

create or replace view public.v_current_stock with (security_invoker = true) as
select sb.shop_id, sb.item_id, i.code as item_code, i.name as item_name, i.brand,
       i.category_id, c.name as category_name, u.code as uom,
       sb.godown_id, g.code as godown_code, g.name as godown_name,
       sb.sub_location_id, sl.code as sub_location_code, sl.name as sub_location_name,
       sb.qty, coalesce(ic.avg_cost, 0) as avg_cost, round(sb.qty * coalesce(ic.avg_cost, 0), 2) as value,
       t.min_level, t.max_level, t.reorder_qty, i.is_active as item_active
from public.stock_balance sb
join public.items i on i.id = sb.item_id
join public.godowns g on g.id = sb.godown_id
left join public.sub_locations sl on sl.id = sb.sub_location_id
left join public.categories c on c.id = i.category_id
left join public.uoms u on u.id = i.uom_id
left join public.item_costs ic on ic.item_id = sb.item_id
left join public.item_thresholds t on t.item_id = sb.item_id and t.godown_id = sb.godown_id;

-- ---------------------------------------------------------------- integrity check & rebuild
create or replace function public._require_shop_admin(p_shop uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_access_shop(p_shop) or coalesce((public.my_profile()).level::text, '') not in ('super_admin', 'shop_admin') then
    raise exception 'Only a Shop Admin or the Super Admin can do this' using errcode = '42501';
  end if;
end $$;

-- Compares stored balances with the ledgers; returns only mismatches.
create or replace function public.check_balances(p_shop uuid)
returns table (check_name text, ref text, expected numeric, actual numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require_shop_admin(p_shop);
  return query
  with l as (
    select item_id, godown_id, coalesce(sub_location_id, '00000000-0000-0000-0000-000000000000'::uuid) loc_key,
           sum(qty_in - qty_out) q
    from public.stock_ledger where shop_id = p_shop group by 1, 2, 3
  )
  select 'stock_balance', i.code || ' @ ' || g.code, coalesce(l.q, 0), coalesce(b.qty, 0)
  from l full join (select * from public.stock_balance where shop_id = p_shop) b
    on b.item_id = l.item_id and b.godown_id = l.godown_id and b.loc_key = l.loc_key
  join public.items i on i.id = coalesce(l.item_id, b.item_id)
  join public.godowns g on g.id = coalesce(l.godown_id, b.godown_id)
  where coalesce(l.q, 0) <> coalesce(b.qty, 0);

  return query
  select 'item_cost_qty', i.code, coalesce(sum(sl.qty_in - sl.qty_out), 0), coalesce(max(ic.qty), 0)
  from public.items i
  left join public.stock_ledger sl on sl.item_id = i.id
  left join public.item_costs ic on ic.item_id = i.id
  where i.shop_id = p_shop
  group by i.id, i.code
  having coalesce(sum(sl.qty_in - sl.qty_out), 0) <> coalesce(max(ic.qty), 0);

  return query
  select 'item_avg_cost', i.code, last.avg_cost_after, ic.avg_cost
  from public.item_costs ic join public.items i on i.id = ic.item_id
  cross join lateral (select avg_cost_after from public.stock_ledger where item_id = ic.item_id order by seq desc limit 1) last
  where ic.shop_id = p_shop and last.avg_cost_after <> ic.avg_cost;

  return query
  select 'grn_supplier_credit', h.doc_no, h.net_amount,
         coalesce((select sum(credit - debit) from public.party_ledger p where p.doc_id = h.id), 0)
  from public.grn_header h
  where h.shop_id = p_shop and h.status = 'posted'
    and h.net_amount <> coalesce((select sum(credit - debit) from public.party_ledger p where p.doc_id = h.id), 0);

  return query
  select 'grn_stock_in', h.doc_no, (select sum(qty) from public.grn_lines where grn_id = h.id),
         coalesce((select sum(qty_in) from public.stock_ledger s where s.doc_id = h.id), 0)
  from public.grn_header h
  where h.shop_id = p_shop and h.status = 'posted'
    and (select sum(qty) from public.grn_lines where grn_id = h.id)
        <> coalesce((select sum(qty_in) from public.stock_ledger s where s.doc_id = h.id), 0);

  return query
  select 'pr_supplier_debit', h.doc_no, h.net_amount,
         coalesce((select sum(debit - credit) from public.party_ledger p where p.doc_id = h.id), 0)
  from public.purchase_return_header h
  where h.shop_id = p_shop and h.status = 'posted'
    and h.net_amount <> coalesce((select sum(debit - credit) from public.party_ledger p where p.doc_id = h.id), 0);

  return query
  select 'pr_stock_out', h.doc_no, (select sum(qty) from public.purchase_return_lines where return_id = h.id),
         coalesce((select sum(qty_out) from public.stock_ledger s where s.doc_id = h.id), 0)
  from public.purchase_return_header h
  where h.shop_id = p_shop and h.status = 'posted'
    and (select sum(qty) from public.purchase_return_lines where return_id = h.id)
        <> coalesce((select sum(qty_out) from public.stock_ledger s where s.doc_id = h.id), 0);

  return query
  select 'draft_has_ledger', coalesce(h.doc_no, h.id::text), 0::numeric, count(*)::numeric
  from public.stock_ledger s join public.grn_header h on h.id = s.doc_id
  where h.shop_id = p_shop and h.status <> 'posted'
  group by h.id, h.doc_no;
end $$;

-- Rebuilds stock balances and item costs from the stock ledger (the ledger is the source of truth).
create or replace function public.rebuild_stock(p_shop uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_rows int;
begin
  perform public._require_shop_admin(p_shop);
  update public.stock_balance set qty = 0, updated_at = now() where shop_id = p_shop;
  insert into public.stock_balance (shop_id, item_id, godown_id, sub_location_id, qty)
  select p_shop, item_id, godown_id, sub_location_id, sum(qty_in - qty_out)
  from public.stock_ledger where shop_id = p_shop
  group by item_id, godown_id, sub_location_id
  on conflict (item_id, godown_id, loc_key) do update set qty = excluded.qty, updated_at = now();
  get diagnostics v_rows = row_count;

  insert into public.item_costs (item_id, shop_id, qty, avg_cost)
  select s.item_id, p_shop, sum(s.qty_in - s.qty_out),
         (select avg_cost_after from public.stock_ledger x where x.item_id = s.item_id order by seq desc limit 1)
  from public.stock_ledger s where s.shop_id = p_shop group by s.item_id
  on conflict (item_id) do update set qty = excluded.qty, avg_cost = excluded.avg_cost;
  return v_rows;
end $$;

-- ---------------------------------------------------------------- RLS
alter table public.grn_header enable row level security;
alter table public.grn_lines enable row level security;
alter table public.purchase_return_header enable row level security;
alter table public.purchase_return_lines enable row level security;
alter table public.item_costs enable row level security;
alter table public.stock_balance enable row level security;
alter table public.stock_ledger enable row level security;
alter table public.party_ledger enable row level security;

-- GRNs are also visible to people who make purchase returns (they pick the GRN).
create policy grn_header_select on public.grn_header for select to authenticated
  using (public.can_access_shop(shop_id) and public.can_use_godown(godown_id)
         and (public.has_perm('grn', 'view') or public.has_perm('purchase_return', 'view')));
create policy grn_header_insert on public.grn_header for insert to authenticated
  with check (public.can_access_shop(shop_id) and public.can_use_godown(godown_id) and public.has_perm('grn', 'create')
              and status = 'draft');
create policy grn_header_update on public.grn_header for update to authenticated
  using (public.can_access_shop(shop_id) and public.can_use_godown(godown_id) and status = 'draft'
         and (public.has_perm('grn', 'edit') or (public.has_perm('grn', 'create') and created_by = auth.uid())))
  with check (public.can_access_shop(shop_id) and public.can_use_godown(godown_id) and status = 'draft');

create policy grn_lines_select on public.grn_lines for select to authenticated
  using (public.can_access_shop(shop_id) and exists (select 1 from public.grn_header h where h.id = grn_id));
create policy grn_lines_write on public.grn_lines for all to authenticated
  using (public.can_access_shop(shop_id) and exists (
           select 1 from public.grn_header h where h.id = grn_id and h.status = 'draft'
             and (public.has_perm('grn', 'edit') or (public.has_perm('grn', 'create') and h.created_by = auth.uid()))))
  with check (public.can_access_shop(shop_id) and exists (
           select 1 from public.grn_header h where h.id = grn_id and h.status = 'draft'
             and (public.has_perm('grn', 'edit') or (public.has_perm('grn', 'create') and h.created_by = auth.uid()))));

create policy pr_header_select on public.purchase_return_header for select to authenticated
  using (public.can_access_shop(shop_id) and public.can_use_godown(godown_id) and public.has_perm('purchase_return', 'view'));
create policy pr_header_insert on public.purchase_return_header for insert to authenticated
  with check (public.can_access_shop(shop_id) and public.can_use_godown(godown_id)
              and public.has_perm('purchase_return', 'create') and status = 'draft');
create policy pr_header_update on public.purchase_return_header for update to authenticated
  using (public.can_access_shop(shop_id) and public.can_use_godown(godown_id) and status = 'draft'
         and (public.has_perm('purchase_return', 'edit') or (public.has_perm('purchase_return', 'create') and created_by = auth.uid())))
  with check (public.can_access_shop(shop_id) and public.can_use_godown(godown_id) and status = 'draft');

create policy pr_lines_select on public.purchase_return_lines for select to authenticated
  using (public.can_access_shop(shop_id) and exists (select 1 from public.purchase_return_header h where h.id = return_id));
create policy pr_lines_write on public.purchase_return_lines for all to authenticated
  using (public.can_access_shop(shop_id) and exists (
           select 1 from public.purchase_return_header h where h.id = return_id and h.status = 'draft'
             and (public.has_perm('purchase_return', 'edit') or (public.has_perm('purchase_return', 'create') and h.created_by = auth.uid()))))
  with check (public.can_access_shop(shop_id) and exists (
           select 1 from public.purchase_return_header h where h.id = return_id and h.status = 'draft'
             and (public.has_perm('purchase_return', 'edit') or (public.has_perm('purchase_return', 'create') and h.created_by = auth.uid()))));

-- Stock and ledgers are written only by posting functions; members read them.
create policy item_costs_select on public.item_costs for select to authenticated
  using (public.can_access_shop(shop_id));
create policy stock_balance_select on public.stock_balance for select to authenticated
  using (public.can_access_shop(shop_id) and public.can_use_godown(godown_id));
create policy stock_ledger_select on public.stock_ledger for select to authenticated
  using (public.can_access_shop(shop_id) and public.can_use_godown(godown_id));
create policy party_ledger_select on public.party_ledger for select to authenticated
  using (public.can_access_shop(shop_id) and (
    (party_type = 'supplier' and (public.has_perm('suppliers', 'view') or public.has_perm('grn', 'view')
       or public.has_perm('purchase_return', 'view') or public.has_perm('rpt_supplier_ledger', 'view')
       or public.has_perm('rpt_payables_aging', 'view')))
    or (party_type = 'customer' and (public.has_perm('customers', 'view') or public.has_perm('rpt_customer_ledger', 'view')
       or public.has_perm('rpt_receivables_aging', 'view')))));

-- ---------------------------------------------------------------- storage: attachments
-- Path layout: <shop_id>/<folder>/... ; folder decides which right is needed.
-- Attachments can be added to drafts and posted documents, but only removed from drafts.
create or replace function public.storage_can_write(p_name text, p_remove boolean default false)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  v_parts text[] := storage.foldername(p_name);
  v_doc uuid;
  v_status public.doc_status;
begin
  if not public.can_access_shop(v_parts[1]::uuid) then
    return false;
  end if;
  case v_parts[2]
    when 'items' then return public.has_perm('items', 'create') or public.has_perm('items', 'edit');
    when 'logo' then return public.has_perm('settings', 'edit');
    when 'grn' then
      begin v_doc := v_parts[3]::uuid; exception when others then return false; end;
      select status into v_status from public.grn_header where id = v_doc and shop_id = v_parts[1]::uuid;
      return v_status is not null and (v_status = 'draft' or (v_status = 'posted' and not p_remove))
        and (public.has_perm('grn', 'create') or public.has_perm('grn', 'edit'));
    when 'purchase_return' then
      begin v_doc := v_parts[3]::uuid; exception when others then return false; end;
      select status into v_status from public.purchase_return_header where id = v_doc and shop_id = v_parts[1]::uuid;
      return v_status is not null and (v_status = 'draft' or (v_status = 'posted' and not p_remove))
        and (public.has_perm('purchase_return', 'create') or public.has_perm('purchase_return', 'edit'));
    else return false;
  end case;
end $$;

drop policy shop_files_insert on storage.objects;
drop policy shop_files_update on storage.objects;
drop policy shop_files_delete on storage.objects;
create policy shop_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'shop-files' and public.storage_can_write(name));
create policy shop_files_update on storage.objects for update to authenticated
  using (bucket_id = 'shop-files' and public.storage_can_write(name, true));
create policy shop_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'shop-files' and public.storage_can_write(name, true));

update storage.buckets
   set allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'application/pdf'],
       file_size_limit = 5242880
 where id = 'shop-files';

-- ---------------------------------------------------------------- grants
revoke execute on function public._stock_move(uuid, uuid, uuid, uuid, numeric, numeric, text, uuid, text, date, uuid, boolean) from public, anon, authenticated;
revoke execute on function public._stock_balance_add(uuid, uuid, uuid, uuid, numeric, boolean) from public, anon, authenticated;
revoke execute on function public._require_shop_admin(uuid) from public, anon, authenticated;
revoke execute on function public.post_grn(uuid), public.post_purchase_return(uuid), public.cancel_document(text, uuid),
  public.save_grn(jsonb, jsonb), public.save_purchase_return(jsonb, jsonb), public.check_balances(uuid),
  public.rebuild_stock(uuid), public.grn_returnable(uuid), public.get_party_balance(text, uuid) from public, anon;
grant execute on function public.post_grn(uuid), public.post_purchase_return(uuid), public.cancel_document(text, uuid),
  public.save_grn(jsonb, jsonb), public.save_purchase_return(jsonb, jsonb), public.check_balances(uuid),
  public.rebuild_stock(uuid), public.grn_returnable(uuid), public.get_party_balance(text, uuid) to authenticated;
