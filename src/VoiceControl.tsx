import { CatAvatar } from './CatAvatar.tsx'
import { tr, english } from './language.ts'
import { useEffect, useRef, useState } from 'react'
import { AudioLines, Square, X } from 'lucide-react'
import { listenOnce } from './speech.ts'
import './voice-live.css'

type Session = { cancel: AbortController; finish: AbortController }

/** Voice is a deliberate one-sentence gesture. Never keep listening under another sheet. */
export function VoiceControl({
  onText,
  onStart,
  onListening,
  hints = [],
  extended = false,
  waveform = false,
  mixed = false,
}: {
  onText: (text: string) => void
  onStart?: () => void
  onListening?: () => void
  hints?: string[]
  extended?: boolean
  waveform?: boolean
  mixed?: boolean
}) {
  const current = useRef<Session | undefined>(undefined)
  const root = useRef<HTMLSpanElement>(null)
  const previousMixed = useRef(mixed)
  useEffect(() => {
    if (previousMixed.current !== mixed) cancel()
    previousMixed.current = mixed
  }, [mixed])
  const [status, setStatus] = useState('')
  const [draft, setDraft] = useState('')
  const [active, setActive] = useState(false)
  const [ready, setReady] = useState(false)
  function cancel() {
    const last = current.current
    current.current = undefined
    last?.cancel.abort()
    setStatus('')
    setDraft('')
    setActive(false)
    setReady(false)
  }
  useEffect(() => {
    if (!active) return
    const hide = () => {
      if (document.hidden) cancel()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        cancel()
      }
    }
    const outside = (e: Event) => {
      if (e.target instanceof Node && !root.current?.contains(e.target)) cancel()
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', cancel)
    document.addEventListener('keydown', key, true)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', cancel)
      document.removeEventListener('keydown', key, true)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
    }
  }, [active])
  useEffect(
    () => () => {
      current.current?.cancel.abort()
      current.current = undefined
    },
    [],
  )
  useEffect(() => {
    if (active || !status) return
    const timer = setTimeout(() => setStatus(''), 6000)
    return () => clearTimeout(timer)
  }, [status, active])
  async function start() {
    if (current.current) return
    onStart?.()
    const token = { cancel: new AbortController(), finish: new AbortController() }
    current.current = token
    setStatus(
      mixed
        ? tr('Starting Qwen…', '正在准备千问听写…')
        : tr('Preparing voice input…', '正在准备本机语音…'),
    )
    setActive(true)
    try {
      const transcript = await listenOnce({
        signal: token.cancel.signal,
        finish: token.finish.signal,
        language: english ? 'en-AU' : 'zh-CN',
        mixed,
        hints: mixed ? [] : hints,
        partial: (text) => {
          if (current.current === token) setDraft(text)
        },
        status: (info) => {
          if (current.current !== token) return
          const listening = info.startsWith(tr('Listening', '正在听'))
          setReady(listening)
          if (listening) onListening?.()
          setStatus(info)
        },
      })
      if (current.current !== token) return
      setStatus('')
      onText(transcript)
    } catch (err) {
      if (current.current === token && !token.cancel.signal.aborted) {
        setStatus(
          (err as Error).name === 'AbortError'
            ? ''
            : (err as Error).message || tr('Try typing your request.', '未听清，请改用文字。'),
        )
      }
    } finally {
      if (current.current === token) {
        current.current = undefined
        setActive(false)
        setDraft('')
        setReady(false)
      }
    }
  }
  return (
    <span ref={root} className={'voiceSlot' + (extended ? ' extendedVoice' : '')}>
      <button
        type="button"
        aria-label={active ? tr('Stop listening', '结束语音') : tr('Voice input', '语音输入')}
        title={
          active
            ? tr('Done', '说完了')
            : mixed
              ? tr('Bilingual voice input with Qwen', '千问中英听写')
              : tr('Use on-device voice input', '点一下，说普通话')
        }
        className={'voiceAction' + (active ? ' capturing' : '')}
        aria-disabled={active && !ready}
        onClick={() => (active ? ready && current.current?.finish.abort() : void start())}
      >
        {active ? (
          <Square size={15} fill="currentColor" />
        ) : extended || waveform ? (
          <AudioLines size={20} />
        ) : (
          <CatAvatar size={36} className="miniGuide" />
        )}
      </button>
      {status && (
        <span role="status" aria-live="polite" className={'voiceStatus' + (active ? ' listening' : '')}>
          {active && (
            <b className="voiceBars" aria-hidden>
              <i />
              <i />
              <i />
              <i />
              <i />
            </b>
          )}
          <span className={ready && draft ? 'voiceAnnounce' : undefined}>{status}</span>
          {ready && draft && (
            <span className="voiceDraft" aria-hidden="true">
              <bdi>{draft}</bdi>
            </span>
          )}
          {active && (
            <button
              aria-label={tr('Cancel voice input', '取消语音')}
              title={tr('Cancel voice input', '取消语音')}
              type="button"
              onClick={cancel}
            >
              <X size={18} />
            </button>
          )}
        </span>
      )}
    </span>
  )
}
