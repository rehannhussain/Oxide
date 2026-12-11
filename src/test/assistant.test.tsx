import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { vi } from 'vitest'
import { mockAuth } from './mockAuth'

const auth = mockAuth()
vi.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => auth }))

let ctx: Record<string, unknown> = {}
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: () => Promise.resolve({ data: ctx, error: null }) } }))
const callFunction = vi.fn()
vi.mock('@/lib/api', () => ({
  callFunction: (...a: unknown[]) => callFunction(...a),
  unwrap: (r: { data: unknown }) => r.data,
}))

import { AssistantPanel } from '@/features/assistant/AssistantPanel'
import { draftPath, screenPath } from '@/features/assistant/screens'
import { detectLang, type SpeechInput, type SpeechInputHandlers, type SpeechOutput, WebSpeechInput, WebSpeechOutput } from '@/features/assistant/speech'

// ---------------------------------------------------------------- pure helpers
describe('screen mapping', () => {
  const allowed = ['rpt_low_stock', 'sales_invoice', 'rpt_sales_analysis']
  it('maps a screen code to its path', () => {
    expect(screenPath('rpt_low_stock', undefined, allowed)).toBe('/reports/low-stock')
  })
  it('passes known filters and drops the rest', () => {
    expect(screenPath('rpt_sales_analysis', { from: '2026-12-01', to: '2026-12-10', evil: 'x' }, allowed)).toBe('/reports/sales-analysis?from=2026-12-01&to=2026-12-10')
    expect(screenPath('rpt_sales_analysis', { from: 'last week' }, allowed)).toBe('/reports/sales-analysis')
    expect(screenPath('rpt_low_stock', { item: 'mouse' }, allowed)).toBe('/reports/low-stock?q=mouse')
  })
  it('refuses screens the user may not open by voice', () => {
    expect(screenPath('rpt_gross_profit', undefined, allowed)).toBeNull()
    expect(screenPath('users', undefined, [...allowed, 'users'])).not.toBeNull() // known screen, allowed by server
    expect(screenPath('nonsense', undefined, ['nonsense'])).toBeNull()
  })
  it('links drafts to their form', () => {
    expect(draftPath('SI', 'abc')).toBe('/txn/sales-invoices/abc')
    expect(draftPath('GRN', 'abc')).toBe('/txn/grn/abc')
    expect(draftPath('ST', 'abc')).toBe('/txn/transfers/abc')
  })
})

describe('speech', () => {
  it('speaks Urdu script with an Urdu voice, Latin with English', () => {
    expect(detectLang('ڈینم کا اسٹاک 120 میٹر ہے')).toBe('ur-PK')
    expect(detectLang('Mouse ka stock 120 hai')).toBe('en-US')
    expect(detectLang('Mouse: 120 pieces')).toBe('en-US')
  })

  it('reports no support where the browser has no Web Speech API', () => {
    expect(new WebSpeechInput({}).supported).toBe(false)
    expect(new WebSpeechOutput({}).supported).toBe(false)
  })

  it('uses webkitSpeechRecognition with the chosen language, interim results and a final transcript', () => {
    const made: FakeRec[] = []
    class FakeRec {
      lang = ''
      interimResults = false
      continuous = false
      onresult: ((e: unknown) => void) | null = null
      onerror: ((e: { error: string }) => void) | null = null
      onend: (() => void) | null = null
      start = vi.fn()
      stop = vi.fn(() => this.onend?.())
      abort = vi.fn()
      constructor() { made.push(this) }
    }
    const input = new WebSpeechInput({ webkitSpeechRecognition: FakeRec })
    expect(input.supported).toBe(true)
    const h = { onInterim: vi.fn(), onFinal: vi.fn(), onError: vi.fn(), onEnd: vi.fn() }
    input.start('ur-PK', h)
    const rec = made[0]
    expect(rec.lang).toBe('ur-PK')
    expect(rec.interimResults).toBe(true)
    rec.onresult?.({ resultIndex: 0, results: [{ isFinal: false, 0: { transcript: 'mouse ka' } }] })
    expect(h.onInterim).toHaveBeenLastCalledWith('mouse ka')
    rec.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'mouse ka stock' } }] })
    rec.onerror?.({ error: 'not-allowed' })
    expect(h.onError.mock.calls[0][0]).toMatch(/permission/i)
    input.stop()
    expect(h.onFinal).toHaveBeenCalledWith('mouse ka stock')
    expect(h.onEnd).toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------- panel
class FakeIn implements SpeechInput {
  supported = true
  h: SpeechInputHandlers | null = null
  lang = ''
  start = vi.fn((lang: string, h: SpeechInputHandlers) => { this.lang = lang; this.h = h })
  stop = vi.fn(() => { this.h?.onFinal('stock of mouse'); this.h?.onEnd() })
}
const fakeOut = () => ({ supported: true, speak: vi.fn<(text: string) => void>(), cancel: vi.fn() }) satisfies SpeechOutput

function Where() {
  return <p data-testid="where">{useLocation().pathname + useLocation().search}</p>
}
const wrap = (ui: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes><Route path="*" element={<>{ui}<Where /></>} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )

const baseCtx = { full_name: 'Ali', currency: 'PKR', voice_enabled: true, speak_replies: true, default_lang: 'en-US', tools: ['get_stock', 'open_screen'], screens: ['rpt_low_stock'] }

