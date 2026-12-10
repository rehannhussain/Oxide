#!/usr/bin/env bash
# Posts many GRNs and purchase returns in parallel sessions against the local
# database and checks that document numbers never repeat and that stock,
# average cost and supplier balances add up. Run after `supabase start`.
# Usage: scripts/test-concurrency.sh [parallel=20]
set -euo pipefail
DB=${DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}
N=${1:-20}
q() { psql "$DB" -v ON_ERROR_STOP=1 -qtAX "$@"; }

# Each run uses a fresh shop so runs never collide.
CODE="C$(date +%s | tail -c 9)"
q <<SQL >/dev/null
do \$\$
declare v_shop uuid; v_user uuid := gen_random_uuid(); v_uom uuid;
begin
  insert into public.shops (code, name, doc_prefix) values ('$CODE', 'Concurrency test', 'CON') returning id into v_shop;
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'conc.$CODE@shopstock.local', '', now(), now(), now());
  insert into public.profiles (id, username, full_name, level, shop_id, must_change_password)
  values (v_user, 'conc.$CODE', 'Conc Admin', 'shop_admin', v_shop, false);
  insert into public.uoms (shop_id, code, name) values (v_shop, 'PCS', 'Pieces') returning id into v_uom;
  insert into public.godowns (shop_id, code, name) values (v_shop, 'G1', 'Main');
  insert into public.items (shop_id, code, name, uom_id) values (v_shop, 'C1', 'Item 1', v_uom), (v_shop, 'C2', 'Item 2', v_uom);
  insert into public.suppliers (shop_id, code, name) values (v_shop, 'S1', 'Supplier');
end \$\$;
SQL

USER_ID=$(q -c "select id from public.profiles where username = 'conc.$CODE'")
SQL_POST=$(cat <<SQL
begin;
select set_config('request.jwt.claims', json_build_object('sub', '$USER_ID', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.post_grn(public.save_grn(
  jsonb_build_object('supplier_id', (select id from public.suppliers where code = 'S1' and shop_id = public.current_shop_id()),
                     'godown_id', (select id from public.godowns where code = 'G1' and shop_id = public.current_shop_id())),
  (select jsonb_agg(jsonb_build_object('item_id', id, 'qty', 2, 'unit_price', 100 + (random() * 50)::int)) from (select id from public.items where shop_id = public.current_shop_id() order by code) i)));
commit;
SQL
)

echo "Posting $N GRNs in parallel..."
pids=()
for i in $(seq 1 "$N"); do
  (q -c "$SQL_POST" >/dev/null) & pids+=($!)
done
fail=0; for p in "${pids[@]}"; do wait "$p" || fail=$((fail+1)); done
echo "failed sessions: $fail"

echo "Posting 5 purchase returns (1 unit each) in parallel against the first GRN..."
SQL_RET=$(cat <<SQL
begin;
select set_config('request.jwt.claims', json_build_object('sub', '$USER_ID', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.post_purchase_return(public.save_purchase_return(
  jsonb_build_object('grn_id', (select id from public.grn_header where shop_id = public.current_shop_id() order by doc_no limit 1), 'reason', 'test'),
  (select jsonb_agg(jsonb_build_object('grn_line_id', id, 'qty', 1)) from public.grn_lines
     where grn_id = (select id from public.grn_header where shop_id = public.current_shop_id() order by doc_no limit 1) and line_no = 1)));
commit;
SQL
)
pids=()
for i in $(seq 1 5); do
  (q -c "$SQL_RET" >/dev/null 2>&1) & pids+=($!)
done
ok=0; for p in "${pids[@]}"; do wait "$p" && ok=$((ok+1)) || true; done
echo "returns posted: $ok of 5 (only 2 units were received on that line, so exactly 2 may succeed)"

echo "Posting $N cash sales of 3 x C2 in parallel (only $((2 * N)) in stock, so $((2 * N / 3)) can succeed)..."
SQL_SALE=$(cat <<SQL
begin;
select set_config('request.jwt.claims', json_build_object('sub', '$USER_ID', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.post_sales_invoice(public.save_sales_invoice(
  jsonb_build_object('godown_id', (select id from public.godowns where code = 'G1' and shop_id = public.current_shop_id()), 'payment_type', 'cash'),
  jsonb_build_array(jsonb_build_object('item_id', (select id from public.items where code = 'C2' and shop_id = public.current_shop_id()), 'qty', 3, 'unit_price', 200))));
commit;
SQL
)
pids=()
for i in $(seq 1 "$N"); do
  (q -c "$SQL_SALE" >/dev/null 2>&1) & pids+=($!)
done
sold=0; for p in "${pids[@]}"; do wait "$p" && sold=$((sold+1)) || true; done
echo "sales posted: $sold"

q <<SQL
select 'GRNs posted: ' || count(*) || ', distinct numbers: ' || count(distinct doc_no)
  from public.grn_header where shop_id = (select id from public.shops where code = '$CODE') and status = 'posted';
select 'stock C1: ' || coalesce(sum(qty), 0) || ' (expected ' || (2 * $N - 2) || ')' from public.stock_balance sb join public.items i on i.id = sb.item_id where i.code = 'C1' and i.shop_id = sb.shop_id and sb.shop_id = (select id from public.shops where code = '$CODE');
select '' where set_config('request.jwt.claims', json_build_object('sub', '$USER_ID', 'role', 'authenticated')::text, false) is null;
select 'balance check mismatches: ' || count(*) from public.check_balances((select id from public.shops where code = '$CODE'));
SQL

# Exit non-zero if anything is off.
q <<SQL
do \$\$
declare v_shop uuid := (select id from public.shops where code = '$CODE');
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '$USER_ID', 'role', 'authenticated')::text, true);
  if (select count(*) from public.grn_header where shop_id = v_shop and status = 'posted') <> $N
     or (select count(distinct doc_no) from public.grn_header where shop_id = v_shop) <> (select count(*) from public.grn_header where shop_id = v_shop)
     or (select count(*) from public.purchase_return_header where shop_id = v_shop and status = 'posted') <> 2
     or (select count(*) from public.sales_invoice_header where shop_id = v_shop and status = 'posted') <> (2 * $N / 3)
     or exists (select 1 from public.stock_balance where shop_id = v_shop and qty < 0)
     or (select count(distinct doc_no) from public.sales_invoice_header where shop_id = v_shop) <> (select count(*) from public.sales_invoice_header where shop_id = v_shop)
     or exists (select 1 from public.check_balances(v_shop)) then
    raise exception 'CONCURRENCY TEST FAILED';
  end if;
  raise notice 'CONCURRENCY TEST PASSED';
end \$\$;
SQL
