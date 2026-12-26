import editDistance from 'damerau-levenshtein'
import { aliasKey, type Favorite } from './favorites.ts'
import { englishTravel } from './travelEnglish.ts'
import { blocksTripAction, travelWords } from './utterance.ts'
import { readShortcut } from './shortcuts.ts'
import { categories, type VenueKind } from './venueData.ts'
import { guides } from './placeGuides.ts'
import { guideFor, guideTerms } from './guideLookup.ts'
import type { MatchPlace } from './placeCatalogue.ts'
import type { TravelMode } from './placeMatch.ts'
import type { PublicVenue } from './venueFacts.ts'

// Only public pins are retained, for the lifetime of the open conversation.
export type IdeaQuery = {
  kind: VenueKind
  area?: string
  near?: boolean
  focus?: BeachFocus
  mode?: TravelMode
}
type Intent =
  | { type: 'ideas'; query: IdeaQuery; display: string }
  | { type: 'next' | 'choose' | 'stop' | 'clarifyPlace' | 'clarify' | 'unsupported' }

const beachThemes = {
  quiet: [/quiet(?:er|est)?|peaceful|less (?:busy|crowded)|secluded|安静|人少|清静/u, 'Sandridge Beach'],
  photos: [/photo|picture|camera|bathing box|colourful huts|拍照|彩色小屋/u, 'Dendy Street Beach'],
  picnic: [
    /picnic|barbecue|bbq|kid|famil(?:y|ies)|children|playground|野餐|烧烤|小孩|孩子|亲子/u,
    'Elwood Beach',
    'Williamstown Beach',
  ],
  sunset: [/sunset|pier|日落|夕阳|码头/u, 'St Kilda Beach'],
  sport: [/volleyball|kitesurf|排球|风筝冲浪/u, 'Middle Park Beach'],
  stroll: [
    /(?:for|take) a walk|walking (?:path|trail)|stroll|bike ride|cycling|散步|骑车/u,
    'Port Melbourne Beach',
    'South Melbourne Beach',
  ],
} as const
type BeachFocus = keyof typeof beachThemes
const themes = Object.keys(beachThemes) as BeachFocus[]
const normalise = (s: string) =>
  s
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\d]+/gu, ' ')
    .trim()
const words = new Map<string, VenueKind>()
for (const k of Object.keys(categories) as VenueKind[]) {
  const [en, zh, , other] = categories[k]
  for (const alias of [en, zh, ...other.split(',')]) words.set(normalise(alias), k)
}
for (const term of ['food', 'places to eat', 'lunch', 'dinner', '吃饭', '晚餐', '午餐'])
  words.set(term, 'restaurant')
words.set('seaside', 'beach')
words.set('海滨', 'beach')
words.set('coastline', 'beach')
words.set('scenic spot', 'sight')
const terms = [...words.keys()].filter(Boolean).sort((a, b) => b.length - a.length)
const category = new RegExp(
  terms.map((w) => (/[\u3400-\u9fff]/u.test(w) ? w : '\\b' + w + '\\b')).join('|'),
  'u',
)

const suggest =
  /\b(?:recommend(?:ations?|ed)?|suggest(?:ions?)?|popular|busiest|favo[u]?rite|best|top(?: rated)?|hidden gem|good|nice|great|beautiful|prettiest|famous|must see|where (?:can|should|could) (?:i|we)|where to|(?:what|which) (?:\w+ ){1,3}(?:should|would|can|could|is worth|do you)|worth visiting|any|pick (?:me|a)|show me|find me|looking for)\b|推荐|哪[个里家儿片座]|好玩|人气|热门|最受欢迎|最好|最美|有名|想找|找个/u
const nearby =
  /\b(?:near me|nearby|nearest|closest|around me|around here|near here|close to me)\b|附近|最近的|离我最近/u
const travelQuestion =
  /\b(?:best (?:way|route|tram|train|time)|how (?:far|long|much)|directions? from|from .+ to |changes?|transfers?|stops?|platform|next (?:tram|train|bus)|last trip|leave at)\b|从.+(?:去|到)|怎么去|路线|换乘|几站|上次行程/u
const generalArticle = /(?:^| )(?:a|an|the|some) $|(?:去|找|一个|个|的)$/u

