import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { AlertTriangle, ExternalLink, Loader2, Mic, Send, Volume2, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { callFunction, unwrap } from '@/lib/api'
import { formatAmount, formatQty } from '@/lib/utils'
import { useAuth } from '@/features/auth/AuthProvider'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { DOC_LABELS, draftPath, screenPath } from './screens'
import { type SpeechInput, type SpeechLang, type SpeechOutput, WebSpeechInput, WebSpeechOutput } from './speech'

export interface AssistantContext {
  full_name: string
  currency: string
  voice_enabled: boolean
  speak_replies: boolean
  default_lang: SpeechLang
  tools: string[]
  screens: string[]
}

export interface DraftCard {
  doc_type: string
  id: string
  doc_no: string
  party: string | null
  godown: string | null
  total: number | null
  payment_type?: string
  lines: { item: string; name: string; rack: string | null; qty: number; price?: number; amount?: number }[]
  warnings: { kind: string; message: string }[]
}

interface Reply {
  reply: string
  cards: DraftCard[]
  actions: { type: 'open_screen'; screen: string; filters?: Record<string, string> }[]
  result: string
}

export interface ChatItem {
  role: 'user' | 'assistant'
  content: string
  cards?: DraftCard[]
  error?: boolean
}

export function useAssistantContext() {
  const { shop, profile } = useAuth()
  return useQuery({
    queryKey: ['ai_context', shop?.id, profile?.id],
    enabled: Boolean(shop && profile),
    staleTime: 60_000,
    queryFn: async () => unwrap(await supabase.rpc('ai_context')) as AssistantContext,
  })
}

const pref = {
  get<T extends string>(k: string, fallback: T): T {
    return (localStorage.getItem(`assistant.${k}`) as T | null) ?? fallback
  },
  set(k: string, v: string) {
    localStorage.setItem(`assistant.${k}`, v)
  },
}

const EXAMPLES: Record<SpeechLang, string[]> = {
  'en-US': ['How much denim is in stock?', 'Which items are low?', 'Sell 2 denim to a walk-in customer'],
  'ur-PK': ['ڈینم کا اسٹاک کتنا ہے؟', 'Aaj ki sale kitni hai?', 'Ali Garments ka balance batao'],
}

/** Ask button + chat panel. Speech is optional: typing always works. */
export function AssistantPanel({
  speechIn = defaultIn,
  speechOut = defaultOut,
}: { speechIn?: SpeechInput; speechOut?: SpeechOutput }) {
  const { data: ctx } = useAssistantContext()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<ChatItem[]>([])
  const [text, setText] = useState('')
  const [interim, setInterim] = useState('')
  const [listening, setListening] = useState(false)
  const [busy, setBusy] = useState(false)
  const [lang, setLang] = useState<SpeechLang>('en-US')
  const [speak, setSpeak] = useState(true)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!ctx) return
    setLang(pref.get('lang', ctx.default_lang))
    setSpeak(pref.get('speak', ctx.speak_replies ? 'on' : 'off') === 'on')
  }, [ctx])

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [items, interim, busy])

  useEffect(() => {
    if (!open) {
      speechIn.stop()
      speechOut.cancel()
    }
  }, [open, speechIn, speechOut])

  const send = useCallback(async (raw: string) => {
    const content = raw.trim()
    if (!content || busy) return
    const next = [...items, { role: 'user' as const, content }]
    setItems(next)
    setText('')
    setInterim('')
    setBusy(true)
    try {
      const res = await callFunction<Reply>('assistant', {
        messages: next.filter((m) => !m.error).slice(-10).map(({ role, content: c }) => ({ role, content: c })),
        lang,
      })
      setItems((cur) => [...cur, { role: 'assistant', content: res.reply, cards: res.cards }])
      if (speak) speechOut.speak(res.reply)
      for (const a of res.actions ?? []) {
        const path = screenPath(a.screen, a.filters, ctx?.screens ?? [])
        if (path) navigate(path)
      }
    } catch (e) {
      setItems((cur) => [...cur, { role: 'assistant', content: (e as Error).message, error: true }])
    } finally {
      setBusy(false)
      inputRef.current?.focus()
    }
  }, [busy, items, lang, speak, speechOut, navigate, ctx])

  const startTalk = () => {
    if (listening || busy) return
    speechOut.cancel()
    setListening(true)
    setInterim('')
    speechIn.start(lang, {
      onInterim: setInterim,
      onFinal: (t) => void send(t),
      onError: (m) => setItems((cur) => [...cur, { role: 'assistant', content: m, error: true }]),
      onEnd: () => {
        setListening(false)
        setInterim('')
      },
    })
  }
  const stopTalk = () => {
    if (listening) speechIn.stop()
  }

  const examples = useMemo(() => EXAMPLES[lang], [lang])
  if (!ctx?.voice_enabled || !ctx.tools.length) return null

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Trigger asChild>
        <Button variant="outline" size="sm" aria-label="Ask the assistant">
          <Mic className="h-4 w-4" /> Ask
        </Button>
      </DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/20 sm:bg-transparent" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-slate-200 bg-white shadow-2xl sm:w-[26rem]"
          onInteractOutside={(e) => e.preventDefault()}
        >
          <header className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
            <DialogPrimitive.Title className="flex-1 text-base font-semibold">Assistant</DialogPrimitive.Title>
            <div className="flex rounded-md border border-slate-300 p-0.5 text-xs" role="group" aria-label="Speech language">
              {(['en-US', 'ur-PK'] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  aria-pressed={lang === l}
                  onClick={() => { setLang(l); pref.set('lang', l) }}
                  className={`rounded px-2 py-1 ${lang === l ? 'bg-accent text-white' : 'text-slate-600 hover:bg-slate-100'}`}
                >
                  {l === 'en-US' ? 'English' : 'اردو'}
                </button>
              ))}
            </div>
            {speechOut.supported && (
              <label className="flex items-center gap-1.5 text-xs text-slate-600" title="Speak replies">
                <Volume2 className="h-4 w-4" />
                <Switch checked={speak} onCheckedChange={(c) => { setSpeak(c); pref.set('speak', c ? 'on' : 'off'); if (!c) speechOut.cancel() }} aria-label="Speak replies" />
              </label>
            )}
            <DialogPrimitive.Close className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label="Close assistant">
              <X className="h-4 w-4" />
            </DialogPrimitive.Close>
          </header>

          <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto bg-slate-50 px-4 py-4" data-testid="assistant-messages">
            {items.length === 0 && (
              <div className="space-y-3 text-sm text-slate-600">
                <p>Ask about stock, prices, balances, sales or documents, or ask me to prepare a draft invoice, GRN or transfer. I never post or delete anything.</p>
                <div className="flex flex-wrap gap-2">
                  {examples.map((ex) => (
                    <button key={ex} type="button" dir="auto" onClick={() => send(ex)}
                      className="rounded-full border border-slate-300 bg-white px-3 py-1 text-xs hover:border-accent hover:text-accent">
                      {ex}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {items.map((m, i) => (
              <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'space-y-2'}>
                <p
                  dir="auto"
                  data-testid={m.role === 'user' ? 'msg-user' : 'msg-assistant'}
                  className={`max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 text-sm ${
                    m.role === 'user' ? 'bg-accent text-white' : m.error ? 'border border-red-200 bg-red-50 text-danger' : 'border border-slate-200 bg-white'
                  }`}
                >
                  {m.content}
                </p>
                {m.cards?.map((c) => (
                  <DraftCardView key={c.id} card={c} currency={ctx.currency} onOpen={() => { navigate(draftPath(c.doc_type, c.id)); setOpen(false) }} />
                ))}
              </div>
            ))}
            {listening && (
              <div className="flex justify-end">
                <p dir="auto" data-testid="interim" className="max-w-[85%] rounded-lg border border-dashed border-accent bg-white px-3 py-2 text-sm italic text-slate-500">
                  {interim || 'Listening…'}
                </p>
              </div>
            )}
            {busy && (
              <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Thinking…</p>
            )}
          </div>

          <footer className="border-t border-slate-200 p-3">
            <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); void send(text) }}>
              {speechIn.supported && (
                <button
                  type="button"
                  aria-label={listening ? 'Release to send' : 'Hold to talk'}
                  title="Hold to talk"
                  data-testid="mic"
                  onPointerDown={(e) => { e.preventDefault(); startTalk() }}
                  onPointerUp={stopTalk}
                  onPointerLeave={stopTalk}
                  onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); startTalk() } }}
                  onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') stopTalk() }}
                  disabled={busy}
                  className={`flex h-10 w-10 shrink-0 touch-none select-none items-center justify-center rounded-full text-white ${listening ? 'animate-pulse bg-danger' : 'bg-accent hover:bg-accent/90'} disabled:opacity-50`}
                >
                  <Mic className="h-5 w-5" />
                </button>
              )}
              <input
                ref={inputRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                dir="auto"
                placeholder={lang === 'ur-PK' ? 'یہاں لکھیں…' : 'Type a question…'}
                aria-label="Message"
                className="h-10 min-w-0 flex-1 rounded-md border border-slate-300 px-3 text-sm outline-none focus:border-accent focus:ring-1 focus:ring-accent"
              />
              <Button type="submit" size="sm" disabled={busy || !text.trim()} aria-label="Send">
                <Send className="h-4 w-4" />
              </Button>
            </form>
            {!speechIn.supported && (
              <p className="mt-2 text-xs text-slate-500">Voice input isn't supported in this browser. Use Chrome or Edge to talk; you can still type.</p>
            )}
          </footer>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

function DraftCardView({ card, currency, onOpen }: { card: DraftCard; currency: string; onOpen: () => void }) {
  return (
    <div className="max-w-[95%] rounded-lg border border-slate-200 bg-white text-sm shadow-sm" data-testid="draft-card">
      <div className="flex items-baseline justify-between gap-2 border-b border-slate-100 px-3 py-2">
        <div>
          <p className="text-xs uppercase tracking-wide text-slate-500">{DOC_LABELS[card.doc_type] ?? 'Draft'}</p>
          <p className="font-mono font-semibold">{card.doc_no}</p>
        </div>
        <p className="text-right text-xs text-slate-500">{card.party}{card.godown && card.doc_type !== 'ST' ? ` · ${card.godown}` : ''}</p>
      </div>
      <table className="w-full text-xs">
        <tbody>
          {card.lines.map((l, i) => (
            <tr key={i} className="border-b border-slate-50 last:border-0">
              <td className="px-3 py-1.5"><span className="font-mono">{l.item}</span> <span className="text-slate-500">{l.name}</span>{l.rack ? <span className="text-slate-400"> · {l.rack}</span> : null}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{formatQty(l.qty)}</td>
              {card.doc_type !== 'ST' && <td className="px-3 py-1.5 text-right tabular-nums">{formatAmount(l.amount ?? 0, currency)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {card.warnings.length > 0 && (
        <ul className="space-y-1 border-t border-amber-100 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {card.warnings.map((w, i) => <li key={i} className="flex gap-1.5"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{w.message}</li>)}
        </ul>
      )}
      <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-3 py-2">
        <span className="font-semibold tabular-nums">{card.total != null ? formatAmount(card.total, currency) : ''}</span>
        <Button size="sm" variant="outline" onClick={onOpen}><ExternalLink className="h-3.5 w-3.5" /> Open draft</Button>
      </div>
    </div>
  )
}

const defaultIn = new WebSpeechInput()
const defaultOut = new WebSpeechOutput()
