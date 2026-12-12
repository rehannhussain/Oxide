-- Phase fix: explicit API grants.
--
-- New hosted Supabase projects (from 30 May 2026, and all projects from
-- 30 Oct 2026) no longer grant table and sequence privileges in the public
-- schema to anon, authenticated and service_role by default. Our earlier
-- migrations relied on those defaults, so on a new project every API call
-- failed with "permission denied for table ...".
--
-- This migration grants exactly what a local `supabase start` database had
-- after migrations 001-014 (select/insert/update/delete only; RLS still
-- decides which rows). It is a no-op where the defaults still apply.
-- New tables in later migrations must carry their own grants; the default
-- privileges at the end cover authenticated and service_role.

-- Tables, views and sequences
grant select, insert on table public.assistant_log to authenticated;
grant select, insert, update, delete on table public.assistant_log to service_role;
grant select, insert, update, delete on table public.categories to anon, authenticated, service_role;
grant select, insert, update, delete on table public.customer_receipts to anon, authenticated, service_role;
grant select, insert, update, delete on table public.customers to anon, authenticated, service_role;
grant select, insert, update, delete on table public.doc_sequences to service_role;
grant select on table public.email_log to authenticated;
grant select, insert, update, delete on table public.email_log to service_role;
grant select, insert, update, delete on table public.godowns to anon, authenticated, service_role;
grant select, insert, update, delete on table public.grn_header to anon, authenticated, service_role;
grant select, insert, update, delete on table public.grn_lines to anon, authenticated, service_role;
grant select on table public.interfaces to authenticated;
grant select, insert, update, delete on table public.interfaces to service_role;
grant select, insert, update, delete on table public.item_alt_codes to anon, authenticated, service_role;
grant select, insert, update, delete on table public.item_costs to anon, authenticated, service_role;
grant select, insert, update, delete on table public.item_thresholds to anon, authenticated, service_role;
grant select, insert, update, delete on table public.items to anon, authenticated, service_role;
grant select on table public.login_audit to authenticated;
grant select, insert, update, delete on table public.login_audit to service_role;
grant select, usage on sequence public.login_audit_id_seq to anon, authenticated, service_role;
grant select, insert, update, delete on table public.party_ledger to anon, authenticated, service_role;
grant select, usage on sequence public.party_ledger_seq_seq to anon, authenticated, service_role;
grant select, insert, update, delete on table public.payment_allocations to anon, authenticated, service_role;
grant select on table public.permission_audit to authenticated;
grant select, insert, update, delete on table public.permission_audit to service_role;
grant select, usage on sequence public.permission_audit_id_seq to anon, authenticated, service_role;
grant select on table public.profiles to authenticated;
grant select, insert, update, delete on table public.profiles to service_role;
grant select, insert, update, delete on table public.purchase_return_header to anon, authenticated, service_role;
grant select, insert, update, delete on table public.purchase_return_lines to anon, authenticated, service_role;
grant select, insert, update, delete on table public.role_permissions to authenticated, service_role;
grant select, insert, update, delete on table public.roles to authenticated, service_role;
grant select, insert, update, delete on table public.sales_invoice_header to anon, authenticated, service_role;
grant select, insert, update, delete on table public.sales_invoice_lines to anon, authenticated, service_role;
grant select, insert, update, delete on table public.sales_return_header to anon, authenticated, service_role;
grant select, insert, update, delete on table public.sales_return_lines to anon, authenticated, service_role;
grant select, insert, update, delete on table public.settings to authenticated, service_role;
grant select, insert, update, delete on table public.shops to authenticated, service_role;
grant select, insert, update, delete on table public.stock_adjustment_header to anon, authenticated, service_role;
grant select, insert, update, delete on table public.stock_adjustment_lines to anon, authenticated, service_role;
grant select, insert, update, delete on table public.stock_balance to anon, authenticated, service_role;
grant select, insert, update, delete on table public.stock_ledger to anon, authenticated, service_role;
grant select, usage on sequence public.stock_ledger_seq_seq to anon, authenticated, service_role;
grant select, insert, update, delete on table public.stock_transfer_header to anon, authenticated, service_role;
grant select, insert, update, delete on table public.stock_transfer_lines to anon, authenticated, service_role;
grant select, insert, update, delete on table public.sub_locations to anon, authenticated, service_role;
grant select, insert, update, delete on table public.supplier_payments to anon, authenticated, service_role;
grant select, insert, update, delete on table public.suppliers to anon, authenticated, service_role;
grant select, insert, update, delete on table public.uoms to anon, authenticated, service_role;
grant select, insert, update, delete on table public.user_godowns to anon, authenticated, service_role;
grant select, insert, update, delete on table public.user_permission_overrides to authenticated, service_role;
grant select, insert, update, delete on table public.v_current_stock to anon, authenticated, service_role;

