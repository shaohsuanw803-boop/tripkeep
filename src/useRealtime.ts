import { tr, english } from './language.ts'
import { useState, useEffect, useRef } from 'react'
import { type Features, freshObservations, localFeatures, watchPayload } from './live.ts'
import { updatesPath } from './cloudContract.ts'
import { saveBroadcast } from './store.ts'
import type { Journey } from './types.ts'
import { DEMO_NOW, demoChanges } from './demo.ts'

export function useFeatures(wanted: boolean) {
  const [features, set] = useState<Features>({ victoria: false })
  useEffect(() => {
    if (!wanted) return
    let current: AbortController | undefined
    const refresh = () => {
      if (document.hidden) return
      current?.abort()
      const c = new AbortController()
      current = c
      localFeatures(c.signal)
        .then((f) => {
          if (!c.signal.aborted) set(f)
        })
        .catch(() => {
          if (!c.signal.aborted) set({ victoria: false })
        })
    }
    refresh()
    // The connection form opens in its own tab. Its signal carries no key,
    // request data or claimed connection state. Re-read the local service.
    let channel: BroadcastChannel | undefined
    try {
      channel = new BroadcastChannel('tripkeep-service-change')
      channel.onmessage = refresh
    } catch {
      /* Focus and resume still work in restricted web views. */
    }
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      current?.abort()
      channel?.close()
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [wanted])
  return features
}
type State = 'loading' | 'ok' | 'noForecast' | 'paused' | 'outside' | 'unavailable'
const labels: Record<State, string> = {
  loading: tr('Checking services', '正在核对车况'),
  ok: tr('Live updates', '前台更新车况'),
  noForecast: tr('No new estimate', '暂无新预测'),
  paused: tr('Updates paused', '车况更新暂停'),
  outside: tr('Updates closer to departure', '临近发车时更新'),
  unavailable: tr('No automatic updates', '这趟暂无自动预报'),
}
export function useRealtime(
  j: Journey,
  watch: boolean,
  visible: boolean,
  online: boolean,
  sync: (notify?: boolean) => Promise<void>,
) {
  const [state, set] = useState<{ id: string; value: State }>()
  useEffect(() => {
    if (!watch || !online || !visible || j.source !== 'live') return
    const c = new AbortController()
    const { signal } = c
    let timer = 0
    const show = (value: State) => {
      if (!signal.aborted) set({ id: j.id, value })
    }
    async function poll() {
      if (signal.aborted || document.hidden || !navigator.onLine) return
      const now = Date.now()
      const body = watchPayload(j, now)
      if (!body.rides.length) {
        if (j.legs.some((l) => l.mode !== 'walk' && l.start > now + 30 * 60_000)) {
          show('outside')
          timer = window.setTimeout(poll, 60_000)
        } else show('unavailable')
        return
      }
      try {
        const r = await fetch(updatesPath, {
          method: 'POST',
          referrerPolicy: 'strict-origin',
          signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
          redirect: 'error',
          credentials: 'omit',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        if (!r.ok) throw new Error('no feed')
        const latest = freshObservations(j, await r.json(), Date.now()).filter((v) =>
          body.rides.some((l) => l.index === v.index),
        )
        if (signal.aborted || document.hidden) return
        if (latest.length && (await saveBroadcast(j.id, latest, signal))) await sync(true)
        show(latest.some((c) => c.status !== 'unknown') ? 'ok' : 'noForecast')
      } catch {
        show('paused')
      }
      if (!signal.aborted) timer = window.setTimeout(poll, 60_000)
    }
    show('loading')
    void poll()
    return () => {
      c.abort()
      clearTimeout(timer)
    }
  }, [watch, visible, online, j.id, sync])
  if (watch && visible && online && j.source === 'live')
    return labels[state?.id === j.id ? state.value : 'loading']
}
export function localVoice() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window
    ? window.speechSynthesis
        .getVoices()
        .find(
          (v) =>
            v.localService && (english ? /^en(?:-|_|$)/iu : /^zh(?:-CN|-Hans|_CN|$)/iu).test(v.lang),
        )
    : undefined
}
export function useSpeechAlerts() {
  const [read, setRead] = useState(false)
  const [available, setAvailable] = useState(false)
  const current = useRef<SpeechSynthesisUtterance | undefined>(undefined)
  function stop() {
    if (current.current && 'speechSynthesis' in window) {
      current.current = undefined
      window.speechSynthesis.cancel()
    }
  }
  useEffect(() => {
    if (!('speechSynthesis' in window)) return
    const check = () => setAvailable(!!localVoice())
    check()
    const hide = () => {
      if (document.hidden) stop()
    }
    window.speechSynthesis.addEventListener?.('voiceschanged', check)
    document.addEventListener('visibilitychange', hide)
    return () => {
      stop()
      window.speechSynthesis.removeEventListener?.('voiceschanged', check)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [])
  function speak(text: string) {
    if (!read || document.hidden) return
    const voice = localVoice()
    if (!voice || typeof SpeechSynthesisUtterance === 'undefined') return
    stop()
    const item = new SpeechSynthesisUtterance(
      english
        ? text
        : text.replace(
            /\b(\d\d):(\d\d)\b/gu,
            (_, h, m) => Number(h) + '点' + (m === '00' ? '整' : m + '分'),
          ),
    )
    item.voice = voice
    item.lang = voice.lang
    item.onend = item.onerror = () => {
      if (current.current === item) current.current = undefined
    }
    current.current = item
    try {
      window.speechSynthesis.speak(item)
    } catch {
      current.current = undefined
    }
  }
  return {
    available,
    read,
    toggle: () => {
      stop()
      setRead(!read)
    },
    speak,
    stop,
  }
}

// This standalone accelerated replay never writes to daily history. Pausing
// or returning to the map does not subscribe the rider to any other service.
export function useReplay(j: Journey, enabled: boolean, visible: boolean) {
  const [phase, setPhase] = useState(0)
  useEffect(() => {
    if (!enabled || !visible || phase >= 2) return
    const timer = window.setTimeout(() => setPhase((p) => Math.min(p + 1, 2)), phase === 0 ? 2400 : 6200)
    return () => clearTimeout(timer)
  }, [enabled, visible, phase])
  if (!enabled) return
  const minute = 60_000
  const now = DEMO_NOW + [12, 18, 26][phase] * minute
  const changes = demoChanges(j, 'normal').map((c) => {
    const delay = c.index === 3 && phase > 0 ? 6 * minute : 0
    return {
      ...c,
      checkedAt: phase === 2 ? DEMO_NOW + 18 * minute : now,
      start: c.start! + delay,
      end: c.end! + delay,
    }
  })
  return { phase, now, changes, restart: () => setPhase(0) }
}
