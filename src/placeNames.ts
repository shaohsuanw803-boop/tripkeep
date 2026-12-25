import editDistance from 'damerau-levenshtein'
import { pinyin } from 'pinyin-pro'
import { aliasKey, type Favorite } from './favorites.ts'
import { landmarks } from './places.ts'
import { samePoint } from './shortcuts.ts'
import type { Point } from './types.ts'

export type PlaceCandidate = {
  point: Point
  label: string
  reason: string
  favoriteId?: string
  street?: string
}

const key = (s: string) =>
  /\p{N}/u.test(s)
    ? s.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ')
    : aliasKey(s).replace(/[·(),-]/gu, '')
const campusName = (s: string) => s.replace(/(?:\s+campus|校区)$/iu, '').trim()
const monash = ['莫纳什', '莫纳什大学', '蒙纳士', '蒙纳士大学', 'Monash', 'Monash University']
const rmit = ['RMIT', 'RMIT University', '皇家墨尔本理工大学', '墨尔本皇家理工大学']
const genericCampus = new Set([...monash, ...rmit].map(key))

// Compare complete names. An area may qualify a university in either language or order.
function site(point: Point, names: string[], areas: string[] = [], requireName = false) {
  const qualified = names.flatMap((n) => areas.flatMap((a) => [n + ' ' + a, a + ' ' + n, n + '的' + a]))
  const variants = [point.name, ...names, ...(requireName ? [] : areas), ...qualified]
  const keys = new Set(variants.map(key))
  return { point, label: names[0], keys, areas, variants }
}

// Extra pins are approximate public POIs, not specific entrances. Coordinates are from
// Wikidata P625 (CC0), converted from degrees/minutes/seconds. Keep stations distinct.
const sites = [
  site({ name: 'Melbourne Central Station', lat: -37.80994, lon: 144.9626 }, [
    '墨尔本中央车站',
    '墨尔本中央站',
    'Melbourne Central',
    'Melbourne Central 站',
    'Melbourne Central 火车站',
  ]),
  site(landmarks[0], [
    '南十字星',
    '南十字星站',
    '南十字星车站',
    'Southern Cross',
    'South Cross',
    'Southern Cross 站',
    'Southern Cross 火车站',
  ]),
  site(
    { ...landmarks[1], detail: 'Parkville' },
    [
      '墨大',
      '墨尔本大学',
      'The University of Melbourne',
      'University of Melbourne',
      'Melbourne University',
      'UniMelb',
      'Melbourne Uni',
    ],
    ['Parkville', '帕克维尔'],
  ),
  site(landmarks[2], [
    '弗林德斯街站',
    '弗林德斯火车站',
    'Flinders St Station',
    'Flinders Station',
    'Flinders Stn',
    'Flinders Street 站',
    'Flinders St 火车站',
  ]),
  site(landmarks[3], ['墨尔本博物馆']),
  site(landmarks[4], ['考菲尔德站', '考菲尔德火车站', 'Caulfield Railway Station']),
  // https://www.wikidata.org/wiki/Q6898239
  site({ name: 'Monash University · Caulfield', lat: -37.876806, lon: 145.044 }, monash, [
    'Caulfield',
    '考菲尔德',
    '考菲德',
  ]),
  site(landmarks[5], monash, ['Clayton', '克莱顿', '克雷顿']),
  // RMIT campus centroids, not entrances. A locality alone is not a campus.
  // © OpenStreetMap contributors, https://www.openstreetmap.org/copyright
  // W772558888, W5179347, W27675271 and W27675043 respectively.
  site(
    { name: 'RMIT University · City', lat: -37.80825, lon: 144.96239 },
    rmit,
    ['City', 'Melbourne City', '市区'],
    true,
  ),
  site(
    { name: 'RMIT University · Brunswick', lat: -37.77212, lon: 144.95755 },
    rmit,
    ['Brunswick'],
    true,
  ),
  site(
    { name: 'RMIT University · Bundoora East', lat: -37.67694, lon: 145.07302 },
    rmit,
    ['Bundoora', 'Bundoora East'],
    true,
  ),
  site(
    { name: 'RMIT University · Bundoora West', lat: -37.68041, lon: 145.06343 },
    rmit,
    ['Bundoora', 'Bundoora West'],
    true,
  ),
  // https://www.wikidata.org/wiki/Q4951548
  site({ name: 'Box Hill Station', lat: -37.819194, lon: 145.121389 }, [
    '博士山',
    '博士山站',
    '博士山火车站',
    'Box Hill',
    'Box Hill Railway Station',
  ]),
  // https://www.wikidata.org/wiki/Q1200052
  site({ name: 'State Library Victoria', lat: -37.809806, lon: 144.965 }, [
    '维州州立图书馆',
    '州立图书馆',
    '维多利亚州立图书馆',
    '图书馆',
    'State Library of Victoria',
  ]),
]