// Reuse the existing spelling library only for a unique, one-edit match
// on a category noun. Never rewrite a suburb, saved name or a street.
const guideNouns = [...new Set(guides.map((g) => normalise(categories[g.kind][0])))].filter((w) =>
  /^[a-z]{4,}$/u.test(w),
)
function categoryTranscript(raw: string, text: string) {
  if (!suggest.test(text) && !nearby.test(text)) return raw
  const heard = raw.replace(
    /\b(?:bitch|beech|peach|bich|b\*{1,3}ch)(?:es)?\b(?=\s*(?:$|[?.!,。？！]|(?:in|near|around|for|to visit|please|would|should|is|do you)\b))/giu,
    (part) => (part.toLowerCase().endsWith('es') ? 'beaches' : 'beach'),
  )
  if (category.test(normalise(heard))) return heard
  return heard.replace(
    /\b(best|popular|recommend|suggest|a good|a nice|nearest|which|what)\s+([a-z]{4,15})(?=\s*(?:$|[?.,!]|(?:in|near|around|for|please|should|would)\b))/iu,
    (phrase, lead: string, rawNoun: string) => {
      const noun = rawNoun.toLowerCase()
      const options = guideNouns.filter(
        (w) =>
          w[0] === noun[0] && Math.abs(w.length - noun.length) <= 1 && editDistance(w, noun).steps === 1,
      )
      return options.length === 1 ? lead + ' ' + options[0] : phrase
    },
  )
}

function areaOf(text: string) {
  const area = text.match(
    /\b(?:in|near|around|at)\s+(.+?)(?=\s+(?:for|please|thanks|with|to|that|where|which|what|and|can you|could you|do you|would you|right now|today|recommend|suggest)\b|$)/u,
  )?.[1]
  if (
    !area ||
    /^(?:(?:greater |the city of )?melbourne(?: victoria| australia| vic)?|me|here|my (?:area|location)|the city|墨尔本)$/u.test(
      area,
    )
  )
    return
  return area
}

// Consume refusals here so the map cannot treat the sentence as an address.
// "No transfers" is a travel preference, not a request to end suggestions.
// A rider can ask "which stop do you recommend?" on a saved trip.
const stopIdeas =
  /(?:\b(?:no more|no further|don t|dont|do not|cancel|end)\b|^(?:(?:thanks|thank you|please) )*stop\b)(?: (?!transfers?\b|changes?\b|stops?\b)\p{L}+){0,5} (?:ideas?|recommend(?:ations?|ing)?|suggest(?:ions?|ing)?)\b/u
const stopIdeasZh =
  /(?:不要|别|不用|不需要|停止|取消|不想)(?:再|继续|给我|帮我|为我|向我){0,3}(?:推荐|recommend|suggest)|(?:不|别|不想|不要)去[这那][个家片座]/u

function placeReply(text: string, previous?: IdeaQuery): Intent | undefined {
  const phrase = text
    .replace(/^(?:please |请你?|麻烦你?)/u, '')
    .replace(/(?: (?:please|thanks|thank you)|谢谢你?|吧)$/u, '')
    .trim()
  const current = (kind?: VenueKind): Intent => ({
    type: previous && (!kind || previous.kind === kind) ? 'choose' : 'clarifyPlace',
  })
  const reference =
    phrase.match(
      /^(?:(?:take me|go|navigate|let s go) to (?:this|that)\b|(?:就)?(?:带我去|导航到|去)(?:(?:刚才|刚刚|之前)(?:你)?推荐的)?[这那][个家片座])\s*(.*)$/u,
    ) ??
    phrase.match(
      /^(?:take me|go|navigate|let s go) to the (.+?) you (?:just )?(?:recommended|suggested)$/u,
    )
  if (reference) {
    const noun = reference[1]
    if (!noun || noun === 'one') return current()
    const kind = words.get(noun)
    return kind ? current(kind) : { type: 'clarifyPlace' }
  }
  const there = phrase.match(
    /^(?:(?:take me|go|let s go|navigate) there\b|(?:就)?(?:带我去|导航到|去)[这那][里儿])(.*)$/u,
  )
  if (there) return there[1] ? { type: 'clarifyPlace' } : current()
  if (previous && phrase === 'directions') return current()
}

