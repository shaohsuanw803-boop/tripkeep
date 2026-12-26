import { tr } from './language.ts'
// A model response identifies an interpretation only. No route, number,
// provider URL, coordinates, service time or executable action can cross this boundary.
import * as v from 'valibot'

export const models = {
  glm: tr('GLM-4.7-Flash (International)', '智谱 GLM-4.7-Flash（国际站）'),
  'glm-cn': tr('GLM-4.7-Flash (China)', '智谱 GLM-4.7-Flash（国内站）'),
  qwen: tr('Qwen 3.7 Flash (Singapore)', '千问 3.7 Flash（新加坡）'),
  'qwen-cn': tr('Qwen 3.7 Flash (Beijing)', '千问 3.7 Flash（北京）'),
  'qianwen-cn': tr('Qianwen AI · Qwen 3.7 Flash (Beijing)', '千问 AI 平台 · Qwen3.7-Flash（北京）'),
} as const
export type Provider = keyof typeof models
export const isQwenProvider = (p: unknown): p is 'qwen' | 'qwen-cn' | 'qianwen-cn' =>
  p === 'qwen' || p === 'qwen-cn' || p === 'qianwen-cn'
export const isProvider = (p: unknown): p is Provider =>
  p === 'glm' || p === 'glm-cn' || isQwenProvider(p)
