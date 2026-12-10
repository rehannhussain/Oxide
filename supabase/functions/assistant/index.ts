// Voice/text assistant. The OpenRouter key lives only here (OPENROUTER_API_KEY secret).
// Every tool runs as the caller (their JWT), through ai_* SQL functions that check
// the Voice right, the screen's own right, the shop and RLS. The model never sees SQL.
import { callerClient, handler, HttpError, json } from '../_shared/common.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import {
  type AssistantContext,
  chatOnce,
  type ChatConfig,
  type Exec,
  freeToolModels,
  type OpenRouterModel,
  runAssistant,
  trimHistory,
} from './core.ts'

const BASE_URL = Deno.env.get('OPENROUTER_BASE_URL') ?? 'https://openrouter.ai/api/v1'
const API_KEY = Deno.env.get('OPENROUTER_API_KEY') ?? ''
const ENV_MODEL = Deno.env.get('OPENROUTER_MODEL') || null
const ENV_FALLBACK = Deno.env.get('OPENROUTER_FALLBACK_MODEL') || 'openrouter/free'
const REFERER = Deno.env.get('APP_URL') ?? 'https://github.com/rehannhussain/Oxide'
const TITLE = 'ShopStock ERP'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const s = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)
const d = (v: unknown) => (typeof v === 'string' && DATE_RE.test(v) ? v : null)

async function rpc(db: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { data, error } = await db.rpc(fn, args)
  if (error) throw { message: error.message, code: error.code }
  return data
}

/** Maps a tool call to its SQL function. Arguments are passed as data, never as SQL. */
export function makeExec(db: SupabaseClient, transcript: string): Exec {
  return async (name, a) => {
    switch (name) {
      case 'get_stock': return rpc(db, 'ai_get_stock', { p_item: s(a.item), p_godown: s(a.godown) })
      case 'get_low_stock': return rpc(db, 'ai_get_low_stock', { p_godown: s(a.godown) })
      case 'get_item_price': return rpc(db, 'ai_get_item_price', { p_item: s(a.item) })
      case 'get_party_balance': return rpc(db, 'ai_get_party_balance', { p_party: s(a.party), p_type: s(a.type) })
      case 'get_sales_summary': return rpc(db, 'ai_get_sales_summary', { p_from: d(a.from), p_to: d(a.to) })
      case 'get_purchase_summary': return rpc(db, 'ai_get_purchase_summary', { p_from: d(a.from), p_to: d(a.to) })
      case 'find_document': return rpc(db, 'ai_find_document', { p_query: s(a.query), p_type: s(a.type) })
      case 'get_ledger': return rpc(db, 'ai_get_ledger', { p_party: s(a.party), p_type: s(a.type), p_from: d(a.from), p_to: d(a.to) })
      case 'open_screen': return rpc(db, 'ai_check_screen', { p_screen: s(a.screen) ?? '' })
      case 'create_draft_grn':
      case 'create_draft_sales_invoice':
      case 'create_draft_stock_transfer': {
        // The transcript comes from the request, not from the model.
        const p = { ...a, transcript }
        return rpc(db, `ai_${name}`, { p })
      }
      default:
        return { status: 'refused', reason: 'Unknown tool' }
    }
  }
}

let modelsCache: { at: number; list: ReturnType<typeof freeToolModels> } | null = null

async function listModels() {
  if (modelsCache && Date.now() - modelsCache.at < 3600_000) return modelsCache.list
  const res = await fetch(`${BASE_URL}/models`, { headers: API_KEY ? { Authorization: `Bearer ${API_KEY}` } : {} })
  if (!res.ok) throw new HttpError(502, 'Could not load the model list from OpenRouter')
  const body = (await res.json()) as { data?: OpenRouterModel[] }
  const list = freeToolModels(body.data ?? [])
  modelsCache = { at: Date.now(), list }
  return list
}

Deno.serve(handler(async (req) => {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const db = callerClient(req)

  const { data: ctxData, error: ctxErr } = await db.rpc('ai_context')
  if (ctxErr || !ctxData) throw new HttpError(401, 'Please sign in again')
  const ctx = ctxData as AssistantContext

  if (body.action === 'models') return json({ models: await listModels() })

  if (!ctx.voice_enabled) throw new HttpError(403, 'The voice assistant is turned off for this shop')
  if (!ctx.tools.length) throw new HttpError(403, 'You do not have the Voice right on any screen')
  if (!API_KEY) throw new HttpError(503, 'The assistant is not set up yet (OPENROUTER_API_KEY is missing)')

  const history = trimHistory(body.messages)
  const last = history[history.length - 1]
  if (!last || last.role !== 'user') throw new HttpError(400, 'Nothing to answer')
  const transcript = String(last.content)
  const lang = typeof body.lang === 'string' ? body.lang : undefined

  const cfg: ChatConfig = { baseUrl: BASE_URL, apiKey: API_KEY, referer: REFERER, title: TITLE, fetch }
  const started = Date.now()
  const out = await runAssistant({
    ctx,
    history,
    lang,
    chat: (model, messages, tools) => chatOnce(cfg, model, messages, tools),
    exec: makeExec(db, transcript),
    primaryModel: ctx.model ?? ENV_MODEL,
    fallbackModel: ctx.fallback_model || ENV_FALLBACK,
  })
  const latency_ms = Date.now() - started

  const card = out.cards[0]
  const { error: logErr } = await db.from('assistant_log').insert({
    lang: lang ?? null,
    transcript,
    reply: out.reply,
    tools: out.tools,
    result: out.result,
    latency_ms,
    model: out.model,
    draft_doc_type: card?.doc_type ?? null,
    draft_id: card?.id ?? null,
  })
  if (logErr) console.error('assistant_log insert failed', logErr.message)

  return json({ reply: out.reply, cards: out.cards, actions: out.actions, result: out.result, model: out.model, latency_ms })
}))
