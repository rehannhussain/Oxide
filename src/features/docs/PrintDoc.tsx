import { useAuth } from '@/features/auth/AuthProvider'
import { formatDate } from '@/lib/utils'
import { useShopLogo } from './useShopLogo'

export interface PrintColumn { header: string; align?: 'right' }

/** A4 print layout of a document; hidden on screen, shown by window.print(). */
export function PrintDoc({ title, docNo, status, fields, columns, rows, totals, notes, signatures = ['Prepared by', 'Received by', 'Approved by'] }: {
  title: string
  docNo: string | null
  status: string
  fields: [string, React.ReactNode][]
  columns: PrintColumn[]
  rows: React.ReactNode[][]
  totals: [string, string][]
  notes?: string | null
  signatures?: string[]
}) {
  const { shop } = useAuth()
  const logo = useShopLogo()
  return (
    <div className="print-only text-[11px] text-black">
      <div className="flex items-start justify-between border-b border-black pb-2">
        <div className="flex items-start gap-3">
          {logo && <img src={logo} alt="" className="h-14 w-14 object-contain" />}
          <div>
          <div className="text-lg font-bold">{shop?.name}</div>
          <div>{shop?.address}</div>
          <div>{[shop?.phone && `Phone ${shop.phone}`, shop?.ntn && `NTN ${shop.ntn}`, shop?.strn && `STRN ${shop.strn}`].filter(Boolean).join('  ·  ')}</div>
          </div>
        </div>
        <div className="text-right">
          <div className="text-base font-bold uppercase">{title}</div>
          <div className="font-mono">{docNo ?? 'Unsaved'}</div>
          {status !== 'posted' && <div className="font-bold uppercase">{status}</div>}
        </div>
      </div>
      <div className="my-3 grid grid-cols-2 gap-x-8 gap-y-1">
        {fields.map(([k, v]) => (
          <div key={k} className="flex gap-2"><span className="w-32 shrink-0 text-gray-600">{k}</span><span>{v}</span></div>
        ))}
      </div>
      <table className="w-full border-collapse">
        <thead>
          <tr>{columns.map((c) => <th key={c.header} className={`border border-black px-1 py-0.5 ${c.align === 'right' ? 'text-right' : 'text-left'}`}>{c.header}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{r.map((cell, j) => <td key={j} className={`border border-black px-1 py-0.5 ${columns[j]?.align === 'right' ? 'text-right' : ''}`}>{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 ml-auto w-64">
        {totals.map(([k, v]) => <div key={k} className="flex justify-between"><span>{k}</span><span>{v}</span></div>)}
      </div>
      {notes && <p className="mt-3"><span className="text-gray-600">Remarks: </span>{notes}</p>}
      <div className="mt-16 grid grid-cols-3 gap-8 text-center">
        {signatures.map((s) => <div key={s} className="border-t border-black pt-1">{s}</div>)}
      </div>
      <div className="mt-4 text-[9px] text-gray-500">Printed {formatDate(new Date())}</div>
    </div>
  )
}