export function discoveryIntent(
  raw: string,
  pins: Favorite[],
  previous?: IdeaQuery,
): Intent | undefined {
  const clean = raw.trim()
  if (!clean || clean.length > 240) return
  const spoken = englishTravel(clean, pins)
  const dest = spoken.replace(
    /^(?:(?:go|drive|walk|take me|navigate) to |(?:我想|我要|带我)?去\s*)/iu,
    '',
  )
  if (
    pins.length &&
    (pins.some((p) => aliasKey(p.label) === aliasKey(dest)) ||
      [clean, travelWords(spoken)].some((phrase) => readShortcut(phrase, pins, 1).kind === 'place'))
  )
    return
  if (guideTerms.has(dest.toLowerCase())) return
  const text0 = normalise(clean)
  if (
    stopIdeas.test(text0) ||
    stopIdeasZh.test(text0.replaceAll(' ', '')) ||
    (previous && /^(?:stop|no more|no thanks|不用了)(?: please| thanks)?$/u.test(text0))
  )
    return { type: 'stop' }
  if (
    blocksTripAction(clean) ||
    /\b(?:don t|do not|never|cancel|not)\b|别推荐|不要|不想|取消/u.test(text0)
  )
    return
  const reply = placeReply(text0, previous)
  if (reply) return reply
  if (travelQuestion.test(text0)) return
  if (previous) {
    if (
      /^(?:(?:show me |suggest |give me )?(?:another(?: one| option)?|something else|next(?: one)?|one more|other options?)(?: please)?|换一个|换个|下一个|还有吗|再推荐一个)$/u.test(
        text0,
      )
    )
      return { type: 'next' }
  }
  const display = categoryTranscript(clean, text0)
  const text = normalise(display)
  const hit = category.exec(text)
  const cue = suggest.test(text)
  const near = nearby.test(text)
  const theme = themes.find((f) => beachThemes[f][0].test(text))
  const kind = hit && words.get(hit[0])
  const area = areaOf(text)
  if (
    previous &&
    previous.kind === kind &&
    !area &&
    !theme &&
    !near &&
    /\b(?:another|different|other)\b|换个|再推荐|别的/u.test(text)
  )
    return { type: 'next' }
  const follow =
    previous &&
    !kind &&
    (near ||
      (previous.kind === 'beach' && theme) ||
      (area && /^(?:(?:how|what) about )?(?:in|near|around) /u.test(text)))
  if (
    (kind === 'beach' || (!kind && previous?.kind === 'beach')) &&
    (/\b(?:live crowd|crowded (?:is it )?(?:right )?now|busy (?:is it )?(?:right )?now|open now)\b|实时人流|现在人多/u.test(
      text,
    ) ||
      /^(?:is (?:this|that|it)(?: beach)? (?:quiet|peaceful|busy|crowded)\b|[这那][个片里].*(?:安静|清静|人多|人少|拥挤).*吗)/u.test(
        text,
      ))
  )
    return { type: 'unsupported' }
  if (!kind && !follow) {
    if (
      /\b(?:recommend(?:ations?)?|suggest(?:ions?)?|most popular|where should (?:i|we) go)\b|推荐/u.test(
        text,
      )
    )
      return { type: 'clarify' }
    return
  }
  if (hit && !cue && !near && !theme && text !== hit[0]) {
    // “The beach” is open-ended. “The University of Melbourne” is a name.
    const before = text.slice(0, hit.index)
    const after = text.slice(hit.index + hit[0].length).trim()
    const qualified = /^(?:in|near|around|for|with) /u.test(after)
    const generic = /^(?:go|drive|walk|take me|navigate) to /u.test(text) && normalise(dest) === hit[0]
    if (
      !qualified &&
      !generic &&
      (!generalArticle.test(before) || !/^(?:|please|thanks|to visit|to go to)$/u.test(after))
    )
      return
  }
  const matched = kind || previous?.kind
  if (!matched) return
  const mode = /\bdrive to\b|开车去/u.test(text)
    ? 'car'
    : /\bwalk to\b|步行去/u.test(text)
      ? 'walk'
      : undefined
  return {
    type: 'ideas',
    display,
    query: {
      kind: matched,
      near,
      area,
      focus: matched === 'beach' ? theme : undefined,
      mode: mode ?? (follow || previous?.kind === kind ? previous?.mode : undefined),
    },
  }
}

// The first option is an editorial suggestion, never a live visitor count.
// Suburb and proximity queries go through the map's local search instead.
export function guidePicks({ kind, area, near, focus }: IdeaQuery): PublicVenue[] {
  if (area || near) return []
  const pool = guides.filter((g) => g.kind === kind)
  const names =
    kind === 'beach'
      ? focus
        ? beachThemes[focus].slice(1)
        : [
            'St Kilda Beach',
            'Dendy Street Beach',
            'Elwood Beach',
            'Sandridge Beach',
            'Port Melbourne Beach',
          ]
      : undefined
  const chosen = names ? names.flatMap((n) => pool.filter((g) => g.name === n)) : pool
  return chosen.slice(0, 6).map(({ name, lat, lon }) => ({ kind, point: { name, lat, lon } }))
}

export function categorySearch(query: IdeaQuery) {
  const name = categories[query.kind][0]
  if (query.area) return name + ' ' + query.area
  return query.near ? name + ' near me' : name
}

// Respect the local index's proximity order. For a named suburb prefer
// reviewed places with details. Never substitute a different category.
export function localPicks(query: IdeaQuery, matches: MatchPlace[]): PublicVenue[] {
  const places = matches
    .filter((m) => m.venue === query.kind)
    .map(({ point }) => ({ point, kind: query.kind }))
  if (query.focus) {
    const allowed = guidePicks({ kind: query.kind, focus: query.focus })
    return places.filter((p) => allowed.some((a) => guideFor(p) === guideFor(a))).slice(0, 6)
  }
  if (query.area && !query.near) places.sort((a, b) => Number(!!guideFor(b)) - Number(!!guideFor(a)))
  return places.slice(0, 6)
}
