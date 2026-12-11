// Pure assistant logic: prompt, tool list, OpenRouter calls with fallback, and the tool loop.
// No Deno.env or Supabase here, so it can be tested with fakes (core_test.ts).

export type Role = 'system' | 'user' | 'assistant' | 'tool'
export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}
export interface ChatMessage {
  role: Role
  content: string | null
  tool_calls?: ToolCall[]
  tool_call_id?: string
}

export interface AssistantContext {
  full_name: string
  username: string
  role: string
  shop_name: string
  shop_code: string
  currency: string
  today: string
  voice_enabled: boolean
  tools: string[]
  screens: string[]
  model: string | null
  fallback_model: string
}

export interface DraftCard {
  status: 'created'
  doc_type: 'GRN' | 'SI' | 'ST'
  id: string
  doc_no: string
  party: string | null
  godown: string | null
  total: number | null
  lines: { item: string; name: string; rack: string | null; qty: number; price?: number; amount?: number }[]
  warnings: { kind: string; message: string }[]
}
export interface ScreenAction {
  type: 'open_screen'
  screen: string
  filters?: Record<string, string>
}
export interface ToolLog {
  name: string
  args: unknown
  status: string
}
export type Outcome = 'ok' | 'need_info' | 'refused' | 'error' | 'busy'

export interface AssistantResult {
  reply: string
  cards: DraftCard[]
  actions: ScreenAction[]
  tools: ToolLog[]
  model: string | null
  result: Outcome
}

export const BUSY_MESSAGE = 'Assistant is busy, please try again'
export const MAX_HISTORY = 10
export const MAX_STEPS = 5

/** Only free models are ever called, so nothing is billed. */
export function isFreeModel(id: string | null | undefined): id is string {
  return !!id && (id.endsWith(':free') || id === 'openrouter/free')
}

const DOC_TYPES = ['GRN', 'PR', 'SI', 'SR', 'ST', 'SA', 'SP', 'CR']
const str = (description: string) => ({ type: 'string', description })
const date = (description: string) => ({ type: 'string', description: `${description} (YYYY-MM-DD)` })

