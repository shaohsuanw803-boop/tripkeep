import type { Favorite } from './favorites.ts'

type Choice = { id: string; at: number }
type Consent = { enabled: true; entries: Choice[] }
const lifetime = 30 * 86_400_000

// Missing, disabled or malformed consent must never enable collection.
export function readConsent(value: unknown): Consent | undefined {
  if (!value || typeof value !== 'object' || !('enabled' in value) || value.enabled !== true) return
  if (!('entries' in value) || !Array.isArray(value.entries)) return
  return { enabled: true, entries: value.entries }
}

// Rebuild each row from the two permitted fields. Never copy a favorite, coordinates or user input.
export function reconcileChoices(
  consent: Consent,
  favorites: Favorite[],
  now?: number,
  confirmed?: string,
): Consent {
  const ids = new Set(favorites.map((item) => item.id))
  const latest = new Map<string, number>()
  // Equal timestamps keep the latest tap first. A delayed tab cannot roll back a newer choice.
  if (confirmed && now !== undefined && ids.has(confirmed)) latest.set(confirmed, now)
  for (const row of consent.entries) {
    if (!ids.has(row?.id) || !Number.isSafeInteger(row.at) || row.at < 0) continue
    if (now !== undefined && (now - row.at >= lifetime || (!confirmed && row.at > now))) continue
    if (row.at > (latest.get(row.id) ?? -1)) latest.set(row.id, row.at)
  }
  const entries = [...latest]
    .map(([id, at]) => ({ id, at }))
    .sort((a, b) => b.at - a.at)
    .slice(0, 20)
  return { enabled: true, entries }
}
