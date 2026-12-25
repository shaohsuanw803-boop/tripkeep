import { guideFor } from './guideLookup.ts'
import MiniSearch from 'minisearch'
import { city, district, guideWeight } from './venueOrder.ts'
import { distance } from '@turf/distance'
import {
  categories,
  describeVenue,
  type Venue,
  type VenueKind,
  type VenueOrigin,
  type Area,
} from './venueData.ts'
import type { MatchPlace } from './placeCatalogue.ts'

const normalize = (s: string) =>
  s
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/['’]/gu, '')
    .replace(/[\p{P}\p{S}\s]+/gu, ' ')
    .trim()
const aliases = new Map<string, VenueKind[]>()
for (const kind of Object.keys(categories) as VenueKind[]) {
  const [en, zh, , words] = categories[kind]
  for (const word of [en, zh, ...words.split(',')]) {
    if (word) aliases.set(normalize(word), [kind])
  }
}
for (const term of ['food', 'places to eat', '吃饭'])
  aliases.set(term, ['restaurant', 'fastfood', 'food', 'cafe'])
for (const term of ['groceries', 'grocery']) aliases.set(term, ['supermarket', 'grocery', 'convenience'])
for (const term of ['shopping', 'shopping centres', '购物'])
  aliases.set(term, ['mall', 'market', 'shop'])
const familiar = new Map([
  ['maccas', 'mcdonalds'],
  ['woolies', 'woolworths'],
  ['7 11', '7 eleven'],
  ['7eleven', '7 eleven'],
  ['k mart', 'kmart'],
  ['queen vic market', 'queen victoria market'],
])
const noOrigin: VenueOrigin = { lat: -37.81, lon: 144.96 }

function interpret(query: string) {
  const areaQuery = normalize(query)
    .replace(/^(?:nearby|附近的?)\s*/u, '')
    .replace(/\s+(?:near me|nearby|around me)$/u, '')
  const text = familiar.get(areaQuery) ?? areaQuery
  if (aliases.has(text)) return { text: '', kinds: aliases.get(text) }
  const parts = text.split(' ')
  for (let n = Math.min(parts.length - 1, 3); n > 0; n--) {
    const first = aliases.get(parts.slice(0, n).join(' '))
    if (first)
      return {
        text: parts
          .slice(n)
          .join(' ')
          .replace(/^(?:in|near) /u, ''),
        kinds: first,
      }
    const last = aliases.get(parts.slice(-n).join(' '))
    if (last) return { text: parts.slice(0, -n).join(' '), kinds: last }
  }
  // Keep incomplete category queries local while the passenger types.
  if (
    text.length >= 3 &&
    ['beach', 'petrol', 'supermarket', 'pharmacy', 'restaurant', 'coffee'].some((k) =>
      k.startsWith(text),
    )
  ) {
    const match = [...aliases.keys()].find((k) => k.startsWith(text))
    if (match) return { text: '', kinds: aliases.get(match) }
  }
  return { text, kinds: undefined }
}
type Entry = { id: number; name: string; alias?: string; area?: string }
const short = new Map([
  ['street', 'st'],
  ['road', 'rd'],
  ['lane', 'ln'],
  ['drive', 'dr'],
  ['highway', 'hwy'],
  ['avenue', 'ave'],
])
const words = (s: string) =>
  normalize(s)
    .split(' ')
    .filter(Boolean)
    .map((w) => short.get(w) ?? w)
export function venueIndex(rows: Venue[]) {
  const groups = new Map<VenueKind, number[]>()
  const names = new Map<number, string[]>()
  const index = new MiniSearch<Entry>({ fields: ['name', 'alias', 'area'], tokenize: words })
  rows.forEach(([name, , , kind, area, address, , alias], id) => {
    const ids = groups.get(kind) ?? []
    ids.push(id)
    groups.set(kind, ids)
    const guide = guideFor({ kind, point: describeVenue(rows[id]) })
    if (guide) names.set(id, [guide.name, ...(guide.aliases ?? [])].map(normalize))
    index.add({
      id,
      name,
      alias: [alias, ...(guide?.aliases ?? [])].filter(Boolean).join(' '),
      area: [area, address].filter(Boolean).join(' '),
    })
  })
  return (query: string, origin: VenueOrigin = noOrigin): MatchPlace[] => {
    if (query.length > 96 || query.trim().length < 2) return []
    const q = normalize(query)
    if (!q || (/^\d+($| )/u.test(q) && !/^7 (?:11|eleven)\b/u.test(q))) return []
    const { text, kinds } = interpret(q)
    const nearest = /\b(near me|nearby|around me)\b|附近/u.test(q)
    if (!kinds && (!text || (text.length < 3 && text !== 'bp') || text.split(' ').length > 8)) return []
    const anchor: [number, number] = [origin.lon, origin.lat]
    const scored: { id: number; priority: number; score: number; km: number }[] = []
    let corrected = false
    function candidate(id: number, quality: number, exact: boolean) {
      const [, lat, lon, kind, , , signal = 0] = rows[id]
      const km = distance(anchor, [lon, lat])
      // For generic categories the nearest useful options matter most. A
      // linked encyclopaedia entry breaks close ties. This is not footfall.
      const priority = exact ? 0 : kinds?.includes(kind) ? 1 : 2
      // Between equally named branches, prefer a usable address or an
      // operator-verified menu. Never invent popularity or override 'near me'.
      if (exact && !nearest) quality *= (rows[id][5] ? 1.25 : 1) * (names.has(id) ? 1.6 : 1)
      const score = nearest
        ? 1 / (1 + km)
        : (quality * (1 + signal * 0.22)) / (1 + km / (kinds?.includes('beach') ? 6 : 2))
      scored.push({ id, priority, score, km })
    }
    // Handle a proper name ending in a category, e.g. "Luna Park".
    // A venue's actual category can be different from its last word.
    if (text && kinds) {
      for (const hit of index.search(q, { fields: ['name'], combineWith: 'AND' }))
        if (normalize(rows[hit.id][0]) === q) candidate(hit.id, 1, true)
    }
    if (!text && kinds) {
      for (const kind of kinds)
        for (const id of groups.get(kind) ?? []) {
          const coast = kind === 'beach'
          const quality = coast ? (/\bbeach\b/iu.test(rows[id][0]) ? guideWeight(rows[id][0]) : 0.4) : 1
          candidate(id, quality, false)
        }
    } else {
      const config = {
        combineWith: 'AND' as const,
        boost: { name: 4, alias: 2, area: 1 },
        prefix: (_word: string, i: number, terms: string[]) => i === terms.length - 1,
        filter: (r: { id: number; match: Record<string, string[]> }) =>
          kinds
            ? kinds.includes(rows[r.id][3])
            : Object.values(r.match).some((v) => v.includes('name') || v.includes('alias')),
      }
      let hits = index.search(text, config)
      if (!hits.length && kinds) {
        // "Queen Victoria Market" can be a proper name as well as a category.
        hits = index.search(q, { ...config, fields: ['name', 'alias'], filter: undefined })
      }
      if (!hits.length && !kinds && text.length >= 5 && !/\d/u.test(text)) {
        hits = index.search(text, {
          ...config,
          fields: ['name'],
          prefix: false,
          fuzzy: 0.18,
          maxFuzzy: 2,
        })
        corrected = true
      }
      const already = new Set(scored.map((row) => row.id))
      for (const hit of hits) {
        if (already.has(hit.id)) continue
        const name = normalize(rows[hit.id][0])
        const exact = name === q || name === text || !!names.get(hit.id)?.includes(q)
        candidate(hit.id, exact ? 1 : hit.score * (name.startsWith(q) ? 1.5 : 1), exact)
      }
    }
    // Preserve full aliases that include an ambiguous category, for example
    // "St Kilda Luna Park" where the venue is an attraction, not a public park.
    for (const [id, terms] of names)
      if (terms.includes(q) && !scored.some((c) => c.id === id)) candidate(id, 1, true)
    scored.sort((a, b) => a.priority - b.priority || b.score - a.score || a.km - b.km || a.id - b.id)
    return scored.slice(0, 36).map(({ id, priority }) => ({
      point: describeVenue(rows[id]),
      kind: 'venue',
      venue: rows[id][3],
      corrected: corrected && priority !== 0,
      group: !!kinds,
      exact: priority === 0,
    }))
  }
}

// The database is sorted by latitude. Send just the visible features to
// MapLibre. Its symbol placement handles collisions with street names.
export function visibleVenues(rows: Venue[], bounds: Area) {
  const { west, south, east, north, zoom } = bounds
  const features: Venue[] = []
  if (zoom < 10.5) return features
  for (const row of rows) {
    const [, lat, lon, k, , , importance = 0] = row
    if (lat > north) break
    if (lat < south || lon < west || lon > east) continue
    if (zoom < 12 && !(k === 'beach' || k === 'airport' || (city.has(k) && importance))) continue
    if (zoom < 13 && !city.has(k) && importance < 2) continue
    if (
      zoom < 14 &&
      !(city.has(k) || importance === 2 || k === 'fuel' || k === 'supermarket' || k === 'department')
    )
      continue
    if (zoom < 14.65 && !city.has(k) && !district.has(k) && !importance) continue
    if (zoom < 14.65 && k === 'office') continue
    if (zoom < 14.65 && k === 'university' && !importance) continue
    if (
      zoom < 15.4 &&
      (k === 'office' || k === 'parking' || k === 'play' || k === 'worship') &&
      !importance
    )
      continue
    features.push(row)
  }
  return features
}