/** OpenAI-style tool definitions. Only the ones the caller may use are sent to the model. */
export const TOOL_DEFS: Record<string, { description: string; parameters: Record<string, unknown> }> = {
  get_stock: {
    description: 'Stock on hand of one item, by godown and rack.',
    parameters: { type: 'object', properties: { item: str('Item name, code, part number or alternate code as the user said it'), godown: str('Optional godown name or code') }, required: ['item'] },
  },
  get_low_stock: {
    description: 'Items at or below their minimum level, with a suggested order quantity.',
    parameters: { type: 'object', properties: { godown: str('Optional godown name or code') } },
  },
  get_item_price: {
    description: 'Sale price, list purchase price and last purchase price of an item.',
    parameters: { type: 'object', properties: { item: str('Item name, code or part number') }, required: ['item'] },
  },
  get_party_balance: {
    description: 'Current balance of a customer or supplier (who owes whom), and credit limit for customers.',
    parameters: {
      type: 'object',
      properties: { party: str('Customer or supplier name or code'), type: { type: 'string', enum: ['customer', 'supplier'] } },
      required: ['party'],
    },
  },
  get_sales_summary: {
    description: 'Sales, returns and net sales for a date range, with the top items.',
    parameters: { type: 'object', properties: { from: date('First day'), to: date('Last day') }, required: ['from', 'to'] },
  },
  get_purchase_summary: {
    description: 'Purchases, returns and net purchases for a date range, with the top suppliers.',
    parameters: { type: 'object', properties: { from: date('First day'), to: date('Last day') }, required: ['from', 'to'] },
  },
  find_document: {
    description: 'Find documents by number or party name. Types: GRN, PR (purchase return), SI (sales invoice), SR (sales return), ST (transfer), SA (adjustment), SP (supplier payment), CR (customer receipt).',
    parameters: { type: 'object', properties: { query: str('Document number or party name'), type: { type: 'string', enum: DOC_TYPES } }, required: ['query'] },
  },
  get_ledger: {
    description: 'Ledger of a customer or supplier for a period: opening, closing and the last entries.',
    parameters: {
      type: 'object',
      properties: { party: str('Customer or supplier name or code'), type: { type: 'string', enum: ['customer', 'supplier'] }, from: date('First day, default start of this month'), to: date('Last day, default today') },
      required: ['party', 'type'],
    },
  },
  open_screen: {
    description: 'Open a screen of the app for the user, optionally with filters (e.g. item, customer, from, to, status).',
    parameters: {
      type: 'object',
      properties: { screen: str('Screen code from the list in the instructions'), filters: { type: 'object', additionalProperties: { type: 'string' } } },
      required: ['screen'],
    },
  },
  create_draft_grn: {
    description: 'Save a DRAFT goods receipt (purchase) from a supplier. Never posts. Leave price out to use the last price.',
    parameters: {
      type: 'object',
      properties: {
        supplier: str('Supplier name or code'),
        godown: str('Godown receiving the goods'),
        supplier_invoice_no: str('Optional supplier bill number'),
        lines: { type: 'array', items: { type: 'object', properties: { item: str('Item name, code or part number'), qty: { type: 'number' }, price: { type: 'number' }, rack: str('Optional rack') }, required: ['item', 'qty'] } },
      },
      required: ['supplier', 'lines'],
    },
  },
  create_draft_sales_invoice: {
    description: 'Save a DRAFT sales invoice. Never posts. No customer = walk-in cash sale. Leave price out to use the item sale price.',
    parameters: {
      type: 'object',
      properties: {
        customer: str('Customer name or code; leave out for walk-in'),
        godown: str('Godown the goods leave from'),
        payment_type: { type: 'string', enum: ['cash', 'credit'] },
        lines: { type: 'array', items: { type: 'object', properties: { item: str('Item name, code or part number'), qty: { type: 'number' }, price: { type: 'number' }, discount_pct: { type: 'number' } }, required: ['item', 'qty'] } },
      },
      required: ['lines'],
    },
  },
  create_draft_stock_transfer: {
    description: 'Save a DRAFT stock transfer between two godowns. Never posts.',
    parameters: {
      type: 'object',
      properties: {
        from_godown: str('Godown the stock leaves'),
        to_godown: str('Godown the stock goes to'),
        lines: { type: 'array', items: { type: 'object', properties: { item: str('Item name, code or part number'), qty: { type: 'number' } }, required: ['item', 'qty'] } },
      },
      required: ['from_godown', 'to_godown', 'lines'],
    },
  },
}

export function toolsFor(ctx: AssistantContext) {
  return ctx.tools
    .filter((t) => TOOL_DEFS[t])
    .map((name) => ({ type: 'function' as const, function: { name, ...TOOL_DEFS[name] } }))
}

export function buildSystemPrompt(ctx: AssistantContext, lang?: string): string {
  return [
    `You are the assistant inside ShopStock ERP, an inventory and trading system used by any kind of retail or wholesale shop (for example computers, auto parts, garments or groceries). You work for the shop "${ctx.shop_name}" (${ctx.shop_code}).`,
    `You are helping ${ctx.full_name} (username ${ctx.username}, role ${ctx.role}). Today is ${ctx.today}. Money is in ${ctx.currency}.`,
    '',
    'Rules:',
    '- Answer only from tool results. Never invent items, parties, prices, quantities, balances or document numbers.',
    '- When a tool returns status "ambiguous", list the choices and ask which one the user means. When it returns "not_found", say so.',
    '- When a tool returns "need_info" or "missing", ask a short follow-up question for exactly what is missing.',
    '- You can only read data, open screens and save DRAFTS. You cannot post, delete, cancel, edit master data, or change users or permissions.',
    '  If asked to, say politely that this must be done on the screen by a user with the right, and offer to open the screen.',
    '- Drafts are saved only; tell the user the draft number and that someone with Post rights must open, check and post it.',
    '- Repeat any warnings a tool returns (short stock, credit limit).',
    '- Pass item names to tools as the user said them, including brand, model, size and part-number words (e.g. "dell latitude 5440", "corolla brake pads"). A part number or code such as "04465-02220" can be passed as the item. Do not shorten or translate them.',
    '- Work out dates yourself from today (e.g. "this month", "last week", "aaj", "kal") and pass them as YYYY-MM-DD.',
    '- Keep replies short and spoken-friendly: one to three sentences, plain text, no tables or markdown. Use digits for numbers.',
    '',
    'Reply language: answer in the same language and script the user wrote in.',
    '- English in, English out.',
    '- Urdu in Urdu script (اردو) in, Urdu script out.',
    '- Roman Urdu (Urdu in Latin letters, e.g. "kitna stock hai") in, Roman Urdu out.',
    lang === 'ur-PK' ? '- The microphone is set to Urdu.' : '',
    '',
    ctx.screens.length ? `Screens you may open with open_screen: ${ctx.screens.join(', ')}.` : 'You may not open screens.',
  ].filter((l) => l !== '').join('\n')
}

