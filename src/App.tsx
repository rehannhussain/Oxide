import { Route, Routes } from 'react-router-dom'
import { AppShell } from '@/components/layout/AppShell'
import { RequireAuth, RequirePerm, RequireSuperAdmin } from '@/features/auth/guards'
import { LoginPage } from '@/pages/LoginPage'
import { ForceChangePasswordPage } from '@/pages/ForceChangePasswordPage'
import { ProfilePage } from '@/pages/ProfilePage'
import { HomeRedirect } from '@/pages/HomeRedirect'
import { AccessDeniedPage } from '@/pages/AccessDeniedPage'
import { ComingSoonPage } from '@/pages/ComingSoonPage'
import { ShopsPage } from '@/features/admin/ShopsPage'
import { UsersPage } from '@/features/admin/UsersPage'
import { RolesPage } from '@/features/admin/RolesPage'
import { LoginAuditPage } from '@/features/admin/LoginAuditPage'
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

/** Screens built so far. Everything else in the nav shows a "built in Phase N" placeholder. */
const BUILT: Record<string, React.ReactNode> = {
  users: <UsersPage />,
  roles: <RolesPage />,
  login_audit: <LoginAuditPage />,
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
          <Route path="/access-denied" element={<AccessDeniedPage />} />
          <Route path="*" element={<HomeRedirect />} />
        </Route>
      </Route>
    </Routes>
  )
}
