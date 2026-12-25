import { tr } from './language.ts'
import { englishTravel } from './travelEnglish.ts'
import { publicAddress } from './addressPrivacy.ts'
import { blocksTripAction, travelWords, extractPreference, type DirectionChoice } from './utterance.ts'
import type { Favorite } from './favorites.ts'
import { interpretPlace, type PlaceCandidate, type TravelMode } from './placeMatch.ts'
import { readShortcut, samePoint, type Shortcut } from './shortcuts.ts'
import { looksLikeTripQuestion } from './tripAnswers.ts'
import type { Point } from './types.ts'
import { parsePoint } from './utils.ts'

type Options = { mode?: TravelMode; direct?: boolean; preference?: DirectionChoice }
type Entry =
  | Exclude<Shortcut, { kind: 'pair' | 'address' }>
  | { kind: 'empty' }
  | { kind: 'point'; point: Point }
  | { kind: 'question'; text: string }
  | ({ kind: 'address'; term: string } & Options)
  | ({ kind: 'pair'; origin: PlaceCandidate; destination: PlaceCandidate } & Options)
  | ({
      kind: 'choose'
      choices: PlaceCandidate[]
      choosingOrigin?: boolean
      start?: PlaceCandidate
    } & Options)

// Do not carry an unconfirmed transcript or a question into the demo hand-off.
export function plannerDraftText(raw: string, spoken: boolean, favorites: Favorite[]): string {
  if (!raw || spoken || /[?？]/u.test(raw)) return ''
  const entry = plannerInput(raw, favorites, 1, false)
  return entry.kind === 'question' || entry.kind === 'help' ? '' : raw
}

const help = (message: string): Entry => ({ kind: 'help', message })
const sameEndpoint = (a: PlaceCandidate, b?: PlaceCandidate) =>
  a.favoriteId === b?.favoriteId && samePoint(a.point, b?.point)

// Decide what the editor may offer, never what to submit. The geocoder only accepts
// the term on the address branch, and the caller must still show it for confirmation.
export function plannerInput(
  raw: string,
  favorites: Favorite[],
  index: number,
  originSet: boolean,
  recent: string[] = [],
  selectedStart?: PlaceCandidate,
): Entry {
  const text = raw.trim()
  if (!text) return { kind: 'empty' }
  if (raw.length > 256 || /[\r\n]/u.test(raw))
    return help(tr('Enter one place or travel request.', '请只输入一个地点或一句出行要求。'))
  // Recognize complete saved names before stripping filler words. A final 吧 can be
  // part of a venue name and existing favorites may predate the recall vocabulary.
  const original = readShortcut(text, favorites, index, originSet)
  if (original.kind !== 'place' && blocksTripAction(text))
    return help(
      /提醒|关注|通知/u.test(text)
        ? tr('Manage alerts in the trip itself.', '请在对应行程中管理提醒。')
        : tr(
            'Enter a destination or say “Resume my last trip”.',
            '请输入目的地查新路线，或说「继续上次行程」。',
          ),
    )
  if (index !== 1 || original.kind === 'place' || original.kind === 'pair' || original.kind === 'resume')
    return readEntry(text, favorites, index, originSet, recent, selectedStart, original)
  const spoken = travelWords(englishTravel(text, favorites))
  const pref = extractPreference(spoken)
  if (pref.invalid)
    return help(
      tr(
        'Say how many minutes later you can arrive, or choose fewer changes.',
        '请说清楚最多能晚几分钟，或直接选择少换乘。',
      ),
    )
  if (!pref.preference || !pref.request)
    return readEntry(
      spoken,
      favorites,
      index,
      originSet,
      recent,
      selectedStart,
      spoken === text ? original : undefined,
    )
  const entry = readEntry(pref.request, favorites, index, originSet, recent, selectedStart)
  const options = {
    preference: pref.preference,
    mode: 'transit' as const,
    direct: pref.preference.mode === 'direct' ? true : undefined,
  }
  if (entry.kind === 'place') {
    const f = entry.place
    return {
      kind: 'choose',
      choices: [
        { favoriteId: f.id, point: f.point, label: f.label, reason: tr('Saved place', '收藏地点') },
      ],
      ...options,
    }
  }
  if (entry.kind === 'pair' || entry.kind === 'choose' || entry.kind === 'address') {
    if (entry.mode && entry.mode !== 'transit')
      return help(tr('Choose transit, walking or driving.', '请先确认是公交、步行还是驾车。'))
    return { ...entry, ...options }
  }
  return entry
}

