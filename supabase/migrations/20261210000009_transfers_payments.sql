-- Phase 5: stock transfers, stock adjustments, supplier payments, customer
-- receipts with allocation, party ledger report and aging.

create type public.pay_method as enum ('cash', 'bank', 'cheque');
create type public.adjustment_kind as enum ('count', 'damage', 'expiry', 'opening', 'other');

-- ---------------------------------------------------------------- generic document guard
-- Used by the Phase 5 headers: number on insert, drafts only editable, status only via RPCs.
-- TG_ARGV[0] = document type for numbering (ST, SA, SP, CR).
create or replace function public.trg_doc_guard()
returns trigger language plpgsql security definer set search_path = public as $$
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
    new.doc_no := public.next_doc_no(new.shop_id, tg_argv[0], new.doc_date);
    return new;
  end if;
  if not public.posting_on() then
    if old.status <> 'draft' then
      raise exception '% is % and cannot be changed', old.doc_no, old.status using errcode = '55000';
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
  return new;
end $$;

-- Lines and allocations may change only while their header is a draft.
-- TG_ARGV[0] = header table, TG_ARGV[1] = column on this table pointing at the header.
create or replace function public.trg_doc_child_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_row jsonb := to_jsonb(coalesce(new, old));
  v_status public.doc_status;
  v_shop uuid;
begin
  execute format('select status, shop_id from public.%I where id = $1', tg_argv[0])
    into v_status, v_shop using (v_row ->> tg_argv[1])::uuid;
  if v_status is null then
    raise exception 'Document not found' using errcode = '23503';
  end if;
  if not public.posting_on() and v_status <> 'draft' then
    raise exception 'The document is % and cannot be changed', v_status using errcode = '55000';
  end if;
  if tg_op = 'UPDATE' and (to_jsonb(new) ->> tg_argv[1]) is distinct from (to_jsonb(old) ->> tg_argv[1]) then
    raise exception 'A line cannot move to another document' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  new := jsonb_populate_record(new, jsonb_build_object('shop_id', v_shop));
  return new;
end $$;

-- ---------------------------------------------------------------- Stock transfer
create table public.stock_transfer_header (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop_id() references public.shops(id) on delete cascade,
  doc_no text,
  doc_date date not null default current_date,
  from_godown_id uuid not null,
  to_godown_id uuid not null,
  two_step boolean not null default false,   -- Dispatched first, Received later
  remarks text,
  status public.doc_status not null default 'draft',
  total_qty numeric(18,3) not null default 0,
  total_value numeric(18,2) not null default 0,
  posted_at timestamptz,                      -- dispatched
  posted_by uuid references auth.users(id) on delete set null,
  received_at timestamptz,
  received_by uuid references auth.users(id) on delete set null,
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users(id) on delete set null,
  created_by_voice boolean not null default false,
  voice_transcript text,
  unique (id, shop_id),
  foreign key (from_godown_id, shop_id) references public.godowns(id, shop_id) on delete restrict,
  foreign key (to_godown_id, shop_id) references public.godowns(id, shop_id) on delete restrict
);
create unique index stock_transfer_doc_no on public.stock_transfer_header (shop_id, doc_no);
create index stock_transfer_list on public.stock_transfer_header (shop_id, doc_date desc);
select public.add_audit_columns('public.stock_transfer_header');
create trigger trg_doc_guard before insert or update or delete on public.stock_transfer_header
  for each row execute function public.trg_doc_guard('ST');

create table public.stock_transfer_lines (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  transfer_id uuid not null,
  line_no int not null,
  item_id uuid not null,
  from_godown_id uuid not null,
  from_sub_location_id uuid,
  to_godown_id uuid not null,
  to_sub_location_id uuid,
  qty numeric(18,3) not null check (qty > 0),
  uom_id uuid,
  unit_cost numeric(18,4),
  unique (id, shop_id),
  foreign key (transfer_id, shop_id) references public.stock_transfer_header(id, shop_id) on delete cascade,
  foreign key (item_id, shop_id) references public.items(id, shop_id) on delete restrict,
  foreign key (uom_id, shop_id) references public.uoms(id, shop_id) on delete restrict,
  foreign key (from_sub_location_id, from_godown_id) references public.sub_locations(id, godown_id) on delete restrict,
  foreign key (to_sub_location_id, to_godown_id) references public.sub_locations(id, godown_id) on delete restrict
);
create index stock_transfer_lines_doc on public.stock_transfer_lines (transfer_id, line_no);
select public.add_audit_columns('public.stock_transfer_lines');
create trigger trg_doc_child_guard before insert or update or delete on public.stock_transfer_lines
  for each row execute function public.trg_doc_child_guard('stock_transfer_header', 'transfer_id');

create or replace function public.trg_st_header()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not public.posting_on() then
    if not exists (select 1 from public.godowns where id = new.from_godown_id and is_active)
       or not exists (select 1 from public.godowns where id = new.to_godown_id and is_active) then
      raise exception 'Godown is inactive or not found' using errcode = '22023';
    end if;
  end if;
  if tg_op = 'UPDATE' then
    select coalesce(sum(qty), 0) into new.total_qty from public.stock_transfer_lines where transfer_id = new.id;
  else
    new.total_qty := 0; new.total_value := 0; new.received_at := null; new.received_by := null;
  end if;
  return new;
end $$;
create trigger trg_st_header before insert or update on public.stock_transfer_header
  for each row execute function public.trg_st_header();

create or replace function public.trg_st_header_godowns()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.stock_transfer_lines set
    from_godown_id = new.from_godown_id, to_godown_id = new.to_godown_id,
    from_sub_location_id = case when from_godown_id = new.from_godown_id then from_sub_location_id end,
    to_sub_location_id = case when to_godown_id = new.to_godown_id then to_sub_location_id end
  where transfer_id = new.id;
  return null;
end $$;
create trigger trg_st_header_godowns after update of from_godown_id, to_godown_id on public.stock_transfer_header
  for each row when (old.from_godown_id is distinct from new.from_godown_id or old.to_godown_id is distinct from new.to_godown_id)
  execute function public.trg_st_header_godowns();

create or replace function public.trg_st_line()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  h public.stock_transfer_header;
begin
  select * into h from public.stock_transfer_header where id = new.transfer_id;
  new.from_godown_id := h.from_godown_id;
  new.to_godown_id := h.to_godown_id;
  if new.line_no is null then
    select coalesce(max(line_no), 0) + 1 into new.line_no from public.stock_transfer_lines where transfer_id = h.id;
  end if;
  if new.uom_id is null then
    select uom_id into new.uom_id from public.items where id = new.item_id;
  end if;
  if not public.posting_on() then
    if not exists (select 1 from public.items where id = new.item_id and shop_id = h.shop_id and is_active) then
      raise exception 'Item is inactive or not found (line %)', new.line_no using errcode = '22023';
    end if;
    if new.from_sub_location_id is not null
       and not exists (select 1 from public.sub_locations where id = new.from_sub_location_id and godown_id = h.from_godown_id) then
      raise exception 'From rack does not belong to the source godown (line %)', new.line_no using errcode = '22023';
    end if;
    if new.to_sub_location_id is not null
       and not exists (select 1 from public.sub_locations where id = new.to_sub_location_id and godown_id = h.to_godown_id) then
      raise exception 'To rack does not belong to the destination godown (line %)', new.line_no using errcode = '22023';
    end if;
    if h.from_godown_id = h.to_godown_id
       and new.from_sub_location_id is not distinct from new.to_sub_location_id then
      raise exception 'Line %: source and destination are the same place', new.line_no using errcode = '22023';
    end if;
    new.unit_cost := null;
  end if;
  return new;