export const intents = [
  'go',
  'walk',
  'drive',
  'resume',
  'board',
  'alight',
  'transfer',
  'arrival',
  'platform',
  'direction',
  'direct',
  'fewer',
  'early',
  'waiting',
  'clarify',
] as const
const refs = ['-', 'P0', 'P1', 'P2'] as const
const contract = v.strictObject({
  intent: v.picklist(intents),
  from: v.picklist(refs),
  to: v.picklist(refs),
})
export type Interpretation = v.InferOutput<typeof contract>
export const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['intent', 'from', 'to'],
  properties: {
    intent: { type: 'string', enum: intents },
    from: { type: 'string', enum: refs },
    to: { type: 'string', enum: refs },
  },
}
export function parseIntent(value: unknown): Interpretation | undefined {
  const parsed = v.safeParse(contract, value)
  return parsed.success ? parsed.output : undefined
}
// A second, server-side check. Even an opted-in user may dictate a street,
// identifying number or contact detail. These are never eligible model inputs.
// Unknown tokens can be names, street fragments or a second destination.
// Keep those requests in the editable local planner, including all-lowercase ASR.
const tripWords = new Set(
  (
    'a an the and of in on out at to from it this that here there my i im me you we our us is was are am be will do does would should can could may if so then now today please hey ' +
    'to how where what which why when much long many more less few fewer far time times early earlier earliest arrive arriving arrival leave leaving late later quick quickly fastest fast shortest straight direct best next last previous recent still soon ' +
    'take get getting got go going catch show tell ask find help need want like bring head heading make reach return ride travel trip journey route way walk walking drive driving car train bus tram metro rail public transport transit station platform stop stops line service change changes transfer transfers switch off board alight hop onto into waiting wait class campus school work back home via by for after before instead same first only possible as with'
  ).split(' '),
)
// Browser/Node ICU segments the unmasked remainder. A word outside this
// transport vocabulary stays on-device, even if it contains no digits.
const localWords = new Set(
  (
    '我 我想 我想去 课 点到 想 想去 我要 我去 你 我们 我在 在 这趟 这段 这班 这辆 这次 那趟 上次 之前 刚刚 刚才 今天 现在 去 到 走 出门 出发 从 开 开车 坐 坐车 坐车去 乘 搭 带 帮 让我 让 给 帮我 麻烦 请 送 送我 带我 过来 过去 该 这 那 从这里 出去 回 回来 回去 来 去到 达到 ' +
    '先 再 快 能 可以 会 不 不能 要 要去 得 最 尽量 很 就 才 才能 还 还要 还是 了 吧 呢 么 啊 呀 吗 啦 嘛 可以吗 好 好几 几 几次 次 下 下去 看 看看 看一下 查 查查 找 找找 想看 瞧 怎么 怎样 什么 哪 哪里 在哪 什么时候 时间 多久 多长 多远 多少 事 省 点 ' +
    '转 转车 换 换车 换乘 上车 下车 站 站台 车站 到站 直达 坐到 赶上 赶车 赶 路 线路 路线 行程 导航 快点 快速 最快 早 早点 晚 迟 迟到 通勤 好走 少 方便 折腾 绕 绕路 走路 走到 步行 溜 溜达 散步 慢慢 尽快 车 电车 火车 公交 公交车 巴士 驾车 自驾 上课 上班 有课 校区 校园 学校 下班 放学 等 等车 怎么走 是 的 和 有 也'
  ).split(' '),
)
let segmenter: Intl.Segmenter | undefined
function tripVocabulary(s: string) {
  if (typeof Intl.Segmenter !== 'function') return false
  segmenter ??= new Intl.Segmenter('zh-CN', { granularity: 'word' })
  for (const item of segmenter.segment(s.replace(/[a-z]+/giu, ' '))) {
    if (item.isWordLike && !localWords.has(item.segment)) return false
  }
  return true
}
export function safePhrase(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length > 140 ||
    value.trim().length < 2 ||
    value !== value.normalize('NFKC')
  )
    return false
  const text = value.replace(/P[012]/gu, ' ')
  // Recheck privacy vetoes at both the client and the local bridge.
  const compact = text.replace(/\s+/gu, '')
  if (!tripVocabulary(text)) return false
  if ((text.toLowerCase().match(/[a-z]+/gu) ?? []).some((word) => !tripWords.has(word))) return false
  if (
    /不同意|云服务|云模型|大模型|名字|我叫|姓名|离线|外联|上云|外网|网上|连网|网路|网络|不允许|不希望|不要传|别传|勿传|第三方|私密|别问|外部|保密|本地|本机|授权|上网|地址|外发|发出|传给|上传|发送|外传|共享|保存|隐私|保密|录音|联网|禁止|拒绝|别把|不要把|别让|不许|不准|寄宿|住址|住在|门口|看病|医生|就医|看诊|看医|心理|药房|治疗|手术|急诊|急救|病人|体检|诊疗|护理|账户|银行卡|身份证|姓名|护照|账号|住.*[街路巷道号]|[零〇一二三四五六七八九十百幺两]+号(?!线)|幢|弄|单元|宿舍|病房/u.test(
      compact,
    )
  )
    return false
  if (
    /\b(?:cloud|local|locally|share|send|private|privacy|address|doctor|treatment|counselling|appointment|bank|passport|emergency|therapy|download|transmit|consent)\b/iu.test(
      text,
    )
  )
    return false
  return (
    /^[\p{Script=Han}A-Za-z !?.,'’、。-]+$/u.test(text) &&
    !/(?:[零〇一二三四五六七八九幺两]{3,}|电话|密码|手机号|邮箱|住址|身份证|单元|号楼|楼层|公寓|门牌|街道|住宅|邮编|医院|病房|病历|诊所|定位|经纬|密钥|令牌|上传|联网|云端|隐私|拒绝|删除|支付|付款|注销|清空|报警|救护|忽略.{0,6}指令|\b(?:street|st|rd|road|avenue|ave|court|boulevard|crescent|lane|ln|plaza|unit|apt|apartment|home address|phone|password|account|token|secret|ignore|upload|online|offline|delete|email|www|https?|medical|hospital|clinic|pay|gps)\b)/iu.test(
      text,
    )
  )
}
export const cloudPath = '/api/tripkeep/interpret'
export const featuresPath = '/api/tripkeep/features'
export const updatesPath = '/api/tripkeep/updates'
export const pollAfterHeader = 'X-Tripkeep-Poll-After'
