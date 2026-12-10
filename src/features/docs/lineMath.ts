/** Line maths, identical to public._line_amounts in the database. */
export interface LineInput {
  qty: number
  unit_price: number
  discount_pct: number
  tax_pct: number
}
export interface LineAmounts {
  gross: number
  discount: number
  tax: number
  amount: number
}

/** Rounds half away from zero to 2 places, like Postgres numeric round(). */
export function round2(n: number): number {
  const s = Math.sign(n)
  return (s * Math.round(Math.abs(n) * 100 + 1e-9)) / 100
}

export function lineAmounts(l: LineInput): LineAmounts {
  const gross = round2((Number(l.qty) || 0) * (Number(l.unit_price) || 0))
  const discount = round2((gross * (Number(l.discount_pct) || 0)) / 100)
  const tax = round2(((gross - discount) * (Number(l.tax_pct) || 0)) / 100)
  return { gross, discount, tax, amount: round2(gross - discount + tax) }
}

export function docTotals(lines: LineInput[], freight = 0) {
  const t = lines.reduce(
    (acc, l) => {
      const a = lineAmounts(l)
      acc.gross += a.gross
      acc.discount += a.discount
      acc.tax += a.tax
      acc.qty += Number(l.qty) || 0
      return acc
    },
    { gross: 0, discount: 0, tax: 0, qty: 0 },
  )
  const gross = round2(t.gross)
  const discount = round2(t.discount)
  const tax = round2(t.tax)
  return { gross, discount, tax, freight: round2(freight), qty: t.qty, net: round2(gross - discount + tax + (Number(freight) || 0)) }
}
