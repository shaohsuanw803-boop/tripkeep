import { guides } from './placeGuides.ts'
import { venueKey } from './venueFacts.ts'
import type { PublicVenue } from './venueFacts.ts'

export const guideTerms = new Set(
  guides.flatMap((g) => [g.name, ...(g.aliases ?? [])]).map((n) => n.normalize('NFKC').toLowerCase()),
)
const byVenue = new Map(guides.map((g) => [venueKey(g.kind, g), g]))
export function guideFor({ kind, point }: PublicVenue) {
  return byVenue.get(venueKey(kind, point))
}
