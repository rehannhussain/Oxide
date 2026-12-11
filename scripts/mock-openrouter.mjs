#!/usr/bin/env node
// A tiny stand-in for OpenRouter, for local demos and end-to-end tests without an API key.
// It understands a few fixed phrasings and answers with tool calls, like a real model would.
// Run: node scripts/mock-openrouter.mjs [port]   then set OPENROUTER_BASE_URL=http://127.0.0.1:<port>/api/v1
// Never used in production.
import http from 'node:http'

const port = Number(process.argv[2] ?? 8790)
let n = 0
const call = (name, args) => ({
  role: 'assistant',
  content: null,
  tool_calls: [{ id: `call_${++n}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
})
const say = (content) => ({ role: 'assistant', content })

/** Picks a tool call from the user's words. */
function plan(text) {
  const t = text.toLowerCase().trim()
  let m
  if (/\b(post|delete|cancel)\b/.test(t)) return call('post_document', { text })
  if ((m = t.match(/(?:sell|bech(?:o|na)?)\s+(\d+(?:\.\d+)?)\s+([a-z0-9 -]+?)(?:\s+to\s+([a-z .'-]+?))?(?:\s+on\s+(credit|cash))?$/)))
    return call('create_draft_sales_invoice', { lines: [{ item: m[2], qty: Number(m[1]) }], customer: m[3] ?? undefined, payment_type: m[4] ?? 'cash', godown: 'MAIN' })
  if ((m = t.match(/receive\s+(\d+(?:\.\d+)?)\s+([a-z0-9 -]+?)\s+from\s+([a-z .'-]+?)(?:\s+(?:in|into)\s+([a-z0-9 -]+))?$/)))
    return call('create_draft_grn', { supplier: m[3], godown: m[4] ?? 'MAIN', lines: [{ item: m[2], qty: Number(m[1]) }] })
  if ((m = t.match(/(?:move|transfer)\s+(\d+(?:\.\d+)?)\s+([a-z0-9 -]+?)\s+from\s+([a-z0-9-]+)\s+to\s+([a-z0-9-]+)$/)))
    return call('create_draft_stock_transfer', { from_godown: m[3], to_godown: m[4], lines: [{ item: m[2], qty: Number(m[1]) }] })
  if ((m = t.match(/^open\s+(.+)$/)) || (m = t.match(/^(.+?)\s+kholo$/))) {
    const screens = { 'sales invoices': 'sales_invoice', invoices: 'sales_invoice', 'low stock': 'rpt_low_stock', grn: 'grn', dashboard: 'dashboard' }
    return call('open_screen', { screen: screens[m[1].trim()] ?? m[1].trim().replace(/\s+/g, '_') })
  }
  if (/low stock|kam stock/.test(t)) return call('get_low_stock', {})
  if ((m = t.match(/(?:price|rate) of\s+(.+)$/)) || (m = t.match(/^(.+?) (?:ki|ka) (?:qeemat|rate)/)))
    return call('get_item_price', { item: m[1] })
  if ((m = t.match(/balance of\s+(.+)$/)) || (m = t.match(/^(.+?) (?:ka|ki) balance/)))
    return call('get_party_balance', { party: m[1] })
  if (/sales (?:today|aaj)|aaj (?:ki )?sale/.test(t)) {
    const d = new Date().toISOString().slice(0, 10)
    return call('get_sales_summary', { from: d, to: d })
  }
  if ((m = t.match(/stock of\s+(.+)$/)) || (m = t.match(/^(.+?) ka stock/)) || (m = t.match(/^(.+?) کا اسٹاک/)))
    return call('get_stock', { item: m[1] })
  if ((m = t.match(/find\s+(.+)$/))) return call('find_document', { query: m[1] })
  return say("Sorry, I didn't understand. Try 'stock of dell laptop' or 'sell 2 wireless mouse'.")
}

/** Turns a tool result into a short reply, in Roman Urdu if the user wrote Roman Urdu. */
function answer(result, userText) {
  const roman = /\b(ka|ki|kitna|hai|bechna|kholo|aaj)\b/.test(userText.toLowerCase())
  const urdu = /[؀-ۿ]/.test(userText)
  let r
  try { r = JSON.parse(result) } catch { r = {} }
  if (r.status === 'refused') return 'Sorry, I cannot do that by voice. Please use the screen.'
  if (r.status === 'error') return `That failed: ${r.message}`
  if (r.status === 'ambiguous') return `Which one do you mean: ${r.choices.map((c) => `${c.code} ${c.name}`).join(', ')}?`
  if (r.status === 'not_found') return `I could not find "${r.query}".`
  if (r.status === 'need_info') {
    const p = r.problems[0]
    if (p.status === 'ambiguous') return `Which ${p.field} do you mean: ${p.choices.map((c) => c.code).join(', ')}?`
    if (p.status === 'not_found') return `I could not find the ${p.field} "${p.query}". Please check the name.`
    return `Please tell me the ${p.field}${p.item ? ` for ${p.item}` : ''}.`
  }
  if (r.status === 'created') {
    const w = r.warnings?.length ? ` Warning: ${r.warnings.map((x) => x.message).join('; ')}.` : ''
    return `Draft ${r.doc_no} saved${r.total != null ? `, total ${r.total}` : ''}. Someone with Post rights must check and post it.${w}`
  }
  if (r.item && r.total_qty != null) {
    if (urdu) return `${r.item.name} کا اسٹاک ${r.total_qty} ${r.item.uom ?? ''} ہے۔`
    if (roman) return `${r.item.name} ka stock ${r.total_qty} ${r.item.uom ?? ''} hai.`
    return `${r.item.name} (${r.item.code}): ${r.total_qty} ${r.item.uom ?? ''} in stock.`
  }
  if (r.items && r.count != null) return `${r.count} items are low: ${r.items.slice(0, 3).map((i) => `${i.code} ${i.qty} in ${i.godown}`).join(', ')}.`
  if (r.sale_price != null) return `${r.item.name} sells at ${r.sale_price}.`
  if (r.balance != null) return `${r.name}: ${r.balance}, ${r.meaning}.`
  if (r.net_sales != null) return roman ? `Aaj ki net sale ${r.net_sales} hai.` : `Net sales: ${r.net_sales} from ${r.invoices} invoices.`
  if (r.documents) return `Found ${r.count}: ${r.documents.map((d) => d.doc_no).join(', ')}.`
  if (r.screen) return 'Opening it now.'
  return 'Done.'
}

http.createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url.endsWith('/models')) {
      return res.end(JSON.stringify({ data: [
        { id: 'mock/tools:free', name: 'Mock (tools)', pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] },
        { id: 'openrouter/free', name: 'Free router', pricing: { prompt: '0', completion: '0' } },
        { id: 'paid/model', name: 'Paid', pricing: { prompt: '0.00001', completion: '0.00001' }, supported_parameters: ['tools'] },
      ] }))
    }
    const req_ = JSON.parse(body || '{}')
    if (!String(req_.model).endsWith(':free') && req_.model !== 'openrouter/free') {
      res.statusCode = 400
      return res.end(JSON.stringify({ error: { message: 'mock accepts free models only' } }))
    }
    if (process.env.MOCK_BUSY === req_.model) {
      res.statusCode = 429
      return res.end(JSON.stringify({ error: { message: 'rate limited' } }))
    }
    const msgs = req_.messages ?? []
    const last = msgs[msgs.length - 1]
    const user = [...msgs].reverse().find((m) => m.role === 'user')?.content ?? ''
    const message = last?.role === 'tool' ? say(answer(last.content, user)) : plan(user)
    res.end(JSON.stringify({ id: `mock-${n}`, model: req_.model, choices: [{ index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] }))
  })
}).listen(port, '127.0.0.1', () => console.log(`mock OpenRouter on http://127.0.0.1:${port}/api/v1`))
