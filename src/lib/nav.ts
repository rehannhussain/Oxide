import {
  ArrowLeftRight, BadgeDollarSign, Boxes, FileBarChart, FileInput, FileOutput,
  FolderTree, Gauge, History, MapPin, PackageMinus, PackagePlus, Receipt, Ruler, Scale,
  Settings, ShieldCheck, Store, Truck, Undo2, Users, Warehouse, Wallet, Mic, type LucideIcon,
 LayoutGrid } from 'lucide-react'

export interface NavItem {
  /** Interface code in the permission matrix ('__' prefix = Super Admin only). */
  iface: string
  label: string
  path: string
  icon: LucideIcon
  /** Phase in which the screen is built; earlier phases show a placeholder. */
  phase: number
}

export interface NavGroup {
  label: string
  items: NavItem[]
}

const R = FileBarChart

export const NAV: NavGroup[] = [
  { label: 'General', items: [{ iface: 'dashboard', label: 'Dashboard', path: '/dashboard', icon: Gauge, phase: 6 }] },
  {
    label: 'Masters',
    items: [
      { iface: 'items', label: 'Items', path: '/masters/items', icon: Boxes, phase: 2 },
      { iface: 'categories', label: 'Categories', path: '/masters/categories', icon: FolderTree, phase: 2 },
      { iface: 'uoms', label: 'Units of Measure', path: '/masters/uoms', icon: Ruler, phase: 2 },
      { iface: 'suppliers', label: 'Suppliers', path: '/masters/suppliers', icon: Truck, phase: 2 },
      { iface: 'customers', label: 'Customers', path: '/masters/customers', icon: Users, phase: 2 },
      { iface: 'godowns', label: 'Godowns', path: '/masters/godowns', icon: Warehouse, phase: 2 },
      { iface: 'sub_locations', label: 'Sub-locations', path: '/masters/sub-locations', icon: MapPin, phase: 2 },
    ],
  },
  {
    label: 'Transactions',
    items: [
      { iface: 'grn', label: 'GRN', path: '/txn/grn', icon: PackagePlus, phase: 3 },
      { iface: 'purchase_return', label: 'Purchase Return', path: '/txn/purchase-returns', icon: Undo2, phase: 3 },
      { iface: 'sales_invoice', label: 'Sales Invoice', path: '/txn/sales-invoices', icon: Receipt, phase: 4 },
      { iface: 'sales_return', label: 'Sales Return', path: '/txn/sales-returns', icon: PackageMinus, phase: 4 },
      { iface: 'stock_transfer', label: 'Stock Transfer', path: '/txn/transfers', icon: ArrowLeftRight, phase: 5 },
      { iface: 'stock_adjustment', label: 'Stock Adjustment', path: '/txn/adjustments', icon: Scale, phase: 5 },
      { iface: 'supplier_payment', label: 'Supplier Payment', path: '/txn/supplier-payments', icon: Wallet, phase: 5 },
      { iface: 'customer_receipt', label: 'Customer Receipt', path: '/txn/customer-receipts', icon: BadgeDollarSign, phase: 5 },
    ],
  },
  {
    label: 'Reports',
    items: [
      { iface: 'rpt_current_stock', label: 'Current Stock', path: '/reports/current-stock', icon: R, phase: 3 },
      { iface: 'rpt_stock_ledger', label: 'Stock Ledger', path: '/reports/stock-ledger', icon: R, phase: 6 },
      { iface: 'rpt_stock_summary', label: 'Stock Summary', path: '/reports/stock-summary', icon: R, phase: 6 },
      { iface: 'rpt_low_stock', label: 'Low Stock & Reorder', path: '/reports/low-stock', icon: R, phase: 6 },
      { iface: 'rpt_location_stock', label: 'Location Stock', path: '/reports/location-stock', icon: R, phase: 6 },
      { iface: 'rpt_stock_valuation', label: 'Stock Valuation', path: '/reports/stock-valuation', icon: R, phase: 6 },
      { iface: 'rpt_slow_moving', label: 'Slow-moving Items', path: '/reports/slow-moving', icon: R, phase: 6 },
      { iface: 'rpt_transfers', label: 'Transfer Register', path: '/reports/transfers', icon: R, phase: 6 },
      { iface: 'rpt_adjustments', label: 'Adjustment Register', path: '/reports/adjustments', icon: R, phase: 6 },
      { iface: 'rpt_grn_register', label: 'GRN Register', path: '/reports/grn-register', icon: FileInput, phase: 6 },
      { iface: 'rpt_purchase_returns', label: 'Purchase Returns', path: '/reports/purchase-returns', icon: R, phase: 6 },
      { iface: 'rpt_purchase_analysis', label: 'Purchase Analysis', path: '/reports/purchase-analysis', icon: R, phase: 6 },
      { iface: 'rpt_supplier_ledger', label: 'Supplier Ledger', path: '/reports/supplier-ledger', icon: R, phase: 5 },
      { iface: 'rpt_payables_aging', label: 'Payables Aging', path: '/reports/payables-aging', icon: R, phase: 5 },
      { iface: 'rpt_invoice_register', label: 'Invoice Register', path: '/reports/invoice-register', icon: FileOutput, phase: 6 },
      { iface: 'rpt_sales_returns', label: 'Sales Returns', path: '/reports/sales-returns', icon: R, phase: 6 },
      { iface: 'rpt_sales_analysis', label: 'Sales Analysis', path: '/reports/sales-analysis', icon: R, phase: 6 },
      { iface: 'rpt_customer_ledger', label: 'Customer Ledger', path: '/reports/customer-ledger', icon: R, phase: 5 },
      { iface: 'rpt_receivables_aging', label: 'Receivables Aging', path: '/reports/receivables-aging', icon: R, phase: 5 },
      { iface: 'rpt_daily_sales', label: 'Daily Sales / Cash Book', path: '/reports/daily-sales', icon: R, phase: 6 },
      { iface: 'rpt_gross_profit', label: 'Gross Profit', path: '/reports/gross-profit', icon: R, phase: 6 },
    ],
  },
  {
    label: 'Administration',
    items: [
      { iface: 'users', label: 'Users', path: '/admin/users', icon: Users, phase: 1 },
      { iface: 'roles', label: 'Roles & Permissions', path: '/admin/roles', icon: ShieldCheck, phase: 1 },
      { iface: 'login_audit', label: 'Login Audit', path: '/admin/login-audit', icon: History, phase: 1 },
      { iface: 'assistant_log', label: 'Assistant Log', path: '/admin/assistant-log', icon: Mic, phase: 7 },
      { iface: 'settings', label: 'Settings', path: '/admin/settings', icon: Settings, phase: 2 },
    ],
  },
]

export const SUPER_ADMIN_NAV: NavItem[] = [
  { iface: '__shops', label: 'Shops', path: '/system/shops', icon: Store, phase: 1 },
  { iface: '__all_shops', label: 'All shops', path: '/system/all-shops', icon: LayoutGrid, phase: 10 },
]

export const ALL_NAV_ITEMS = NAV.flatMap((g) => g.items)
