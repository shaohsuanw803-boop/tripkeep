import { useEffect, useMemo, useRef, useState } from 'react'
import { choicesWithEvidence, type Evidence } from './candidates.ts'
import { DEMO_NOW } from './demo.ts'
import { rank, paceForService, type Preference } from './ranking.ts'
import type { TransitBatch } from './transitSearch.ts'
import type { Journey } from './types.ts'

/** The live order can change independently of the line currently under the pointer.
 * Inspecting a row must never select or overwrite the passenger's saved trip. */
export function useTransitPreview(
  batch: TransitBatch | null,
  history: Evidence,
  pref: Preference,
  base?: Journey,
  pace?: number,
) {
  const { results, extra = null, savedAt } = batch ?? {}
  const demo = results?.[0]?.journey.source === 'demo'
  const merged = results ? choicesWithEvidence(results, extra, history) : []
  const ranked = results
    ? rank(
        merged,
        pref,
        demo ? DEMO_NOW : Date.now(),
        base ? paceForService(merged, base, pace) : undefined,
      )
    : undefined
  // The previous map line is still a useful reference when live predictions have gone stale.
  const capturedBest = useMemo(
    () =>
      savedAt && results ? rank(results, pref, demo ? DEMO_NOW : savedAt).best?.r.journey : undefined,
    [savedAt, results, pref, demo],
  )
  // Hover and keyboard preview are ephemeral. The saved trip changes only on click.
  const [inspected, setInspected] = useState<string>()
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const preview =
    ranked?.ordered.find((item) => item.r.journey.id === inspected)?.r.journey ??
    ranked?.best?.r.journey ??
    capturedBest ??
    (savedAt ? ranked?.warnings[0]?.r.journey : undefined)

  function inspect(id?: string) {
    clearTimeout(timer.current)
    if (!id) setInspected(undefined)
    else timer.current = window.setTimeout(() => setInspected(id), 110)
  }
  return { demo, merged, ranked, preview, inspect }
}
