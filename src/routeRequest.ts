import { aliasKey, type Favorite } from './favorites.ts'
import type { TravelMode } from './placeMatch.ts'
import { plannerInput } from './plannerInput.ts'
import { englishTravel } from './travelEnglish.ts'
import { blocksTripAction } from './utterance.ts'

export type RouteRequest = { from?: string; to: string; mode?: TravelMode }

// Extract only two editable fields. The regular planner still decides which
// places are private and which individual terms may be offered for a search.
// This module never resolves a location, calls a model, or submits a route.
export function routeRequest(raw: string, favorites: Favorite[]): RouteRequest | undefined {
  if (!raw || raw.length > 240 || /[\r\n]/u.test(raw) || blocksTripAction(raw)) return
  const clean = raw
    .normalize('NFKC')
    .trim()
    .replace(/[?!.。]+$/u, '')
    .replace(/,?\s+(?:please|now)$/iu, '')
    .trim()
  if (!clean || favorites.some((f) => aliasKey(f.label) === aliasKey(clean))) return
  if (
    /\b(?:not|don't|don’t|never|without|via|after|before|instead|then|tomorrow|tonight|yesterday|or|next week)\b|不要|别去|不去|途经|明天|之后|还是|换乘站/iu.test(
      clean,
    )
  )
    return
  const input = englishTravel(clean, favorites)
    .replace(/^(?:please|hey tripkeep,?)\s+/iu, '')
    .replace(/\s+/gu, ' ')
  const lead = [
    /^(?:how (?:do|can|would|should) (?:i|we)|how to|can i) (?:get|go|travel) /iu,
    /^(?:can|could|would) you (?:take|get|direct|guide) me /iu,
    /^(?:i (?:need|want) to|i['’]d like to) (?:get|go|travel) /iu,
    /^(?:what['’]s|what is) the (?:best |easiest )?(?:way|route)(?: to (?:get|go|travel))? /iu,
    /^(?:can you |could you )?(?:plan|find|show me) (?:a |the |my )?(?:route|trip|journey|directions) /iu,
    /^(?:(?:get me |give me )?directions|take me|navigate|go|travel|route) /iu,
    /^(?:can i |how (?:do|can) i )?(?:walk|drive) /iu,
  ]
    .map((pattern) => input.match(pattern)?.[0])
    .find(Boolean)
  const cmd = lead && /^(?:from|to) /iu.test(input.slice(lead.length)) ? input.slice(lead.length) : input
  const verbMode: TravelMode | undefined =
    lead && /\bwalk $/iu.test(lead) ? 'walk' : lead && /\bdrive $/iu.test(lead) ? 'car' : undefined
  const suffix = cmd.match(/ (on foot|by car|by public transport|by transit)$/iu)?.[0]
  const suffixMode: TravelMode | undefined = !suffix
    ? undefined
    : /foot/iu.test(suffix)
      ? 'walk'
      : /car/iu.test(suffix)
        ? 'car'
        : 'transit'
  if (verbMode && suffixMode && verbMode !== suffixMode) return
  const mode = verbMode ?? suffixMode
  const body = suffix ? cmd.slice(0, -suffix.length) : cmd
  const pair =
    body.match(/^(?:from )?(.+?) to (.+)$/iu) ??
    body.match(/^从\s*(.+?)\s*(?:出发)?\s*(?:去|到|前往)\s*(.+)$/u)
  const reverse = body.match(/^to (.+?) from (.+)$/iu)
  const single = cmd !== input ? body.match(/^to (.+)$/iu) : undefined
  if (!pair && !reverse && !single) return
  const known = (name: string) => favorites.some((f) => aliasKey(f.label) === aliasKey(name))
  const place = (name: string) => {
    const t = name.trim()
    if (known(t)) return t
    if (/^(?:the )?airport$/iu.test(t)) return 'Melbourne Airport'
    return t.replace(/^my (?=home$|school$|work$)/iu, '')
  }
  const start = pair?.[1] ?? reverse?.[2]
  const from =
    start && !/^(?:here|(?:my )?(?:current )?location|where i am)$/iu.test(start)
      ? place(start)
      : undefined
  const to = place(pair?.[2] ?? reverse?.[1] ?? single?.[1] ?? '')
  if (!to) return
  const valid = (term: string, i: number) => {
    if (
      !term ||
      /^(?:there|here|it|somewhere|the (?:transfer )?(?:station|stop)|my destination|my location|my trip|my route|the destination|the next stop)$/iu.test(
        term,
      )
    )
      return false
    if (
      /\b(?:from|to|via|there|when|what|which|where|how|is|late|arriv(?:e|al)|does|can i|do i)\b|[?;→]|[去到从]/iu.test(
        term,
      )
    )
      return false
    const place = plannerInput(term, favorites, i, false)
    if (place.kind === 'address') return !place.mode && !place.direct && place.term === term
    return ['unbound', 'place', 'choose', 'point'].includes(place.kind)
  }
  if (!valid(to, 1) || (from && !valid(from, 0))) return
  return { from, to, mode }
}

export const asksForHelp = (text: string) =>
  /^(?:(?:hey|hi|hello)(?: there| tripkeep| kitty| cat)?[,! ]*)?(?:help(?: me)?|what can you do(?: for me)?|how (?:does this work|can you help(?: me)?|do i (?:use (?:you|this)|plan a trip))|can you help(?: me)?|(?:can|do) you (?:speak|understand|reply in) english|(?:please )?(?:respond|reply|answer) in english)?[?!., ]*$/iu.test(
    text.trim(),
  ) && /[a-z]/iu.test(text)
