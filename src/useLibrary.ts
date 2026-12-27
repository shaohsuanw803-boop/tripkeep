import { scoped } from './scope.ts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { library, originalResults, beginLookup, saveLookup, type Library } from './store.ts'
import { lookupExpired, type CaptureLookup } from './lookup.ts'
import { shouldClean } from './retention.ts'

// Other tabs receive invalidation only. Trips, locations and metrics never enter a message.
export function useLibrary(initial: Library, failed: boolean) {
  const [lib, setLib] = useState(initial),
    [warning, setWarning] = useState(failed)
  const generation = useRef(0)
  const channel = useRef<BroadcastChannel | undefined>(undefined)
  const failure = useCallback(() => setWarning(true), [])
  const sync = useCallback(
    async (announce = false) => {
      const token = ++generation.current
      try {
        const next = await library()
        if (announce || next.expired.length) channel.current?.postMessage('changed')
        if (token === generation.current) {
          setLib(next)
          setWarning(false)
        }
      } catch (e) {
        failure()
        throw e
      }
    },
    [failure],
  )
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
  return { lib, warning, failure, commit, sync, capture, lostPreview, past: evidence.saved, evidence }
}
