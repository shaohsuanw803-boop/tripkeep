import { tr } from './language.ts'
import { aliasKey, type Favorite } from './favorites.ts'
import { englishTravel } from './travelEnglish.ts'
import { matchPlaces, stationOnStreet, type PlaceCandidate } from './placeNames.ts'
import { samePoint } from './shortcuts.ts'
import { parsePoint } from './utils.ts'

export type { PlaceCandidate }
export type TravelMode = 'transit' | 'car' | 'walk'
export type PlaceIntent = {
  kind: 'local' | 'address' | 'clarify'
  destination: string
  candidates: PlaceCandidate[]
  origin?: string
  fromCandidates?: PlaceCandidate[]
  mode?: TravelMode
  direct?: boolean
  message?: string
}

const clarify = (
  message = tr(
    'Enter one place, or choose the start and destination separately.',
    '请只输入一个地点，或分别选择起点和终点。',
  ),
): PlaceIntent => ({
  kind: 'clarify',
  message,
  destination: '',
  candidates: [],
})

const questions =
  /[?？]|哪|怎么|多久|多少|几号|几路|换乘站|赶得上|晚点|延误|站台|能否|吗|么走|如何|\b(?:who|whose|what|when|where|why|which|how|tell me|catch|delay(?:s|ed)?|late|platform|missed|resume|cancelled|eta|on time|running|status|arriv(?:al|e[sd]?)|depart(?:ures?|[sd])?)\b|^(?:can|could|do|does|did|will|would|is|are|was|were|should|may|has|have)\s+\S+\s/iu
const scheduled =
  /明天|明早|今晚|今早|昨天|后天|早上|上午|下午|晚上|[零一二三四五六七八九十两\d]+点|\d:\d|\b(?:tomorrow|yesterday|tonight|morning|evening|later|noon|midnight|next week|next month|at\s+\d+|\d+\s*(?:am|pm))\b/iu