end $$;
create trigger trg_st_line before insert or update on public.stock_transfer_lines
  for each row execute function public.trg_st_line();

create or replace function public.trg_touch_parent()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  execute format('update public.%I set updated_at = now() where id = $1 and status = ''draft''', tg_argv[0])
    using (to_jsonb(coalesce(new, old)) ->> tg_argv[1])::uuid;
  return null;
end $$;
create trigger trg_st_line_totals after insert or update or delete on public.stock_transfer_lines
  for each row execute function public.trg_touch_parent('stock_transfer_header', 'transfer_id');

-- ---------------------------------------------------------------- Stock adjustment
create table public.stock_adjustment_header (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop_id() references public.shops(id) on delete cascade,
  doc_no text,
  doc_date date not null default current_date,
  godown_id uuid not null,
  kind public.adjustment_kind not null default 'count',
  reason text not null check (length(trim(reason)) > 0),
  remarks text,
  status public.doc_status not null default 'draft',
  total_value numeric(18,2) not null default 0,   -- + gain / - loss at cost, set at posting
  posted_at timestamptz,                           -- approved
  posted_by uuid references auth.users(id) on delete set null,
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users(id) on delete set null,
  created_by_voice boolean not null default false,
  voice_transcript text,
  unique (id, shop_id),
  foreign key (godown_id, shop_id) references public.godowns(id, shop_id) on delete restrict
);
create unique index stock_adjustment_doc_no on public.stock_adjustment_header (shop_id, doc_no);
create index stock_adjustment_list on public.stock_adjustment_header (shop_id, doc_date desc);
select public.add_audit_columns('public.stock_adjustment_header');
create trigger trg_doc_guard before insert or update or delete on public.stock_adjustment_header
  for each row execute function public.trg_doc_guard('SA');

create table public.stock_adjustment_lines (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  adjustment_id uuid not null,
  line_no int not null,
  item_id uuid not null,
  godown_id uuid not null,
  sub_location_id uuid,
  counted_qty numeric(18,3) check (counted_qty >= 0),  -- count mode: the change is worked out at posting
  qty_change numeric(18,3) not null default 0,          -- + adds stock, - removes it
  unit_cost numeric(18,4) check (unit_cost >= 0),       -- for additions; blank = current average
  system_qty numeric(18,3),                             -- stock at the location when posted
  value numeric(18,2),
  unique (id, shop_id),
  constraint adjustment_line_qty check (counted_qty is not null or qty_change <> 0),
  foreign key (adjustment_id, shop_id) references public.stock_adjustment_header(id, shop_id) on delete cascade,
  foreign key (item_id, shop_id) references public.items(id, shop_id) on delete restrict,
  foreign key (sub_location_id, godown_id) references public.sub_locations(id, godown_id) on delete restrict
);
create index stock_adjustment_lines_doc on public.stock_adjustment_lines (adjustment_id, line_no);
select public.add_audit_columns('public.stock_adjustment_lines');
create trigger trg_doc_child_guard before insert or update or delete on public.stock_adjustment_lines
  for each row execute function public.trg_doc_child_guard('stock_adjustment_header', 'adjustment_id');

create or replace function public.trg_sa_header()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not public.posting_on() then
    if not exists (select 1 from public.godowns where id = new.godown_id and is_active) then
      raise exception 'Godown is inactive or not found' using errcode = '22023';
    end if;
    if tg_op = 'INSERT' then new.total_value := 0; else new.total_value := old.total_value; end if;
  end if;
  return new;
end $$;
create trigger trg_sa_header before insert or update on public.stock_adjustment_header
  for each row execute function public.trg_sa_header();

create or replace function public.trg_sa_header_godown()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.stock_adjustment_lines set godown_id = new.godown_id, sub_location_id = null
   where adjustment_id = new.id and godown_id <> new.godown_id;
  return null;
end $$;
create trigger trg_sa_header_godown after update of godown_id on public.stock_adjustment_header
  for each row when (old.godown_id is distinct from new.godown_id)
  execute function public.trg_sa_header_godown();

create or replace function public.trg_sa_line()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  h public.stock_adjustment_header;
begin
  select * into h from public.stock_adjustment_header where id = new.adjustment_id;
  new.godown_id := h.godown_id;
  if new.line_no is null then
    select coalesce(max(line_no), 0) + 1 into new.line_no from public.stock_adjustment_lines where adjustment_id = h.id;
  end if;
  if not public.posting_on() then
    if not exists (select 1 from public.items where id = new.item_id and shop_id = h.shop_id and is_active) then
      raise exception 'Item is inactive or not found (line %)', new.line_no using errcode = '22023';
    end if;
    if new.sub_location_id is not null
       and not exists (select 1 from public.sub_locations where id = new.sub_location_id and godown_id = h.godown_id) then
      raise exception 'Rack/shelf does not belong to the godown (line %)', new.line_no using errcode = '22023';
    end if;
    new.system_qty := null; new.value := null;
    if new.counted_qty is not null then new.qty_change := 0; end if;
  end if;
  return new;
end $$;
create trigger trg_sa_line before insert or update on public.stock_adjustment_lines
  for each row execute function public.trg_sa_line();

-- ---------------------------------------------------------------- Payments & receipts
create table public.supplier_payments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop_id() references public.shops(id) on delete cascade,
  doc_no text,
  doc_date date not null default current_date,
  supplier_id uuid not null,
  method public.pay_method not null default 'cash',
  bank_name text,
  cheque_no text,
  cheque_date date,
  reference text,
  amount numeric(18,2) not null check (amount > 0),
  is_refund boolean not null default false,       -- money received back from the supplier
  remarks text,
  status public.doc_status not null default 'draft',
  posted_at timestamptz,
  posted_by uuid references auth.users(id) on delete set null,
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users(id) on delete set null,
  unique (id, shop_id),
  constraint cheque_details check (method <> 'cheque' or (cheque_no is not null and length(trim(cheque_no)) > 0)),
  foreign key (supplier_id, shop_id) references public.suppliers(id, shop_id) on delete restrict
);
create unique index supplier_payments_doc_no on public.supplier_payments (shop_id, doc_no);
create index supplier_payments_list on public.supplier_payments (shop_id, doc_date desc);
create index supplier_payments_party on public.supplier_payments (shop_id, supplier_id);
select public.add_audit_columns('public.supplier_payments');
create trigger trg_doc_guard before insert or update or delete on public.supplier_payments
  for each row execute function public.trg_doc_guard('SP');

create table public.customer_receipts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null default public.current_shop_id() references public.shops(id) on delete cascade,
  doc_no text,
  doc_date date not null default current_date,
  customer_id uuid not null,
  method public.pay_method not null default 'cash',
  bank_name text,
  cheque_no text,
  cheque_date date,
  reference text,
  amount numeric(18,2) not null check (amount > 0),
  is_refund boolean not null default false,       -- money paid back to the customer
  remarks text,
  status public.doc_status not null default 'draft',
  posted_at timestamptz,
  posted_by uuid references auth.users(id) on delete set null,
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users(id) on delete set null,
  unique (id, shop_id),
  constraint cheque_details check (method <> 'cheque' or (cheque_no is not null and length(trim(cheque_no)) > 0)),
  foreign key (customer_id, shop_id) references public.customers(id, shop_id) on delete restrict
);
create unique index customer_receipts_doc_no on public.customer_receipts (shop_id, doc_no);
create index customer_receipts_list on public.customer_receipts (shop_id, doc_date desc);
create index customer_receipts_party on public.customer_receipts (shop_id, customer_id);
select public.add_audit_columns('public.customer_receipts');
create trigger trg_doc_guard before insert or update or delete on public.customer_receipts
  for each row execute function public.trg_doc_guard('CR');

