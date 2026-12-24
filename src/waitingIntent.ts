import { digits, spokenNumbers } from './tripQuestion.ts'
import { blocksTripAction } from './utterance.ts'
import { signNumber } from './stopNames.ts'
import type { Journey, Leg } from './types.ts'

export type WaitingRequest = {
  mode?: 'tram' | 'bus' | 'train'
  stop?: string
  waitingFor?: string
  line?: string
  direction?: string
  unclear?: boolean
  reason?: 'place' | 'number'
}
// If an English sign name survives parsing it is a constraint, not a filler.
const boardingWords = new Set(
  'i am im we are a an the this that here just right now in at on still standing near and have has is it for do did can could would should also take catch get hop ride board alight use switch instead work too fine which no sign of waiting wait to come arrived come came show what else other different next stop platform tram trams bus buses train trains service services number route one please there same late again hasn t didn yet me from my our'.split(
    ' ',
  ),
)
export function waitingMatch(l: Leg, req: WaitingRequest) {
  if (l.mode === 'walk' || (req.mode && l.mode !== req.mode) || req.unclear) return false
  if (req.waitingFor && l.route.trim().toUpperCase() !== req.waitingFor) return false
  if (req.stop) {
    const sign = signNumber(l.from.name, l.mode)
    if (sign && l.platform && sign !== l.platform.trim().toUpperCase()) return false
    const shown = sign ?? l.platform ?? l.from.detail
    if (!shown || shown.trim().toUpperCase() !== req.stop) return false
  }
  return true
}
// A single numeric token is a route only in an explicit boarding context.
// "3 路在哪上车" still belongs to the original-trip Q&A.
export function waitingIntent(raw: string): WaitingRequest | undefined {
  if (blocksTripAction(raw)) return
  const text = raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\bi['’]m\b/gu, 'i am')
    .replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '')
    .trim()
  if (
    /不是|并非|已坐上|上车了|不在等|不再等|红绿灯|没在等|路灯|不对|坐错|坐反|\b(?:isn['\u2019]?t|aren['\u2019]?t|not|wrong|opposite|already boarded)\b/iu.test(
      text,
    )
  )
    return
  const s = spokenNumbers(text)
    .replace(/(?<![0-9])\d(?:\s+\d){1,3}(?![0-9])/gu, (n) => n.replaceAll(' ', ''))
    .replace(/[零〇一二两三四五六七八九十百千]+(?=\s*(?:路|号|线|电车|公交|巴士|分钟))/gu, digits)
  if (
    /不等|别查|不用查|不查|不想坐|不想搭|不要坐|我上车了|已经上车|已上车|不坐|已离开|\b(?:not waiting|already on|don['\u2019]?t|do not)\b/iu.test(
      s,
    )
  )
    return
  const missing =
    /(?:还|一直|怎么|迟迟|都|到现在)?(?:没来|没到|看不到|不来|等不到|没出现|没等到)|还在等|正在等|我在等|等了.+分钟|等了.+[天久]|等半天|等好久|still waiting|hasn['\u2019]?t (?:arrived|come)|no sign of|didn['\u2019]?t (?:come|show)|never came|no.show/iu
  const candidate =
    /(?:别的车|其他车|同站|另外一辆|刚来|来了一|来了个|开来一|换一辆|换一班|来了辆|眼前的车|改坐|改乘|换坐)|(?:可以|能不能|可不可以|能|可否|可不可以)(?:改|换)?(?:搭|乘|坐|上车|上吗|上嘛|上呢)|(?:坐|搭|上)(?:不)?得(?:了|上)吗|\b(?:can (?:i|we) (?:catch|board|ride|take|get on|hop on)|other (?:trams?|buses|services)|what else can i take|instead|also stop at|can i switch|work too|is that fine)\b/iu
  if (!missing.test(s) && !candidate.test(s)) return
  if (
    /如果|假设|要是|能不能赶上|赶得上|还有几站|换乘来得及|直达的吗|还有直达|别的车站|哪(?:里|儿)上车|\b(?:what if|how many stops)\b/iu.test(
      s,
    )
  )
    return
  // Strip stop codes, times and durations before interpreting route numbers.
  const codes: string[] = []
  const cleaned = s
    .replace(
      /(?:\bstop\s*(?:number)?|\bplatform|站牌|站台|#)\s*#?\s*([a-z]?\d+[a-z]?)|([a-z]?\d+[a-z]?)\s*号站(?:牌|台)?/giu,
      (_, a, b) => {
        codes.push((a ?? b).toUpperCase())
        return ' '
      },
    )
    .replace(/\d+:\d+|\d+\s*(?:分钟|分\b|点|mins?|minutes?)|(?:第[一二三\d]段)/giu, '')
  const found = Array.from(cleaned.matchAll(/(?<![a-z0-9])\d{1,4}[a-z]?(?![a-z0-9])/giu), (m) =>
    m[0].toUpperCase(),
  )
  const dir = cleaned.match(
    /(?:开往|往|(?:车头|车牌|车上)(?:上)?(?:写着|写的|显示|写)?(?:是)?|方向(?:为|是)?|(?<=\d|号车|路|车)\s*到(?!哪|了|吗|没)|去(?!哪|了|吗|嘛)|\b(?:heading to|headed for|towards?|bound for|to|(?<!waiting |wait )for(?!\s*\d))\b)\s*([^,?!。]+?)(?:的?(?:能|可以|我|这|能不能|可不可以)(?:坐|搭|上|乘|能)|[?.,!。]|$)/iu,
  )
  const direction = dir?.[1]?.replace(/(?:的|方向|的车|这辆车|的电车|吗|呢)$/u, '').trim()
  const request: WaitingRequest = {}
  if (direction) request.direction = direction
  const modes: Array<'train' | 'tram' | 'bus'> = []
  if (/火车|列车|城铁|\btrains?\b/iu.test(s)) modes.push('train')
  if (/电车|有轨|\btrams?\b/iu.test(s)) modes.push('tram')
  if (/巴士|公交(?!站)|公车|公共汽车|\bbus(?:es)?\b/iu.test(s)) modes.push('bus')
  if (modes.length > 1 || new Set(codes).size > 1) return { ...request, unclear: true }
  if (modes.length) request.mode = modes[0]
  if (codes.length) request.stop = codes[0]
  // An unsupported name or number is a constraint, never a wildcard.
  const remaining = dir ? cleaned.replace(dir[0], ' ') : cleaned
  // Only advise on the original boarding stop. An unverified position, a
  // different stop or the other side of the road requires clarification.
  const stationText = remaining.replace(
    /(?:本站|原站|这站|同站|这个站|原来的站|到站|站牌|站台|站点)/gu,
    '',
  )
  if (
    /对面|马路|隔壁|另一|旁边|不在|那边|别处|车牌|车上写|站|街|路口|路边|拐角|反向|相反|反着|朝|[东南西北]边|校区|附近/u.test(
      stationText,
    ) ||
    /(?:我)?在(?!\s*等|这|原|同|站|[\s,?!。]|$)\p{Script=Han}{2,}/u.test(
      remaining.replace(/现在|正在/gu, ''),
    )
  )
    return { ...request, unclear: true, reason: 'place' }
  if (
    !found.length &&
    !direction &&
    /这辆|这一辆|这趟车|眼前|面前|刚来|那辆|能(?:不能)?上吗|\b(?:this|that|it)\b/iu.test(remaining)
  )
    return { ...request, unclear: true, reason: 'number' }
  const words = remaining.replace(/\d+[a-z]?\b/giu, ' ').match(/[a-z]+/giu) ?? []
  if (
    words.some((word) => !boardingWords.has(word)) ||
    /车头|终点|方向|反向|反着|往|朝|目的地|开到|直奔|返回|回程|反方向/u.test(remaining)
  )
    return { ...request, unclear: true }
  if (
    /[a-z]\s*(?:站|校区|还有别的车|还有其他车)|[零〇一二两三四五六七八九十百千]{2,}|[零〇二两三四五六七八九](?!号)|\b(?:number|route)\b(?!\s*\d)|\d{5}|[a-z]+\d{1,4}\b/iu.test(
      remaining,
    ) ||
    (dir && !direction)
  )
    return { ...request, unclear: true }
  if (found.length > 2 || (found.length > 1 && !missing.test(s)) || /或|还是|\bor\b/iu.test(s))
    return { ...request, unclear: true }
  if (found[0]) {
    const firstWaiting =
      missing.test(s) &&
      (!candidate.test(s) ||
        found.length > 1 ||
        /(?:等(?:的)?\s*(?:(?:tram|bus|the)\s*)?\d+|\d+\s*(?:号车|路|号|电车)?\s*(?:还没|一直没|没来|迟迟|没到))/iu.test(
          s,
        ))
    if (firstWaiting) request.waitingFor = found[0]
    if (!firstWaiting || found.length === 2) request.line = found.at(-1)
  }
  return request
}
export function waitingLegs(j: Journey, req: WaitingRequest) {
  return j.legs.flatMap((l, index) => (waitingMatch(l, req) ? [index] : []))
}
