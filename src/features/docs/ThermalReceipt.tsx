import { useAuth } from '@/features/auth/AuthProvider'
import { formatDateTime } from '@/lib/utils'
import { useShopLogo } from './useShopLogo'

export interface ReceiptLine { name: string; qty: string; rate: string; amount: string }

/** 80 mm thermal receipt; shown only when printing in thermal mode. */
export function ThermalReceipt({ title, docNo, status, party, lines, totals, footer }: {
  title: string
  docNo: string | null
  status: string
  party?: string
  lines: ReceiptLine[]
  totals: [string, string, boolean?][]
  footer?: string
}) {
  const { shop } = useAuth()
  const logo = useShopLogo()
  return (
    <div className="print-only thermal font-mono text-[11px] leading-tight text-black">
      <div className="text-center">
        {logo && <img src={logo} alt="" className="mx-auto mb-1 h-12 object-contain" />}
        <div className="text-sm font-bold">{shop?.name}</div>
        {shop?.address && <div>{shop.address}</div>}
        {shop?.phone && <div>Ph {shop.phone}</div>}
        {shop?.ntn && <div>NTN {shop.ntn}</div>}
        <div className="mt-1 font-bold uppercase">{title}{status !== 'posted' ? ` (${status})` : ''}</div>
        <div>{docNo ?? 'Unsaved'}</div>
        <div>{formatDateTime(new Date())}</div>
        {party && <div>{party}</div>}
      </div>
      <div className="my-1 border-t border-dashed border-black" />
      {lines.map((l, i) => (
        <div key={i} className="mb-0.5">
          <div>{l.name}</div>
          <div className="flex justify-between"><span>{l.qty} x {l.rate}</span><span>{l.amount}</span></div>
        </div>
      ))}
      <div className="my-1 border-t border-dashed border-black" />
      {totals.map(([k, v, bold]) => (
        <div key={k} className={`flex justify-between ${bold ? 'text-sm font-bold' : ''}`}><span>{k}</span><span>{v}</span></div>
      ))}
      <div className="my-1 border-t border-dashed border-black" />
      <div className="text-center">{footer ?? 'Thank you for your business'}</div>
    </div>
  )
}
