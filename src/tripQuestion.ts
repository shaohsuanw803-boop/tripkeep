import Nzh from 'nzh'
import numbers from 'number-to-words'
import { short, time } from './utils.ts'
import type { Leg } from './types.ts'

export type Ride = { leg: Leg; index: number; order: number }
type Intent =
  | 'transfer'
  | 'board'
  | 'alight'
  | 'stops'
  | 'direction'
  | 'lastWalk'
  | 'walk'
  | 'connection'
  | 'transfers'
  | 'status'
  | 'departure'
  | 'arrival'
  | 'duration'
  | 'walking'
  | 'overview'
  | 'guide'
export type Question = {
  intent: Intent
  text: string
  prior?: string
  delay?: number
  followUp?: boolean
}

// Use the libraries' vocabulary. Preserve individual digits in route names such as 九零五.
const spokenEnglish = new Map(
  Array.from({ length: 100 }, (_, n) => [numbers.toWords(n), String(n)] as const),
)
const englishNumbers = new RegExp(
  '\\b(?:' + [...spokenEnglish.keys()].reverse().join('|').replaceAll('-', '[ -]') + ')\\b',
  'g',
)
export function digits(raw: string) {
  const value = raw.replaceAll('两', '二').replaceAll('〇', '零')
  if (/^\d+$/.test(value)) return value
  if (/[十百千]/.test(value)) return String(Nzh.cn.decodeS(value))
  return Array.from(value, (c) => Nzh.cn.decodeS(c)).join('')
}

export function spokenNumbers(text: string) {
  return text.replace(englishNumbers, (word) => spokenEnglish.get(word.replaceAll(' ', '-')) ?? word)
}

function normalize(raw: string) {
  return spokenNumbers(
    raw
      .normalize('NFKC')
      .toLowerCase()
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/(\p{Script=Han}) (?=[\p{Script=Han}\d])/gu, '$1')
      .replace(/(\d) (?=\p{Script=Han})/gu, '$1')
      .replace(
        /[零〇一二两三四五六七八九十百千]+(?=\s*(?:路|号线|号电车|号公交|号巴士|分|段|趟车))/gu,
        digits,
      )
      // Vosk sometimes hears “在哪换乘” as “在那换成”. Only repair the
      // whole utterance. A free-form request to replace a place must stay intact.
      .replace(
        /^(?:请问)?(?:在[哪那][里儿]?|哪[里儿])换成(\d+[a-z]?路)?[呢啊吗]?[?。!]*$/,
        '在哪换乘$1',
      ),
  )
}

// Delay expressions and route numbers are parsed separately. A duration must
// never pick a route, and a reported delay must never become an observation.
const delayPhrase =
  /(?:晚(?:点|到)?|延误|迟到|推迟|晚开)了?\s*(\d+)\s*分(?:钟)?|(?:late|delayed)\s+(?:by\s+)?(\d+)\s*min(?:ute)?s?\b|(\d+)\s*[- ]?min(?:ute)?s?\s+(?:late|delay(?:ed)?)\b/
const catching =
  /赶(?:得|不|得不)?上|赶到|赶得及|赶不及|来得及|来不及|能赶|能接上|换得上|时间够|换乘时间|能换到|\b(?:catch|miss|make (?:it|my|the|tram|bus|train)|enough time)\b/
const status =
  /晚点|延误|晚了|晚多久|晚几|晚到|准点|正点|车况|跳站|跳停|停运|怎么了|取消(?:了|吗|没|呢)|(?:是否|是不是|有没有|会|没|被|已|已经)取消|实时情况|\b(?:late|delayed|delays?|cancelled|canceled|on time|running|skipping|status)\b/
const transfer =
  /换乘|换车|换到|换几次|哪[里儿]?换[啊吗呢?。!]*$|转乘|转车|[换转]\s*(?:\d|火车|电车|公交|巴士)|\b(?:change|transfer|switch)(?:s|ing)?\b/
