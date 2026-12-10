// Speech behind small interfaces, so the browser's Web Speech API can be swapped for another engine later.

export type SpeechLang = 'en-US' | 'ur-PK'

export interface SpeechInputHandlers {
  onInterim: (text: string) => void
  onFinal: (text: string) => void
  onError: (message: string) => void
  onEnd: () => void
}

export interface SpeechInput {
  readonly supported: boolean
  start(lang: SpeechLang, handlers: SpeechInputHandlers): void
  stop(): void
}

export interface SpeechOutput {
  readonly supported: boolean
  speak(text: string, lang?: SpeechLang): void
  cancel(): void
}

/** Urdu script in the text means an Urdu voice; Latin (English or Roman Urdu) uses English. */
export function detectLang(text: string): SpeechLang {
  return /[؀-ۿ]/.test(text) ? 'ur-PK' : 'en-US'
}

const ERRORS: Record<string, string> = {
  'not-allowed': 'Microphone permission was denied. Allow the microphone in the browser and try again.',
  'service-not-allowed': 'Speech recognition is blocked in this browser.',
  'no-speech': 'No speech heard. Hold the mic button and speak.',
  'audio-capture': 'No microphone found.',
  network: 'Speech recognition needs an internet connection.',
  'language-not-supported': 'This browser cannot recognise that language.',
}

// Minimal typing of the parts of the Web Speech API we use.
interface RecognitionResult { isFinal: boolean; 0: { transcript: string } }
interface RecognitionEvent { resultIndex: number; results: ArrayLike<RecognitionResult> }
interface Recognition {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((e: RecognitionEvent) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type RecognitionCtor = new () => Recognition

export class WebSpeechInput implements SpeechInput {
  private rec: Recognition | null = null
  private ctor: RecognitionCtor | undefined

  constructor(win: unknown = typeof window !== 'undefined' ? window : undefined) {
    const w = win as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor } | undefined
    this.ctor = w?.SpeechRecognition ?? w?.webkitSpeechRecognition
  }

  get supported() {
    return Boolean(this.ctor)
  }

  start(lang: SpeechLang, h: SpeechInputHandlers) {
    if (!this.ctor) return h.onError('Speech recognition is not supported in this browser. Use Chrome or Edge.')
    this.rec?.abort()
    const rec = new this.ctor()
    rec.lang = lang
    rec.interimResults = true
    rec.continuous = true
    let finalText = ''
    rec.onresult = (e) => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]
        if (r.isFinal) finalText += r[0].transcript
        else interim += r[0].transcript
      }
      h.onInterim((finalText + interim).trim())
    }
    rec.onerror = (e) => {
      if (e.error !== 'aborted') h.onError(ERRORS[e.error] ?? `Speech error: ${e.error}`)
    }
    rec.onend = () => {
      if (finalText.trim()) h.onFinal(finalText.trim())
      h.onEnd()
      if (this.rec === rec) this.rec = null
    }
    this.rec = rec
    rec.start()
  }

  stop() {
    this.rec?.stop()
  }
}

export class WebSpeechOutput implements SpeechOutput {
  private synth: SpeechSynthesis | undefined
  constructor(win: unknown = typeof window !== 'undefined' ? window : undefined) {
    this.synth = (win as { speechSynthesis?: SpeechSynthesis } | undefined)?.speechSynthesis
  }

  get supported() {
    return Boolean(this.synth) && typeof SpeechSynthesisUtterance !== 'undefined'
  }

  speak(text: string, lang: SpeechLang = detectLang(text)) {
    if (!this.supported || !text.trim()) return
    this.synth!.cancel()
    const u = new SpeechSynthesisUtterance(text)
    u.lang = lang
    const voice = this.synth!.getVoices().find((v) => v.lang.replace('_', '-').toLowerCase().startsWith(lang.slice(0, 2)))
    if (voice) u.voice = voice
    this.synth!.speak(u)
  }

  cancel() {
    this.synth?.cancel()
  }
}
