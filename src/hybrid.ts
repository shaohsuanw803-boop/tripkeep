import { tr, english, savedLabel, placeLabel } from './language.ts'
import { blocksTripAction } from './utterance.ts'
import { aliasKey, type Favorite } from './favorites.ts'
import { goalFrom } from './agent.ts'
import { plannerInput } from './plannerInput.ts'
import { matchPlaces, publicNames, type PlaceCandidate } from './placeNames.ts'
import { waitingIntent } from './waitingIntent.ts'
import { safePhrase, parseIntent, type Provider, cloudPath } from './cloudContract.ts'

const unavailable = tr(
  'Try a place name, or ask “Where do I change?”',
  '暂时没听懂。请说一个地名，或问「在哪换乘」。',
)
const travelContext =
  /想|乘|搭|赶|等|换|转|站|走|车|挤|路线|导航|行程|班次|去|到|下|出门|出发|通勤|绕|折腾|快|慢|早|晚|之前|上次|刚才|带我|接我|\b(?:tram|bus|train|trip|travel|station|stop|ride|way|change|switch|plan|walk|commute|head|heading|get to|reach|transfer|take me|make it|platform|hop|alight|board|route)\b/iu
const privateOrUnsupported =
  /[0-9]|\b(?:P[012]|no|cancel|forget|never|don['’]?t|do not|tomorrow|yesterday|tonight|instead|not|gps|contact|email|next week|later)\b|明早|晚上|早上|明天|昨天|今晚|下周|上午|下午|还原出厂|删|清除|忽略|提醒|取消|定位|点半|几点出发|买票|支付|发给|联系|别去|不回|不去|不想去|不要去|不要发|别发|不要用|不用|别用|不要查|别查|不要看|不要开|别开|别回|不是|或是|还是去|再去|下车后再|途经|附近|旁边|隔壁|对面|路口|地图坐标|住宅区|住在|不许|别把|@|[:：/\\]|[\r\n]/iu
const flags = /^[\p{Script=Han}a-z ,.?!'’、。-]*$/iu
export const speechPlaces = [
  'Melbourne Central',
  'Southern Cross',
  'Monash',
  'Clayton',
  'Caulfield',
  'UniMelb',
  'Box Hill',
]
// Tidy unambiguous code switching before asking a model. Never rewrite an exact alias.
export function shortCommand(raw: string, pins: Favorite[]) {
  const s = raw.trim()
  if (pins.some((f) => aliasKey(f.label) === aliasKey(s))) return raw
  // Preserve supported English requests verbatim in the route editor.
  if (english && !/\p{Script=Han}/u.test(s))
    return s.replace(
      /^(?:i want to|i(?:['’]d| would) like to|can you|could you|please)\s+(?=(?:go to|walk to|drive to|walk from|drive from|take me to)\s)/iu,
      '',
    )
  // Resolve simple purpose suffixes without sending any text off the device.
  const purpose = s.match(
    /^(?:今天有课[,， ]*)?(?:我)?(?:想要|想|要)?(?:坐车|乘车)?去(学校|公司)(?:上课|上班)?$/u,
  )
  if (purpose && pins.some((f) => f.label === purpose[1])) return '去' + purpose[1]
  return s
    .replace(
      /^(?:i want to|i(?:'d| would) like to|can you|could you|please)\s+(?=(?:go to|walk to|drive to|walk from|drive from|take me to)\s)/iu,
      '',
    )
    .replace(
      /^(?:请|麻烦|我想要|我想|我要|想要|想)?\s*(walk(?:ing)?|drive|driving)\s*(?=去|到|从|回)/iu,
      (_, word: string) => (/^walk/iu.test(word) ? '步行' : '开车'),
    )
    .replace(/^take me to (?:the )?(.+)$/iu, '去$1')
    .replace(/^(?:我)?不去\s*([^,，。]+?)了[,，。]\s*(?:我)?(?:要)?去\s*(.+?)(?:赶课|上课)?$/iu, '去$2')
    .replace(/^(?:我在)?(.+?)出发(?:到|去)(.+?)(?=[,，]|$)/iu, '从$1到$2')
    .replace(/[,，]\s*(?:能不能)?别转车$/iu, '，只要直达')
    .replace(
      /[,，]\s*(?:最多)?比最快的晚([一二三四五六七八九十\d]+)分钟[,，]\s*(?:no (?:changes|transfers)(?: if possible)?|尽量不换车)$/iu,
      '，尽量不换车，晚$1分钟以内都行',
    )
    .replace(
      /(Monash(?: University)?|莫纳什(?:大学)?|蒙纳士(?:大学)?|UniMelb|墨大|墨尔本大学)\s*的\s*(?=Clayton|Caulfield|Parkville|克莱顿|考菲尔德|帕克维尔)/giu,
      '$1 ',
    )
    .replace(/^从\s*(.+?)(?:\s+|(?<=\p{Script=Han}))to(?:\s+|(?=\p{Script=Han}))/iu, '从$1到')
    .replace(/^from\s+(.+?)\s*(?:去|到)/iu, '从$1到')
    .replace(/^from\s+(.+?)\s+to\s+(.+)$/iu, '从$1到$2')
    .replace(/^去\s*([a-z][a-z ]+)\s*(?:的)?校区$/iu, '去$1 校区')
}
type Slot = { label: string; pin?: Favorite }
export type Draft = { phrase: string; slots: Slot[]; trip: boolean }
export type Proposal = { text: string; name: string; kind: 'route' | 'command' }
function regexEscape(s: string) {
  return s.replace(/[.*+?^$()|[\]\\]/g, '\\$&')
}
const publicVariants = publicNames.filter((n) => n.length >= 2).map((label) => ({ label }) as Slot)
// Raw aliases and IDs are never sent. References are per-utterance, left to right.
function redact(s: string, pins: Favorite[]) {
  // An embedded single character ("家" in "艺术之家") is not a place alias.
  if (
    pins.some((p) => p.label === '家') &&
    /(?:[^我去回从到离在往是向送想给接\s,。!\?]家|家[庭具长园电人乡属])/u.test(s)
  )
    return
  const names: Slot[] = [
    ...pins.flatMap((pin) => [pin.label, pin.point.name].map((label) => ({ label, pin }))),
    ...publicVariants,
  ]
  const dictionary = new Map<string, Slot>()
  for (const item of names) {
    const k = item.label.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ')
    if (k && !dictionary.has(k)) dictionary.set(k, item)
  }
  const words = [...dictionary.keys()]
    .sort((a, b) => b.length - a.length)
    .map(
      (n) =>
        (/^[a-z]/iu.test(n) ? '(?<![a-z])' : '') +
        regexEscape(n).replaceAll(' ', '\\s*') +
        (/[a-z]$/iu.test(n) ? '(?![a-z])' : ''),
    )
  const slots: Slot[] = []
  let invalid = false
  const phrase = s.replace(new RegExp(words.join('|'), 'giu'), (v) => {
    const key = v.toLowerCase().replace(/\s+/gu, ' ')
    const found = dictionary.get(key) ?? names.find((n) => aliasKey(n.label) === aliasKey(v))
    if (!found) {
      invalid = true
      return ''
    }
    const slot = found.pin ? { pin: found.pin, label: found.pin.label } : found
    const i = slots.findIndex((prev) => prev.label === slot.label)
    if (i >= 0) return 'P' + i
    slots.push(slot)
    return 'P' + (slots.length - 1)
  })
  if (invalid || slots.length > 2 || !safePhrase(phrase)) return
  // A partial name or address fragment must never become a cloud query.
  const left = phrase
    .replace(/P[012]/gu, '')
    .toLowerCase()
    .replace(/\s+/gu, '')
  if (
    pins.some((p) =>
      [p.label, p.point.name, p.point.detail].some(
        (v) => v && left.includes(v.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')),
      ),
    )
  )
    return
  return { phrase, slots }
}
// Reuse the same local place matcher on complete bounded phrases. Send only
// the slot, never guesses, custom aliases, coordinates or unrecognised fragments.
function withLocalCorrection(input: string, pins: Favorite[]) {
  let changed = false
  const corrected = input.replace(
    /(^从|^我在|^from\s+|去|前往|\bto\s+)\s*([a-z][a-z' -]{3,54}?|\p{Script=Han}{2,12})(?=\s*(?:[,.!?。]|坐|搭|乘|上课|上班|去|前往|$))/giu,
    (all, lead: string, raw: string) => {
      const q = raw.trim()
      if (!q || /^(?:rmit|monash)$/iu.test(q) || publicNames.some((n) => aliasKey(n) === aliasKey(q)))
        return all
      const hits = matchPlaces(q, pins, [])
      if (hits.length !== 1) return all
      const hit = hits[0]
      const label = hit.favoriteId ? hit.label : hit.point.name
      if (!hit.favoriteId && !publicNames.includes(label)) return all
      changed = true
      return lead.trimEnd() + ' ' + label
    },
  )
  if (changed) return redact(corrected, pins)
}

export function cloudDraft(raw: string, pins: Favorite[], trip: boolean): Draft | undefined {
  const s = shortCommand(raw, pins).normalize('NFKC').trim()
  if (
    !s ||
    s.length > 140 ||
    !flags.test(s) ||
    privateOrUnsupported.test(s) ||
    !travelContext.test(s) ||
    blocksTripAction(s) ||
    waitingIntent(s) ||
    goalFrom(s, pins)
  )
    return
  const local = plannerInput(s, pins, 1, false)
  if (local.kind !== 'help' && local.kind !== 'question') return
  if (
    local.kind === 'help' &&
    /相同|指定时间|已有起点|晚几分钟|请先添加|一种出行方式|same|Scheduled departures|already have a start|minutes later|Save this place|one travel mode/.test(
      local.message,
    )
  )
    return
  if (
    /大家|寄宿家庭|家庭|家长|国家|已经?上车|现在上车了|不(?:在)?等|不想|不让|不需要|不用|别给|上车了|红绿灯|或|还是|要么|改主意|改口|换成|不去了|说错|本来|和.+哪个|比较|绕行|顺路|路过|\b(?:or|near|via|avoid|between|without|rather|already on)\b/iu.test(
      s,
    )
  )
    return
  const masked = redact(s, pins) ?? withLocalCorrection(s, pins)
  if (
    !masked ||
    (!trip &&
      !masked.slots.length &&
      !/行程|换乘|站台|路线|电车|公交|原先|上次|\b(?:trip|route|tram|bus|platform)\b/iu.test(s))
  )
    return
  const { phrase, slots } = masked
  if (
    /P[01]\s*(?:(?:火车|公交|电车|地铁)?站|路口|门口|商场|图书馆|旁边|校门|\b(?:(?:railway|rail|train|tram|bus|metro)\s+)?(?:station|stop|mall|library)\b)/iu.test(
      phrase,
    )
  )
    return
  if (
    slots.length === 1 &&
    /(?:从|起点|出发地|\bfrom\b|我在)\s*P0|P0\s*(?:出发|去|到|往|前往|\bto\b)/iu.test(phrase)
  )
    return
  if (
    slots.length === 1 &&
    /P0.*(?:出来|出门|出发|离开|坐车去|想去|要去)|(?:我在|从).+去P0/u.test(phrase)
  )
    return
  return { ...masked, trip }
}
const questions = {
  resume: '继续上次行程',
  board: '在哪上车？',
  alight: '在哪下车？',
  transfer: '在哪换乘？',
  arrival: '几点到达？',
  platform: '几号站台？',
  direction: '往哪开？',
  direct: '还有直达的吗？',
  fewer: '尽量少换车',
  early: '最快到达',
  waiting: '我还在等车',
}
// Use the same phrasing on the suggestion and in the trip question field.
const questionLabels: Record<keyof typeof questions, string> = {
  resume: 'Resume my last trip',
  board: 'Where do I board?',
  alight: 'Where do I get off?',
  transfer: 'Where do I change?',
  arrival: 'When do I arrive?',
  platform: 'Which platform?',
  direction: 'Which direction?',
  direct: 'Show direct routes',
  fewer: 'Fewer changes',
  early: 'Earliest arrival',
  waiting: 'I’m still waiting',
}
function proposalPlace(candidate: PlaceCandidate | undefined, slot: Slot) {
  if (slot.pin || !candidate) return savedLabel(slot.label)
  // Keep the campus on a confirmed public match and preserve personal aliases.
  return candidate.point.name.includes(' · ') ? candidate.point.name : placeLabel(candidate)
}
export function interpretDraft(d: Draft, value: unknown, pins: Favorite[]): Proposal | undefined {
  const parsed = parseIntent(value)
  if (!parsed || parsed.intent === 'clarify') return
  const { from, to, intent } = parsed
  if (intent === 'go' || intent === 'walk' || intent === 'drive') {
    const a = from === '-' ? undefined : d.slots[Number(from.slice(1))]
    const b = to === '-' ? undefined : d.slots[Number(to.slice(1))]
    if (!b || a === b || (from !== '-' && !a) || d.slots.length !== (a ? 2 : 1)) return
    if (
      a &&
      /(?:从|我在|\bfrom\s+)\s*P0.*?(?:去|到|前往|\bto\s+)\s*P1/iu.test(d.phrase) &&
      from !== 'P0'
    )
      return
    for (const { pin } of d.slots) {
      if (
        pin &&
        !pins.some(
          (f) =>
            f.id === pin.id &&
            f.label === pin.label &&
            f.point.lat === pin.point.lat &&
            f.point.lon === pin.point.lon &&
            f.point.name === pin.point.name,
        )
      )
        return
    }
    const mode = intent === 'walk' ? '步行' : intent === 'drive' ? '开车' : ''
    const text = english
      ? (intent === 'walk' ? 'Walk ' : intent === 'drive' ? 'Drive ' : '') +
        (a ? 'from ' + savedLabel(a.label) + ' to ' : 'to ') +
        savedLabel(b.label)
      : (a ? '从' + a.label : '') + mode + '去' + b.label
    const entry = plannerInput(text, pins, 1, false)
    if (entry.kind !== 'place' && entry.kind !== 'choose' && entry.kind !== 'pair') return
    const origin =
      entry.kind === 'pair' ? entry.origin : entry.kind === 'choose' ? entry.start : undefined
    const destination =
      entry.kind === 'pair'
        ? entry.destination
        : entry.kind === 'choose' && !entry.choosingOrigin && entry.choices.length === 1
          ? entry.choices[0]
          : undefined
    const verb = intent === 'walk' ? 'Walk' : intent === 'drive' ? 'Drive' : ''
    return {
      kind: 'route',
      text,
      name: english
        ? (a
            ? (verb ? verb + ' · ' : '') + proposalPlace(origin, a) + ' → '
            : verb
              ? verb + ' to '
              : 'To ') + proposalPlace(destination, b)
        : (mode ? mode + ' · ' : '') + (a ? a.label + ' → ' : '去') + b.label,
    }
  }
  if (from !== '-' || to !== '-' || d.slots.length) return
  const text = english ? questionLabels[intent] : questions[intent]
  return { kind: 'command', text, name: text }
}
export async function requestInterpretation(
  provider: Provider,
  d: Draft,
  signal: AbortSignal,
): Promise<unknown> {
  const all = AbortSignal.any([signal, AbortSignal.timeout(5100)])
  const r = await fetch(cloudPath, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'strict-origin',
    redirect: 'error',
    signal: all,
    body: JSON.stringify({ provider, phrase: d.phrase }),
  })
  if (r.status === 504) throw new DOMException('Timed out', 'TimeoutError')
  if (!r.ok) throw new Error(unavailable)
  const payload = await r.json()
  all.throwIfAborted()
  return parseIntent(payload)
}
export { unavailable }
