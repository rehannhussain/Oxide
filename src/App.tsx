import { Route, Routes } from 'react-router-dom'
import { AppShell } from '@/components/layout/AppShell'
import { RequireAuth, RequirePerm, RequireSuperAdmin } from '@/features/auth/guards'
import { LoginPage } from '@/pages/LoginPage'
import { ForceChangePasswordPage } from '@/pages/ForceChangePasswordPage'
import { ProfilePage } from '@/pages/ProfilePage'
import { HomeRedirect } from '@/pages/HomeRedirect'
import { AccessDeniedPage } from '@/pages/AccessDeniedPage'
import { ComingSoonPage } from '@/pages/ComingSoonPage'
import { AllShopsPage } from '@/features/admin/AllShopsPage'
import { ShopsPage } from '@/features/admin/ShopsPage'
import { UsersPage } from '@/features/admin/UsersPage'
import { RolesPage } from '@/features/admin/RolesPage'
import { LoginAuditPage } from '@/features/admin/LoginAuditPage'
import { AssistantLogPage } from '@/features/admin/AssistantLogPage'
import { ALL_NAV_ITEMS } from '@/lib/nav'
import { CategoriesPage, GodownsPage, SubLocationsPage, UomsPage } from '@/features/masters/SimpleMasters'
import { CustomersPage, SuppliersPage } from '@/features/masters/PartiesPages'
import { ItemsPage } from '@/features/masters/ItemsPage'
import { SettingsPage } from '@/features/settings/SettingsPage'
import { GrnListPage, PurchaseReturnListPage } from '@/features/purchase/PurchaseLists'
import { GrnFormPage } from '@/features/purchase/GrnFormPage'
import { PurchaseReturnFormPage } from '@/features/purchase/PurchaseReturnFormPage'
import { CurrentStockPage } from '@/features/reports/CurrentStockPage'
import { SalesInvoiceListPage, SalesReturnListPage } from '@/features/sales/SalesLists'
import { SalesInvoiceFormPage } from '@/features/sales/SalesInvoiceFormPage'
import { SalesReturnFormPage } from '@/features/sales/SalesReturnFormPage'
import { AdjustmentListPage, TransferListPage } from '@/features/stock/StockLists'
import { StockTransferFormPage } from '@/features/stock/StockTransferFormPage'
import { StockAdjustmentFormPage } from '@/features/stock/StockAdjustmentFormPage'
import { CustomerReceiptListPage, SupplierPaymentListPage } from '@/features/money/MoneyLists'
import { CustomerReceiptFormPage, SupplierPaymentFormPage } from '@/features/money/MoneyDocFormPage'
import { DashboardPage } from '@/features/dashboard/DashboardPage'
import { AdjustmentRegister, LocationStockReport, LowStockReport, SlowMovingReport, StockLedgerReport, StockSummaryReport, StockValuationReport, TransferRegister } from '@/features/reports/StockReports'
import { DailySalesReport, GrnRegister, GrossProfitReport, InvoiceRegister, PurchaseAnalysisReport, PurchaseReturnRegister, SalesAnalysisPage, SalesReturnRegister } from '@/features/reports/TradeReports'
import { CustomerLedgerPage, PayablesAgingPage, ReceivablesAgingPage, SupplierLedgerPage } from '@/features/reports/PartyReports'

