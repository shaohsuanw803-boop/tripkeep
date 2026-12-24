import { english, displayName } from './language.ts'
import type { Leg } from './types.ts'
import { platformLabel } from './platform.ts'

// Victoria's printed tram number may appear before the name in GTFS, or
// at the end of a street label. Never turn a GTFS ID into signage.
export function signNumber(name: string, mode: Leg['mode']) {
  const suffix = name.match(/#\s*([a-z]?\d+[a-z]?)\s*$/iu)?.[1]
  const prefix =
    mode === 'tram' ? name.match(/^(?:stop\s+)?([a-z]?\d+[a-z]?)\s*[-–]\s*(?=\p{L})/iu)?.[1] : undefined
  return (suffix ?? prefix)?.toUpperCase()
}
/** Keep the full crossing in the label. Only a numbered tram stop is signage. */
export function stopLabel(name: string, mode: Leg['mode']) {
  if (!english || mode !== 'tram') return displayName(name)
  const number = signNumber(name, mode)
  if (!number) return name
  const title = name
    .replace(/^([a-z]?\d+[a-z]?)\s*[-–]\s*(?=\p{L})/iu, '')
    .replace(/#\s*[a-z]?\d+[a-z]?\s*$/iu, '')
    .trim()
  if (!title || title === name) return name
  return title + ' · Stop ' + number
}
export function face(l: Leg, side: 'from' | 'to') {
  const original = l[side].name
  const sign = signNumber(original, l.mode)
  const number = sign || (side === 'from' && l.platformSource !== 'unverified' ? l.platform : undefined)
  let title = original
  if (sign) {
    title = title.replace(/#\s*[a-z]?\d+[a-z]?\s*$/iu, '').trim()
    if (l.mode === 'tram') title = title.replace(/^(?:stop\s+)?[a-z]?\d+[a-z]?\s*[-–]\s*/iu, '')
  }
  // Preserve both streets at an intersection. At a named landmark the
  // cross street stays available on the stop row and in the full itinerary.
  if (l.mode === 'tram' && sign)
    title = title.replace(
      /(\b(?:Station|University|Hospital|Square|Market|Library|Centre|Campus|Hall))\s*\/[^/]+$/iu,
      '$1',
    )
  if (l.mode === 'tram' || l.mode === 'train') title = title.replace(/\s+Station$/iu, '')
  return { title: title || original, number: number ? platformLabel(l, number) : '', full: original }
}
