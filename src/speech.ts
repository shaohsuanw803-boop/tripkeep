import { tr } from './language.ts'
/** A single consent gesture produces at most one editable transcript, never an action. */
export type VoiceOptions = {
  signal: AbortSignal
  finish: AbortSignal
  mixed?: boolean
  language: string
  hints: string[]
  status: (label: string) => void
  /** A replaceable draft for the active control. Empty text retracts a previous draft. */
  partial?: (text: string) => void
}
type Sample = { 0?: { transcript: string }; isFinal?: boolean }
type Device = {
  processLocally?: boolean
  lang: string
  continuous: boolean
  interimResults: boolean
  phrases?: unknown[]
  onresult: ((event: { results: ArrayLike<Sample>; resultIndex: number }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onaudiostart?: (() => void) | null
  onstart?: (() => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}
type Engine = {
  new (): Device
  available?: (options: { langs: string[]; processLocally: boolean }) => Promise<string>
}
type Fallback = (o: VoiceOptions) => Promise<string>
const missing = tr('I didn’t catch that. Try again or type.', '没有听清，请再说一次或改用文字。')
export function tidyVoice(raw: string) {
  return raw
    .normalize('NFC')
    .trim()
    .replace(/\s+/gu, ' ')
    .replace(/(?<=[\p{Script=Han}，、])\s+(?=[\p{Script=Han}，。、？！])/gu, '')
    .replace(/[。.!！]+$/u, '')
    .trim()
}
// Both engines may repeat, revise or completely retract an interim transcript.
export function previewFor(o: VoiceOptions) {
  let previous = ''
  return (raw: string) => {
    if (!o.partial || o.signal.aborted || o.finish.aborted) return
    const draft = tidyVoice(raw)
    if (previous === draft) return
    previous = draft
    o.partial(draft)
  }
}
function browserEngine() {
  const w = globalThis as { SpeechRecognition?: Engine; webkitSpeechRecognition?: Engine }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}
class UnsupportedLocalPack extends Error {}
function nativeOnce(o: VoiceOptions, Constructor: Engine): Promise<string> {
  const engine = new Constructor()
  engine.processLocally = true
  if (engine.processLocally !== true)
    throw new UnsupportedLocalPack(tr('On-device speech is unavailable.', '无法开启本机识别。'))
  engine.lang = o.language
  engine.continuous = false
  engine.interimResults = true
  const preview = previewFor(o)
  const Phrase = (
    globalThis as { SpeechRecognitionPhrase?: new (phrase: string, boost: number) => unknown }
  ).SpeechRecognitionPhrase
  if (Phrase && 'phrases' in engine && o.hints.length) {
    try {
      engine.phrases = o.hints
        .filter((s) => s.trim().length > 0 && s.length < 55)
        .slice(0, 12)
        .map((h) => new Phrase(h, 2))
    } catch {
      /* Some engines do not support phrase biasing. */
    }
  }
  return new Promise((resolve, reject) => {
    const readyEvent = 'onaudiostart' in engine ? 'onaudiostart' : 'onstart'
    let ended = false,
      listening = false,
      stopping = false
    let timer: ReturnType<typeof setTimeout>
    function done(value?: string, err?: Error) {
      if (ended) return
      ended = true
      clearTimeout(timer)
      o.signal.removeEventListener('abort', cancel)
      o.finish.removeEventListener('abort', stop)
      engine[readyEvent] = null
      engine.onend = engine.onerror = engine.onresult = null
      try {
        engine.abort()
      } catch {
        /* already stopped */
      }
      if (err) reject(err)
      else if (!value) reject(new Error(missing))
      else resolve(value)
    }
    function cancel() {
      done(undefined, new DOMException(tr('Cancelled', '取消'), 'AbortError'))
    }
    function stop() {
      if (ended || stopping) return
      stopping = true
      clearTimeout(timer)
      timer = setTimeout(() => done(), 3000)
      try {
        engine.stop()
      } catch {
        done()
      }
    }
    o.signal.addEventListener('abort', cancel, { once: true })
    o.finish.addEventListener('abort', stop, { once: true })
    engine.onresult = (e) => {
      if (ended) return
      // A Web Speech result contains the whole utterance so far, not a delta.
      // A final prefix followed by a provisional destination must not start a trip.
      const segments = Array.from(e.results)
      const phrase = segments.map((s) => s[0]?.transcript || '').join(' ')
      if (!segments.length || segments.some((s) => s.isFinal !== true)) {
        if (!stopping) preview(phrase)
        return
      }
      done(tidyVoice(phrase))
    }
    engine.onerror = ({ error }) => {
      if (error === 'language-not-supported' || error === 'phrases-not-supported')
        return done(undefined, new UnsupportedLocalPack())
      done(
        undefined,
        new Error(
          error === 'not-allowed' || error === 'service-not-allowed'
            ? tr(
                'Microphone blocked. Allow it for this site, then try again.',
                '未获麦克风权限，可以直接输入文字。',
              )
            : error === 'audio-capture'
              ? tr('No microphone found.', '找不到可用的麦克风。')
              : error === 'no-speech'
                ? missing
                : tr(
                    'On-device speech is unavailable. Try keyboard dictation.',
                    '本机语音识别不可用，请使用键盘听写。',
                  ),
        ),
      )
    }
    engine.onend = () => done()
    // Permission prompts are not part of the speaker's 12-second window.
    // The recognition service can start before audio capture is ready.
    engine[readyEvent] = () => {
      if (ended || listening || stopping) return
      listening = true
      clearTimeout(timer)
      timer = setTimeout(stop, 12_000)
      o.status(tr('Listening · Tap ■ to finish', '正在听，说完可点 ■'))
    }
    timer = setTimeout(
      () =>
        done(
          undefined,
          new Error(tr('Microphone access timed out. Try again.', '启用麦克风超时，请重试。')),
        ),
      30_000,
    )
    o.status(tr('Waiting for microphone access…', '等待麦克风权限…'))
    if (ended || stopping) return
    try {
      engine.start()
    } catch (e) {
      if ((e as Error)?.name === 'NotSupportedError') return done(undefined, new UnsupportedLocalPack())
      done(
        undefined,
        new Error(tr('Microphone unavailable. Try typing.', '无法使用麦克风，请改用文字。')),
      )
    }
  })
}
async function local(o: VoiceOptions) {
  if (o.language !== 'zh-CN' && !/^en(?:-|$)/i.test(o.language))
    throw new Error(tr('Choose English or Mandarin for offline voice.', '离线语音请选择英语或普通话。'))
  if (
    !globalThis.isSecureContext ||
    !navigator.mediaDevices?.getUserMedia ||
    !('AudioWorkletNode' in window)
  )
    throw new Error(
      tr(
        'This window can’t use a microphone. Open this link in Edge or Chrome.',
        '设备不支持本机听写，可使用键盘麦克风。',
      ),
    )
  o.status(
    o.language === 'zh-CN'
      ? tr('Loading offline Mandarin…', '正在准备离线中文语音…')
      : tr('Loading offline English…', '正在准备离线英语语音…'),
  )
  const { dictate } = await import('./localSpeech.ts')
  o.signal.throwIfAborted()
  return dictate(o)
}
// Cache only a stable engine capability briefly. Never reuse a recorder,
// transcript, phrase list or permission decision, and recheck transient states.
const capability = new WeakMap<Engine, { lang: string; available: boolean; expires: number }>()
async function hasPack(Engine: Engine | undefined, lang: string) {
  if (!Engine?.available || !('processLocally' in Engine.prototype)) return false
  const known = capability.get(Engine)
  if (known?.lang === lang && known.expires > performance.now()) return known.available
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const state = await Promise.race([
      Engine.available({ langs: [lang], processLocally: true }),
      new Promise<undefined>((r) => {
        timer = setTimeout(() => r(undefined), 650)
      }),
    ])
    const available = state === 'available'
    if (available || state === 'unavailable' || state === 'downloadable') {
      capability.set(Engine, { lang, available, expires: performance.now() + 60_000 })
    }
    return available
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}
async function mixedDictation(o: VoiceOptions) {
  if (
    !globalThis.isSecureContext ||
    !navigator.mediaDevices?.getUserMedia ||
    !('AudioWorkletNode' in window) ||
    !('WebSocket' in window)
  )
    throw new Error(
      tr(
        'Bilingual dictation is unavailable on this device. Try typing.',
        '此设备不支持中英听写，请改用文字。',
      ),
    )
  const { dictateMixed } = await import('./mixedSpeech.ts')
  o.signal.throwIfAborted()
  return dictateMixed(o)
}

export async function listenOnce(
  o: VoiceOptions,
  Constructor = browserEngine(),
  fallback: Fallback = local,
  mixed: Fallback = mixedDictation,
) {
  o.signal.throwIfAborted()
  if (o.finish.aborted) throw new DOMException(tr('Cancelled', '取消'), 'AbortError')
  if (o.mixed === true) {
    const value = tidyVoice(await mixed({ ...o, hints: [] }))
    o.signal.throwIfAborted()
    if (!value) throw new Error(missing)
    return value
  }
  const available = await hasPack(Constructor, o.language)
  o.signal.throwIfAborted()
  if (o.finish.aborted) throw new DOMException(tr('Cancelled', '取消'), 'AbortError')
  let value: string
  if (Constructor && available) {
    try {
      value = await nativeOnce(o, Constructor)
    } catch (error) {
      capability.delete(Constructor)
      // A browser can advertise an unavailable language or phrase pack.
      // Never retry a denial, silence, cancellation or a stopped microphone.
      if (!(error instanceof UnsupportedLocalPack) || o.signal.aborted || o.finish.aborted) throw error
      capability.set(Constructor, {
        lang: o.language,
        available: false,
        expires: performance.now() + 60_000,
      })
      o.partial?.('')
      value = await fallback(o)
    }
  } else value = await fallback(o)
  o.signal.throwIfAborted()
  const cleaned = tidyVoice(value)
  if (!cleaned) throw new Error(missing)
  return cleaned
}
