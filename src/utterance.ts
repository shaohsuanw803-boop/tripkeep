import Nzh from 'nzh'
import { tolerances, type Preference } from './ranking.ts'
import type { Lookup } from './lookup.ts'

export type DirectionChoice = Pick<Preference, 'mode'> & Partial<Pick<Preference, 'tolerance'>>
export type Recall = 'latest' | 'service' | Lookup['mode']
export type Extracted = { request: string; preference?: DirectionChoice; invalid?: boolean }

const malformed = (text: string) => text.length > 256 || /[\r\n]/u.test(text)
const clean = (raw: string) =>
  raw
    .normalize('NFKC')
    .trim()
    .replace(/[。.!?,]+$/u, '')
    .trim()
const joinHan = (s: string) => s.replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '')

// Denying access or asking to change reminders must never implicitly open a trip.
// "不要换车" remains a preference. "这班车取消了吗" remains a status question.
export function blocksTripAction(raw: string): boolean {
  if (malformed(raw)) return true
  const s = clean(raw).toLowerCase()
  if (/^(?:please\s+)?(?:delete|remove|clear|cancel|disable|turn off|stop)\b/u.test(s)) return true
  if (
    /\b(?:do not|don['’]?t|never)\s+(?:ever\s+)?(?:open|show|check|look up|restore|resume|continue|display|read|load|find|start|use)\b/u.test(
      s,
    )
  )
    return true
  if (!/\p{Script=Han}/u.test(s)) return false
  const key = s.replace(/\s+/gu, '')
  // Reject a disavowed ranking before stripping "请帮我选" or "不要".
  // "不想换乘" describes a route, while "不想少换乘" rejects that ranking.
  if (
    /(?:别|无需|拒绝|禁止|不(?=要|想|用|需|许|准|选|按|推荐|考虑|必|再|是|看|坐|走|只|直达|最快|少换|少转|最早))[^,。!?.]{0,16}(?:直达|最快|最早到|早到优先|偏好|习惯|少(?:换|转)|(?:换乘|换车|转车|转乘)(?:最少|较少|少))/u.test(
      key,
    )
  )
    return true
  if (/(?:上一班|最近(?:的|一班|一趟)?|前面的)(?:公交|火车|电车|巴士|地铁|车)/u.test(key)) return true
  if (/明天|后天|明早|下周|昨天|前天/u.test(key) && /几点|什么时候|站台|换乘|延误|下车|上车/u.test(key))
    return true
  if (/(?:不想|不要|别)(?:再)?(?:把|要|坐)?(?:刚才|刚刚|上次|上一趟|之前|原来)/u.test(key)) return true
  if (/删除|删掉|清空|清除|移除|撤销|关闭提醒|取消关注|停止提醒/u.test(key)) return true
  if (
    /(?:别|不要|不用|不想|不准|不许|不再|禁止)(?:再|继续)?(?:给我|帮我|替我)?(?:恢复|继续|打开|查|加载|看|显示|读|找|发|提醒|告诉|调出|返回|导航|用)/u.test(
      key,
    )
  )
    return true
  if (/(?:提醒|关注|通知)/u.test(key) && /取消|关闭|不要|不需要|停用|别再|停止/u.test(key)) return true
  if (!key.includes('取消')) return false
  if (
    /(?:^|,)(?:请|帮我|给我|我要|我想|请帮我)?取消(?:$|,|这|那|刚|上|最|之|前|本|我的|行程|路线|换乘|导航)/u.test(
      key,
    )
  )
    return true
  return !/(?:取消(?:了|吗|没|的|呢)|(?:是否|有没有|是不是|会|没|被|已|已经)取消|(?:车|班|趟|线路|路线|行程)取消$)/u.test(
    key,
  )
}

const recallPrefix =
  /^(?:继续查看|看一下|再看一下|找一下|查一下|接着看|继续看|看看|看下|回到|返回|接着|调出|查查|恢复|继续|找回|打开|看回|查看|显示|再看|看|查|把)/u
const recallSuffix =
  /(?:调出来|找出来|再打开|打开|找回来|翻出来|再看一下|再看看|接着看|看看|看下|继续|给我看)$/u
const when = /^(上一次|上次|上回|前面|前一次|刚才|刚刚|刚|之前|方才|最近|上一趟|上趟|上一班)/u
const evidence =
  /^(?:查询过|搜过|查看过|查过|查到|看过|看了|浏览过|打开过|选过|查了|查询(?=的)|选|查(?=的)|搜|看)/u
const recordType = /^(公共交通|公交车|公交|步行|走路|驾车|开车|自驾|原班次|班次|车)/u
const recordName =
  /^(?:路线图|线路图|路线|线路|行程|查询结果|查路结果|搜索记录|查路|查询|记录|方案|导航|结果|地图)$/u

// Require a complete reference to a saved trip. Nearby buses and timetable
// questions have no implied link to the rider's last search.
export function recallMode(raw: string): Recall | undefined {
  if (malformed(raw)) return
  const s = clean(raw).toLowerCase()
  const english = s.match(
    /^(?:please\s+)?(?:show|resume|open|restore|continue)\s+(?:me\s+)?(?:my\s+|the\s+)?(?:last|previous|recent)\s+(?:(walk(?:ing)?|driv(?:e|ing)|car|public transport|transit)\s+)?(?:search|trip|route|journey)(?:\s+please)?$/u,
  )
  if (english) {
    const mode = english[1]
    if (!mode) return 'latest'
    if (mode.startsWith('walk')) return 'walk'
    return mode === 'transit' || mode === 'public transport' ? 'transit' : 'car'
  }
  if (!/上次|上一|上趟|上回|刚|最近|之前|前面|前一次|方才/u.test(s)) return
  const words = s
    .replace(/\bwalk(?:ing)?\s+(?:trip|route)\b/gu, '步行路线')
    .replace(/\b(?:drive|driving|car)\s+(?:trip|route)\b/gu, '驾车路线')
    .replace(/\b(?:public transport|transit)\s+(?:trip|route)\b/gu, '公交路线')
    .replace(/打开一下$/u, '打开')
    .replace(/\s+/gu, '')
    .replace(/^(?:能不能|可以|能否|麻烦你|麻烦|请你|请|能)/u, '')
    .replace(/^(?:帮我|给我|帮忙|让我|我想|我要|我)/u, '')
    .replace(/[呢吗呀吧啊嘛]+$/u, '')
  const head = words.replace(recallPrefix, '').replace(/^(?:一下|下|我|把)/u, '')
  const core = head.replace(recallSuffix, '').replace(/(?:给我|帮我)$/u, '')
  const marker = core.match(when)?.[0]
  if (!marker) return
  const tail = core
    .slice(marker.length)
    .replace(/^(?:的我|我)/u, '')
    .replace(/^(?:在|才|刚)/u, '')
  const verb = tail.match(evidence)?.[0]
  const item = tail.slice(verb?.length ?? 0).replace(/^的?(?:那|这)?一?(?:个|组|条|趟|班|次)?的?/u, '')
  const type = item.match(recordType)?.[0]
  const name = item.slice(type?.length ?? 0)
  if (name && !recordName.test(name)) return
  if (!name && !(type && (verb || words !== core || type === '原班次'))) return
  if (!verb && /^(?:前面|上一班|最近)$/u.test(marker)) {
    if (!/^(?:行程|查询结果|查路结果|搜索记录|记录|查询|方案)$/u.test(name)) return
  }
  if (type === '步行' || type === '走路') return 'walk'
  if (type === '驾车' || type === '开车' || type === '自驾') return 'car'
  if (type === '公交' || type === '公交车' || type === '公共交通') return 'transit'
  if (type) return 'service'
  return 'latest'
}

// Normalize only command fragments, keeping the address and its word boundaries intact.
export function travelWords(raw: string): string {
  if (
    malformed(raw) ||
    !/(?:回家|到家|去|送我|开车|走着|走路|坐车|导航|前往|步行|直达|带我|从|出发|驾车|坐公交)/u.test(raw)
  )
    return raw
  const s = joinHan(clean(raw))
  if (
    /(?:别去|不要去|不去|不是|没去|不回|明天|昨天|今晚|不想去|途经|经过|先去|再去|别回|别开|不要开|不开|不坐|别坐|不走)/u.test(
      s,
    )
  )
    return raw
  const start = s
    .replace(/^(?:我)?(?:今天|现在)?(?:有点累|太累了|很累|赶时间|有点赶),\s*/u, '')
    .replace(/^(?:今天|现在|那)就?/u, '')
    .replace(/^(?:我)?(?:决定|打算|准备|得|需要|想要|想|要|现在想|现在要)/u, '')
    .replace(/^(?:麻烦你|麻烦|能不能|可以|请你|请)/u, '')
    .replace(/^(?:帮我|给我|带我|送我|替我|帮忙)/u, '')
    .replace(/^(?:导航|规划|查一下路线|查条路线)(?:一下|下)?/u, '')
    .replace(/^我(?=去|从|回|到|开车|坐|走)/u, '')
  if (!/^(?:去|到|从|回|前往|步行|走|开车|坐|驾车|自驾|搭|乘|自己)/u.test(start)) return raw
  return start
    .replace(/(?:就行了|就好了|就可以了|就行|就好|[吧呀啊啦了呗])$/u, '')
    .replace(/^(?:坐|搭|乘)(?:一趟)?直达(?:的车|车|的)?(?=去|到|回|从)(.+)$/u, '$1,只要直达')
    .replace(/^(?:自己)?(开车|驾车|步行|走路)(?:送我|带我|送|帮我|直接)?(?=回|去|到)/u, '$1')
    .replace(/^(?:走着|走过去|走)(?=回|到|去)/u, '步行')
    .replace(/^(从[^,]+?)走(?:着)?(?=回|到|去)/u, '$1步行')
    .replace(
      /[吧呀啊]?,?\s*(?:我想|我要|这次|这回|今天|现在)(?:我想|我要|我)?(?:就)?(?:自己)?(开车|驾车|步行|走路|坐公交)$/u,
      ',$1',
    )
    .replace(/^到家$/u, '回家')
}

// Parse the preference as a suffix. Consume each optional word once per pass,
// instead of backtracking over a repeated alternation of similar words.
const cue = /直达|换乘|换车|换点车|转车|转乘|最快|最早到|早到优先|平时的偏好|我的偏好|我的习惯/u
const allowance =
  /(?:最多|可以|宁愿|能接受|允许|只要|哪怕)?(?:慢|晚到?|多花|多用|绕远)(?:个|上)?\s*([零〇一二两三四五六七八九十\d]{1,3})\s*分钟/u
const durationEnd =
  /^(?:以内|之内|内)?(?:的话|话)?(?:也能接受|也可以接受|能接受|也行|都可以|也可以|可以|都行|没关系|无所谓|就行|也没事|没事)?/u
const modifier =
  /(?:最少|少点|少些|少一次|少|别再|别让我|别|不想再|不想要|不想|不要让我|不要|不用我|不用|不需要|无需|不|尽量|最好|优先|宁可|必须|只能|一定|只看|只要|只坐|只)$/u
const lead =
  /(?:这次|这回|就|帮我|给我|请|能不能|有没有|看看|还有|可以|有|我想|我希望|我想要|我要|希望|想要|想|要|我|能|按|找|选|挑|推荐|坐|个|一条|一趟|那条|让|让我|来个)$/u
const ending =
  /^(?:少一点|少一些|比较少|最少|少|一点|点|才行|优先|方案|公交车|公交|车|线路|路线|那条|那班|的|就行|就好|比较好|那种|到达|选项|(?:帮我|给我)?选(?:一个|一条)?|哪条|可以吗|就别换|就不换|就直达)/u

function stripLead(s: string) {
  let rest = s.trimEnd()
  for (let i = 0; i < 8; i++) {
    const word = rest.match(modifier)?.[0] ?? rest.match(lead)?.[0]
    if (!word) break
    rest = rest.slice(0, -word.length).trimEnd()
  }
  return rest
}

function validEnding(s: string) {
  let rest = s
  for (let i = 0; rest && i < 4; i++) {
    const word = rest.match(ending)?.[0]
    if (!word) return false
    rest = rest.slice(word.length)
  }
  return !rest
}

export function extractPreference(raw: string): Extracted {
  const unchanged = { request: raw }
  if (malformed(raw)) return unchanged
  // Match a complete request about the current options. A street name or a
  // new destination must never open an earlier trip by accident.
  if (!/\p{Script=Han}/u.test(raw)) {
    if (blocksTripAction(raw)) return unchanged
    const cue = clean(raw)
      .toLowerCase()
      .replace(/\s+/gu, ' ')
      .replace(
        /^(?:please )?(?:show (?:me )?|find (?:me )?|i(?:'d|’d| would) like )?(?:(?:is there|are there) )?(?:the |a |any )?/u,
        '',
      )
      .replace(/(?:,? please)$/u, '')
    if (
      /^(?:direct(?: only| (?:routes?|services?|trams?|trains?|buses|bus|options?|trips?)(?: only)?)?|no (?:transfers|changes)|without (?:transfers|changes))$/u.test(
        cue,
      )
    )
      return { request: '', preference: { mode: 'direct' } }
    if (/^(?:fewer|fewest|less) (?:changes|transfers)$/u.test(cue))
      return { request: '', preference: { mode: 'fewer' } }
    if (
      /^(?:earliest arrival|fastest (?:route|trip|service)|quickest (?:route|trip|service))$/u.test(cue)
    )
      return { request: '', preference: { mode: 'early' } }
    return unchanged
  }
  if (!/直达|换|转|最快|最早|早到|偏好|习惯/u.test(raw)) return unchanged
  const text = joinHan(clean(raw)).replace(/[呀啦吧啊呢吗了]+$/u, '')
  if (!cue.test(text) || blocksTripAction(text)) return unchanged
  if (
    /明天|月底|昨天|下周|之后|取消|或者|还是|如果|假如|假设|延误|晚点|经过|途经|(?<!少)[〇零一二两三四五六七八九十\d]点/u.test(
      text,
    )
  )
    return unchanged

  let body = text
  let tolerance: Preference['tolerance'] | undefined
  const duration = text.match(allowance)
  if (duration && duration.index !== undefined) {
    const n = /^\d+$/u.test(duration[1])
      ? Number(duration[1])
      : Nzh.cn.decodeS(duration[1].replaceAll('两', '二'))
    tolerance = tolerances.find((t) => t === n)
    const rest = text.slice(duration.index + duration[0].length)
    if (tolerance === undefined || /左右|分钟/u.test(rest)) return { request: raw, invalid: true }
    body = (text.slice(0, duration.index) + rest.replace(durationEnd, ''))
      .replace(/,\s*,/gu, ',')
      .replace(/^,|,$/gu, '')
      .trim()
  }
  if (/分钟|多等|多坐|多走/u.test(body)) return unchanged
  const hit = body.match(cue)
  if (!hit || hit.index === undefined) return unchanged
  const token = hit[0]
  const before = body.slice(0, hit.index)
  const after = body.slice(hit.index + token.length).trim()
  if (!validEnding(after)) return unchanged
  const left = stripLead(before)
  const request = left.replace(/,+$/u, '').trimEnd()
  if (
    /(?:或|不要|别|不想|并非|并不|不是|不|别给我|而是|并且|但是|但|查不到|去哪里|要多久|几点|哪站|要不要|已经)$/u.test(
      request,
    )
  )
    return unchanged
  if (/习惯|偏好/u.test(token)) return !request ? { request: '' } : unchanged
  if (/最快|最早到|早到优先/u.test(token))
    return tolerance === undefined ? { request, preference: { mode: 'early' } } : unchanged

  const modifiers = before.slice(left.length)
  const soft = /少|尽量|最好|优先/u.test(modifiers + after)
  const strict = /只看|只坐|必须|只能|一定|只要/u.test(modifiers)
  if (token !== '直达' && !soft && !/不|别|无需/u.test(modifiers)) return unchanged
  if (strict && tolerance !== undefined) return { request: raw, invalid: true }
  if (!strict && (soft || tolerance !== undefined))
    return {
      request,
      preference: tolerance === undefined ? { mode: 'fewer' } : { mode: 'fewer', tolerance },
    }
  return { request, preference: { mode: 'direct' } }
}