const alternatives =
  /不要|别去|不去|不回|不想|不是|不坐|不走|不换|还是|或是|经过|途经|顺路|然后|之后|再去|再回|取消|→|->|\b(?:don['’]?t|not|no|or|via|then|after|before|instead|through|avoid|without|except|never)\b/iu
const nearby = /附近|旁边|对面|隔壁|边上|周围|靠近|\b(?:near|nearby|next to|opposite|around)\b/iu
const directOnly =
  /(?:,?\s*(?:只坐直达|只要直达|(?:别|不|不要)换(?:乘|车))|,?\s+(?:no transfers?|without transfers?|direct only))$/iu
const reserved = new Set(['家', '学校', '公司'])
const street =
  /\b(?:street|st|rd|road|avenue|ave|lane|ln|drive|dr|boulevard|blvd|way|court|ct|parade|pde|highway|hwy|terrace|crescent|grove|place|pl)\.?(?:,|$)/iu

function parseTrip(input: string) {
  const direct = directOnly.test(input) || undefined
  let s = input
    .replace(directOnly, '')
    .trim()
    .replace(/^(?:今天|现在|today\s+(?=walk |drive |go |from |take )|please\s+)/iu, '')
    .replace(/^(?:我想要|我要|我想|想要|想|请带我|带我|请帮我|帮我|请)\s*/u, '')
    .replace(/,?\s+(?:please|now)$/iu, '')
  let mode: TravelMode | undefined = direct ? 'transit' : undefined
  let conflict = false
  function remember(word: string) {
    const m = /步行|走路|徒步|walk|foot/iu.test(word)
      ? 'walk'
      : /开车|驾车|自驾|drive|car/iu.test(word)
        ? 'car'
        : 'transit'
    if (mode && mode !== m) conflict = true
    mode = m
    return ''
  }
  // Accept mode words only where a travel instruction is expected. "Monash Drive" is a street.
  s = s
    .replace(/\s+(?:by car|on foot|by (?:bus|train|tram|public transport|transit))$/iu, remember)
    .replace(
      /^(?:drive|walk|take (?:the |a )?(?:bus|train|tram)|take public transport)\s+(?:back\s+)?(?=to |from |home\b)/iu,
      remember,
    )
    .replace(
      /,?\s*(?:步行|走路|徒步|开车|驾车|自驾|(?:乘坐|乘|坐|搭)?(?:公交车?|公共交通|电车|火车|巴士))\s*(?=从|去|前往|到|回|$)/gu,
      remember,
    )
    .trim()
  const pair =
    s.match(/^从\s*(.+?)\s*(?:出发)?\s*,?\s*(?:前往|回到|去|到|回)\s*(.+)$/u) ??
    s.match(/^from\s+(.+?)\s+to\s+(.+)$/iu) ??
    s.match(/^from\s+(.+?)\s+back\s+(home)$/iu)
  const reverse = mode && s.match(/^(?:to\s+(.+?)|(home))\s+from\s+(.+)$/iu)
  const origin = pair?.[1].trim() ?? reverse?.[3].trim()
  const destination = (
    pair?.[2] ??
    reverse?.[1] ??
    reverse?.[2] ??
    s
      .replace(/^(?:(?:导航)?(?:前往|回到|去|到|回)|导航至)\s*/u, '')
      .replace(/^(?:go to|take me to|navigate to|to)\s+|^go\s+(?=home$)/iu, '')
  ).trim()
  return { origin, destination, mode, direct, conflict }
}

// Reject unresolved instructions, pronouns and route numbers. A transport word can
// also be part of a real street name (e.g. Tram Road, Doncaster).
function looksLikeAddress(s: string) {
  if (parsePoint(s)) return true
  if (!/^[\p{Script=Latin}\p{N}.,'\-’#()&/\s]+$/u.test(s) || !/\p{Script=Latin}/u.test(s)) return false
  if (
    /\b(?:from|to|me|my|our|your|you|us|we|i|it|they|need|want|go|going|please|take|navigate|help|let['’]?s|transfers?|change|route|trip|gonna|still|yet|time)\b|\bline\s+\d+/iu.test(
      s,
    )
  )
    return false
  return (street.test(s) || !/\b(?:walk|drive|tram|bus|train)\b/iu.test(s)) && !reserved.has(aliasKey(s))
}

// Pure local parsing only. Even kind=address is a single proposed search term;
// the caller still needs an explicit user action before sending it to a geocoder.
export function interpretPlace(text: string, favorites: Favorite[], recent: string[] = []): PlaceIntent {
  const raw = text
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .trim()
    .replace(/[。!]+$/u, '')
    .trim()
  if (!raw || raw.length > 256 || /[\r\n]/u.test(raw)) return clarify()
  const input = englishTravel(raw, favorites)
    .replace(/\s+/gu, ' ')
    .replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '')
  if (questions.test(input))
    return clarify(
      tr(
        'Open a trip to ask about it, or enter a place name.',
        '这是行程问题。请打开原班查看，或只输入地名。',
      ),
    )
  if (scheduled.test(input))
    return clarify(
      tr(
        'Scheduled departures aren’t supported. Enter a place to leave now.',
        '暂不支持指定时间。现在出发请直接输入地点。',
      ),
    )
  if (nearby.test(input))
    return clarify(tr('Add a venue, street address or suburb.', '请补充要去的店名、地址或城区。'))

  // A correction must replace one known place with another. No partial negation reaches search.
  const correction =
    input.match(
      /^(?:不是(?:去)?|不去)\s*(.+?)\s*,?\s*(?:(?:我想要|我想|我要|想要|想)?(?:改去|去|前往)|是去|是)\s*(.+)$/u,
    ) ?? input.match(/^not\s+(.+?),\s*(?:go to\s+)?(.+)$/iu)
  const reversed = input.match(/^(.+?),\s*(?:不是|not\s+)(.+)$/iu)
  const exclude = correction?.[1] ?? reversed?.[2]
  const request = correction?.[2] ?? reversed?.[1] ?? input
  if (alternatives.test(request.replace(directOnly, ''))) return clarify()
  const { origin, destination, mode, direct, conflict } = parseTrip(request)
  const parts = destination.split(/\s+(?:or|and)\s+|\s*[&/]\s*/iu)
  if (
    parts.length > 1 &&
    parts.every(
      (s) => reserved.has(aliasKey(s)) || favorites.some((f) => aliasKey(f.label) === aliasKey(s)),
    )
  )
    return clarify()
  if (!destination || conflict)
    return clarify(tr('Choose one travel mode and one destination.', '请选择一种出行方式和一个目的地。'))
  const find = (s: string) => {
    if (reserved.has(aliasKey(s)) && !favorites.some((f) => aliasKey(f.label) === aliasKey(s))) return []
    const station = stationOnStreet(s)
    // A literal street is still a public address. Offer the alternative only
    // when the passenger explicitly asks the cat or the spelling is unclear.
    if (street.test(s) && looksLikeAddress(s) && station?.reason !== '拼写相近') return []
    const hits = matchPlaces(s, favorites, recent)
    if (hits.length) return hits
    if (station) return [station]
    // Spoken names may include an article or a train qualifier. Try these
    // variants only against known local names, never against a house number.
    if (/^[a-z ]+$/iu.test(s)) {
      const simple = s
        .replace(/^the /iu, '')
        .replace(/ (?:train station|railway station|stn)$/iu, ' Station')
      if (simple !== s) return matchPlaces(simple, favorites, recent)
    }
    return hits
  }
  let candidates = find(destination)
  if (exclude) {
    const excluded = find(exclude)
    if (!excluded.length) return clarify()
    candidates = candidates.filter((c) => !excluded.some((old) => samePoint(old.point, c.point)))
    if (!candidates.length) return clarify()
  }
  const fromCandidates = origin ? find(origin) : undefined
  if (origin) {
    if (!fromCandidates?.length || !candidates.length)
      return clarify(
        tr(
          'Choose each endpoint separately or use two saved places.',
          '请分别选择起点和终点，或使用两个已收藏的名称。',
        ),
      )
    if (
      fromCandidates.length === 1 &&
      candidates.length === 1 &&
      samePoint(fromCandidates[0].point, candidates[0].point)
    )
      return clarify(
        tr(
          'Start and destination are the same. Choose a different place.',
          '起点和终点相同，请换一个地点。',
        ),
      )
  }
  if (candidates.length)
    return { kind: 'local', mode, direct, origin, destination, candidates, fromCandidates }
  if (looksLikeAddress(destination))
    return { kind: 'address', mode, direct, destination, candidates: [] }
  if (reserved.has(aliasKey(destination)))
    return clarify(
      tr('Save this place first or enter an address.', '请先添加这个收藏，或输入具体地址。'),
    )
  return clarify(
    tr(
      'No local match. Try an address, campus or saved place.',
      '没找到匹配的本地地点。请补充英文地址、校区或收藏名称。',
    ),
  )
}
