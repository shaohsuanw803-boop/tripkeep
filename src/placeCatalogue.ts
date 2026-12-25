import MiniSearch from 'minisearch'
import type { Point } from './types.ts'
import type { VenueKind } from './venueData.ts'

export type PlaceKind = 'area' | 'train' | 'tram' | 'bus'
export type CatalogueRow = [string, number, number, PlaceKind, string?]
export type MatchPlace = {
  point: Point
  kind: PlaceKind | 'venue'
  corrected: boolean
  venue?: VenueKind
  group?: boolean
  exact?: boolean
}
type Document = { id: number; name: string; postcode?: string }
const streetForms: Record<string, string> = {
  road: 'rd',
  street: 'st',
  avenue: 'ave',
  drive: 'dr',
  lane: 'ln',
  boulevard: 'bvd',
  highway: 'hwy',
  parade: 'pde',
  esplanade: 'esp',
  promenade: 'prom',
  terrace: 'tce',
}
export function searchKey(value: string) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/[\p{P}\s]+/gu, ' ')
    .trim()
}
function words(term: string) {
  return searchKey(term)
    .split(' ')
    .filter(Boolean)
    .map((w) => (Object.hasOwn(streetForms, w) ? streetForms[w] : w))
}
const streetTypes = new Set(Object.values(streetForms))
function createIndex() {
  return new MiniSearch<Document>({ fields: ['name', 'postcode'], tokenize: words })
}

// Small locality and station vocabulary gets typo tolerance. Keep stop names
// separate so a street fragment doesn't overwhelm a matching suburb.
export function createCatalogue(rows: CatalogueRow[]) {
  const main = createIndex(),
    stops = createIndex()
  // Treat misplaced spaces in a whole locality or station as an exact name.
  // Keep the original input and never join house numbers or intersections.
  const joined = new Map<string, { id: number }[]>()
  rows.forEach(([name, , , kind, postcode], id) => {
    const index = kind === 'area' || kind === 'train' ? main : stops
    index.add({ id, name, postcode })
    if (index === main && /^[a-z ]+$/i.test(name)) {
      const key = name.toLowerCase().replaceAll(' ', '')
      const entries = joined.get(key) ?? []
      entries.push({ id })
      joined.set(key, entries)
    }
  })
  function search(query: string): MatchPlace[] {
    const term = searchKey(query)
    if (term.length < 2 || term.length > 96) return []
    const parts = words(term)
    if (!parts.length || parts.length > 8) return []
    // Prefix-match the unfinished word only. In “High St”, neither High
    // nor St should match the beginning of “Highett Station”.
    const settings = {
      prefix: (word: string, i: number, terms: string[]) =>
        i === terms.length - 1 && !(i > 0 && streetTypes.has(word)),
      combineWith: 'AND' as const,
    }
    let local = main.search(term, settings)
    let nearby = term.length >= 3 ? stops.search(term, settings) : []
    const numeric = /^\d+$/.test(term)
    // A house number should never be fuzzy-matched to a platform number.
    if (numeric) {
      local = local.filter((hit) => rows[hit.id][4]?.startsWith(term))
      nearby = []
    } else if (/^\d+\s/.test(term)) return []
    const compact = term.replaceAll(' ', '')
    const respaced =
      compact.length >= 5 && /^[a-z ]+$/i.test(query.trim())
        ? (joined.get(compact) ?? []).filter(({ id }) => searchKey(rows[id][0]) !== term)
        : []
    let corrected = false
    if (!respaced.length && !local.length && !nearby.length && term.length >= 5 && !/\d/.test(term)) {
      corrected = true
      const close = main.search(term, { ...settings, prefix: false, fuzzy: 0.42, maxFuzzy: 3 })
      // Present one clear correction with its nearby named stops. A typo never
      // silently resolves to a coordinate or replaces the rider's input.
      const best = close.find((hit) => searchKey(rows[hit.id][0]).startsWith(term.slice(0, 1)))
      if (best) {
        local = [best]
        nearby = stops.search(rows[best.id][0], { ...settings, prefix: false })
      } else
        nearby = stops.search(term, {
          ...settings,
          fuzzy: (word) => (word.length >= 5 ? 0.22 : false),
          maxFuzzy: 2,
        })
    }
    const matches: MatchPlace[] = []
    const names = new Set<string>()
    // Prioritise exact labels, then retain MiniSearch's relevance order.
    const exact = local.filter((hit) => searchKey(rows[hit.id][0]) === term || rows[hit.id][4] === term)
    for (const { id } of [...exact, ...respaced, ...local.slice(0, 16), ...nearby, ...local.slice(16)]) {
      const [name, lat, lon, kind, code] = rows[id]
      const key = kind + ' ' + searchKey(name).replaceAll(' ', '')
      if (names.has(key)) continue
      names.add(key)
      matches.push({
        point: { name, lat, lon, detail: code ? 'VIC ' + code : undefined },
        kind,
        // Match the sign in the entered order. The same intersection can
        // have a different bus stop when the street names are reversed.
        exact:
          respaced.some((row) => row.id === id) ||
          (kind === 'tram' &&
            (words(name).join(' ') === parts.join(' ') ||
              words(name.replace(/\s*#[a-z]?\d+[a-z]?$/i, '')).join(' ') === parts.join(' '))),
        corrected,
      })
      if (matches.length === 48) break
    }
    return matches
  }
  return search
}