/** Screens built so far. Everything else in the nav shows a "built in Phase N" placeholder. */
const BUILT: Record<string, React.ReactNode> = {
  users: <UsersPage />,
  roles: <RolesPage />,
  login_audit: <LoginAuditPage />,
  assistant_log: <AssistantLogPage />,
  items: <ItemsPage />,
  categories: <CategoriesPage />,
  uoms: <UomsPage />,
  suppliers: <SuppliersPage />,
  customers: <CustomersPage />,
  godowns: <GodownsPage />,
  sub_locations: <SubLocationsPage />,
  settings: <SettingsPage />,
  grn: <GrnListPage />,
  purchase_return: <PurchaseReturnListPage />,
  rpt_current_stock: <CurrentStockPage />,
  sales_invoice: <SalesInvoiceListPage />,
  sales_return: <SalesReturnListPage />,
  stock_transfer: <TransferListPage />,
  stock_adjustment: <AdjustmentListPage />,
  supplier_payment: <SupplierPaymentListPage />,
  customer_receipt: <CustomerReceiptListPage />,
  rpt_supplier_ledger: <SupplierLedgerPage />,
  rpt_payables_aging: <PayablesAgingPage />,
  rpt_customer_ledger: <CustomerLedgerPage />,
  rpt_receivables_aging: <ReceivablesAgingPage />,
  dashboard: <DashboardPage />,
  rpt_stock_ledger: <StockLedgerReport />,
  rpt_stock_summary: <StockSummaryReport />,
  rpt_low_stock: <LowStockReport />,
  rpt_location_stock: <LocationStockReport />,
  rpt_stock_valuation: <StockValuationReport />,
  rpt_slow_moving: <SlowMovingReport />,
  rpt_transfers: <TransferRegister />,
  rpt_adjustments: <AdjustmentRegister />,
  rpt_grn_register: <GrnRegister />,
  rpt_purchase_returns: <PurchaseReturnRegister />,
  rpt_purchase_analysis: <PurchaseAnalysisReport />,
  rpt_invoice_register: <InvoiceRegister />,
  rpt_sales_returns: <SalesReturnRegister />,
  rpt_sales_analysis: <SalesAnalysisPage />,
  rpt_daily_sales: <DailySalesReport />,
  rpt_gross_profit: <GrossProfitReport />,
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/change-password" element={<ForceChangePasswordPage />} />
      <Route element={<RequireAuth />}>
        <Route element={<AppShell />}>
          <Route index element={<HomeRedirect />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/system/shops" element={<RequireSuperAdmin><ShopsPage /></RequireSuperAdmin>} />
          <Route path="/system/all-shops" element={<RequireSuperAdmin><AllShopsPage /></RequireSuperAdmin>} />
          {ALL_NAV_ITEMS.map((item) => (
            <Route
              key={item.path}
              path={item.path}
              element={
                <RequirePerm iface={item.iface}>
                  {BUILT[item.iface] ?? <ComingSoonPage title={item.label} phase={item.phase} />}
                </RequirePerm>
              }
            />
          ))}
          <Route path="/txn/grn/:id" element={<RequirePerm iface="grn"><GrnFormPage /></RequirePerm>} />
          <Route path="/txn/purchase-returns/:id" element={<RequirePerm iface="purchase_return"><PurchaseReturnFormPage /></RequirePerm>} />
          <Route path="/txn/sales-invoices/:id" element={<RequirePerm iface="sales_invoice"><SalesInvoiceFormPage /></RequirePerm>} />
          <Route path="/txn/sales-returns/:id" element={<RequirePerm iface="sales_return"><SalesReturnFormPage /></RequirePerm>} />
          <Route path="/txn/transfers/:id" element={<RequirePerm iface="stock_transfer"><StockTransferFormPage /></RequirePerm>} />
          <Route path="/txn/adjustments/:id" element={<RequirePerm iface="stock_adjustment"><StockAdjustmentFormPage /></RequirePerm>} />
          <Route path="/txn/supplier-payments/:id" element={<RequirePerm iface="supplier_payment"><SupplierPaymentFormPage key="sp" /></RequirePerm>} />
          <Route path="/txn/customer-receipts/:id" element={<RequirePerm iface="customer_receipt"><CustomerReceiptFormPage key="cr" /></RequirePerm>} />
          <Route path="/access-denied" element={<AccessDeniedPage />} />
          <Route path="*" element={<HomeRedirect />} />
        </Route>
      </Route>
    </Routes>
  )
}