// Only one changed English word of at least five letters, at most one insertion,
// removal, replacement or adjacent swap. Short labels and numbers are never guessed.
function spelling(a: string, b: string): boolean {
  const left: string[] = a.match(/[a-z]+/gu) ?? []
  const right: string[] = b.match(/[a-z]+/gu) ?? []
  if (
    left.length !== right.length ||
    key(a.replace(/[a-z]+/gu, '_')) !== key(b.replace(/[a-z]+/gu, '_'))
  )
    return false
  const changed = left.findIndex((word, i) => word !== right[i])
  if (changed < 0 || left.some((word, i) => i > changed && word !== right[i])) return false
  const x = left[changed],
    y = right[changed]
  if (Math.min(x.length, y.length) < 5 || Math.abs(x.length - y.length) > 1) return false
  return editDistance(x, y).steps === 1
}

const syllables = (name: string) =>
  pinyin(name, { toneType: 'none', type: 'array', nonZh: 'consecutive' })
const near = (s: string) => s.replace(/^([zcs])h/u, '$1').replace(/([aei]n)g$/u, '$1')

function compareName(raw: string) {
  const query = key(raw)
  const han = /\p{Script=Han}/u
  const canGuess = query.length >= 2 && query.length <= 64 && !/\p{N}/u.test(query)
  const spoken = canGuess && han.test(query) ? syllables(query) : []
  return (variant: string) => {
    const name = key(variant)
    if (name === query) return 4
    if (!canGuess || /\p{N}/u.test(name)) return 0
    // Users often omit spaces or hold one letter a little too long. Preserve
    // numbers, short aliases and real double letters. Suggestions need a tap.
    if (query.length >= 8 && name.length >= 8 && /^[a-z]+$/.test(query) && /^[a-z]+$/.test(name)) {
      const compact = query.replace(/([a-z])\1{2,}/gu, '$1$1')
      if (
        compact === name ||
        (Math.abs(compact.length - name.length) <= 1 &&
          (!/\s/.test(raw) || compact !== query) &&
          editDistance(compact, name).steps === 1)
      )
        return 2
    }
    if (Math.abs(query.length - name.length) > 1) return 0
    if (/[a-z]{5}/u.test(query) && spelling(raw.toLowerCase(), variant.toLowerCase())) return 2
    if (!spoken.length || name.length !== query.length || !han.test(name)) return 0
    // Do not allow changing a Latin qualifier when comparing Chinese syllables.
    if (query.replace(/\p{Script=Han}/gu, '_') !== name.replace(/\p{Script=Han}/gu, '_')) return 0
    const target = syllables(name)
    if (spoken.length !== target.length) return 0
    const differences = spoken.filter((v, i) => v !== target[i]).length
    if (!differences) return 3
    return spoken.length >= 3 && differences === 1 && spoken.every((v, i) => near(v) === near(target[i]))
      ? 1
      : 0
  }
}

// Matching a street alone never confirms a station or marks an address as
// resolved. Keep both choices. A number, intersection or extra word matters.
export function stationOnStreet(raw: string): PlaceCandidate | undefined {
  const clean = raw.trim().normalize('NFKC').toLowerCase()
  if (!/^[a-z ]{8,48}\.?$/u.test(clean)) return
  const namedStation = /(?: station| stn)\.?$/u.test(clean)
  const phrase = clean
    .replace(/\.$/u, '')
    .replace(/ (?:train station|railway station|station|stn)$/u, '')
  const compact = (name: string) =>
    name
      .toLowerCase()
      .replace(/\s+/gu, '')
      .replace(/([a-z])\1{2,}/gu, '$1$1')
  for (const { point } of sites) {
    if (!/ Street Station$/u.test(point.name)) continue
    const street = point.name.slice(0, -' Station'.length)
    for (const form of [street, street.replace(/ Street$/u, ' St')]) {
      const key = compact(form),
        query = compact(phrase)
      if (
        query !== key &&
        (Math.abs(query.length - key.length) > 1 || editDistance(query, key).steps > 1)
      )
        continue
      return {
        point,
        label: point.name,
        reason: phrase === form.toLowerCase() ? '本地地名' : '拼写相近',
        street: namedStation ? undefined : street,
      }
    }
  }
}