function readEntry(
  raw: string,
  favorites: Favorite[],
  index: number,
  originSet: boolean,
  recent: string[],
  selectedStart?: PlaceCandidate,
  parsed?: Shortcut,
): Entry {
  const text = raw.trim()
  if (!text) return { kind: 'empty' }
  if (text.length > 256 || /[\r\n]/u.test(text))
    return help(tr('Enter one place or travel request.', '请只输入一个地点或一句出行要求。'))
  const point = parsePoint(text)
  if (point) return { kind: 'point', point }
  const shortcut = parsed ?? readShortcut(text, favorites, index, originSet)
  if (shortcut.kind === 'resume' || shortcut.kind === 'unbound') return shortcut
  if (shortcut.kind !== 'place' && looksLikeTripQuestion(text)) return { kind: 'question', text }
  const intent = interpretPlace(text, favorites, recent)
  // Preserve exact saved names (including e.g. Dr Lee?), unless there is a
  // genuine campus ambiguity or an explicit qualifier contradicts the pin.
  if (
    shortcut.kind === 'place' &&
    (intent.kind !== 'local' ||
      (intent.candidates.length === 1 && intent.candidates[0].favoriteId === shortcut.place.id))
  )
    return shortcut
  if (intent.origin && (index !== 1 || originSet))
    return help(
      tr(
        'You already have a start. Choose one place here or start a new search.',
        '已有起点。请在当前输入框选择一个地点，或返回地图重新搜索。',
      ),
    )
  if (
    index === 0 &&
    (intent.mode ||
      /^(?:我要|我想|请|去|前往|到|导航|回|从|带我|go |take me |navigate |from |to )/iu.test(text))
  )
    return help(tr('Choose your starting point here.', '这里是起点。请选择出发地。'))
  const { mode, direct } = intent
  const preview = (term: string): Entry =>
    publicAddress(term, favorites)
      ? { kind: 'address', term, mode, direct }
      : help(
          tr(
            'Enter just one public place or address without saved labels.',
            '请只输入一个公开地名或地址，去掉收藏名称和其他地点。',
          ),
        )
  if (intent.kind === 'address') return preview(intent.destination)
  if (intent.kind === 'clarify') {
    // "No Name Lane" and other ordinary street names beginning with No still work.
    if (
      shortcut.kind === 'address' &&
      /^no\.?\s+(?:[a-z-]+\s+){1,3}(?:lane|road|street|place|drive|court|avenue)$/iu.test(text) &&
      interpretPlace(text.replace(/^no\.?\s+/iu, ''), favorites).kind === 'address'
    )
      return preview(text)
    return help(intent.message ?? tr('Check this place.', '请核对地点。'))
  }
  const origins = intent.fromCandidates
  if (!origins) return { kind: 'choose', choices: intent.candidates, mode, direct }
  const origin = origins.length === 1 ? origins[0] : origins.find((c) => sameEndpoint(c, selectedStart))
  if (!origin) return { kind: 'choose', choosingOrigin: true, choices: origins, mode, direct }
  const choices = intent.candidates.filter((candidate) => !samePoint(origin.point, candidate.point))
  if (!choices.length)
    return help(
      tr('Start and destination are the same. Choose another place.', '起点和终点相同，请换一个地点。'),
    )
  if (intent.candidates.length > 1) return { kind: 'choose', start: origin, choices, mode, direct }
  return { kind: 'pair', origin, destination: choices[0], mode, direct }
}

// The label being edited is private even before it has been saved. Reuse the
// planner gate; no other favorite-editor branch can construct a network term.
export function favoriteLookup(text: string, favorites: Favorite[], label: string) {
  const entry = plannerInput(text, favorites, 0, false)
  if (entry.kind === 'address' && publicAddress(entry.term, [], label)) return entry
  if (entry.kind === 'point' || entry.kind === 'choose' || entry.kind === 'empty') return entry
  return { kind: 'blocked' } as const
}