/** Keeps the last MAX_HISTORY user/assistant turns, trimmed. */
export function trimHistory(messages: unknown): ChatMessage[] {
  if (!Array.isArray(messages)) return []
  return messages
    .filter((m): m is { role: 'user' | 'assistant'; content: string } =>
      !!m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim() !== '')
    .slice(-MAX_HISTORY)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }))
}

// ---------------------------------------------------------------- OpenRouter
export interface ChatConfig {
  baseUrl: string
  apiKey: string
  referer: string
  title: string
  fetch: typeof fetch
}

export class BusyError extends Error {}

interface Completion {
  choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[]
  error?: { message?: string; code?: number }
}

/** One call to /chat/completions. Throws BusyError on 429/5xx/network trouble (caller may fall back). */
export async function chatOnce(cfg: ChatConfig, model: string, messages: ChatMessage[], tools: unknown[]): Promise<ChatMessage> {
  if (!isFreeModel(model)) throw new Error(`Refusing to call a model that is not free: ${model}`)
  let res: Response
  try {
    res = await cfg.fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': cfg.referer,
        'X-Title': cfg.title,
      },
      body: JSON.stringify({ model, messages, temperature: 0.2, max_tokens: 800, ...(tools.length ? { tools, tool_choice: 'auto' } : {}) }),
    })
  } catch (e) {
    throw new BusyError(`network: ${(e as Error).message}`)
  }
  if (res.status === 429 || res.status >= 500) throw new BusyError(`HTTP ${res.status}`)
  const body = (await res.json().catch(() => ({}))) as Completion
  if (!res.ok) {
    // e.g. 400 "model does not support tools": also worth trying the fallback.
    throw new BusyError(`HTTP ${res.status}: ${body.error?.message ?? ''}`)
  }
  if (body.error) throw new BusyError(body.error.message ?? 'provider error')
  const msg = body.choices?.[0]?.message
  if (!msg) throw new BusyError('empty response')
  return { role: 'assistant', content: msg.content ?? null, tool_calls: msg.tool_calls?.length ? msg.tool_calls : undefined }
}

export type Chat = (model: string, messages: ChatMessage[], tools: unknown[]) => Promise<ChatMessage>
export type Exec = (name: string, args: Record<string, unknown>) => Promise<unknown>

/** Primary model first; on trouble, the fallback once; then BUSY. Sticks with the fallback once used. */
export function withFallback(chat: Chat, primary: string | null, fallback: string) {
  let current = isFreeModel(primary) ? primary : fallback
  return {
    get model() {
      return current
    },
    async call(messages: ChatMessage[], tools: unknown[]) {
      try {
        return await chat(current, messages, tools)
      } catch (e) {
        if (!(e instanceof BusyError) || current === fallback) throw new BusyError((e as Error).message)
        current = fallback
        return await chat(current, messages, tools)
      }
    },
  }
}

