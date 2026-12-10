-- Phase 4: sales. Same draft -> post -> cancel model as purchases.
-- Invoices take stock out at the moving average cost (stored per line for
-- gross profit), debit the customer and credit what was received. Returns
-- bring stock back at the invoice's cost and credit the customer.

create type public.payment_type as enum ('cash', 'credit');

-- _stock_move now returns the rate it used (the average cost for issues).
drop function public._stock_move(uuid, uuid, uuid, uuid, numeric, numeric, text, uuid, text, date, uuid, boolean);
create function public._stock_move(p_shop uuid, p_item uuid, p_godown uuid, p_subloc uuid, p_qty numeric,
  p_rate numeric, p_doc_type text, p_doc_id uuid, p_doc_no text, p_doc_date date, p_line uuid, p_allow_negative boolean)
returns numeric language plpgsql security definer set search_path = public as $$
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
  return v_rate;
end $$;
revoke execute on function public._stock_move(uuid, uuid, uuid, uuid, numeric, numeric, text, uuid, text, date, uuid, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------- walk-in customer
-- Every shop has one Walk-in customer (code WALKIN) for counter sales.
create or replace function public.ensure_walkin_customer(p_shop uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  select id into v from public.customers where shop_id = p_shop and lower(code) = 'walkin';
  if v is null then
    insert into public.customers (shop_id, code, name, customer_type)
    values (p_shop, 'WALKIN', 'Walk-in customer', 'walk_in') returning id into v;
  end if;
  return v;
end $$;
revoke execute on function public.ensure_walkin_customer(uuid) from public, anon, authenticated;

create or replace function public.trg_shop_walkin()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.ensure_walkin_customer(new.id);
  return new;
end $$;
create trigger trg_shop_walkin after insert on public.shops
  for each row execute function public.trg_shop_walkin();
select public.ensure_walkin_customer(id) from public.shops;

-- ---------------------------------------------------------------- Sales invoice
create table public.sales_invoice_header (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop_id() references public.shops(id) on delete cascade,
  doc_no text,
  doc_date date not null default current_date,
  customer_id uuid not null,
  godown_id uuid not null,
  payment_type public.payment_type not null default 'cash',
  walkin_name text,                 -- optional name / phone printed for walk-in sales
  walkin_phone text,
  remarks text,
  status public.doc_status not null default 'draft',
  gross_amount numeric(18,2) not null default 0,
  discount_amount numeric(18,2) not null default 0,
  tax_amount numeric(18,2) not null default 0,
  net_amount numeric(18,2) not null default 0,
  amount_received numeric(18,2) not null default 0 check (amount_received >= 0),
  balance_amount numeric(18,2) not null default 0,
  cost_amount numeric(18,2) not null default 0,    -- set at posting
  credit_limit_exceeded boolean not null default false,
  posted_at timestamptz,
  posted_by uuid references auth.users(id) on delete set null,
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users(id) on delete set null,
  created_by_voice boolean not null default false,
  voice_transcript text,
  unique (id, shop_id),
  foreign key (customer_id, shop_id) references public.customers(id, shop_id) on delete restrict,
  foreign key (godown_id, shop_id) references public.godowns(id, shop_id) on delete restrict
);
create unique index sales_invoice_doc_no on public.sales_invoice_header (shop_id, doc_no);
create index sales_invoice_list on public.sales_invoice_header (shop_id, doc_date desc);
create index sales_invoice_customer on public.sales_invoice_header (shop_id, customer_id);
select public.add_audit_columns('public.sales_invoice_header');

create table public.sales_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  invoice_id uuid not null,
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
  unit_cost numeric(18,4),          -- average cost at posting
  cost_amount numeric(18,2),
  unique (id, shop_id),
  foreign key (invoice_id, shop_id) references public.sales_invoice_header(id, shop_id) on delete cascade,
  foreign key (item_id, shop_id) references public.items(id, shop_id) on delete restrict,
  foreign key (uom_id, shop_id) references public.uoms(id, shop_id) on delete restrict,
  foreign key (sub_location_id, godown_id) references public.sub_locations(id, godown_id) on delete restrict
);
create index sales_invoice_lines_doc on public.sales_invoice_lines (invoice_id, line_no);
create index sales_invoice_lines_item on public.sales_invoice_lines (shop_id, item_id);
select public.add_audit_columns('public.sales_invoice_lines');

-- ---------------------------------------------------------------- Sales return
create table public.sales_return_header (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop_id() references public.shops(id) on delete cascade,
  doc_no text,
  doc_date date not null default current_date,
  invoice_id uuid not null,
  customer_id uuid,
  godown_id uuid,
  reason text not null check (length(trim(reason)) > 0),
  remarks text,
  status public.doc_status not null default 'draft',
  gross_amount numeric(18,2) not null default 0,
  discount_amount numeric(18,2) not null default 0,
  tax_amount numeric(18,2) not null default 0,
  net_amount numeric(18,2) not null default 0,
  cost_amount numeric(18,2) not null default 0,
  posted_at timestamptz,
  posted_by uuid references auth.users(id) on delete set null,
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users(id) on delete set null,
  created_by_voice boolean not null default false,
  voice_transcript text,
  unique (id, shop_id),
  foreign key (invoice_id, shop_id) references public.sales_invoice_header(id, shop_id) on delete restrict,
  foreign key (customer_id, shop_id) references public.customers(id, shop_id) on delete restrict,
  foreign key (godown_id, shop_id) references public.godowns(id, shop_id) on delete restrict
);
create unique index sales_return_doc_no on public.sales_return_header (shop_id, doc_no);
create index sales_return_list on public.sales_return_header (shop_id, doc_date desc);
create index sales_return_invoice on public.sales_return_header (invoice_id);
select public.add_audit_columns('public.sales_return_header');

create table public.sales_return_lines (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  return_id uuid not null,
  line_no int not null,
  invoice_line_id uuid not null,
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
  cost_amount numeric(18,2),
  unique (id, shop_id),
  foreign key (return_id, shop_id) references public.sales_return_header(id, shop_id) on delete cascade,
  foreign key (invoice_line_id, shop_id) references public.sales_invoice_lines(id, shop_id) on delete restrict,
  foreign key (item_id, shop_id) references public.items(id, shop_id) on delete restrict
);
create index sales_return_lines_doc on public.sales_return_lines (return_id, line_no);
create index sales_return_lines_inv_line on public.sales_return_lines (invoice_line_id);
select public.add_audit_columns('public.sales_return_lines');

-- ---------------------------------------------------------------- invoice guards
create or replace function public.trg_si_header()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_type public.customer_type;
begin
  if tg_op = 'DELETE' then
    raise exception 'Documents cannot be deleted; cancel the draft instead' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if not public.posting_on() then
      new.status := 'draft';
      new.posted_at := null; new.posted_by := null;
      new.cancelled_at := null; new.cancelled_by := null;
    end if;
    new.doc_no := public.next_doc_no(new.shop_id, 'SI', new.doc_date);
  else
    if not public.posting_on() then
      if old.status <> 'draft' then
        raise exception 'Invoice % is % and cannot be changed', old.doc_no, old.status using errcode = '55000';
      end if;
      if new.status is distinct from old.status or new.posted_at is distinct from old.posted_at
         or new.posted_by is distinct from old.posted_by or new.cancelled_at is distinct from old.cancelled_at then
        raise exception 'Use Post or Cancel to change the status' using errcode = '42501';
      end if;
    end if;
    if new.shop_id is distinct from old.shop_id then
      raise exception 'A document cannot move between shops' using errcode = '42501';
    end if;
    new.doc_no := old.doc_no;
  end if;

  if not public.posting_on() then
    select customer_type into v_type from public.customers where id = new.customer_id and is_active;
    if v_type is null then
      raise exception 'Customer is inactive or not found' using errcode = '22023';
    end if;
    if v_type = 'walk_in' and new.payment_type <> 'cash' then
      raise exception 'Walk-in sales must be cash' using errcode = '22023';
    end if;
    if (tg_op = 'INSERT' or new.godown_id is distinct from old.godown_id)
       and not exists (select 1 from public.godowns where id = new.godown_id and is_active) then
      raise exception 'Godown is inactive or not found' using errcode = '22023';
    end if;
    new.cost_amount := case when tg_op = 'UPDATE' then old.cost_amount else 0 end;
  end if;

  if tg_op = 'INSERT' then
    new.gross_amount := 0; new.discount_amount := 0; new.tax_amount := 0; new.net_amount := 0;
  else
    select coalesce(sum(gross_amount), 0), coalesce(sum(discount_amount), 0), coalesce(sum(tax_amount), 0)
      into new.gross_amount, new.discount_amount, new.tax_amount
    from public.sales_invoice_lines where invoice_id = new.id;
    new.net_amount := new.gross_amount - new.discount_amount + new.tax_amount;
  end if;
  -- Cash sales are paid in full; credit sales may take part payment.
  if new.payment_type = 'cash' then
    new.amount_received := new.net_amount;
  elsif new.amount_received > new.net_amount and new.net_amount > 0 then
    raise exception 'Amount received (%) is more than the invoice total (%)', new.amount_received, new.net_amount using errcode = '22023';
  end if;
  new.balance_amount := new.net_amount - least(new.amount_received, new.net_amount);
  return new;
end $$;
create trigger trg_si_header before insert or update or delete on public.sales_invoice_header
  for each row execute function public.trg_si_header();

create or replace function public.trg_si_header_godown()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.sales_invoice_lines set godown_id = new.godown_id, sub_location_id = null
   where invoice_id = new.id and godown_id <> new.godown_id;
  return null;
end $$;
create trigger trg_si_header_godown after update of godown_id on public.sales_invoice_header
  for each row when (old.godown_id is distinct from new.godown_id)
  execute function public.trg_si_header_godown();

create or replace function public.trg_si_line()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  h public.sales_invoice_header;
  a record;
begin
  select * into h from public.sales_invoice_header where id = coalesce(new.invoice_id, old.invoice_id);
  if not public.posting_on() and h.status <> 'draft' then
    raise exception 'Invoice % is % and cannot be changed', h.doc_no, h.status using errcode = '55000';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if tg_op = 'UPDATE' and new.invoice_id <> old.invoice_id then
    raise exception 'A line cannot move to another document' using errcode = '42501';
  end if;

  new.shop_id := h.shop_id;
  new.godown_id := h.godown_id;
  if new.line_no is null then
    select coalesce(max(line_no), 0) + 1 into new.line_no from public.sales_invoice_lines where invoice_id = h.id;
  end if;
  if not public.posting_on() then
    if not exists (select 1 from public.items where id = new.item_id and shop_id = h.shop_id and is_active) then
      raise exception 'Item is inactive or not found (line %)', new.line_no using errcode = '22023';
    end if;
    if new.sub_location_id is not null
       and not exists (select 1 from public.sub_locations where id = new.sub_location_id and godown_id = h.godown_id) then
      raise exception 'Rack/shelf does not belong to the invoice godown (line %)', new.line_no using errcode = '22023';
    end if;
    new.unit_cost := null; new.cost_amount := null;
  end if;
  if new.uom_id is null then
    select uom_id into new.uom_id from public.items where id = new.item_id;
  end if;
  a := public._line_amounts(new.qty, new.unit_price, new.discount_pct, new.tax_pct);
  new.gross_amount := a.gross; new.discount_amount := a.disc; new.tax_amount := a.tax; new.amount := a.amount;
  return new;
end $$;
create trigger trg_si_line before insert or update or delete on public.sales_invoice_lines
  for each row execute function public.trg_si_line();

create or replace function public.trg_si_line_totals()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.sales_invoice_header set updated_at = now()
   where id = coalesce(new.invoice_id, old.invoice_id) and status = 'draft';
  return null;
end $$;
create trigger trg_si_line_totals after insert or update or delete on public.sales_invoice_lines
  for each row execute function public.trg_si_line_totals();

-- ---------------------------------------------------------------- return guards
create or replace function public.trg_sr_header()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  inv public.sales_invoice_header;
begin
  if tg_op = 'DELETE' then
    raise exception 'Documents cannot be deleted; cancel the draft instead' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    if not public.posting_on() then
      if old.status <> 'draft' then
        raise exception 'Sales return % is % and cannot be changed', old.doc_no, old.status using errcode = '55000';
      end if;
      if new.status is distinct from old.status or new.posted_at is distinct from old.posted_at
         or new.posted_by is distinct from old.posted_by or new.cancelled_at is distinct from old.cancelled_at then
        raise exception 'Use Post or Cancel to change the status' using errcode = '42501';
      end if;
    end if;
    if new.shop_id is distinct from old.shop_id then
      raise exception 'A document cannot move between shops' using errcode = '42501';
    end if;
    if new.invoice_id is distinct from old.invoice_id
       and exists (select 1 from public.sales_return_lines where return_id = new.id) then
      raise exception 'Remove the lines before choosing another invoice' using errcode = '22023';
    end if;
    new.doc_no := old.doc_no;
  end if;

  select * into inv from public.sales_invoice_header where id = new.invoice_id and shop_id = new.shop_id;
  if inv.id is null or inv.status <> 'posted' then
    raise exception 'Returns can only be made against a posted invoice' using errcode = '22023';
  end if;
  new.customer_id := inv.customer_id;
  new.godown_id := inv.godown_id;

  if tg_op = 'INSERT' then
    if not public.posting_on() then
      new.status := 'draft';
      new.posted_at := null; new.posted_by := null;
      new.cancelled_at := null; new.cancelled_by := null;
    end if;
    new.doc_no := public.next_doc_no(new.shop_id, 'SR', new.doc_date);
    new.gross_amount := 0; new.discount_amount := 0; new.tax_amount := 0; new.net_amount := 0; new.cost_amount := 0;
    return new;
  end if;

  select coalesce(sum(gross_amount), 0), coalesce(sum(discount_amount), 0), coalesce(sum(tax_amount), 0),
         coalesce(sum(cost_amount), 0)
    into new.gross_amount, new.discount_amount, new.tax_amount, new.cost_amount
  from public.sales_return_lines where return_id = new.id;
  new.net_amount := new.gross_amount - new.discount_amount + new.tax_amount;
  return new;
end $$;
create trigger trg_sr_header before insert or update or delete on public.sales_return_header
  for each row execute function public.trg_sr_header();

create or replace function public.invoice_line_returned(p_line uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(l.qty), 0)
  from public.sales_return_lines l
  join public.sales_return_header h on h.id = l.return_id
  where l.invoice_line_id = p_line and h.status = 'posted'
$$;

create or replace function public.trg_sr_line()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  h public.sales_return_header;
  il public.sales_invoice_lines;
  a record;
  v_left numeric;
begin
  select * into h from public.sales_return_header where id = coalesce(new.return_id, old.return_id);
  if not public.posting_on() and h.status <> 'draft' then
    raise exception 'Sales return % is % and cannot be changed', h.doc_no, h.status using errcode = '55000';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if tg_op = 'UPDATE' and new.return_id <> old.return_id then
    raise exception 'A line cannot move to another document' using errcode = '42501';
  end if;

  select * into il from public.sales_invoice_lines where id = new.invoice_line_id;
  if il.id is null or il.invoice_id <> h.invoice_id then
    raise exception 'The line is not part of the selected invoice' using errcode = '22023';
  end if;
  if not public.posting_on() then
    v_left := il.qty - public.invoice_line_returned(il.id);
    if new.qty > v_left then
      raise exception 'Return quantity % is more than the % still returnable (line %)', new.qty, v_left, coalesce(new.line_no, 0)
        using errcode = '22023';
    end if;
  end if;

  new.shop_id := h.shop_id;
  if new.line_no is null then
    select coalesce(max(line_no), 0) + 1 into new.line_no from public.sales_return_lines where return_id = h.id;
  end if;
  new.item_id := il.item_id;
  new.godown_id := il.godown_id;
  new.sub_location_id := il.sub_location_id;
  new.uom_id := il.uom_id;
  new.unit_price := il.unit_price;
  new.discount_pct := il.discount_pct;
  new.tax_pct := il.tax_pct;
  new.unit_cost := il.unit_cost;
  new.cost_amount := round(new.qty * coalesce(il.unit_cost, 0), 2);
  a := public._line_amounts(new.qty, new.unit_price, new.discount_pct, new.tax_pct);
  new.gross_amount := a.gross; new.discount_amount := a.disc; new.tax_amount := a.tax; new.amount := a.amount;
  return new;
end $$;
create trigger trg_sr_line before insert or update or delete on public.sales_return_lines
  for each row execute function public.trg_sr_line();

create or replace function public.trg_sr_line_totals()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.sales_return_header set updated_at = now()
   where id = coalesce(new.return_id, old.return_id) and status = 'draft';
  return null;
end $$;
create trigger trg_sr_line_totals after insert or update or delete on public.sales_return_lines
  for each row execute function public.trg_sr_line_totals();

-- ---------------------------------------------------------------- credit status
-- Customer balance (Dr positive) and whether p_extra more on credit would pass the limit.
create or replace function public.customer_credit_status(p_customer uuid, p_extra numeric default 0)
returns table (balance numeric, credit_limit numeric, available numeric, exceeds boolean)
language sql stable security invoker set search_path = public as $$
  select b.bal, c.credit_limit,
         case when c.credit_limit > 0 then c.credit_limit - b.bal end,
         c.credit_limit > 0 and b.bal + coalesce(p_extra, 0) > c.credit_limit
  from public.customers c
  cross join lateral (select public.get_party_balance('customer', c.id) as bal) b
  where c.id = p_customer
$$;

-- ---------------------------------------------------------------- save drafts
-- p_doc: {id?, doc_date, customer_id (null = walk-in), godown_id, payment_type, amount_received,
--         walkin_name, walkin_phone, remarks, created_by_voice, voice_transcript}
-- p_lines: [{item_id, sub_location_id, qty, uom_id, unit_price, discount_pct, tax_pct}]
create or replace function public.save_sales_invoice(p_doc jsonb, p_lines jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_id uuid := nullif(p_doc ->> 'id', '')::uuid;
  v_customer uuid := nullif(p_doc ->> 'customer_id', '')::uuid;
  v_pt public.payment_type := coalesce(nullif(p_doc ->> 'payment_type', ''), 'cash')::public.payment_type;
  v_recv numeric := coalesce(nullif(p_doc ->> 'amount_received', '')::numeric, 0);
begin
  if v_customer is null then
    select id into v_customer from public.customers
     where shop_id = public.current_shop_id() and lower(code) = 'walkin';
  end if;
  if v_id is null then
    insert into public.sales_invoice_header (doc_date, customer_id, godown_id, payment_type, amount_received,
      walkin_name, walkin_phone, remarks, created_by_voice, voice_transcript)
    values (coalesce((p_doc ->> 'doc_date')::date, current_date), v_customer, (p_doc ->> 'godown_id')::uuid, v_pt, v_recv,
      nullif(trim(p_doc ->> 'walkin_name'), ''), nullif(trim(p_doc ->> 'walkin_phone'), ''), nullif(trim(p_doc ->> 'remarks'), ''),
      coalesce((p_doc ->> 'created_by_voice')::boolean, false), p_doc ->> 'voice_transcript')
    returning id into v_id;
  else
    update public.sales_invoice_header set
      doc_date = coalesce((p_doc ->> 'doc_date')::date, doc_date),
      customer_id = v_customer,
      godown_id = (p_doc ->> 'godown_id')::uuid,
      payment_type = v_pt,
      amount_received = v_recv,
      walkin_name = nullif(trim(p_doc ->> 'walkin_name'), ''),
      walkin_phone = nullif(trim(p_doc ->> 'walkin_phone'), ''),
      remarks = nullif(trim(p_doc ->> 'remarks'), '')
    where id = v_id and status = 'draft';
    if not found then
      raise exception 'Draft not found, or you cannot edit it' using errcode = '42501';
    end if;
    delete from public.sales_invoice_lines where invoice_id = v_id;
  end if;

  insert into public.sales_invoice_lines (invoice_id, line_no, item_id, sub_location_id, qty, uom_id, unit_price, discount_pct, tax_pct)
  select v_id, l.ord, (l.v ->> 'item_id')::uuid, nullif(l.v ->> 'sub_location_id', '')::uuid, (l.v ->> 'qty')::numeric,
         nullif(l.v ->> 'uom_id', '')::uuid, coalesce((l.v ->> 'unit_price')::numeric, 0),
         coalesce((l.v ->> 'discount_pct')::numeric, 0), coalesce((l.v ->> 'tax_pct')::numeric, 0)
  from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as l(v, ord);

  -- Re-check the received amount against the final total.
  update public.sales_invoice_header set amount_received = v_recv where id = v_id;
  return v_id;
end $$;

-- p_doc: {id?, doc_date, invoice_id, reason, remarks, created_by_voice, voice_transcript}; p_lines: [{invoice_line_id, qty}]
create or replace function public.save_sales_return(p_doc jsonb, p_lines jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_id uuid := nullif(p_doc ->> 'id', '')::uuid;
begin
  if v_id is null then
    insert into public.sales_return_header (doc_date, invoice_id, reason, remarks, created_by_voice, voice_transcript)
    values (coalesce((p_doc ->> 'doc_date')::date, current_date), (p_doc ->> 'invoice_id')::uuid, coalesce(p_doc ->> 'reason', ''),
      nullif(trim(p_doc ->> 'remarks'), ''), coalesce((p_doc ->> 'created_by_voice')::boolean, false), p_doc ->> 'voice_transcript')
    returning id into v_id;
  else
    delete from public.sales_return_lines
     where return_id = v_id and exists (select 1 from public.sales_return_header where id = v_id and status = 'draft');
    update public.sales_return_header set
      doc_date = coalesce((p_doc ->> 'doc_date')::date, doc_date),
      invoice_id = (p_doc ->> 'invoice_id')::uuid,
      reason = coalesce(p_doc ->> 'reason', ''),
      remarks = nullif(trim(p_doc ->> 'remarks'), '')
    where id = v_id and status = 'draft';
    if not found then
      raise exception 'Draft not found, or you cannot edit it' using errcode = '42501';
    end if;
  end if;

  insert into public.sales_return_lines (return_id, line_no, invoice_line_id, qty)
  select v_id, l.ord, (l.v ->> 'invoice_line_id')::uuid, (l.v ->> 'qty')::numeric
  from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as l(v, ord)
  where coalesce((l.v ->> 'qty')::numeric, 0) > 0;
  return v_id;
end $$;

-- ---------------------------------------------------------------- posting
create or replace function public.post_sales_invoice(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  h public.sales_invoice_header;
  s public.settings;
  c public.customers;
  l record;
  v_rate numeric;
  v_cost numeric := 0;
  v_bal numeric;
begin
  select * into h from public.sales_invoice_header where id = p_id for update;
  if h.id is null or not public.can_access_shop(h.shop_id) then
    raise exception 'Invoice not found' using errcode = 'P0002';
  end if;
  if not public.has_perm('sales_invoice', 'post') then
    raise exception 'You do not have the Post right for Sales Invoice' using errcode = '42501';
  end if;
  if not public.can_use_godown(h.godown_id) then
    raise exception 'You do not have access to this godown' using errcode = '42501';
  end if;
  if h.status <> 'draft' then
    raise exception 'Invoice % is already %', h.doc_no, h.status using errcode = '55000';
  end if;
  if not exists (select 1 from public.sales_invoice_lines where invoice_id = p_id) then
    raise exception 'Add at least one line before posting' using errcode = '22023';
  end if;
  select * into c from public.customers where id = h.customer_id;
  if not c.is_active then
    raise exception 'Customer is inactive' using errcode = '22023';
  end if;
  if c.customer_type = 'walk_in' and h.payment_type <> 'cash' then
    raise exception 'Walk-in sales must be cash' using errcode = '22023';
  end if;
  if exists (select 1 from public.sales_invoice_lines sl join public.items i on i.id = sl.item_id where sl.invoice_id = p_id and not i.is_active) then
    raise exception 'One or more items are inactive' using errcode = '22023';
  end if;

  -- Credit limit is a warning, recorded on the invoice (balance before this invoice + its unpaid part).
  v_bal := public.get_party_balance('customer', h.customer_id);

  select * into s from public.settings where shop_id = h.shop_id;
  perform set_config('shopstock.posting', 'on', true);

  for l in select * from public.sales_invoice_lines where invoice_id = p_id order by item_id, line_no loop
    v_rate := public._stock_move(h.shop_id, l.item_id, h.godown_id, l.sub_location_id, -l.qty, null,
      'SI', h.id, h.doc_no, h.doc_date, l.id, s.allow_negative_stock);
    update public.sales_invoice_lines set unit_cost = v_rate, cost_amount = round(l.qty * v_rate, 2) where id = l.id;
    v_cost := v_cost + round(l.qty * v_rate, 2);
  end loop;

  update public.sales_invoice_header
     set status = 'posted', posted_at = now(), posted_by = auth.uid(), cost_amount = v_cost,
         credit_limit_exceeded = c.credit_limit > 0 and v_bal + h.balance_amount > c.credit_limit
   where id = p_id
  returning * into h;

  if h.net_amount <> 0 then
    insert into public.party_ledger (shop_id, party_type, party_id, doc_type, doc_id, doc_no, doc_date, debit, narration, created_by)
    values (h.shop_id, 'customer', h.customer_id, 'SI', h.id, h.doc_no, h.doc_date, h.net_amount,
      initcap(h.payment_type::text) || ' sale', auth.uid());
  end if;
  if h.amount_received > 0 then
    insert into public.party_ledger (shop_id, party_type, party_id, doc_type, doc_id, doc_no, doc_date, credit, narration, created_by)
    values (h.shop_id, 'customer', h.customer_id, 'SI', h.id, h.doc_no, h.doc_date, h.amount_received,
      'Received with invoice', auth.uid());
  end if;

  perform set_config('shopstock.posting', 'off', true);
  return h.doc_no;
end $$;

create or replace function public.post_sales_return(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  h public.sales_return_header;
  l record;
  v_left numeric;
begin
  select * into h from public.sales_return_header where id = p_id for update;
  if h.id is null or not public.can_access_shop(h.shop_id) then
    raise exception 'Sales return not found' using errcode = 'P0002';
  end if;
  if not public.has_perm('sales_return', 'post') then
    raise exception 'You do not have the Post right for Sales Return' using errcode = '42501';
  end if;
  if not public.can_use_godown(h.godown_id) then
    raise exception 'You do not have access to this godown' using errcode = '42501';
  end if;
  if h.status <> 'draft' then
    raise exception 'Sales return % is already %', h.doc_no, h.status using errcode = '55000';
  end if;
  if not exists (select 1 from public.sales_return_lines where return_id = p_id) then
    raise exception 'Add at least one line before posting' using errcode = '22023';
  end if;

  -- Serialise returns against the same invoice.
  perform 1 from public.sales_invoice_header where id = h.invoice_id and status = 'posted' for update;
  if not found then
    raise exception 'The invoice is not posted' using errcode = '22023';
  end if;

  perform set_config('shopstock.posting', 'on', true);
  for l in
    select r.*, i.qty as inv_qty, i.unit_cost as inv_cost
    from public.sales_return_lines r join public.sales_invoice_lines i on i.id = r.invoice_line_id
    where r.return_id = p_id order by r.item_id, r.line_no
  loop
    v_left := l.inv_qty - public.invoice_line_returned(l.invoice_line_id);
    if l.qty > v_left then
      raise exception 'Line %: return quantity % is more than the % still returnable', l.line_no, l.qty, v_left
        using errcode = '22023';
    end if;
    update public.sales_return_lines set unit_cost = l.inv_cost, cost_amount = round(l.qty * l.inv_cost, 2) where id = l.id;
    perform public._stock_move(h.shop_id, l.item_id, l.godown_id, l.sub_location_id, l.qty, l.inv_cost,
      'SR', h.id, h.doc_no, h.doc_date, l.id, true);
  end loop;

  update public.sales_return_header set status = 'posted', posted_at = now(), posted_by = auth.uid() where id = p_id
  returning * into h;

  if h.net_amount <> 0 then
    insert into public.party_ledger (shop_id, party_type, party_id, doc_type, doc_id, doc_no, doc_date, credit, narration, created_by)
    values (h.shop_id, 'customer', h.customer_id, 'SR', h.id, h.doc_no, h.doc_date, h.net_amount,
      'Goods returned: ' || h.reason, auth.uid());
  end if;
  perform set_config('shopstock.posting', 'off', true);
  return h.doc_no;
end $$;

-- Cancel a draft of any document type (needs the Delete right on it).
create or replace function public.cancel_document(p_doc_type text, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_table text;
  v_iface text;
  v_shop uuid;
  v_status public.doc_status;
  v_godown uuid;
begin
  case p_doc_type
    when 'GRN' then v_table := 'grn_header'; v_iface := 'grn';
    when 'PR' then v_table := 'purchase_return_header'; v_iface := 'purchase_return';
    when 'SI' then v_table := 'sales_invoice_header'; v_iface := 'sales_invoice';
    when 'SR' then v_table := 'sales_return_header'; v_iface := 'sales_return';
    else raise exception 'Unknown document type %', p_doc_type using errcode = '22023';
  end case;
  execute format('select shop_id, status, godown_id from public.%I where id = $1 for update', v_table)
    into v_shop, v_status, v_godown using p_id;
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
  execute format('update public.%I set status = ''cancelled'', cancelled_at = now(), cancelled_by = auth.uid() where id = $1', v_table)
    using p_id;
  perform set_config('shopstock.posting', 'off', true);
end $$;

-- ---------------------------------------------------------------- read helpers
create or replace function public.invoice_returnable(p_invoice uuid)
returns table (invoice_line_id uuid, line_no int, item_id uuid, item_code text, item_name text, uom text,
               sub_location_id uuid, sub_location_code text, qty numeric, returned numeric, returnable numeric,
               unit_price numeric, discount_pct numeric, tax_pct numeric)
language sql stable security invoker set search_path = public as $$
  select il.id, il.line_no, il.item_id, i.code, i.name, u.code, il.sub_location_id, sl.code, il.qty,
         public.invoice_line_returned(il.id), il.qty - public.invoice_line_returned(il.id),
         il.unit_price, il.discount_pct, il.tax_pct
  from public.sales_invoice_lines il
  join public.items i on i.id = il.item_id
  left join public.uoms u on u.id = il.uom_id
  left join public.sub_locations sl on sl.id = il.sub_location_id
  where il.invoice_id = p_invoice
  order by il.line_no
$$;

-- ---------------------------------------------------------------- balance check covers sales
alter function public.check_balances(uuid) rename to _check_balances_purchase;
revoke execute on function public._check_balances_purchase(uuid) from public, anon, authenticated;

create or replace function public.check_balances(p_shop uuid)
returns table (check_name text, ref text, expected numeric, actual numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require_shop_admin(p_shop);
  return query select * from public._check_balances_purchase(p_shop);

  return query
  select 'si_customer_net', h.doc_no, h.net_amount - h.amount_received,
         coalesce((select sum(debit - credit) from public.party_ledger p where p.doc_id = h.id), 0)
  from public.sales_invoice_header h
  where h.shop_id = p_shop and h.status = 'posted'
    and h.net_amount - h.amount_received <> coalesce((select sum(debit - credit) from public.party_ledger p where p.doc_id = h.id), 0);

  return query
  select 'si_stock_out', h.doc_no, (select sum(qty) from public.sales_invoice_lines where invoice_id = h.id),
         coalesce((select sum(qty_out) from public.stock_ledger s where s.doc_id = h.id), 0)
  from public.sales_invoice_header h
  where h.shop_id = p_shop and h.status = 'posted'
    and (select sum(qty) from public.sales_invoice_lines where invoice_id = h.id)
        <> coalesce((select sum(qty_out) from public.stock_ledger s where s.doc_id = h.id), 0);

  return query
  select 'sr_customer_credit', h.doc_no, h.net_amount,
         coalesce((select sum(credit - debit) from public.party_ledger p where p.doc_id = h.id), 0)
  from public.sales_return_header h
  where h.shop_id = p_shop and h.status = 'posted'
    and h.net_amount <> coalesce((select sum(credit - debit) from public.party_ledger p where p.doc_id = h.id), 0);

  return query
  select 'sr_stock_in', h.doc_no, (select sum(qty) from public.sales_return_lines where return_id = h.id),
         coalesce((select sum(qty_in) from public.stock_ledger s where s.doc_id = h.id), 0)
  from public.sales_return_header h
  where h.shop_id = p_shop and h.status = 'posted'
    and (select sum(qty) from public.sales_return_lines where return_id = h.id)
        <> coalesce((select sum(qty_in) from public.stock_ledger s where s.doc_id = h.id), 0);

  return query
  select 'draft_has_ledger', coalesce(d.doc_no, d.id::text), 0::numeric, count(*)::numeric
  from public.stock_ledger s
  join (select id, doc_no, status, shop_id from public.purchase_return_header
        union all select id, doc_no, status, shop_id from public.sales_invoice_header
        union all select id, doc_no, status, shop_id from public.sales_return_header) d on d.id = s.doc_id
  where d.shop_id = p_shop and d.status <> 'posted'
  group by d.id, d.doc_no;
end $$;

-- ---------------------------------------------------------------- RLS
alter table public.sales_invoice_header enable row level security;
alter table public.sales_invoice_lines enable row level security;
alter table public.sales_return_header enable row level security;
alter table public.sales_return_lines enable row level security;

create policy si_header_select on public.sales_invoice_header for select to authenticated
  using (public.can_access_shop(shop_id) and public.can_use_godown(godown_id)
         and (public.has_perm('sales_invoice', 'view') or public.has_perm('sales_return', 'view')));
create policy si_header_insert on public.sales_invoice_header for insert to authenticated
  with check (public.can_access_shop(shop_id) and public.can_use_godown(godown_id) and public.has_perm('sales_invoice', 'create')
              and status = 'draft');
create policy si_header_update on public.sales_invoice_header for update to authenticated
  using (public.can_access_shop(shop_id) and public.can_use_godown(godown_id) and status = 'draft'
         and (public.has_perm('sales_invoice', 'edit') or (public.has_perm('sales_invoice', 'create') and created_by = auth.uid())))
  with check (public.can_access_shop(shop_id) and public.can_use_godown(godown_id) and status = 'draft');

create policy si_lines_select on public.sales_invoice_lines for select to authenticated
  using (public.can_access_shop(shop_id) and exists (select 1 from public.sales_invoice_header h where h.id = invoice_id));
create policy si_lines_write on public.sales_invoice_lines for all to authenticated
  using (public.can_access_shop(shop_id) and exists (
           select 1 from public.sales_invoice_header h where h.id = invoice_id and h.status = 'draft'
             and (public.has_perm('sales_invoice', 'edit') or (public.has_perm('sales_invoice', 'create') and h.created_by = auth.uid()))))
  with check (public.can_access_shop(shop_id) and exists (
           select 1 from public.sales_invoice_header h where h.id = invoice_id and h.status = 'draft'
             and (public.has_perm('sales_invoice', 'edit') or (public.has_perm('sales_invoice', 'create') and h.created_by = auth.uid()))));

create policy sr_header_select on public.sales_return_header for select to authenticated
  using (public.can_access_shop(shop_id) and public.can_use_godown(godown_id) and public.has_perm('sales_return', 'view'));
create policy sr_header_insert on public.sales_return_header for insert to authenticated
  with check (public.can_access_shop(shop_id) and public.can_use_godown(godown_id)
              and public.has_perm('sales_return', 'create') and status = 'draft');
create policy sr_header_update on public.sales_return_header for update to authenticated
  using (public.can_access_shop(shop_id) and public.can_use_godown(godown_id) and status = 'draft'
         and (public.has_perm('sales_return', 'edit') or (public.has_perm('sales_return', 'create') and created_by = auth.uid())))
  with check (public.can_access_shop(shop_id) and public.can_use_godown(godown_id) and status = 'draft');

create policy sr_lines_select on public.sales_return_lines for select to authenticated
  using (public.can_access_shop(shop_id) and exists (select 1 from public.sales_return_header h where h.id = return_id));
create policy sr_lines_write on public.sales_return_lines for all to authenticated
  using (public.can_access_shop(shop_id) and exists (
           select 1 from public.sales_return_header h where h.id = return_id and h.status = 'draft'
             and (public.has_perm('sales_return', 'edit') or (public.has_perm('sales_return', 'create') and h.created_by = auth.uid()))))
  with check (public.can_access_shop(shop_id) and exists (
           select 1 from public.sales_return_header h where h.id = return_id and h.status = 'draft'
             and (public.has_perm('sales_return', 'edit') or (public.has_perm('sales_return', 'create') and h.created_by = auth.uid()))));

-- Customer ledger is also visible to people who sell (balance and credit limit on the invoice).
drop policy party_ledger_select on public.party_ledger;
create policy party_ledger_select on public.party_ledger for select to authenticated
  using (public.can_access_shop(shop_id) and (
    (party_type = 'supplier' and (public.has_perm('suppliers', 'view') or public.has_perm('grn', 'view')
       or public.has_perm('purchase_return', 'view') or public.has_perm('rpt_supplier_ledger', 'view')
       or public.has_perm('rpt_payables_aging', 'view')))
    or (party_type = 'customer' and (public.has_perm('customers', 'view') or public.has_perm('sales_invoice', 'view')
       or public.has_perm('sales_return', 'view') or public.has_perm('rpt_customer_ledger', 'view')
       or public.has_perm('rpt_receivables_aging', 'view')))));

-- ---------------------------------------------------------------- grants
revoke execute on function public.post_sales_invoice(uuid), public.post_sales_return(uuid),
  public.save_sales_invoice(jsonb, jsonb), public.save_sales_return(jsonb, jsonb), public.check_balances(uuid),
  public.invoice_returnable(uuid), public.customer_credit_status(uuid, numeric), public.cancel_document(text, uuid) from public, anon;
grant execute on function public.post_sales_invoice(uuid), public.post_sales_return(uuid),
  public.save_sales_invoice(jsonb, jsonb), public.save_sales_return(jsonb, jsonb), public.check_balances(uuid),
  public.invoice_returnable(uuid), public.customer_credit_status(uuid, numeric), public.cancel_document(text, uuid) to authenticated;
