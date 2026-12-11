// Daily low-stock email: builds one email per shop and sends it through Resend.
// Kept free of Deno/Supabase imports so it can be unit-tested.

export interface DigestItem { code: string; name: string; godown: string; qty: number; min: number; reorder: number; uom: string | null }
export interface Digest { shop_id: string; shop_code: string; shop_name: string; email_to: string; currency: string; items: DigestItem[] }
export interface LogRow { shop_id: string; kind: 'low_stock'; sent_to: string | null; status: 'sent' | 'skipped' | 'failed'; items: number; detail: string | null }

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const qty = (n: number) => String(Number(Number(n).toFixed(3)))

/** Splits "a@x.com, b@y.com; c@z.com" and keeps the ones that look like addresses (at most 10). */
export function recipients(raw: string): string[] {
  return raw.split(/[,;\s]+/).map((s) => s.trim()).filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)).slice(0, 10)
}

export function buildEmail(d: Digest, today: string): { subject: string; html: string; text: string } {
  const out = d.items.filter((i) => Number(i.qty) <= 0).length
  const subject = `${d.shop_name}: ${d.items.length} item${d.items.length === 1 ? '' : 's'} low on stock${out ? ` (${out} out)` : ''} · ${today}`
  const rows = d.items.map((i) =>
    `<tr><td style="padding:4px 8px;font-family:monospace">${esc(i.code)}</td><td style="padding:4px 8px">${esc(i.name)}</td>` +
    `<td style="padding:4px 8px">${esc(i.godown)}</td>` +
    `<td style="padding:4px 8px;text-align:right;${Number(i.qty) <= 0 ? 'color:#b91c1c;font-weight:bold' : ''}">${qty(i.qty)} ${esc(i.uom ?? '')}</td>` +
    `<td style="padding:4px 8px;text-align:right">${qty(i.min)}</td><td style="padding:4px 8px;text-align:right">${Number(i.reorder) ? qty(i.reorder) : ''}</td></tr>`).join('')
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0f172a">
<p>Good morning. These items in <b>${esc(d.shop_name)}</b> are at or below their minimum level on ${esc(today)}.</p>
<table style="border-collapse:collapse" border="1" cellspacing="0"><thead style="background:#f1f5f9"><tr>
<th style="padding:4px 8px;text-align:left">Code</th><th style="padding:4px 8px;text-align:left">Item</th><th style="padding:4px 8px;text-align:left">Godown</th>
<th style="padding:4px 8px;text-align:right">In stock</th><th style="padding:4px 8px;text-align:right">Min</th><th style="padding:4px 8px;text-align:right">Reorder qty</th>
</tr></thead><tbody>${rows}</tbody></table>
<p style="color:#64748b;font-size:12px">Sent by ShopStock ERP. Turn this email off or change the address under Administration, then Settings.</p></div>`
  const text = [`Low stock in ${d.shop_name} on ${today}:`, ...d.items.map((i) => `${i.code} ${i.name} (${i.godown}): ${qty(i.qty)}, min ${qty(i.min)}`)].join('\n')
  return { subject, html, text }
}

/** Sends each digest (shops with no low items are skipped) and returns one log row per shop. */
export async function sendDigests(
  digests: Digest[],
  opts: { apiKey: string | undefined; from: string; today: string; fetchFn?: typeof fetch },
): Promise<LogRow[]> {
  const fetchFn = opts.fetchFn ?? fetch
  const logs: LogRow[] = []
  for (const d of digests) {
    const to = recipients(d.email_to ?? '')
    const base = { shop_id: d.shop_id, kind: 'low_stock' as const, sent_to: to.join(', ') || null, items: d.items.length }
    if (!to.length) { logs.push({ ...base, status: 'skipped', detail: 'No valid email address in Settings' }); continue }
    if (!d.items.length) { logs.push({ ...base, status: 'skipped', detail: 'Nothing is low on stock' }); continue }
    if (!opts.apiKey) { logs.push({ ...base, status: 'skipped', detail: 'Not sent: no email key (RESEND_API_KEY) on the server' }); continue }
    const mail = buildEmail(d, opts.today)
    try {
      const res = await fetchFn('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${opts.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: opts.from, to, subject: mail.subject, html: mail.html, text: mail.text }),
      })
      if (res.ok) logs.push({ ...base, status: 'sent', detail: null })
      else logs.push({ ...base, status: 'failed', detail: `Email service said ${res.status}: ${(await res.text()).slice(0, 300)}` })
    } catch (e) {
      logs.push({ ...base, status: 'failed', detail: `Could not reach the email service: ${(e as Error).message}`.slice(0, 300) })
    }
  }
  return logs
}

/** Today in Pakistan time (UTC+5), as YYYY-MM-DD. */
export const pakistanToday = (now = new Date()) => new Date(now.getTime() + 5 * 3600_000).toISOString().slice(0, 10)