function parseArgs(s: string): Record<string, unknown> {
  try {
    const v = JSON.parse(s || '{}')
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {}
  } catch {
    return {}
  }
}

const statusOf = (r: unknown): string =>
  r && typeof r === 'object' && typeof (r as { status?: unknown }).status === 'string' ? (r as { status: string }).status : 'ok'

/** Runs the conversation: model → tools → model, at most MAX_STEPS rounds. */
export async function runAssistant(opts: {
  ctx: AssistantContext
  history: ChatMessage[]
  lang?: string
  chat: Chat
  exec: Exec
  primaryModel: string | null
  fallbackModel: string
}): Promise<AssistantResult> {
  const { ctx } = opts
  const tools = toolsFor(ctx)
  const allowed = new Set(tools.map((t) => t.function.name))
  const llm = withFallback(opts.chat, opts.primaryModel, opts.fallbackModel)
  const messages: ChatMessage[] = [{ role: 'system', content: buildSystemPrompt(ctx, opts.lang) }, ...opts.history]
  const out: AssistantResult = { reply: '', cards: [], actions: [], tools: [], model: llm.model, result: 'ok' }

  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const msg = await llm.call(messages, tools)
      out.model = llm.model
      messages.push(msg)
      if (!msg.tool_calls?.length) {
        out.reply = (msg.content ?? '').trim()
        break
      }
      for (const call of msg.tool_calls) {
        const name = call.function?.name ?? ''
        const args = parseArgs(call.function?.arguments ?? '')
        let result: unknown
        if (!allowed.has(name)) {
          result = { status: 'refused', reason: 'This action is not available by voice for this user. Posting, deleting and changing master data or permissions are never allowed.' }
        } else {
          try {
            result = await opts.exec(name, args)
          } catch (e) {
            const err = e as { message?: string; code?: string }
            result = { status: err.code === '42501' ? 'refused' : 'error', message: err.message ?? 'Failed' }
          }
        }
        const status = statusOf(result)
        out.tools.push({ name, args, status })
        if (status === 'created') out.cards.push(result as DraftCard)
        if (name === 'open_screen' && status === 'ok') {
          out.actions.push({ type: 'open_screen', screen: String(args.screen), filters: (args.filters as Record<string, string>) ?? undefined })
        }
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result).slice(0, 6000) })
      }
    }
  } catch (e) {
    if (e instanceof BusyError) return { ...out, reply: BUSY_MESSAGE, result: 'busy' }
    throw e
  }

  const statuses = out.tools.map((t) => t.status)
  if (statuses.includes('refused')) out.result = 'refused'
  else if (statuses.some((s) => ['need_info', 'ambiguous', 'not_found', 'missing'].includes(s))) out.result = 'need_info'
  else if (statuses.includes('error')) out.result = 'error'
  if (!out.reply) {
    out.reply = out.cards.length
      ? `Draft ${out.cards.map((c) => c.doc_no).join(', ')} saved. Please check and post it.`
      : out.actions.length ? 'Opening the screen.' : 'Sorry, I could not answer that. Please try again.'
  }
  return out
}

// ---------------------------------------------------------------- free models list
export interface OpenRouterModel {
  id: string
  name?: string
  context_length?: number
  pricing?: { prompt?: string; completion?: string }
  supported_parameters?: string[]
}

/** Free models that support tool calling, plus the openrouter/free router. */
export function freeToolModels(models: OpenRouterModel[]) {
  const list = models
    .filter((m) => isFreeModel(m.id) && Number(m.pricing?.prompt ?? 1) === 0 && Number(m.pricing?.completion ?? 1) === 0)
    .filter((m) => m.id === 'openrouter/free' || (m.supported_parameters ?? []).includes('tools'))
    .map((m) => ({ id: m.id, name: m.name ?? m.id, context_length: m.context_length ?? null }))
  if (!list.some((m) => m.id === 'openrouter/free')) list.unshift({ id: 'openrouter/free', name: 'OpenRouter free router', context_length: null })
  return list
}