-- Allocation of a payment to GRNs, or of a receipt to invoices. Unallocated = on account.
create table public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  payment_id uuid,
  receipt_id uuid,
  grn_id uuid,
  invoice_id uuid,
  amount numeric(18,2) not null check (amount > 0),
  constraint allocation_pair check (
    (payment_id is not null and grn_id is not null and receipt_id is null and invoice_id is null)
    or (receipt_id is not null and invoice_id is not null and payment_id is null and grn_id is null)),
  foreign key (payment_id, shop_id) references public.supplier_payments(id, shop_id) on delete cascade,
  foreign key (receipt_id, shop_id) references public.customer_receipts(id, shop_id) on delete cascade,
  foreign key (grn_id, shop_id) references public.grn_header(id, shop_id) on delete restrict,
  foreign key (invoice_id, shop_id) references public.sales_invoice_header(id, shop_id) on delete restrict
);
create unique index payment_allocations_payment on public.payment_allocations (payment_id, grn_id) where payment_id is not null;
create unique index payment_allocations_receipt on public.payment_allocations (receipt_id, invoice_id) where receipt_id is not null;
create index payment_allocations_grn on public.payment_allocations (grn_id) where grn_id is not null;
create index payment_allocations_invoice on public.payment_allocations (invoice_id) where invoice_id is not null;
select public.add_audit_columns('public.payment_allocations');

create or replace function public.trg_allocation()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_status public.doc_status;
  v_shop uuid;
  v_party uuid;
  v_refund boolean;
begin
  if coalesce(new.payment_id, old.payment_id) is not null then
    select status, shop_id, supplier_id, is_refund into v_status, v_shop, v_party, v_refund
      from public.supplier_payments where id = coalesce(new.payment_id, old.payment_id);
  else
    select status, shop_id, customer_id, is_refund into v_status, v_shop, v_party, v_refund
      from public.customer_receipts where id = coalesce(new.receipt_id, old.receipt_id);
  end if;
  if not public.posting_on() and v_status <> 'draft' then
    raise exception 'The document is % and cannot be changed', v_status using errcode = '55000';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  new.shop_id := v_shop;
  if v_refund then
    raise exception 'A refund is not allocated to documents' using errcode = '22023';
  end if;
  if new.grn_id is not null and not exists (
      select 1 from public.grn_header where id = new.grn_id and supplier_id = v_party and status = 'posted') then
    raise exception 'The GRN is not a posted GRN of this supplier' using errcode = '22023';
  end if;
  if new.invoice_id is not null and not exists (
      select 1 from public.sales_invoice_header where id = new.invoice_id and customer_id = v_party and status = 'posted') then
    raise exception 'The invoice is not a posted invoice of this customer' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger trg_allocation before insert or update or delete on public.payment_allocations
  for each row execute function public.trg_allocation();

