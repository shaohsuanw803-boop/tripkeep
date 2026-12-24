import { tr } from './language.ts'
import { blocksTripAction, recallMode } from './utterance.ts'
import { aliasKey, type Favorite } from './favorites.ts'
import type { Point } from './types.ts'

// An exact command grammar. It never guesses a campus, reads GPS or calls a provider.
// Only the resolved points pass to the same journey planner as manual selection.
export type Shortcut =
  | { kind: 'address' }
  | { kind: 'place'; place: Favorite }
  | { kind: 'pair'; origin: Favorite; destination: Favorite }
  | { kind: 'resume' }
  | { kind: 'unbound'; label: string }
  | { kind: 'help'; message: string }

const plain = { kind: 'address' } as const
const help = (
  message = tr(
    'Enter a place, or try “from home to school”.',
    '请输入一个地点，或用「从家到学校」指定起终点。',
  ),
): Shortcut => ({
  kind: 'help',
  message,
})
const reserved = new Set(['家', '学校', '公司'])
const timeRequest =
  /(?:明天|明早|今晚|今天|今早|昨天|后天|早上|上午|下午|晚上|几点|[零一二三四五六七八九十两\d]+点|\d:\d|\b(?:tonight|tomorrow|yesterday|today|later|morning|evening|noon|midnight|at\s+\d+|\d+\s*(?:am|pm))\b)/iu
const ambiguous =
  /(?:不要|不想|别去|不去|不回|不是|附近|经过|途经|顺路|然后|之后|再去|再回|还是|取消|[?？]|\b(?:don['\u2019]t|via|then|near|not|after|before|instead|through|avoid|without)\b)/iu
const intent =
  /^(?:(?:我想要|我想|我要|想要|想|请带我|带我|请帮我|帮我|请)?(?:导航)?(?:前往|回到|去|到|回)|导航至)(.+)$/u
const tripWords =
  /^(?:我|想|帮我|请|导航|去|到|回|从|带我|先|再|不|别|明|今晚|继续|找回|上次|take me|navigate|go to|go home\b|from |resume )/iu

export function samePoint(a: Point | undefined, b: Point | undefined) {
  return !!a && !!b && Math.abs(a.lat - b.lat) + Math.abs(a.lon - b.lon) < 0.0001
}

export function readShortcut(
  raw: string,
  favorites: Favorite[],
  index: number,
  originSet = false,
): Shortcut {
  const original = raw
    .normalize('NFKC')
    .trim()
    .replace(/[。!！]+$/u, '')
    .trim()
  if (!original) return plain
  // Allow short spoken forms. Unknown addresses are still looked up verbatim.
  const input = original
    .replace(/^please\s+/iu, '')
    .replace(/,?\s+(?:please|now)$/iu, '')
    .trim()
  const key = aliasKey(input)
  const get = (name: string) => favorites.find((f) => aliasKey(f.label) === aliasKey(name))
  const single = get(original) ?? get(input)
  if (single) return { kind: 'place', place: single }
  if (blocksTripAction(raw)) return help()
  if (recallMode(input))
    return index === 1
      ? { kind: 'resume' }
      : help(
          tr(
            'Type “Resume my last trip” in the destination field.',
            '请在目的地搜索框输入「继续上次路线」。',
          ),
        )
  if (reserved.has(key)) return { kind: 'unbound', label: key }
  // Alternatives are not a route. Restrict this check to whole saved/reserved
  // names, so ordinary addresses with "&", "and" or a unit number still work.
  const alternatives = input.replace(/^either\s+/iu, '').split(/\s+(?:or|and)\s+|\s*[&/]\s*/iu)
  if (alternatives.length > 1 && alternatives.every((s) => reserved.has(aliasKey(s)) || get(s)))
    return help(
      tr(
        'Choose a place, or try “from home to school”.',
        '请选择一个地点，或用「从家到学校」指定方向。',
      ),
    )
  // "Home Street" and "School Road" remain ordinary geocoding requests.
  // A bilingual shortcut can contain "home" even if the label is stored as 家.
  const mentionsPlace =
    /\b(?:home|school|work)\b/iu.test(input) || favorites.some((f) => key.includes(aliasKey(f.label)))
  const command = /\p{Script=Han}/u.test(input) || tripWords.test(input) || mentionsPlace
  if (command && timeRequest.test(input))
    return help(
      tr(
        'Scheduled departures aren’t supported. Enter a place to leave now.',
        '暂不支持指定时间。现在出发请直接输入地点。',
      ),
    )
  if (command && ambiguous.test(input)) return help()
  const pair =
    input.match(/^从\s*(.+?)\s*(?:出发)?(?:到|去|前往|回到|回)\s*(.+)$/u) ??
    input.match(/^from\s+(.+?)\s+to\s+(.+)$/iu)
  // A second address joined to a private label must not become free-form web search text.
  const joined = input.match(/^(.+?)(?:\s+to\s+|\s*(?:→|->)\s*)(.+)$/iu)
  if (
    !pair &&
    joined &&
    !/^(?:go|take me|navigate)$/iu.test(joined[1]) &&
    [joined[1], joined[2]].some((v) => get(v) || reserved.has(aliasKey(v)))
  )
    return help()
  if (pair) {
    if (index !== 1 || originSet)
      return help(
        tr(
          'You already have a start. Choose one place here or start a new search.',
          '已有起点。请在当前输入框选择一个地点，或返回地图重新搜索。',
        ),
      )
    const a = get(pair[1]),
      b = get(pair[2])
    if (!a || !b) {
      const absent = aliasKey(a ? pair[2] : pair[1])
      return reserved.has(absent)
        ? { kind: 'unbound', label: absent }
        : help(
            tr(
              'Use two saved places or set each end of the trip separately.',
              '请使用两个已收藏的名称，或分别选择起点和终点。',
            ),
          )
    }
    if (samePoint(a.point, b.point))
      return help(
        tr(
          'Start and destination are the same. Choose another place.',
          '起点和终点相同，请换一个地点。',
        ),
      )
    return { kind: 'pair', origin: a, destination: b }
  }
  const to =
    input.match(intent)?.[1] ??
    input.match(/^(?:go to|take me to|navigate to)\s+(.+)$/iu)?.[1] ??
    (/^go home$/iu.test(input) ? '家' : undefined)
  if (to) {
    if (index !== 1) return help(tr('Choose your starting point here.', '这里是起点。请选择出发地。'))
    const matched = get(to)
    if (matched) return { kind: 'place', place: matched }
    const label = aliasKey(to)
    return reserved.has(label)
      ? { kind: 'unbound', label }
      : help(
          tr(
            'Place not found. Enter an address or save the place first.',
            '找不到这个常用地点。请输入英文地址或先添加收藏。',
          ),
        )
  }
  if (mentionsPlace && /(?:\bto\b|→|->|[?])/iu.test(input)) return help()
  if (tripWords.test(input) || /[\u3400-\u9fff]/u.test(input))
    return help(tr('Enter an address or saved label.', '请输入英文地址或已收藏的名称。'))
  return plain
}

const priorities = new Map([
  ['家', 0],
  ['学校', 1],
  ['公司', 2],
])
export function suggestions(favorites: Favorite[], other?: Point) {
  const priority = (f: Favorite) => priorities.get(aliasKey(f.label)) ?? 3
  return favorites.filter((f) => !samePoint(f.point, other)).sort((a, b) => priority(a) - priority(b))
}
