import { plannerInput } from './plannerInput.ts'
import { stationOnStreet, type PlaceCandidate } from './placeNames.ts'
import type { TravelMode } from './placeMatch.ts'
import { aliasKey, type Favorite } from './favorites.ts'
import { englishTravel } from './travelEnglish.ts'
import { routeRequest } from './routeRequest.ts'

export type CatPick = (
  { candidate: PlaceCandidate; index?: number } | { term: string; addNumber?: boolean }
) & {
  mode?: TravelMode
}
export type MapPick = { point: PlaceCandidate['point']; index?: number } | { guide: CatPick }

// Only a single, positive destination can take this short path. Leave
// itinerary questions, preferences, two-place plans and corrections involving
// multiple campuses to the existing agent and its disambiguation UI.
export function catDestination(raw: string, pins: Favorite[]): CatPick | undefined {
  const text = englishTravel(raw, pins)
  if (!text || text.length > 240 || /[\r\n\p{Script=Han}]/u.test(text)) return
  const exact = pins.find((f) => aliasKey(f.label) === aliasKey(text))
  const saved = (place: Favorite): CatPick => ({
    candidate: { favoriteId: place.id, point: place.point, label: place.label, reason: '已收藏' },
  })
  if (exact) return saved(exact)
  if (
    /\b(?:no|not|never|don['’]?t|didn['’]?t|cancel|instead|before|after|tomorrow|via|then|or|and|from|without|rather than|avoid|resume|previous|last trip)\b/iu.test(
      text,
    )
  )
    return
  const entry = plannerInput(text, pins, 1, false)
  if (entry.kind === 'place') return saved(entry.place)
  if (
    entry.kind === 'choose' &&
    !entry.start &&
    !entry.choosingOrigin &&
    !entry.direct &&
    !entry.preference &&
    entry.choices.length === 1
  ) {
    return { candidate: entry.choices[0], mode: entry.mode }
  }
  if (entry.kind !== 'address' || entry.direct || entry.preference) return
  const candidate = stationOnStreet(entry.term)
  if (candidate && !pins.some((f) => aliasKey(f.label) === aliasKey(entry.term)))
    return { candidate, mode: entry.mode }
  // A term requests a local lookup inside the cat. Only a confirmed result
  // or an explicitly chosen address can be passed to the editor.
  if (!/^(?:go|take me|navigate|drive|walk) to /iu.test(text)) return
  const request = routeRequest(text, pins)
  if (!request || request.from || request.to !== entry.term) return
  return { term: entry.term, mode: entry.mode }
}