const walk = /步行|要走|走到|走去|走路|走多久|走多远|开始走|直接走|\bwalk(?:ing)?\b/

// Look for a named route, not the destination of a transfer walk or a time
// expression. Used by both the live trip panel and the history assistant.
export function namedServiceTarget(raw: string) {
  const s = normalize(raw)
  const named = s
    .match(
      /(?:前往|开往|回到|(?<!换|转|走|赶|几|点|早|晚|得|时|候|能|久|分|何|么|钟|还|快)到|(?<!过|走)去|回)(?!哪|几|了|这|那|原|换乘站|转车站|站台|终点|目的地|车站|达|家后|上次|刚才|上一|到)([^,。?!]{1,55}?)(?=的?那(?:班|趟|次|条)|的(?:车|火车|电车|公交|路线|行程|大巴)|[,。?!]|(?:我)?(?:几号|几点|在哪|在几|在什么|在第|在那|在哪里|要|需|得|怎么|什么时候|何时|换乘|换车|转车|还有|还剩|发车|站台|上车|下车|是不是|是否|取消|会晚|晚点|能赶|来得及|还赶|坐哪|哪站|车况|几站|多少站|有没有|有几站))/u,
    )?.[1]
    ?.trim()
  const english = s
    .match(
      /\b(?:(?:tram|bus|train|service|journey|route|trip|going|heading) to|bound for) (?:the )?(.{1,55}?)(?=[?!.]| (?:at |from |leave|depart|arrive|start|stop|change|transfer|cancel|run)|$)/u,
    )?.[1]
    ?.trim()
  const name = named ?? english
  return name &&
    !/^(?:换乘|下车站|上车站|车上|这里|那里|原班|站|站了|站后|几号|哪一站|终点站|the stop|there|the station|destination)$/u.test(
      name,
    )
    ? name
    : undefined
}