export const publicSearchPlaces = sites.map(({ point, variants }) => ({ point, variants }))
type Site = (typeof sites)[number]
const mentionsArea = (s: Site, text: string) => s.areas.some((a) => text.includes(key(a)))
// Ambiguous RMIT names are resolved solely in the on-device campus picker.
export const publicNames = [...new Set(sites.flatMap((s) => s.variants))].filter(
  (name) => !rmit.includes(name),
)

const genericPlaces = new Set(['图书馆', '博士山', 'Box Hill'].map(key))

// A nickname is valid for direct lookup, but it is not proof of a public identity.
// Only the pin's name or a qualified campus label can carry other bilingual names.
function identify(f: Favorite): Site | undefined {
  const name = key(f.point.name)
  const campus = key(campusName(f.point.name))
  const label = key(campusName(f.label))
  const detail = key(f.point.detail ?? '')
  const named = sites.filter((s) => s.keys.has(s.areas.length ? campus : name))
  for (const s of named) {
    if (!s.areas.length) return genericPlaces.has(name) ? undefined : s
    if (mentionsArea(s, detail)) return s
    if (s.areas.some((a) => key(a) === campus)) continue
    if (mentionsArea(s, campus) || (!detail && named.length === 1)) return s
  }
  return sites.find(
    (s) => s.keys.has(label) && mentionsArea(s, label) && !s.areas.some((a) => key(a) === label),
  )
}

type Hit = { candidate: PlaceCandidate; score: number; site?: Site }
export function matchPlaces(text: string, favorites: Favorite[], recent: string[]): PlaceCandidate[] {
  const input = key(text)
  const campus = key(campusName(text))
  const exact = compareName(text)
  const atCampus = input === campus ? exact : compareName(campusName(text))
  const scores = new Map(
    sites.map((s) => [s, Math.max(...s.variants.map(s.areas.length ? atCampus : exact))]),
  )
  const area = sites.find((s) => s.areas.length && scores.get(s) === 4 && mentionsArea(s, campus))
  const hits: Hit[] = []
  for (const f of favorites) {
    const linked = identify(f)
    if (area) {
      const pin = key(f.point.name + ' ' + (f.point.detail ?? ''))
      if ((linked && linked !== area) || sites.some((s) => s !== area && mentionsArea(s, pin))) continue
    }
    const label = exact(f.label)
    const point = exact(f.point.name)
    const match = Math.max(label, point, (linked && scores.get(linked)) ?? 0)
    if (!match) continue
    const reason = match === 4 ? '已收藏' : match === 2 ? '收藏地点拼写相近' : '收藏地点读音相近'
    const candidate = { point: f.point, label: f.label, favoriteId: f.id, reason }
    // A literal private alias is authoritative, even if a public name sounds the same.
    if (label === 4 && !genericCampus.has(campus)) return [candidate]
    hits.push({ candidate, score: match * 10 + (label === match ? 2 : 1), site: linked })
  }
  for (const [s, match] of scores) {
    if (!match || hits.some((h) => h.site === s)) continue
    const reason = match === 4 ? '本地地名' : match === 2 ? '拼写相近' : '读音相近'
    hits.push({ candidate: { point: s.point, label: s.label, reason }, score: match * 10 })
  }
  // Choose representatives first, so recent IDs can only change the order, never membership.
  hits.sort((a, b) => b.score - a.score)
  const unique = hits.filter(
    ({ candidate }, i) => hits.findIndex((h) => samePoint(h.candidate.point, candidate.point)) === i,
  )
  const priority = ({ candidate }: Hit) => {
    const i = candidate.favoriteId ? recent.indexOf(candidate.favoriteId) : -1
    return i === -1 ? recent.length : i
  }
  return unique.sort((a, b) => b.score - a.score || priority(a) - priority(b)).map((h) => h.candidate)
}

// Reuse the local public directory for a confirmed trip. Never fuzzy-match
// an unrelated address when the passenger is asking for a time or a walk.
export function isNameOfPlace(spoken: string, name: string): boolean {
  const label = key(spoken)
  return (
    label === key(name) ||
    sites.some((site) => key(site.point.name) === key(name) && site.keys.has(label))
  )
}