-- Functions (EXECUTE was also granted by default; keep the same set)
grant execute on function public._ai_can(p_iface text, p_action perm_action) to authenticated, service_role;
grant execute on function public._ai_card(p_type text, p_id uuid, p_warnings jsonb) to authenticated, service_role;
grant execute on function public._ai_godown(p_q text) to authenticated, service_role;
grant execute on function public._ai_home_rack(p_item uuid, p_godown uuid) to authenticated, service_role;
grant execute on function public._ai_match(p_kind text, p_q text) to authenticated, service_role;
grant execute on function public._ai_pick_racks(p_item uuid, p_godown uuid, p_qty numeric) to authenticated, service_role;
grant execute on function public._ai_problem(p_line integer, p_what text, p_res jsonb) to anon, authenticated, service_role;
grant execute on function public._ai_rack(p_godown uuid, p_q text) to authenticated, service_role;
grant execute on function public._ai_require(p_iface text, p_action perm_action) to authenticated, service_role;
grant execute on function public._ai_resolve(p_kind text, p_q text) to authenticated, service_role;
grant execute on function public._alt_code_parse(p text) to anon, authenticated, service_role;
grant execute on function public._check_balances_purchase(p_shop uuid) to service_role;
grant execute on function public._check_balances_sales(p_shop uuid) to service_role;
grant execute on function public._line_amounts(p_qty numeric, p_price numeric, p_disc_pct numeric, p_tax_pct numeric, OUT gross numeric, OUT disc numeric, OUT tax numeric, OUT amount numeric) to anon, authenticated, service_role;
grant execute on function public._my_godowns(p_shop uuid) to service_role;
grant execute on function public._num(p jsonb, k text, def numeric) to authenticated, service_role;
grant execute on function public._post_money_doc(p_kind text, p_id uuid) to service_role;
grant execute on function public._require_shop_admin(p_shop uuid) to service_role;
grant execute on function public._rpt_shop(p_iface text) to service_role;
grant execute on function public._save_money_doc(p_kind text, p_doc jsonb, p_allocations jsonb) to authenticated, service_role;
grant execute on function public._stock_balance_add(p_shop uuid, p_item uuid, p_godown uuid, p_subloc uuid, p_delta numeric, p_allow_negative boolean) to service_role;
grant execute on function public._stock_move(p_shop uuid, p_item uuid, p_godown uuid, p_subloc uuid, p_qty numeric, p_rate numeric, p_doc_type text, p_doc_id uuid, p_doc_no text, p_doc_date date, p_line uuid, p_allow_negative boolean) to service_role;
grant execute on function public.add_audit_columns(p_table regclass) to service_role;
grant execute on function public.admin_unlock_user(p_user uuid) to anon, authenticated, service_role;
grant execute on function public.admin_update_user(p_user uuid, p_full_name text, p_role_id uuid, p_is_active boolean) to anon, authenticated, service_role;
grant execute on function public.ai_check_screen(p_screen text) to authenticated, service_role;
grant execute on function public.ai_context() to authenticated, service_role;
grant execute on function public.ai_create_draft_grn(p jsonb) to authenticated, service_role;
grant execute on function public.ai_create_draft_sales_invoice(p jsonb) to authenticated, service_role;
grant execute on function public.ai_create_draft_stock_transfer(p jsonb) to authenticated, service_role;
grant execute on function public.ai_find_document(p_query text, p_type text) to authenticated, service_role;
grant execute on function public.ai_get_item_price(p_item text) to authenticated, service_role;
grant execute on function public.ai_get_ledger(p_party text, p_type text, p_from date, p_to date) to authenticated, service_role;
grant execute on function public.ai_get_low_stock(p_godown text) to authenticated, service_role;
grant execute on function public.ai_get_party_balance(p_party text, p_type text) to authenticated, service_role;
grant execute on function public.ai_get_purchase_summary(p_from date, p_to date) to authenticated, service_role;
grant execute on function public.ai_get_sales_summary(p_from date, p_to date) to authenticated, service_role;
grant execute on function public.ai_get_stock(p_item text, p_godown text) to authenticated, service_role;
grant execute on function public.all_shops_summary(p_from date, p_to date) to authenticated, service_role;
grant execute on function public.apply_master_rls(p_table text, p_iface text) to service_role;
grant execute on function public.can_access_shop(p_shop uuid) to anon, authenticated, service_role;
grant execute on function public.can_manage_user(p_user uuid, p_action perm_action) to anon, authenticated, service_role;
grant execute on function public.can_use_godown(p_godown uuid) to anon, authenticated, service_role;
grant execute on function public.cancel_document(p_doc_type text, p_id uuid) to authenticated, service_role;
grant execute on function public.check_balances(p_shop uuid) to authenticated, service_role;
grant execute on function public.create_shop_settings() to anon, authenticated, service_role;
grant execute on function public.current_shop_id() to anon, authenticated, service_role;
grant execute on function public.customer_credit_status(p_customer uuid, p_extra numeric) to authenticated, service_role;
grant execute on function public.dashboard_extras(p_from date, p_to date, p_today date) to authenticated, service_role;
grant execute on function public.dashboard_summary(p_today date) to authenticated, service_role;
grant execute on function public.ensure_walkin_customer(p_shop uuid) to service_role;
grant execute on function public.get_party_balance(p_party_type text, p_party_id uuid) to authenticated, service_role;
grant execute on function public.grn_line_returned(p_grn_line uuid) to anon, authenticated, service_role;
grant execute on function public.grn_outstanding(p_grn uuid) to authenticated, service_role;
grant execute on function public.grn_returnable(p_grn uuid) to authenticated, service_role;
grant execute on function public.has_perm(p_interface text, p_action perm_action) to anon, authenticated, service_role;
grant execute on function public.import_items(p_rows jsonb, p_thresholds jsonb, p_dry_run boolean) to anon, authenticated, service_role;
grant execute on function public.import_parties(p_kind text, p_rows jsonb, p_dry_run boolean) to anon, authenticated, service_role;
grant execute on function public.invoice_line_returned(p_line uuid) to anon, authenticated, service_role;
grant execute on function public.invoice_outstanding(p_invoice uuid) to authenticated, service_role;
grant execute on function public.invoice_returnable(p_invoice uuid) to authenticated, service_role;
grant execute on function public.is_super_admin() to anon, authenticated, service_role;
grant execute on function public.low_stock_digest() to service_role;
grant execute on function public.my_alerts(p_today date) to authenticated, service_role;
grant execute on function public.my_permissions() to anon, authenticated, service_role;
grant execute on function public.my_profile() to anon, authenticated, service_role;
grant execute on function public.next_doc_no(p_shop uuid, p_doc_type text, p_date date) to service_role;
grant execute on function public.norm_code(p text) to anon, authenticated, service_role;
grant execute on function public.open_documents(p_party_type text, p_party_id uuid) to authenticated, service_role;
grant execute on function public.party_aging(p_party_type text, p_as_of date) to authenticated, service_role;
grant execute on function public.party_ledger_report(p_party_type text, p_party_id uuid, p_from date, p_to date) to authenticated, service_role;
grant execute on function public.post_grn(p_id uuid) to authenticated, service_role;
grant execute on function public.post_payment(p_id uuid) to authenticated, service_role;
grant execute on function public.post_purchase_return(p_id uuid) to authenticated, service_role;
grant execute on function public.post_receipt(p_id uuid) to authenticated, service_role;
grant execute on function public.post_sales_invoice(p_id uuid) to authenticated, service_role;
grant execute on function public.post_sales_return(p_id uuid) to authenticated, service_role;
grant execute on function public.post_stock_adjustment(p_id uuid) to authenticated, service_role;
grant execute on function public.post_stock_transfer(p_id uuid) to authenticated, service_role;
grant execute on function public.posting_on() to anon, authenticated, service_role;
grant execute on function public.rebuild_stock(p_shop uuid) to authenticated, service_role;
grant execute on function public.receive_stock_transfer(p_id uuid) to authenticated, service_role;
grant execute on function public.rpt_daily_sales(p_from date, p_to date) to authenticated, service_role;
grant execute on function public.rpt_low_stock(p_godown uuid) to authenticated, service_role;
grant execute on function public.rpt_purchase_analysis(p_from date, p_to date, p_group text) to authenticated, service_role;
grant execute on function public.rpt_sales_analysis(p_from date, p_to date, p_group text, p_report text) to authenticated, service_role;
grant execute on function public.rpt_slow_moving(p_days integer, p_as_of date, p_godown uuid) to authenticated, service_role;
grant execute on function public.rpt_stock_ledger(p_item uuid, p_godown uuid, p_from date, p_to date) to authenticated, service_role;
grant execute on function public.rpt_stock_summary(p_from date, p_to date, p_godown uuid) to authenticated, service_role;
grant execute on function public.run_low_stock_email() to service_role;
grant execute on function public.save_customer_receipt(p_doc jsonb, p_allocations jsonb) to authenticated, service_role;
grant execute on function public.save_grn(p_doc jsonb, p_lines jsonb) to authenticated, service_role;
grant execute on function public.save_purchase_return(p_doc jsonb, p_lines jsonb) to authenticated, service_role;
grant execute on function public.save_sales_invoice(p_doc jsonb, p_lines jsonb) to authenticated, service_role;
grant execute on function public.save_sales_return(p_doc jsonb, p_lines jsonb) to authenticated, service_role;
grant execute on function public.save_stock_adjustment(p_doc jsonb, p_lines jsonb) to authenticated, service_role;
grant execute on function public.save_stock_transfer(p_doc jsonb, p_lines jsonb) to authenticated, service_role;
grant execute on function public.save_supplier_payment(p_doc jsonb, p_allocations jsonb) to authenticated, service_role;
grant execute on function public.search_items(p_term text, p_limit integer, p_active_only boolean) to authenticated, service_role;
grant execute on function public.seed_default_roles(p_shop uuid) to service_role;
grant execute on function public.set_audit_columns() to anon, authenticated, service_role;
grant execute on function public.set_role_permissions(p_role uuid, p_perms jsonb) to anon, authenticated, service_role;
grant execute on function public.set_user_overrides(p_user uuid, p_overrides jsonb) to anon, authenticated, service_role;
grant execute on function public.storage_can_write(p_name text, p_remove boolean) to anon, authenticated, service_role;
grant execute on function public.switch_shop(p_shop uuid) to anon, authenticated, service_role;
grant execute on function public.trg_allocation() to anon, authenticated, service_role;
grant execute on function public.trg_category_depth() to anon, authenticated, service_role;
grant execute on function public.trg_doc_child_guard() to anon, authenticated, service_role;
grant execute on function public.trg_doc_guard() to anon, authenticated, service_role;
grant execute on function public.trg_grn_header() to anon, authenticated, service_role;
grant execute on function public.trg_grn_header_godown() to anon, authenticated, service_role;
grant execute on function public.trg_grn_line() to anon, authenticated, service_role;
grant execute on function public.trg_grn_line_totals() to anon, authenticated, service_role;
grant execute on function public.trg_item_category() to anon, authenticated, service_role;
grant execute on function public.trg_override_guard() to anon, authenticated, service_role;
grant execute on function public.trg_permission_audit() to anon, authenticated, service_role;
grant execute on function public.trg_pr_header() to anon, authenticated, service_role;
grant execute on function public.trg_pr_line() to anon, authenticated, service_role;
grant execute on function public.trg_pr_line_totals() to anon, authenticated, service_role;
grant execute on function public.trg_role_perm_shop() to anon, authenticated, service_role;
grant execute on function public.trg_sa_header() to anon, authenticated, service_role;
grant execute on function public.trg_sa_header_godown() to anon, authenticated, service_role;
grant execute on function public.trg_sa_line() to anon, authenticated, service_role;
grant execute on function public.trg_seed_default_roles() to anon, authenticated, service_role;
grant execute on function public.trg_shop_walkin() to anon, authenticated, service_role;
grant execute on function public.trg_shops_guard() to anon, authenticated, service_role;
grant execute on function public.trg_si_header() to anon, authenticated, service_role;
grant execute on function public.trg_si_header_godown() to anon, authenticated, service_role;
grant execute on function public.trg_si_line() to anon, authenticated, service_role;
grant execute on function public.trg_si_line_totals() to anon, authenticated, service_role;
grant execute on function public.trg_sr_header() to anon, authenticated, service_role;
grant execute on function public.trg_sr_line() to anon, authenticated, service_role;
grant execute on function public.trg_sr_line_totals() to anon, authenticated, service_role;
grant execute on function public.trg_st_header() to anon, authenticated, service_role;
grant execute on function public.trg_st_header_godowns() to anon, authenticated, service_role;
grant execute on function public.trg_st_line() to anon, authenticated, service_role;
grant execute on function public.trg_touch_parent() to anon, authenticated, service_role;

-- Future objects created by migrations (run as postgres)
alter default privileges for role postgres in schema public
  grant select, insert, update, delete on tables to authenticated, service_role;
alter default privileges for role postgres in schema public
  grant usage, select on sequences to authenticated, service_role;