describe('assistant panel', () => {
  beforeEach(() => {
    localStorage.clear()
    callFunction.mockReset()
  })

  it('has no Ask button without any Voice right', async () => {
    ctx = { ...baseCtx, tools: [] }
    wrap(<AssistantPanel speechIn={new FakeIn()} speechOut={fakeOut()} />)
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(screen.queryByRole('button', { name: /ask/i })).not.toBeInTheDocument()
  })

  it('push-to-talk: shows the live transcript, sends it, shows and speaks the reply', async () => {
    ctx = baseCtx
    const inp = new FakeIn()
    const out = fakeOut()
    callFunction.mockResolvedValue({ reply: 'Dell Latitude 5440 laptop: 12 in stock.', cards: [], actions: [], result: 'ok' })
    wrap(<AssistantPanel speechIn={inp} speechOut={out} />)
    fireEvent.click(await screen.findByRole('button', { name: /ask/i }))
    fireEvent.click(screen.getByRole('button', { name: 'اردو' }))
    const mic = screen.getByTestId('mic')
    fireEvent.pointerDown(mic)
    expect(inp.start).toHaveBeenCalled()
    expect(inp.lang).toBe('ur-PK')
    act(() => inp.h!.onInterim('stock of den'))
    expect(screen.getByTestId('interim')).toHaveTextContent('stock of den')
    fireEvent.pointerUp(mic)
    expect(await screen.findByText('Dell Latitude 5440 laptop: 12 in stock.')).toBeInTheDocument()
    expect(callFunction).toHaveBeenCalledWith('assistant', { messages: [{ role: 'user', content: 'stock of mouse' }], lang: 'ur-PK' })
    expect(out.speak).toHaveBeenCalledWith('Dell Latitude 5440 laptop: 12 in stock.')
  })

  it('does not speak when "Speak replies" is off', async () => {
    ctx = baseCtx
    const out = fakeOut()
    callFunction.mockResolvedValue({ reply: 'Hi', cards: [], actions: [], result: 'ok' })
    wrap(<AssistantPanel speechIn={new FakeIn()} speechOut={out} />)
    fireEvent.click(await screen.findByRole('button', { name: /ask/i }))
    fireEvent.click(screen.getByRole('switch', { name: /speak replies/i }))
    fireEvent.change(screen.getByRole('textbox', { name: /message/i }), { target: { value: 'hello' } })
    fireEvent.click(screen.getByRole('button', { name: /send/i }))
    expect(await screen.findByText('Hi')).toBeInTheDocument()
    expect(out.speak).not.toHaveBeenCalled()
  })

  it('hides the mic and recommends Chrome or Edge where speech is not supported', async () => {
    ctx = baseCtx
    wrap(<AssistantPanel speechIn={{ supported: false, start: vi.fn(), stop: vi.fn() }} speechOut={fakeOut()} />)
    fireEvent.click(await screen.findByRole('button', { name: /ask/i }))
    expect(screen.queryByTestId('mic')).not.toBeInTheDocument()
    expect(screen.getByText(/Chrome or Edge/)).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: /message/i })).toBeInTheDocument()
  })

  it('shows a draft card with lines, total and warnings; Open draft goes to the form', async () => {
    ctx = baseCtx
    callFunction.mockResolvedValue({
      reply: 'Draft SI-SAD-2026-00012 saved.',
      result: 'ok',
      actions: [],
      cards: [{ doc_type: 'SI', id: 'inv1', doc_no: 'SI-SAD-2026-00012', party: 'Bright Solutions Pvt Ltd', godown: 'MAIN', total: 1404, payment_type: 'credit',
        lines: [{ item: 'MOU-050', name: 'Logitech M185 wireless mouse', rack: 'R1', qty: 2, price: 600, amount: 1404 }],
        warnings: [{ kind: 'credit', message: 'This sale takes the customer over the credit limit' }] }],
    })
    wrap(<AssistantPanel speechIn={new FakeIn()} speechOut={fakeOut()} />)
    fireEvent.click(await screen.findByRole('button', { name: /ask/i }))
    fireEvent.change(screen.getByRole('textbox', { name: /message/i }), { target: { value: 'sell 2 wireless mouse to bright on credit' } })
    fireEvent.click(screen.getByRole('button', { name: /send/i }))
    const card = await screen.findByTestId('draft-card')
    expect(card).toHaveTextContent('SI-SAD-2026-00012')
    expect(card).toHaveTextContent('MOU-050')
    expect(card).toHaveTextContent('credit limit')
    fireEvent.click(screen.getByRole('button', { name: /open draft/i }))
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/txn/sales-invoices/inv1'))
  })

  it('opens a screen when the assistant asks to, only if allowed', async () => {
    ctx = baseCtx
    callFunction.mockResolvedValueOnce({ reply: 'Opening.', cards: [], result: 'ok', actions: [{ type: 'open_screen', screen: 'rpt_low_stock' }] })
    wrap(<AssistantPanel speechIn={new FakeIn()} speechOut={fakeOut()} />)
    fireEvent.click(await screen.findByRole('button', { name: /ask/i }))
    fireEvent.change(screen.getByRole('textbox', { name: /message/i }), { target: { value: 'open low stock' } })
    fireEvent.click(screen.getByRole('button', { name: /send/i }))
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/reports/low-stock'))
  })

  it('shows a server error in the chat', async () => {
    ctx = baseCtx
    callFunction.mockRejectedValue(new Error('The assistant is not set up yet (OPENROUTER_API_KEY is missing)'))
    wrap(<AssistantPanel speechIn={new FakeIn()} speechOut={fakeOut()} />)
    fireEvent.click(await screen.findByRole('button', { name: /ask/i }))
    fireEvent.change(screen.getByRole('textbox', { name: /message/i }), { target: { value: 'hi' } })
    fireEvent.click(screen.getByRole('button', { name: /send/i }))
    expect(await screen.findByText(/not set up yet/)).toBeInTheDocument()
  })
})
