import type { Point } from './types.ts'
import type { VenueKind } from './venueData.ts'

export type PublicVenue = { kind: VenueKind; point: Point }
export type VenueDetails = {
  osm: string
  website?: string
  menu?: string
  booking?: string
  phone?: string
  hours?: string
  cuisine?: string
  wheelchair?: string
  fee?: string
  postcode?: string
  wikipedia?: string
  wikidata?: string
  takeaway?: string
  outdoor?: string
  delivery?: string
  vegan?: string
  vegetarian?: string
  internet?: string
  brand?: string
}
export type DetailPack = { version: 1; rows: Record<string, VenueDetails> }

// The same name can identify a museum and a charger or two separate shops.
// Never join a branch, ticket link or dish merely by name or nearest street.
export function venueKey(kind: VenueKind, point: Pick<Point, 'name' | 'lat' | 'lon'>) {
  return [kind, point.lat.toFixed(5), point.lon.toFixed(5), point.name].join('|')
}

export function website(raw?: string) {
  if (!raw || raw.length > 650 || !/^https:\/\//i.test(raw) || /[\s\\\p{Cc}\p{Cf}]/u.test(raw)) return
  try {
    const url = new URL(raw)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(url.hostname) ||
      /(?:^|\.)(?:localhost|local|internal|invalid|arpa|test|example|onion)$/i.test(url.hostname) ||
      /https?:\/\//i.test(decodeURIComponent(url.pathname))
    )
      return
    return url.href
  } catch {
    return
  }
}
export function listedPhone(value?: string) {
  const text = value?.split(';')[0]?.trim()
  if (!text || !/^\+?[\d ()-]{6,28}$/.test(text)) return
  const number = text.replace(/[ ()-]/g, '')
  if (!/^(?:\+61[2-478]\d{8}|0[2-478]\d{8}|1(?:3\d{4}|[38]00\d{6}))$/.test(number)) return
  return { text, href: 'tel:' + number }
}
export function osmLink(d?: VenueDetails) {
  if (d && /^(?:node|way|relation)\/[1-9]\d{0,15}$/.test(d.osm))
    return 'https://www.openstreetmap.org/' + d.osm
}
export function hasStreet(point: PublicVenue['point']) {
  return !!point.detail && (point.detail.includes(', ') || /\b\d+[a-z]?\s+\p{L}/iu.test(point.detail))
}
export function listingSearch({ point }: PublicVenue) {
  const detail = point.detail?.trim()
  const query =
    [point.name, detail, 'VIC', 'Australia'].filter(Boolean).join(', ') +
    (hasStreet(point) ? '' : ' near ' + point.lat.toFixed(5) + ',' + point.lon.toFixed(5))
  return 'https://www.google.com/maps/search/?' + new URLSearchParams({ api: '1', query })
}
export function webSearch({ point }: PublicVenue, subject = '') {
  const q = [point.name, point.detail, 'Victoria', 'Australia', subject].filter(Boolean).join(' ')
  return 'https://www.google.com/search?' + new URLSearchParams({ q })
}
export function wikiLink(d?: VenueDetails) {
  const title = /^en:([^#<>]{1,160})$/u.exec(d?.wikipedia ?? '')?.[1]
  if (title && !/[{}]/u.test(title))
    return 'https://en.wikipedia.org/wiki/' + encodeURIComponent(title.replaceAll(' ', '_'))
}
export function dining(kind: VenueKind) {
  return ['restaurant', 'cafe', 'fastfood', 'bar', 'food', 'bakery', 'dessert'].includes(kind)
}
export function attraction(kind: VenueKind) {
  return [
    'museum',
    'gallery',
    'sight',
    'zoo',
    'lookout',
    'beach',
    'park',
    'garden',
    'market',
    'theatre',
    'stadium',
    'cinema',
    'play',
    'pool',
    'sport',
    'camp',
  ].includes(kind)
}
// Show ordinary opening-hour ranges as published. Complicated exceptions need
// the operator's calendar. Never project today's opening state from these tags.
export function hoursList(raw: string | undefined, english: boolean) {
  if (!raw) return []
  if (raw === '24/7' || raw === 'Mo-Su 00:00-24:00') return [english ? '24 hours daily' : '每天 24 小时']
  if (raw.length > 260) return []
  const lines = raw
    .split(';')
    .map((r) => r.trim())
    .filter(Boolean)
  if (
    !lines.length ||
    lines.some(
      (r) =>
        !/^(?:(?:Mo|Tu|We|Th|Fr|Sa|Su|PH)(?:[-,](?:Mo|Tu|We|Th|Fr|Sa|Su|PH))*\s+)?(?:(?:[01]\d|2[0-3]):[0-5]\d-(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)|off)$/u.test(
          r,
        ),
    )
  )
    return []
  const labels: Record<string, string> = english
    ? {
        Mo: 'Mon',
        Tu: 'Tue',
        We: 'Wed',
        Th: 'Thu',
        Fr: 'Fri',
        Sa: 'Sat',
        Su: 'Sun',
        PH: 'Public holidays',
        off: 'Closed',
      }
    : {
        Mo: '周一',
        Tu: '周二',
        We: '周三',
        Th: '周四',
        Fr: '周五',
        Sa: '周六',
        Su: '周日',
        PH: '公共假日',
        off: '休息',
      }
  return lines.map((r) =>
    r
      .replace(/[A-Za-z]+/g, (w) => labels[w])
      .replaceAll('-', '–')
      .replaceAll(',', ', '),
  )
}
export function cuisineList(d?: VenueDetails) {
  return (d?.cuisine?.split(';') ?? [])
    .map((v) => v.replaceAll('_', ' ').trim())
    .filter((v) => v && !['yes', 'no', 'other', 'unknown', 'regional'].includes(v.toLowerCase()))
    .slice(0, 3)
    .map((v) => v[0].toUpperCase() + v.slice(1))
}