-- ---------------------------------------------------------------- outstanding amounts
-- What is still owed on a posted GRN / invoice after returns and allocated payments.
create or replace function public.grn_outstanding(p_grn uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select h.net_amount
       - coalesce((select sum(r.net_amount) from public.purchase_return_header r where r.grn_id = h.id and r.status = 'posted'), 0)
       - coalesce((select sum(a.amount) from public.payment_allocations a join public.supplier_payments p on p.id = a.payment_id
                   where a.grn_id = h.id and p.status = 'posted'), 0)
  from public.grn_header h where h.id = p_grn
$$;

create or replace function public.invoice_outstanding(p_invoice uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select h.net_amount - h.amount_received
       - coalesce((select sum(r.net_amount) from public.sales_return_header r where r.invoice_id = h.id and r.status = 'posted'), 0)
       - coalesce((select sum(a.amount) from public.payment_allocations a join public.customer_receipts c on c.id = a.receipt_id
                   where a.invoice_id = h.id and c.status = 'posted'), 0)
  from public.sales_invoice_header h where h.id = p_invoice
$$;

-- Open documents of a party, oldest first (RLS of the caller applies to the list).
create or replace function public.open_documents(p_party_type text, p_party_id uuid)
returns table (doc_type text, doc_id uuid, doc_no text, doc_date date, due_date date, net_amount numeric, outstanding numeric)
language sql stable security invoker set search_path = public as $$
  select 'GRN', h.id, h.doc_no, h.doc_date, h.doc_date + s.payment_terms_days, h.net_amount, public.grn_outstanding(h.id)
  from public.grn_header h join public.suppliers s on s.id = h.supplier_id
  where p_party_type = 'supplier' and h.supplier_id = p_party_id and h.status = 'posted' and public.grn_outstanding(h.id) > 0
  union all
  select 'SI', h.id, h.doc_no, h.doc_date, h.doc_date + c.payment_terms_days, h.net_amount, public.invoice_outstanding(h.id)
  from public.sales_invoice_header h join public.customers c on c.id = h.customer_id
  where p_party_type = 'customer' and h.customer_id = p_party_id and h.status = 'posted' and public.invoice_outstanding(h.id) > 0
  order by 4, 3
$$;

-- ---------------------------------------------------------------- save drafts (RLS applies)
-- p_doc: {id?, doc_date, from_godown_id, to_godown_id, two_step, remarks, created_by_voice, voice_transcript}
-- p_lines: [{item_id, from_sub_location_id, to_sub_location_id, qty}]
create or replace function public.save_stock_transfer(p_doc jsonb, p_lines jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_id uuid := nullif(p_doc ->> 'id', '')::uuid;
begin
  if v_id is null then
    insert into public.stock_transfer_header (doc_date, from_godown_id, to_godown_id, two_step, remarks, created_by_voice, voice_transcript)
    values (coalesce((p_doc ->> 'doc_date')::date, current_date), (p_doc ->> 'from_godown_id')::uuid, (p_doc ->> 'to_godown_id')::uuid,
      coalesce((p_doc ->> 'two_step')::boolean, false), nullif(trim(p_doc ->> 'remarks'), ''),
      coalesce((p_doc ->> 'created_by_voice')::boolean, false), p_doc ->> 'voice_transcript')
    returning id into v_id;
  else
    update public.stock_transfer_header set
      doc_date = coalesce((p_doc ->> 'doc_date')::date, doc_date),
      from_godown_id = (p_doc ->> 'from_godown_id')::uuid,
      to_godown_id = (p_doc ->> 'to_godown_id')::uuid,
      two_step = coalesce((p_doc ->> 'two_step')::boolean, false),
      remarks = nullif(trim(p_doc ->> 'remarks'), '')
    where id = v_id and status = 'draft';
    if not found then
      raise exception 'Draft not found, or you cannot edit it' using errcode = '42501';
    end if;
    delete from public.stock_transfer_lines where transfer_id = v_id;
  end if;
  insert into public.stock_transfer_lines (transfer_id, line_no, item_id, from_sub_location_id, to_sub_location_id, qty)
  select v_id, l.ord, (l.v ->> 'item_id')::uuid, nullif(l.v ->> 'from_sub_location_id', '')::uuid,
         nullif(l.v ->> 'to_sub_location_id', '')::uuid, (l.v ->> 'qty')::numeric
  from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as l(v, ord);
  return v_id;
end $$;

-- p_doc: {id?, doc_date, godown_id, kind, reason, remarks}; p_lines: [{item_id, sub_location_id, counted_qty | qty_change, unit_cost}]
create or replace function public.save_stock_adjustment(p_doc jsonb, p_lines jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_id uuid := nullif(p_doc ->> 'id', '')::uuid;
begin
  if v_id is null then
    insert into public.stock_adjustment_header (doc_date, godown_id, kind, reason, remarks, created_by_voice, voice_transcript)
    values (coalesce((p_doc ->> 'doc_date')::date, current_date), (p_doc ->> 'godown_id')::uuid,
      coalesce(nullif(p_doc ->> 'kind', ''), 'count')::public.adjustment_kind, coalesce(p_doc ->> 'reason', ''),
      nullif(trim(p_doc ->> 'remarks'), ''), coalesce((p_doc ->> 'created_by_voice')::boolean, false), p_doc ->> 'voice_transcript')
    returning id into v_id;
  else
    update public.stock_adjustment_header set
      doc_date = coalesce((p_doc ->> 'doc_date')::date, doc_date),
      godown_id = (p_doc ->> 'godown_id')::uuid,
      kind = coalesce(nullif(p_doc ->> 'kind', ''), 'count')::public.adjustment_kind,
      reason = coalesce(p_doc ->> 'reason', ''),
      remarks = nullif(trim(p_doc ->> 'remarks'), '')
    where id = v_id and status = 'draft';
    if not found then
      raise exception 'Draft not found, or you cannot edit it' using errcode = '42501';
    end if;
    delete from public.stock_adjustment_lines where adjustment_id = v_id;
  end if;
  insert into public.stock_adjustment_lines (adjustment_id, line_no, item_id, sub_location_id, counted_qty, qty_change, unit_cost)
  select v_id, l.ord, (l.v ->> 'item_id')::uuid, nullif(l.v ->> 'sub_location_id', '')::uuid,
         nullif(l.v ->> 'counted_qty', '')::numeric, coalesce(nullif(l.v ->> 'qty_change', '')::numeric, 0),
         nullif(l.v ->> 'unit_cost', '')::numeric
  from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality as l(v, ord);
  return v_id;
end $$;

-- Shared by supplier payments and customer receipts.
-- p_doc: {id?, doc_date, party_id, method, bank_name, cheque_no, cheque_date, reference, amount, is_refund, remarks}
-- p_allocations: [{doc_id, amount}] (GRN ids for payments, invoice ids for receipts)
create or replace function public._save_money_doc(p_kind text, p_doc jsonb, p_allocations jsonb)
returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_id uuid := nullif(p_doc ->> 'id', '')::uuid;
  v_table text := case p_kind when 'SP' then 'supplier_payments' else 'customer_receipts' end;
  v_party_col text := case p_kind when 'SP' then 'supplier_id' else 'customer_id' end;
  v_total numeric;
  v_amount numeric := (p_doc ->> 'amount')::numeric;
begin
  if v_id is null then
    execute format('insert into public.%I (doc_date, %I, method, bank_name, cheque_no, cheque_date, reference, amount, is_refund, remarks)
                    values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id', v_table, v_party_col)
      into v_id
      using coalesce((p_doc ->> 'doc_date')::date, current_date), (p_doc ->> 'party_id')::uuid,
            coalesce(nullif(p_doc ->> 'method', ''), 'cash')::public.pay_method, nullif(trim(p_doc ->> 'bank_name'), ''),
            nullif(trim(p_doc ->> 'cheque_no'), ''), nullif(p_doc ->> 'cheque_date', '')::date, nullif(trim(p_doc ->> 'reference'), ''),
            v_amount, coalesce((p_doc ->> 'is_refund')::boolean, false), nullif(trim(p_doc ->> 'remarks'), '');
  else
    execute format('update public.%I set doc_date = coalesce($2, doc_date), %I = $3, method = $4, bank_name = $5, cheque_no = $6,
                    cheque_date = $7, reference = $8, amount = $9, is_refund = $10, remarks = $11
                    where id = $1 and status = ''draft''', v_table, v_party_col)
      using v_id, (p_doc ->> 'doc_date')::date, (p_doc ->> 'party_id')::uuid,
            coalesce(nullif(p_doc ->> 'method', ''), 'cash')::public.pay_method, nullif(trim(p_doc ->> 'bank_name'), ''),
            nullif(trim(p_doc ->> 'cheque_no'), ''), nullif(p_doc ->> 'cheque_date', '')::date, nullif(trim(p_doc ->> 'reference'), ''),
            v_amount, coalesce((p_doc ->> 'is_refund')::boolean, false), nullif(trim(p_doc ->> 'remarks'), '');
    get diagnostics v_total = row_count;
    if v_total = 0 then
      raise exception 'Draft not found, or you cannot edit it' using errcode = '42501';
    end if;
    if p_kind = 'SP' then
      delete from public.payment_allocations where payment_id = v_id;
    else
      delete from public.payment_allocations where receipt_id = v_id;
    end if;
  end if;

  if p_kind = 'SP' then
    insert into public.payment_allocations (payment_id, grn_id, amount)
    select v_id, (a ->> 'doc_id')::uuid, (a ->> 'amount')::numeric
    from jsonb_array_elements(coalesce(p_allocations, '[]'::jsonb)) a where coalesce((a ->> 'amount')::numeric, 0) > 0;
    select coalesce(sum(amount), 0) into v_total from public.payment_allocations where payment_id = v_id;
  else
    insert into public.payment_allocations (receipt_id, invoice_id, amount)
    select v_id, (a ->> 'doc_id')::uuid, (a ->> 'amount')::numeric
    from jsonb_array_elements(coalesce(p_allocations, '[]'::jsonb)) a where coalesce((a ->> 'amount')::numeric, 0) > 0;
    select coalesce(sum(amount), 0) into v_total from public.payment_allocations where receipt_id = v_id;
  end if;
  if v_total > v_amount then
    raise exception 'Allocated % is more than the amount %', v_total, v_amount using errcode = '22023';
  end if;
  return v_id;
end $$;

create or replace function public.save_supplier_payment(p_doc jsonb, p_allocations jsonb)
returns uuid language sql security invoker set search_path = public as $$
  select public._save_money_doc('SP', p_doc, p_allocations)
$$;
create or replace function public.save_customer_receipt(p_doc jsonb, p_allocations jsonb)
returns uuid language sql security invoker set search_path = public as $$
  select public._save_money_doc('CR', p_doc, p_allocations)
$$;

-- ---------------------------------------------------------------- posting
create or replace function public.post_stock_transfer(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  h public.stock_transfer_header;
  s public.settings;
  l record;
  v_rate numeric;
  v_value numeric := 0;
begin
  select * into h from public.stock_transfer_header where id = p_id for update;
  if h.id is null or not public.can_access_shop(h.shop_id) then
    raise exception 'Transfer not found' using errcode = 'P0002';
  end if;
  if not public.has_perm('stock_transfer', 'post') then
    raise exception 'You do not have the Post right for Stock Transfer' using errcode = '42501';
  end if;
  if not public.can_use_godown(h.from_godown_id) or (not h.two_step and not public.can_use_godown(h.to_godown_id)) then
    raise exception 'You do not have access to this godown' using errcode = '42501';
  end if;
  if h.status <> 'draft' then
    raise exception 'Transfer % is already %', h.doc_no, h.status using errcode = '55000';
  end if;
  if not exists (select 1 from public.stock_transfer_lines where transfer_id = p_id) then
    raise exception 'Add at least one line before posting' using errcode = '22023';
  end if;

  select * into s from public.settings where shop_id = h.shop_id;
  perform set_config('shopstock.posting', 'on', true);
  for l in select * from public.stock_transfer_lines where transfer_id = p_id order by item_id, line_no loop
    v_rate := public._stock_move(h.shop_id, l.item_id, h.from_godown_id, l.from_sub_location_id, -l.qty, null,
      'ST', h.id, h.doc_no, h.doc_date, l.id, s.allow_negative_stock);
    update public.stock_transfer_lines set unit_cost = v_rate where id = l.id;
    v_value := v_value + round(l.qty * v_rate, 2);
    if not h.two_step then
      perform public._stock_move(h.shop_id, l.item_id, h.to_godown_id, l.to_sub_location_id, l.qty, v_rate,
        'ST', h.id, h.doc_no, h.doc_date, l.id, true);
    end if;
  end loop;
  update public.stock_transfer_header
     set status = 'posted', posted_at = now(), posted_by = auth.uid(), total_value = v_value,
         received_at = case when two_step then null else now() end,
         received_by = case when two_step then null else auth.uid() end
   where id = p_id;
  perform set_config('shopstock.posting', 'off', true);
  return h.doc_no;
end $$;

-- Second step of a two-step transfer: goods arrive at the destination.
create or replace function public.receive_stock_transfer(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  h public.stock_transfer_header;
  l record;
begin
  select * into h from public.stock_transfer_header where id = p_id for update;
  if h.id is null or not public.can_access_shop(h.shop_id) then
    raise exception 'Transfer not found' using errcode = 'P0002';
  end if;
  if not public.has_perm('stock_transfer', 'post') then
    raise exception 'You do not have the Post right for Stock Transfer' using errcode = '42501';
  end if;
  if not public.can_use_godown(h.to_godown_id) then
    raise exception 'You do not have access to the receiving godown' using errcode = '42501';
  end if;
  if h.status <> 'posted' or h.received_at is not null then
    raise exception 'Transfer % is not waiting to be received', h.doc_no using errcode = '55000';
  end if;
  perform set_config('shopstock.posting', 'on', true);
  for l in select * from public.stock_transfer_lines where transfer_id = p_id order by item_id, line_no loop
    perform public._stock_move(h.shop_id, l.item_id, h.to_godown_id, l.to_sub_location_id, l.qty, l.unit_cost,
      'ST', h.id, h.doc_no, current_date, l.id, true);
  end loop;
  update public.stock_transfer_header set received_at = now(), received_by = auth.uid() where id = p_id;
  perform set_config('shopstock.posting', 'off', true);
  return h.doc_no;
end $$;

create or replace function public.post_stock_adjustment(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  h public.stock_adjustment_header;
  s public.settings;
  l record;
  v_sys numeric;
  v_change numeric;
  v_rate numeric;
  v_total numeric := 0;
begin
  select * into h from public.stock_adjustment_header where id = p_id for update;
  if h.id is null or not public.can_access_shop(h.shop_id) then
    raise exception 'Adjustment not found' using errcode = 'P0002';
  end if;
  if not public.has_perm('stock_adjustment', 'post') then
    raise exception 'You do not have the right to approve stock adjustments' using errcode = '42501';
  end if;
  if not public.can_use_godown(h.godown_id) then
    raise exception 'You do not have access to this godown' using errcode = '42501';
  end if;
  if h.status <> 'draft' then
    raise exception 'Adjustment % is already %', h.doc_no, h.status using errcode = '55000';
  end if;
  if not exists (select 1 from public.stock_adjustment_lines where adjustment_id = p_id) then
    raise exception 'Add at least one line before posting' using errcode = '22023';
  end if;

  select * into s from public.settings where shop_id = h.shop_id;
  perform set_config('shopstock.posting', 'on', true);
  for l in select * from public.stock_adjustment_lines where adjustment_id = p_id order by item_id, line_no loop
    -- Lock the location row so a count compares against a stable balance.
    insert into public.stock_balance (shop_id, item_id, godown_id, sub_location_id, qty)
    values (h.shop_id, l.item_id, h.godown_id, l.sub_location_id, 0)
    on conflict (item_id, godown_id, loc_key) do nothing;
    select qty into v_sys from public.stock_balance
     where item_id = l.item_id and godown_id = h.godown_id
       and loc_key = coalesce(l.sub_location_id, '00000000-0000-0000-0000-000000000000'::uuid)
     for update;
    v_change := case when l.counted_qty is not null then l.counted_qty - v_sys else l.qty_change end;
    v_rate := null;
    if v_change > 0 then
      v_rate := public._stock_move(h.shop_id, l.item_id, h.godown_id, l.sub_location_id, v_change, l.unit_cost,
        'SA', h.id, h.doc_no, h.doc_date, l.id, true);
    elsif v_change < 0 then
      v_rate := public._stock_move(h.shop_id, l.item_id, h.godown_id, l.sub_location_id, v_change, null,
        'SA', h.id, h.doc_no, h.doc_date, l.id, s.allow_negative_stock);
    end if;
    update public.stock_adjustment_lines
       set system_qty = v_sys, qty_change = v_change, unit_cost = coalesce(v_rate, unit_cost),
           value = round(v_change * coalesce(v_rate, 0), 2)
     where id = l.id;
    v_total := v_total + round(v_change * coalesce(v_rate, 0), 2);
  end loop;
  update public.stock_adjustment_header set status = 'posted', posted_at = now(), posted_by = auth.uid(), total_value = v_total
   where id = p_id;
  perform set_config('shopstock.posting', 'off', true);
  return h.doc_no;
end $$;

-- Posts a supplier payment (p_kind SP) or customer receipt (CR).
create or replace function public._post_money_doc(p_kind text, p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_iface text := case p_kind when 'SP' then 'supplier_payment' else 'customer_receipt' end;
  v_doc record;
  v_party uuid;
  a record;
  v_out numeric;
  v_alloc numeric;
  v_narr text;
begin
  if p_kind = 'SP' then
    select id, shop_id, doc_no, doc_date, supplier_id as party_id, method, cheque_no, bank_name, amount, is_refund, status
      into v_doc from public.supplier_payments where id = p_id for update;
  else
    select id, shop_id, doc_no, doc_date, customer_id as party_id, method, cheque_no, bank_name, amount, is_refund, status
      into v_doc from public.customer_receipts where id = p_id for update;
  end if;
  if v_doc.id is null or not public.can_access_shop(v_doc.shop_id) then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  if not public.has_perm(v_iface, 'post') then
    raise exception 'You do not have the Post right for this document' using errcode = '42501';
  end if;
  if v_doc.status <> 'draft' then
    raise exception '% is already %', v_doc.doc_no, v_doc.status using errcode = '55000';
  end if;
  if p_kind = 'SP' and not exists (select 1 from public.suppliers where id = v_doc.party_id and is_active)
     or p_kind = 'CR' and not exists (select 1 from public.customers where id = v_doc.party_id and is_active) then
    raise exception 'The party is inactive' using errcode = '22023';
  end if;

  -- Check each allocation against what is still open; lock the documents in a fixed order.
  v_alloc := 0;
  for a in
    select al.id, coalesce(al.grn_id, al.invoice_id) as target, al.amount
    from public.payment_allocations al
    where (p_kind = 'SP' and al.payment_id = p_id) or (p_kind = 'CR' and al.receipt_id = p_id)
    order by 2
  loop
    if p_kind = 'SP' then
      perform 1 from public.grn_header where id = a.target for update;
      v_out := public.grn_outstanding(a.target);
    else
      perform 1 from public.sales_invoice_header where id = a.target for update;
      v_out := public.invoice_outstanding(a.target);
    end if;
    if a.amount > v_out then
      raise exception 'Allocation of % is more than the % still open on %', a.amount, v_out,
        (select doc_no from public.grn_header where id = a.target union all select doc_no from public.sales_invoice_header where id = a.target)
        using errcode = '22023';
    end if;
    v_alloc := v_alloc + a.amount;
  end loop;
  if v_alloc > v_doc.amount then
    raise exception 'Allocated % is more than the amount %', v_alloc, v_doc.amount using errcode = '22023';
  end if;

  perform set_config('shopstock.posting', 'on', true);
  if p_kind = 'SP' then
    update public.supplier_payments set status = 'posted', posted_at = now(), posted_by = auth.uid() where id = p_id;
  else
    update public.customer_receipts set status = 'posted', posted_at = now(), posted_by = auth.uid() where id = p_id;
  end if;

  v_narr := concat_ws(' ',
    case when v_doc.is_refund then 'Refund' when p_kind = 'SP' then 'Payment' else 'Receipt' end,
    '(' || v_doc.method::text || ')', 'chq ' || v_doc.cheque_no, v_doc.bank_name);
  -- Supplier payment: Dr supplier (refund from supplier: Cr). Customer receipt: Cr customer (refund to customer: Dr).
  insert into public.party_ledger (shop_id, party_type, party_id, doc_type, doc_id, doc_no, doc_date, debit, credit, narration, created_by)
  values (v_doc.shop_id, case p_kind when 'SP' then 'supplier' else 'customer' end, v_doc.party_id, p_kind, v_doc.id, v_doc.doc_no, v_doc.doc_date,
    case when (p_kind = 'SP') <> v_doc.is_refund then v_doc.amount else 0 end,
    case when (p_kind = 'SP') <> v_doc.is_refund then 0 else v_doc.amount end,
    v_narr, auth.uid());
  perform set_config('shopstock.posting', 'off', true);
  return v_doc.doc_no;
end $$;

create or replace function public.post_payment(p_id uuid)
returns text language sql security definer set search_path = public as $$ select public._post_money_doc('SP', p_id) $$;
create or replace function public.post_receipt(p_id uuid)
returns text language sql security definer set search_path = public as $$ select public._post_money_doc('CR', p_id) $$;

-- Cancel a draft of any document type (needs the Delete right on it).
create or replace function public.cancel_document(p_doc_type text, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_table text;
  v_iface text;
  v_godown_col text := 'godown_id';
  v_shop uuid;
  v_status public.doc_status;
  v_godown uuid;
begin
  case p_doc_type
    when 'GRN' then v_table := 'grn_header'; v_iface := 'grn';
    when 'PR' then v_table := 'purchase_return_header'; v_iface := 'purchase_return';
    when 'SI' then v_table := 'sales_invoice_header'; v_iface := 'sales_invoice';
    when 'SR' then v_table := 'sales_return_header'; v_iface := 'sales_return';
    when 'ST' then v_table := 'stock_transfer_header'; v_iface := 'stock_transfer'; v_godown_col := 'from_godown_id';
    when 'SA' then v_table := 'stock_adjustment_header'; v_iface := 'stock_adjustment';
    when 'SP' then v_table := 'supplier_payments'; v_iface := 'supplier_payment'; v_godown_col := null;
    when 'CR' then v_table := 'customer_receipts'; v_iface := 'customer_receipt'; v_godown_col := null;
    else raise exception 'Unknown document type %', p_doc_type using errcode = '22023';
  end case;
  execute format('select shop_id, status, %s from public.%I where id = $1 for update',
                 coalesce(quote_ident(v_godown_col), 'null::uuid'), v_table)
    into v_shop, v_status, v_godown using p_id;
  if v_shop is null or not public.can_access_shop(v_shop) then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  if not public.has_perm(v_iface, 'delete') then
    raise exception 'You do not have the right to cancel this document' using errcode = '42501';
  end if;
  if v_godown is not null and not public.can_use_godown(v_godown) then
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

-- ---------------------------------------------------------------- ledger report & aging
-- Party ledger for a period: an opening row, the entries with a running balance (Dr positive), and nothing else.
create or replace function public.party_ledger_report(p_party_type text, p_party_id uuid, p_from date, p_to date)
returns table (seq bigint, doc_date date, doc_type text, doc_id uuid, doc_no text, narration text, debit numeric, credit numeric, balance numeric)
language sql stable security invoker set search_path = public as $$
  with opening as (
    select coalesce((
        select case when opening_balance_side = 'Dr' then opening_balance else -opening_balance end
        from public.suppliers where p_party_type = 'supplier' and id = p_party_id
        union all
        select case when opening_balance_side = 'Dr' then opening_balance else -opening_balance end
        from public.customers where p_party_type = 'customer' and id = p_party_id), 0)
      + coalesce((select sum(debit - credit) from public.party_ledger
                  where party_type = p_party_type and party_id = p_party_id and doc_date < p_from), 0) as bal
  ), rows as (
    select l.seq, l.doc_date, l.doc_type, l.doc_id, l.doc_no, l.narration, l.debit, l.credit
    from public.party_ledger l
    where l.party_type = p_party_type and l.party_id = p_party_id and l.doc_date between p_from and p_to
  )
  select 0::bigint, p_from, 'OPEN', null::uuid, null::text, 'Opening balance', null::numeric, null::numeric, (select bal from opening)
  union all
  select r.seq, r.doc_date, r.doc_type, r.doc_id, r.doc_no, r.narration, r.debit, r.credit,
         (select bal from opening) + sum(r.debit - r.credit) over (order by r.doc_date, r.seq)
  from rows r
  order by 2, 1
$$;

-- Aging per party (of the caller's current shop) as of a date. Amounts are what the party owes us (customers) or we owe them
-- (suppliers), so positive = open. Each open document keeps its own outstanding; credits that are
-- not tied to a document (on-account payments, opening credits) clear the oldest documents first,
-- so the buckets always add up to the ledger balance.
create or replace function public.party_aging(p_party_type text, p_as_of date default current_date)
returns table (party_id uuid, party_code text, party_name text, terms_days int, balance numeric,
               d0_30 numeric, d31_60 numeric, d61_90 numeric, d90_plus numeric, overdue numeric, due_7_days numeric)
language plpgsql volatile security definer set search_path = public as $$
declare
  p record;
  d record;
  v_sign int := case when p_party_type = 'customer' then 1 else -1 end;
  v_bal numeric;
  v_docs numeric;
  v_unalloc numeric;
  v_amt numeric;
  v_age int;
begin
  -- Definer so godown limits on GRNs/invoices do not hide documents and skew the buckets; the report right is checked here.
  if p_party_type not in ('supplier', 'customer') then
    raise exception 'Unknown party type %', p_party_type using errcode = '22023';
  end if;
  if not public.has_perm(case p_party_type when 'supplier' then 'rpt_payables_aging' else 'rpt_receivables_aging' end, 'view') then
    raise exception 'You do not have access to this report' using errcode = '42501';
  end if;
  for p in
    select s.id, s.code, s.name, s.payment_terms_days, s.opening_balance, s.opening_balance_side from public.suppliers s
     where p_party_type = 'supplier' and s.shop_id = public.current_shop_id()
    union all
    select c.id, c.code, c.name, c.payment_terms_days, c.opening_balance, c.opening_balance_side from public.customers c
     where p_party_type = 'customer' and c.shop_id = public.current_shop_id()
  loop
    v_bal := v_sign * (case when p.opening_balance_side = 'Dr' then p.opening_balance else -p.opening_balance end
             + coalesce((select sum(l.debit - l.credit) from public.party_ledger l
                         where l.party_type = p_party_type and l.party_id = p.id and l.doc_date <= p_as_of), 0));
    if v_bal = 0 and p.opening_balance = 0 then
      continue;
    end if;
    party_id := p.id; party_code := p.code; party_name := p.name; terms_days := p.payment_terms_days; balance := v_bal;
    d0_30 := 0; d31_60 := 0; d61_90 := 0; d90_plus := 0; overdue := 0; due_7_days := 0;

    if to_regclass('pg_temp._aging_docs') is null then
      create temp table _aging_docs (doc_date date, amt numeric) on commit drop;
    end if;
    delete from _aging_docs where true;  -- PostgREST runs with safeupdate
    -- Opening balance on the party's side counts as the oldest document.
    if v_sign * (case when p.opening_balance_side = 'Dr' then p.opening_balance else -p.opening_balance end) > 0 then
      insert into _aging_docs values ('1900-01-01', p.opening_balance);
    end if;
    insert into _aging_docs
    select h.doc_date, public.grn_outstanding(h.id) from public.grn_header h
     where p_party_type = 'supplier' and h.supplier_id = p.id and h.status = 'posted' and h.doc_date <= p_as_of
    union all
    select h.doc_date, public.invoice_outstanding(h.id) from public.sales_invoice_header h
     where p_party_type = 'customer' and h.customer_id = p.id and h.status = 'posted' and h.doc_date <= p_as_of;
    delete from _aging_docs where amt <= 0;

    select coalesce(sum(amt), 0) into v_docs from _aging_docs;
    v_unalloc := v_docs - v_bal;          -- > 0: free credits to clear oldest first; < 0: unexplained debit, treat as current
    for d in select * from _aging_docs order by doc_date loop
      v_amt := d.amt;
      if v_unalloc > 0 then
        v_amt := greatest(0, d.amt - v_unalloc);
        v_unalloc := v_unalloc - (d.amt - v_amt);
      end if;
      continue when v_amt = 0;
      v_age := p_as_of - d.doc_date;
      if v_age <= 30 then d0_30 := d0_30 + v_amt;
      elsif v_age <= 60 then d31_60 := d31_60 + v_amt;
      elsif v_age <= 90 then d61_90 := d61_90 + v_amt;
      else d90_plus := d90_plus + v_amt; end if;
      if d.doc_date + p.payment_terms_days < p_as_of then
        overdue := overdue + v_amt;
      elsif d.doc_date + p.payment_terms_days <= p_as_of + 7 then
        due_7_days := due_7_days + v_amt;
      end if;
    end loop;
    if v_unalloc < 0 then
      d0_30 := d0_30 - v_unalloc;
    end if;
    return next;
  end loop;
end $$;

-- ---------------------------------------------------------------- balance check covers Phase 5
alter function public.check_balances(uuid) rename to _check_balances_sales;
revoke execute on function public._check_balances_sales(uuid) from public, anon, authenticated;

create or replace function public.check_balances(p_shop uuid)
returns table (check_name text, ref text, expected numeric, actual numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require_shop_admin(p_shop);
  return query select * from public._check_balances_sales(p_shop);

  return query
  select 'st_stock_out', h.doc_no, h.total_qty, coalesce((select sum(qty_out) from public.stock_ledger s where s.doc_id = h.id), 0)
  from public.stock_transfer_header h
  where h.shop_id = p_shop and h.status = 'posted'
    and h.total_qty <> coalesce((select sum(qty_out) from public.stock_ledger s where s.doc_id = h.id), 0);

  return query
  select 'st_stock_in', h.doc_no, case when h.received_at is null then 0 else h.total_qty end,
         coalesce((select sum(qty_in) from public.stock_ledger s where s.doc_id = h.id), 0)
  from public.stock_transfer_header h
  where h.shop_id = p_shop and h.status = 'posted'
    and case when h.received_at is null then 0 else h.total_qty end
        <> coalesce((select sum(qty_in) from public.stock_ledger s where s.doc_id = h.id), 0);

  return query
  select 'sa_stock', h.doc_no, (select sum(qty_change) from public.stock_adjustment_lines where adjustment_id = h.id),
         coalesce((select sum(qty_in - qty_out) from public.stock_ledger s where s.doc_id = h.id), 0)
  from public.stock_adjustment_header h
  where h.shop_id = p_shop and h.status = 'posted'
    and (select sum(qty_change) from public.stock_adjustment_lines where adjustment_id = h.id)
        <> coalesce((select sum(qty_in - qty_out) from public.stock_ledger s where s.doc_id = h.id), 0);

  return query
  select 'sp_ledger', p.doc_no, p.amount, coalesce((select sum(debit + credit) from public.party_ledger l where l.doc_id = p.id), 0)
  from public.supplier_payments p
  where p.shop_id = p_shop and p.status = 'posted'
    and p.amount <> coalesce((select sum(debit + credit) from public.party_ledger l where l.doc_id = p.id), 0);

  return query
  select 'cr_ledger', r.doc_no, r.amount, coalesce((select sum(debit + credit) from public.party_ledger l where l.doc_id = r.id), 0)
  from public.customer_receipts r
  where r.shop_id = p_shop and r.status = 'posted'
    and r.amount <> coalesce((select sum(debit + credit) from public.party_ledger l where l.doc_id = r.id), 0);

  return query
  select 'over_allocated', h.doc_no, h.net_amount, h.net_amount - public.grn_outstanding(h.id)
  from public.grn_header h where h.shop_id = p_shop and h.status = 'posted' and public.grn_outstanding(h.id) < 0
    and exists (select 1 from public.payment_allocations a where a.grn_id = h.id);
end $$;

-- ---------------------------------------------------------------- RLS
alter table public.stock_transfer_header enable row level security;
alter table public.stock_transfer_lines enable row level security;
alter table public.stock_adjustment_header enable row level security;
alter table public.stock_adjustment_lines enable row level security;
alter table public.supplier_payments enable row level security;
alter table public.customer_receipts enable row level security;
alter table public.payment_allocations enable row level security;

create policy st_select on public.stock_transfer_header for select to authenticated
  using (public.can_access_shop(shop_id) and public.has_perm('stock_transfer', 'view')
         and (public.can_use_godown(from_godown_id) or public.can_use_godown(to_godown_id)));
create policy st_insert on public.stock_transfer_header for insert to authenticated
  with check (public.can_access_shop(shop_id) and public.can_use_godown(from_godown_id) and public.has_perm('stock_transfer', 'create')
              and status = 'draft');
create policy st_update on public.stock_transfer_header for update to authenticated
  using (public.can_access_shop(shop_id) and public.can_use_godown(from_godown_id) and status = 'draft'
         and (public.has_perm('stock_transfer', 'edit') or (public.has_perm('stock_transfer', 'create') and created_by = auth.uid())))
  with check (public.can_access_shop(shop_id) and public.can_use_godown(from_godown_id) and status = 'draft');
create policy st_lines_select on public.stock_transfer_lines for select to authenticated
  using (public.can_access_shop(shop_id) and exists (select 1 from public.stock_transfer_header h where h.id = transfer_id));
create policy st_lines_write on public.stock_transfer_lines for all to authenticated
  using (public.can_access_shop(shop_id) and exists (
           select 1 from public.stock_transfer_header h where h.id = transfer_id and h.status = 'draft'
             and (public.has_perm('stock_transfer', 'edit') or (public.has_perm('stock_transfer', 'create') and h.created_by = auth.uid()))))
  with check (public.can_access_shop(shop_id) and exists (
           select 1 from public.stock_transfer_header h where h.id = transfer_id and h.status = 'draft'
             and (public.has_perm('stock_transfer', 'edit') or (public.has_perm('stock_transfer', 'create') and h.created_by = auth.uid()))));

create policy sa_select on public.stock_adjustment_header for select to authenticated
  using (public.can_access_shop(shop_id) and public.can_use_godown(godown_id) and public.has_perm('stock_adjustment', 'view'));
create policy sa_insert on public.stock_adjustment_header for insert to authenticated
  with check (public.can_access_shop(shop_id) and public.can_use_godown(godown_id) and public.has_perm('stock_adjustment', 'create')
              and status = 'draft');
create policy sa_update on public.stock_adjustment_header for update to authenticated
  using (public.can_access_shop(shop_id) and public.can_use_godown(godown_id) and status = 'draft'
         and (public.has_perm('stock_adjustment', 'edit') or (public.has_perm('stock_adjustment', 'create') and created_by = auth.uid())))
  with check (public.can_access_shop(shop_id) and public.can_use_godown(godown_id) and status = 'draft');
create policy sa_lines_select on public.stock_adjustment_lines for select to authenticated
  using (public.can_access_shop(shop_id) and exists (select 1 from public.stock_adjustment_header h where h.id = adjustment_id));
create policy sa_lines_write on public.stock_adjustment_lines for all to authenticated
  using (public.can_access_shop(shop_id) and exists (
           select 1 from public.stock_adjustment_header h where h.id = adjustment_id and h.status = 'draft'
             and (public.has_perm('stock_adjustment', 'edit') or (public.has_perm('stock_adjustment', 'create') and h.created_by = auth.uid()))))
  with check (public.can_access_shop(shop_id) and exists (
           select 1 from public.stock_adjustment_header h where h.id = adjustment_id and h.status = 'draft'
             and (public.has_perm('stock_adjustment', 'edit') or (public.has_perm('stock_adjustment', 'create') and h.created_by = auth.uid()))));

create policy sp_select on public.supplier_payments for select to authenticated
  using (public.can_access_shop(shop_id) and public.has_perm('supplier_payment', 'view'));
create policy sp_insert on public.supplier_payments for insert to authenticated
  with check (public.can_access_shop(shop_id) and public.has_perm('supplier_payment', 'create') and status = 'draft');
create policy sp_update on public.supplier_payments for update to authenticated
  using (public.can_access_shop(shop_id) and status = 'draft'
         and (public.has_perm('supplier_payment', 'edit') or (public.has_perm('supplier_payment', 'create') and created_by = auth.uid())))
  with check (public.can_access_shop(shop_id) and status = 'draft');

create policy cr_select on public.customer_receipts for select to authenticated
  using (public.can_access_shop(shop_id) and public.has_perm('customer_receipt', 'view'));
create policy cr_insert on public.customer_receipts for insert to authenticated
  with check (public.can_access_shop(shop_id) and public.has_perm('customer_receipt', 'create') and status = 'draft');
create policy cr_update on public.customer_receipts for update to authenticated
  using (public.can_access_shop(shop_id) and status = 'draft'
         and (public.has_perm('customer_receipt', 'edit') or (public.has_perm('customer_receipt', 'create') and created_by = auth.uid())))
  with check (public.can_access_shop(shop_id) and status = 'draft');

create policy alloc_select on public.payment_allocations for select to authenticated
  using (public.can_access_shop(shop_id) and (
    exists (select 1 from public.supplier_payments p where p.id = payment_id)
    or exists (select 1 from public.customer_receipts r where r.id = receipt_id)));
create policy alloc_write on public.payment_allocations for all to authenticated
  using (public.can_access_shop(shop_id) and (
    exists (select 1 from public.supplier_payments p where p.id = payment_id and p.status = 'draft'
              and (public.has_perm('supplier_payment', 'edit') or (public.has_perm('supplier_payment', 'create') and p.created_by = auth.uid())))
    or exists (select 1 from public.customer_receipts r where r.id = receipt_id and r.status = 'draft'
              and (public.has_perm('customer_receipt', 'edit') or (public.has_perm('customer_receipt', 'create') and r.created_by = auth.uid())))))
  with check (public.can_access_shop(shop_id) and (
    exists (select 1 from public.supplier_payments p where p.id = payment_id and p.status = 'draft'
              and (public.has_perm('supplier_payment', 'edit') or (public.has_perm('supplier_payment', 'create') and p.created_by = auth.uid())))
    or exists (select 1 from public.customer_receipts r where r.id = receipt_id and r.status = 'draft'
              and (public.has_perm('customer_receipt', 'edit') or (public.has_perm('customer_receipt', 'create') and r.created_by = auth.uid())))));

drop policy party_ledger_select on public.party_ledger;
create policy party_ledger_select on public.party_ledger for select to authenticated
  using (public.can_access_shop(shop_id) and (
    (party_type = 'supplier' and (public.has_perm('suppliers', 'view') or public.has_perm('grn', 'view')
       or public.has_perm('purchase_return', 'view') or public.has_perm('supplier_payment', 'view')
       or public.has_perm('rpt_supplier_ledger', 'view') or public.has_perm('rpt_payables_aging', 'view')))
    or (party_type = 'customer' and (public.has_perm('customers', 'view') or public.has_perm('sales_invoice', 'view')
       or public.has_perm('sales_return', 'view') or public.has_perm('customer_receipt', 'view')
       or public.has_perm('rpt_customer_ledger', 'view') or public.has_perm('rpt_receivables_aging', 'view')))));

-- ---------------------------------------------------------------- grants
revoke execute on function public._save_money_doc(text, jsonb, jsonb), public._post_money_doc(text, uuid) from public, anon, authenticated;
grant execute on function public._save_money_doc(text, jsonb, jsonb) to authenticated;  -- invoker; RLS applies
revoke execute on function public.save_stock_transfer(jsonb, jsonb), public.save_stock_adjustment(jsonb, jsonb),
  public.save_supplier_payment(jsonb, jsonb), public.save_customer_receipt(jsonb, jsonb),
  public.post_stock_transfer(uuid), public.receive_stock_transfer(uuid), public.post_stock_adjustment(uuid),
  public.post_payment(uuid), public.post_receipt(uuid), public.cancel_document(text, uuid), public.check_balances(uuid),
  public.open_documents(text, uuid), public.party_ledger_report(text, uuid, date, date), public.party_aging(text, date),
  public.grn_outstanding(uuid), public.invoice_outstanding(uuid) from public, anon;
grant execute on function public.save_stock_transfer(jsonb, jsonb), public.save_stock_adjustment(jsonb, jsonb),
  public.save_supplier_payment(jsonb, jsonb), public.save_customer_receipt(jsonb, jsonb),
  public.post_stock_transfer(uuid), public.receive_stock_transfer(uuid), public.post_stock_adjustment(uuid),
  public.post_payment(uuid), public.post_receipt(uuid), public.cancel_document(text, uuid), public.check_balances(uuid),
  public.open_documents(text, uuid), public.party_ledger_report(text, uuid, date, date), public.party_aging(text, date) to authenticated;
