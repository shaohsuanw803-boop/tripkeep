import { tr, english } from './language.ts'
import { useState, useEffect, useRef } from 'react'
import { type Features, readVictoria, localFeatures, watchSchedule } from './live.ts'
import { isFresh } from './utils.ts'
import { saveBroadcast } from './store.ts'
import type { Journey, Change } from './types.ts'
import { DEMO_NOW, demoChanges } from './demo.ts'

// The trip clock advances immediately on return from a suspended tab.
export function useTravelClock() {
  const [online, setOnline] = useState(navigator.onLine)
  const [visible, setVisible] = useState(!document.hidden)
  const [tick, setTick] = useState(Date.now)
  useEffect(() => {
    const online = () => setOnline(navigator.onLine)
    window.addEventListener('online', online)
    window.addEventListener('offline', online)
    const onShow = () => {
      setVisible(!document.hidden)
      setTick(Date.now())
    }
    document.addEventListener('visibilitychange', onShow)
    const clock = window.setInterval(() => setTick(Date.now()), 15000)
    return () => {
      window.removeEventListener('online', online)
      window.removeEventListener('offline', online)
      document.removeEventListener('visibilitychange', onShow)
      clearInterval(clock)
    }
  }, [])

  return { online, visible, tick }
}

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
  changes: Change[],
  now: number,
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
      const { payload: body, nextEntry } = watchSchedule(j, now)
      if (!body.rides.length) {
        if (Number.isFinite(nextEntry)) {
          show('outside')
          timer = window.setTimeout(poll, Math.min(60_000, nextEntry - now))
        } else show('unavailable')
        return
      }
      let delay = 60_000
      try {
        const latest = await readVictoria(j, body, signal, (ms) => {
          delay = ms
        })
        if (signal.aborted || document.hidden) return
        if (latest.length && (await saveBroadcast(j.id, latest, signal))) await sync(true)
        show(latest.some((c) => c.status !== 'unknown') ? 'ok' : 'noForecast')
      } catch {
        show('paused')
      }
      // A later leg may enter the watch window before the current feed can retry.
      // The gateway continues to enforce each provider's own limit.
      if (!signal.aborted)
        timer = window.setTimeout(poll, Math.min(delay, Math.max(0, nextEntry - Date.now())))
    }
    show('loading')
    void poll()
    return () => {
      c.abort()
      clearTimeout(timer)
    }
  }, [watch, visible, online, j.id, sync])
  if (watch && visible && online && j.source === 'live') {
    const current = state?.id === j.id ? state.value : 'loading'
    // Another tab, a cancellation or a newer manual refresh can reject the
    // latest poll. Label only an accepted direct observation while it is fresh.
    if (current === 'ok' || current === 'noForecast') {
      const live = changes.some(
        (c) => c.origin === 'victoria' && c.status !== 'unknown' && isFresh(c, now),
      )
      return labels[live ? 'ok' : 'noForecast']
    }
    return labels[current]
  }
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
