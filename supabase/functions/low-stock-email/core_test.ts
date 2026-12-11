import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1'
import { buildEmail, type Digest, pakistanToday, recipients, sendDigests } from './core.ts'

const digest = (over: Partial<Digest> = {}): Digest => ({
  shop_id: 's1', shop_code: 'GUL', shop_name: 'Gulberg Auto Parts', email_to: 'owner@example.com', currency: 'PKR',
  items: [
    { code: 'AP-FLT-01', name: 'Oil filter <Mehran>', godown: 'MAIN', qty: 0, min: 30, reorder: 50, uom: 'PCS' },
    { code: 'AP-BRK-01', name: 'Brake pads', godown: 'MAIN', qty: 4, min: 10, reorder: 0, uom: 'SET' },
  ],
  ...over,
})

Deno.test('recipients: splits and keeps valid addresses', () => {
  assertEquals(recipients('a@x.com, b@y.pk; bad, c@z.org'), ['a@x.com', 'b@y.pk', 'c@z.org'])
  assertEquals(recipients(''), [])
})

Deno.test('email lists every item, marks out of stock, escapes names', () => {
  const m = buildEmail(digest(), '2026-12-11')
  assertEquals(m.subject, 'Gulberg Auto Parts: 2 items low on stock (1 out) · 2026-12-11')
  assertStringIncludes(m.html, 'Oil filter &lt;Mehran&gt;')
  assert(!m.html.includes('<Mehran>'))
  assertStringIncludes(m.html, 'color:#b91c1c')
  assertStringIncludes(m.text, 'AP-BRK-01 Brake pads (MAIN): 4, min 10')
})

Deno.test('without a key nothing is sent and the log says why', async () => {
  let called = false
  const logs = await sendDigests([digest()], { apiKey: undefined, from: 'x', today: 't', fetchFn: () => { called = true; return Promise.resolve(new Response()) } })
  assertEquals(called, false)
  assertEquals(logs[0].status, 'skipped')
  assertStringIncludes(logs[0].detail!, 'RESEND_API_KEY')
})

Deno.test('sends through Resend with the key and the shop addresses', async () => {
  const seen: { url: string; init: RequestInit }[] = []
  const fetchFn = ((url: string, init: RequestInit) => { seen.push({ url, init }); return Promise.resolve(new Response('{"id":"1"}')) }) as unknown as typeof fetch
  const logs = await sendDigests([digest({ email_to: 'a@x.com, b@y.com' })], { apiKey: 're_test', from: 'ShopStock <s@x.com>', today: '2026-12-11', fetchFn })
  assertEquals(seen[0].url, 'https://api.resend.com/emails')
  assertEquals((seen[0].init.headers as Record<string, string>).Authorization, 'Bearer re_test')
  const body = JSON.parse(seen[0].init.body as string)
  assertEquals(body.to, ['a@x.com', 'b@y.com'])
  assertEquals(body.from, 'ShopStock <s@x.com>')
  assertEquals(logs, [{ shop_id: 's1', kind: 'low_stock', sent_to: 'a@x.com, b@y.com', items: 2, status: 'sent', detail: null }])
})

Deno.test('skips shops with nothing low or no address; reports service errors', async () => {
  const fetchFn = (() => Promise.resolve(new Response('bad domain', { status: 422 }))) as unknown as typeof fetch
  const logs = await sendDigests([digest({ items: [] }), digest({ email_to: 'nope' }), digest()], { apiKey: 'k', from: 'f', today: 't', fetchFn })
  assertEquals(logs.map((l) => l.status), ['skipped', 'skipped', 'failed'])
  assertStringIncludes(logs[2].detail!, '422')
})

Deno.test('Pakistan date rolls over at 19:00 UTC', () => {
  assertEquals(pakistanToday(new Date('2026-12-10T18:59:00Z')), '2026-12-10')
  assertEquals(pakistanToday(new Date('2026-12-10T19:00:00Z')), '2026-12-11')
})
