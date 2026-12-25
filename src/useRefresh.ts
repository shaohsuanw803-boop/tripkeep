import { tr } from './language.ts'
import { useRef, useState, useEffect } from 'react'
import type { Journey, Change } from './types.ts'
import { startRefresh, updateTrip } from './store.ts'
import { refresh } from './api.ts'
import { readVictoria, watchPayload } from './live.ts'
import { isFresh } from './utils.ts'

// Explicit refresh retains the original trip. Unmatched legs can still use
// the journey provider, with indices restored before anything reaches storage.
export async function refreshJourney(
  j: Journey,
  signal: AbortSignal,
  victoria: boolean,
): Promise<Change[]> {
  signal.throwIfAborted()
  if (j.source !== 'live') return []
  if (!victoria) return refresh(j, signal)
  const payload = watchPayload(j, Date.now())
  const changes = await readVictoria(j, payload, signal).catch(() => [])
  signal.throwIfAborted()
  const direct = changes.filter((c) => c.status !== 'unknown')
  if (!direct.length) return refresh(j, signal)
  const matched = new Set(direct.map((c) => c.index))
  const others = j.legs.flatMap((leg, index) =>
    leg.mode !== 'walk' && !matched.has(index) ? [{ leg, index }] : [],
  )
  if (!others.length) return direct
  let fallback: Change[]
  try {
    const missing = await refresh({ ...j, legs: others.map((r) => r.leg) }, signal)
    fallback = missing.map((c) => ({ ...c, index: others[c.index].index }))
  } catch {
    signal.throwIfAborted()
    fallback = others.map(({ index }) => ({ index, status: 'unknown', checkedAt: Date.now() }))
  }
  return [...direct, ...fallback].sort((a, b) => a.index - b.index)
}

/** Only the user starts network requests. Both aborted and obsolete responses are discarded. */
export function useRefresh(
  j: Journey,
  online: boolean,
  enabled: boolean,
  sync: (announce?: boolean) => Promise<void>,
  message: (t: string) => void,
  failure: () => void,
  victoria: boolean,
) {
  const req = useRef<AbortController | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setBusy(false)
    return () => req.current?.abort()
  }, [j.id, enabled, online, victoria])
  function cancel() {
    req.current?.abort()
    setBusy(false)
  }
  async function refreshNow() {
    if (j.source === 'demo') return
    if (!enabled) {
      message(tr('Set the project contact page first.', '请先配置项目联系页'))
      return
    }
    if (!online) {
      message(tr('Offline · Original times available', '当前离线，原计划仍可查看'))
      return
    }
    cancel()
    const request = new AbortController()
    req.current = request
    const { signal } = request
    setBusy(true)
    try {
      const ticket = await startRefresh(j.id)
      if (signal.aborted) return
      if (!ticket) {
        await sync()
        message(tr('This trip has been deleted.', '该行程已被删除'))
        return
      }
      let data: Change[], info: string | undefined
      try {
        data = await refreshJourney(j, signal, victoria)
        info = !data.length
          ? tr('No live estimate. Showing scheduled times.', '暂无直接预测，显示原定时刻')
          : data.some((c) => c.status === 'unknown')
            ? tr(
                'Some services couldn’t be matched. Check the timetable.',
                '部分班次无法匹配，请核对时刻表',
              )
            : undefined
      } catch (e) {
        if (signal.aborted) return
        data = j.legs.flatMap((l, index): Change[] =>
          l.mode === 'walk' ? [] : [{ index, status: 'unknown', checkedAt: Date.now() }],
        )
        info = (e as Error).message
      }
      if (signal.aborted) return
      const accepted = await updateTrip(j.id, { changes: data, ticket })
      await sync(!!accepted)
      // Checked time is already visible beside Refresh. Keep the map clear
      // for the updated arrival or a service-specific alert.
      if (accepted && !signal.aborted) {
        if (accepted.changes.some((c) => c.previous))
          message(
            tr('No new update. Check the previous disruption.', '未能确认最新车况，保留上次异常供核对'),
          )
        else if (info) {
          const current = accepted.changes.some(
            (c) => c.origin === 'victoria' && c.status !== 'unknown' && isFresh(c, Date.now()),
          )
          if (!current || accepted.changes.some((c) => c.status === 'unknown')) message(info)
        }
      }
    } catch {
      if (!signal.aborted) {
        failure()
        message(tr('Storage unavailable. Update wasn’t saved.', '存储不可用，车况没有保存'))
      }
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }
  return { busy, refreshNow, cancel }
}
