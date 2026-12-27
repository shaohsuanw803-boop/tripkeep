import { scoped } from './scope.ts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  library,
  originalResults,
  beginLookup,
  saveLookup,
  type Library,
  type remember,
} from './store.ts'
import { lookupExpired, type CaptureLookup } from './lookup.ts'
import { shouldClean } from './retention.ts'

type Receipt = Awaited<ReturnType<typeof remember>>

// Other tabs receive invalidation only. Trips, locations and metrics never enter a message.
export function useLibrary(initial: Library, failed: boolean) {
  const [lib, setLib] = useState(initial),
    [warning, setWarning] = useState(failed)
  const generation = useRef(0)
  const applied = useRef({ token: 0, library: initial })
  const channel = useRef<BroadcastChannel | undefined>(undefined)
  const failure = useCallback(() => setWarning(true), [])
  const sync = useCallback(
    async (announce = false, receipt?: Receipt) => {
      const token = ++generation.current
      let next: Library
      let partial = false
      try {
        next = await library()
      } catch (error) {
        if (token < applied.current.token) return
        failure()
        if (!receipt) throw error
        // The write committed. Keep its result in this snapshot only so a
        // successful refresh can replace it, including a change of platform.
        const { journey, ...state } = receipt
        const previous = applied.current.library
        next = {
          ...previous,
          selected: journey,
          history: [journey, ...previous.history.filter((j) => j.id !== journey.id)],
          meta: { ...previous.meta, [journey.id]: state },
        }
        partial = true
      }
      if (announce || next.expired.length) channel.current?.postMessage('changed')
      // A refresh that has merely started cannot supersede a completed read.
      if (token > applied.current.token) {
        applied.current = { token, library: next }
        setLib(next)
        setWarning(partial)
      }
    },
    [failure],
  )
  async function confirmSelection(id: string, receipt?: Receipt) {
    await sync(true, receipt)
    return Object.hasOwn(applied.current.library.meta, id)
  }
  useEffect(() => {
    const reload = () => void sync().catch(failure)
    const resume = () => {
      if (!document.hidden) reload()
    }
    if ('BroadcastChannel' in window) {
      channel.current = new BroadcastChannel(scoped('tripkeep-library'))
      channel.current.onmessage = reload
    }
    window.addEventListener('focus', resume)
    window.addEventListener('pageshow', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      channel.current?.close()
      channel.current = undefined
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('focus', resume)
      window.removeEventListener('pageshow', resume)
    }
  }, [sync, failure])
  useEffect(() => {
    if (lib.cleanup === 'manual') return
    const timer = window.setInterval(() => {
      if (
        !document.hidden &&
        ((lib.companion && lookupExpired(lib.companion, Date.now(), lib.cleanup)) ||
          lib.lookups.some((r) => lookupExpired(r, Date.now(), lib.cleanup)) ||
          Object.values(lib.meta).some((m) => shouldClean(m, Date.now(), lib.cleanup)))
      )
        void sync().catch(failure)
    }, 30000)
    return () => window.clearInterval(timer)
  }, [lib, sync, failure])
  const commit = useCallback(
    async (job: Promise<unknown>) => {
      await job
      await sync(true)
    },
    [sync],
  )
  const [lostPreview, setLostPreview] = useState(false)
  // Reserve order at request start. A response may arrive after a newer tab or a clear.
  const capture = useCallback<CaptureLookup>(
    (detour) => {
      const reservation = beginLookup().catch(() => undefined)
      return async (draft, signal) => {
        const id = await reservation
        if (signal.aborted) return
        try {
          if (!id) throw new Error('storage')
          if (!(await saveLookup(id, draft, Date.now(), detour))) return
          await sync(true)
          setLostPreview(false)
          return id
        } catch {
          setLostPreview(true)
          failure()
        }
      }
    },
    [sync, failure],
  )
  const evidence = useMemo(() => originalResults(lib), [lib])
  return {
    lib,
    warning,
    failure,
    commit,
    sync,
    confirmSelection,
    capture,
    lostPreview,
    past: evidence.saved,
    evidence,
  }
}