export function tripQuestion(raw: string): Question | undefined {
  const text = normalize(raw)
  if (
    !/[?？]/.test(text) &&
    /\b(?:street|st|road|rd|avenue|ave|place|lane|blvd|way|drive|dr|court|square|parade|park)$/.test(
      text,
    )
  )
    return
  if (
    /别换|不换|不要换|少换|不想换|尽量|换乘[一两二三\d]次|\b(?:no|avoid|without|(?:don['’]t|do not)(?: want to)?) (?:any )?(?:chang(?:e|es|ing)|transfers?)\b/.test(
      text,
    )
  )
    return
  const q = (intent: Intent): Question => ({ intent, text })
  if (
    /^(?:please )?(?:show (?:me )?(?:the |my )?(?:steps|itinerary|trip details)|summari[sz]e (?:my |this |the )?(?:trip|route)|how (?:do|can|will) (?:i|we) get there|what(?:'s|’s| is) (?:my|the) (?:route|itinerary)|what do i (?:take|do next)|which (?:services|trams|trains|buses) (?:should|do) i take)[?!.]*$/u.test(
      text,
    )
  )
    return q('overview')
  if (
    /^(?:how (?:much|long)(?: walking| do i (?:need|have) to walk| (?:is|will be) the (?:total )?walk)(?: is there| in total| on (?:this|my) trip)?|(?:what is|what['’]s) (?:the |my )?(?:total )?walking time|total walking time)[?!.]*$/u.test(
      text,
    )
  )
    return q('walking')
  if (
    /^(?:how long (?:does|will|would|should) (?:it|this|this (?:trip|journey|route)|(?:my|the) (?:trip|journey|route)) take(?: (?:in total|to get there))?|how long (?:is|will) (?:(?:the|my|this|that) )?(?:whole )?(?:trip|ride|route|journey)(?: be| in total)?|(?:what['’]s|what is) (?:my |the )?(?:total )?(?:travel time|journey time|trip duration)|(?:total )?(?:trip duration|travel time)|全程(?:要|需要)?(?:多久|多长时间|多少分钟))[?!.。]*$/u.test(
      text,
    )
  )
    return q('duration')
  if (
    /^(?:(?:what is|what['’]s|when is) )?(?:(?:the|my|our) )?(?:eta|estimated (?:time of )?arrival(?: time)?)[?!.]*$/u.test(
      text,
    )
  )
    return q('arrival')
  if (
    /^(?:do (?:i|we) (?:need to |have to )?|will (?:i|we) (?:need to |have to )?|is there (?:a |any )?)(?:change|switch|transfer)(?:s| trains| trams| buses| lines| services)?[?!.]*$/u.test(
      text,
    )
  )
    return q('transfers')
  if (
    /^(?:what|which) (?:train|tram|bus|service|line|route) (?:should|do|can|will) i (?:take|catch|use|get on|board)(?: first)?[?!.]*$/u.test(
      text,
    )
  )
    return q('board')
  // An elliptical follow-up can only refer to a transfer already under discussion.
  if (
    /^(?:那(?:么)?)?(?:我)?(?:能|可以|要|就|改成)?(?:直接)?(?:走过去|走着去|步行过去|走去终点)[吗呢吧啊]?[?!。]*$|^(?:can i |what if i )?walk (?:there|instead|from there)(?: instead)?[?!.]*$/i.test(
      text,
    )
  )
    return { ...q('walk'), followUp: true }
  const nextConnection = delayPhrase.test(text) && catching.test(text)
  if (!nextConnection && /下一(?:班|趟)|末班车|\b(?:next|last) (?:train|tram|bus|service)\b/.test(text))
    return q('guide')
  if (/换几次|几次换乘|多少次换乘|\bhow many (?:transfers|changes)\b/.test(text)) return q('transfers')
  const delay = delayPhrase.exec(text)
  const assuming = /如果|假设|假如|要是|万一|\b(?:if|suppose|assuming)\b/.test(text)
  if (delay && (assuming || catching.test(text) || /呢|怎么办|会怎样/.test(text))) {
    const amount = Number(delay[1] ?? delay[2] ?? delay[3])
    if (!Number.isSafeInteger(amount) || amount > 1440 || /\d\.\d/.test(text)) return q('guide')
    const before = text.slice(0, delay.index)
    const after = text.slice(delay.index + delay[0].length)
    if (delayPhrase.test(after) || /我(?:自己|到站)?$|\bi(?:'m| am|’m)?\s*$/.test(before))
      return q('guide')
    const [first, condition] = before.split(/如果|假设|假如|要是|万一|\bif\b/)
    return {
      intent: 'connection',
      delay: amount,
      prior: condition ?? first,
      text: (condition === undefined ? '' : first) + ' ' + after,
    }
  }
  if (assuming && (status.test(text) || /晚|分钟|走慢/.test(text))) return q('guide')
  if (catching.test(text)) {
    const reported = text.match(/^(.*?)(?:晚点|晚了|延误|is late|is delayed)[,，\s]*(.+)$/)
    return reported ? { intent: 'connection', prior: reported[1], text: reported[2] } : q('connection')
  }
  if (
    /车头|方向|开往|能上吗|能不能上|可以上吗|坐反|坐哪边|往哪开|\b(?:direction|headsign|bound for|right (?:tram|train|bus)|destination sign)\b/.test(
      text,
    )
  )
    return q('direction')
  if (
    walk.test(text) &&
    /从(?:换乘站|转车站|转乘站|这里|这儿)|(?:换乘站|转车站|转乘站).{0,4}(?:走到|走去|步行到|步行去|直接走)|下火车|火车站走|\b(?:from (?:the )?(?:transfer|interchange)|instead)\b/.test(
      text,
    )
  )
    return q('walk')
  if (
    walk.test(text) &&
    /下车|末段|最后|终点|还要走|\b(?:last|final|after|remaining|from the (?:stop|station))\b/.test(text)
  )
    return q('lastWalk')
  if (
    /几站(?!台)|多少站|途经哪|经过哪|停哪几|站序|下一站|到哪一?站了|到哪里了|\b(?:how many|which|what) stops\b/.test(
      text,
    )
  )
    return q('stops')
  if (
    /下车|下火车|下电车|下公交|哪一?站下|哪里下|哪儿下|坐到哪|\b(?:alight|get off|hop off)\b/.test(
      text,
    ) &&
    !transfer.test(text) &&
    !/几点到|什么时候到/.test(text)
  )
    return q('alight')
  if (
    !transfer.test(text) &&
    /站台|站牌|几号站|上车站|在哪.*上车|什么地方上车|哪里.*上车|哪一?站上|哪儿上|哪里坐|在哪坐|\b(?:which|what) (?:tram |bus |train )?(?:stop|platform|track)\b|\b(?:board|get on)\b/.test(
      text,
    )
  )
    return q('board')
  if (transfer.test(text)) {
    const pair =
      text.match(/^(.*?)(?:换乘?|转乘?)到?(?=\s*(?:\d|火车|电车|公交|巴士|[a-z]))(.+)$/) ??
      text.match(/\bfrom (.+?) to (.+)$/)
    return pair ? { intent: 'transfer', prior: pair[1], text: pair[2] } : q('transfer')
  }
  if (delay || status.test(text)) return q('status')
  if (
    /几点(?:钟)?(?:发|开|走|出)|什么时候(?:发|开|走|出|来)|发车时间|出发时间|多久发车|\b(?:depart(?:ure|s)?|leave|leaves)\b/.test(
      text,
    )
  )
    return q('departure')
  if (
    /\b(?:when|what time) (?:will|do) i get to\b|几点到|什么时候到|何时到|到站时间|多久到站|几分钟到站|\b(?:arrival|arrives?|get there)\b/.test(
      text,
    )
  )
    return q('arrival')
  if (
    /^(?:where|which|what|how|when|can|will|does|is|should|do i)\b.*\b(?:tram|train|bus|trip|route|stop|service|ride)\b/.test(
      text,
    )
  )
    return q('guide')
}

function includesName(text: string, phrase: string) {
  const plain = (s: string) =>
    ' ' +
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim() +
    ' '
  const name = plain(phrase)
  return name.trim().length > 1 && plain(text).includes(name)
}

const englishWords = new Intl.Segmenter('en', { granularity: 'word' })

function hasServiceName(text: string, stations: Ride[], endpoint: 'from' | 'to') {
  const qualifier =
    text.match(
      /\b(?:platform|track|stop) (?:for|does|is|will) (?:(?:the|my|this|that|a|an) )?([a-z]+)\b/,
    )?.[1] ?? text.match(/\b([a-z]+)\s+(?:train|tram|bus|line)\b/)?.[1]
  if (
    qualifier &&
    !/^(?:train|bus|tram|the|this|that|a|an|my|first|right|which|what|on|to|by|is|it|catch|take|does|change)$/.test(
      qualifier,
    )
  )
    return true
  if (/\p{Script=Han}线(?!路)/u.test(text)) return true
  if (/\p{Script=Han}/u.test(text)) {
    for (const { segment, isWordLike } of englishWords.segment(text)) {
      if (
        isWordLike &&
        /^[a-z]+$/.test(segment) &&
        !/^(?:train|tram|rail|bus|line|route|stop|platform|mins?)$/.test(segment) &&
        !stations.some((r) => includesName(r.leg[endpoint].name, segment))
      )
        return true
    }
  }
  return false
}

// A route qualifier is meaningful even if the passenger only named a generic
// mode. Do not answer for the last train when the spoken destination differs.
function serviceQualifiers(text: string, rides: Ride[]) {
  const destination = text.match(
    /\b(?:train|tram|bus|service|line) (?:to|towards?|bound for) (?:the )?([a-z][a-z '-]*?)(?= (?:at|from|leave|depart|arrive|on|now|today)\b|[?!.,]|$)/,
  )?.[1]
  const departure = text.match(
    /\b(?:when|what time) (?:does|will|did) (?:the |my )?([a-z][a-z '-]*?) (?:service |line )?(?:leave|depart|arrive)\b/,
  )?.[1]
  const origin = text.match(
    /\b(?:train|tram|bus|service|line|board|depart|leave) from (?!at\b)(?:the )?([a-z][a-z '-]*?)(?= (?:to|towards?|leave|depart|arrive|on|now|today)\b|[?!.,]|$)/,
  )?.[1]
  const named =
    destination ??
    (departure && !/^(?:train|tram|bus|service|it|this|that|we|i|.+ (?:train|tram|bus))$/.test(departure)
      ? departure
      : undefined)
  if (!named && !origin) return
  const same = (s: string, t: string) =>
    s.trim().localeCompare(t.trim(), 'en', { sensitivity: 'base' }) === 0
  return rides.filter(({ leg }) => {
    const to = [leg.route, leg.direction?.split(/ via /i)[0], leg.to.name, short(leg.to.name)]
    return (
      (!named || to.some((point) => point && same(point, named))) &&
      (!origin || [leg.from.name, short(leg.from.name)].some((point) => same(point, origin)))
    )
  })
}

// undefined means the passenger didn't identify a ride. [] means they did,
// and no ride matches. Only the first case may use conversation context.
export function matchingRides(
  text: string,
  rides: Ride[],
  endpoint: 'from' | 'to' = 'from',
): Ride[] | undefined {
  const departures = [...text.matchAll(/\b(\d{1,2}):(\d{2})\b/g)].map((m) => m[0].padStart(5, '0'))
  const withoutTimes = text.replace(/\b\d{1,2}:\d{2}\b/g, ' ')
  const ids = [
    ...withoutTimes.matchAll(
      /(?:^|\b(?:tram|bus|train|route|line|number|the|catch|to)\s*#?\s*|换乘?|转乘?|赶[得不]?上|#)(\d+[a-z]?)(?![a-z\d]|\s*(?:分|号?站|min))|(\d+[a-z]?)\s*(?:路|号线|号?(?:电车|公交|巴士)|\b(?:tram|bus)\b)/g,
    ),
  ].map((m) => m[1] ?? m[2])
  const ordinal = text.match(/第\s*(\d+|[一二两三四五六七八九十]+)\s*(?:段|趟车?|班车?)/)?.[1]
  const order = ordinal
    ? Number(digits(ordinal))
    : /首班|\bfirst (?:train|tram|bus|service)\b/.test(text)
      ? 1
      : undefined
  if (order === 0) return []
  const train = /火车|列车|地铁|\b(?:train|rail)\b/.test(text)
  const tram = /电车|有轨|\btram\b/.test(text)
  const bus = /公交车?|巴士|\bbus\b/.test(text)
  const qualified = serviceQualifiers(text, rides)
  if (qualified && !qualified.length) return []
  const named = rides.filter(({ leg }) => /[a-z]/i.test(leg.route) && includesName(text, leg.route))
  const station = rides.filter(({ leg }) =>
    includesName(text, leg[endpoint].name.split(/ Station|\/| #/)[0]),
  )
  // An explicit name must never collapse into a generic mode. Trust only
  // complete route/station names from the selected trip, without fuzzy correction.
  if (!named.length && !ids.length && hasServiceName(text, station, endpoint)) return []
  if (
    !departures.length &&
    !ids.length &&
    !order &&
    !train &&
    !tram &&
    !bus &&
    !named.length &&
    !station.length &&
    !qualified
  ) {
    return
  }
  return rides.filter((ride) => {
    const { leg } = ride
    return (
      departures.every((at) => time(leg.start) === at) &&
      ids.every((id) => leg.route.toLowerCase() === id) &&
      (!order || ride.order + 1 === order) &&
      (!train || leg.mode === 'train') &&
      (!tram || leg.mode === 'tram') &&
      (!bus || leg.mode === 'bus') &&
      (!qualified || qualified.includes(ride)) &&
      (!named.length || named.includes(ride)) &&
      (!station.length || station.includes(ride))
    )
  })
}
