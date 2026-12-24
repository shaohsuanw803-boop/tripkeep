import { isQwenProvider, type Provider } from '../src/cloudContract.ts'

// Map only documented codes to our own copy. Never expose upstream messages,
// request IDs, addresses, account data, headers or arbitrary error codes.
const access = '当前账号没有模型访问权限。请核对密钥类型和模型授权。'
const badParams = '平台不接受本次请求参数。请检查应用的模型配置。'
const expired = '密钥已过期或失效。请到签发平台核对。'
const rate = '达到调用速率上限。请降低请求频率，稍后再试。'
const overload = '模型当前繁忙。请稍后再试，无需更换密钥。'
const limit = '用量已达上限。请在平台查看剩余额度和重置时间。'
const billing = '账户余额或资源包受限。请到平台核对账户状态。'
const region = '密钥验证失败。请核对密钥所属平台、签发地域和访问权限。'
const missingModel = '模型或接口不可用。请核对所选地域和模型。'
const service = '平台服务暂时不可用。请稍后再试。'
const glm: Record<string, string> = {
  1000: '平台未通过身份验证。请核对密钥和签发站点。',
  1001: '平台未收到认证信息。请检查应用请求配置。',
  1003: expired,
  1005: '平台要求二次认证。请登录平台完成验证。',
  1113: billing,
  1200: service,
  1210: badParams,
  1211: missingModel,
  1212: badParams,
  1213: badParams,
  1214: badParams,
  1215: badParams,
  1220: access,
  1221: '接口已下线。请检查应用的接口配置。',
  1222: missingModel,
  1230: service,
  1234: '平台报告网络异常。请稍后再试。',
  1261: '平台拒绝了过长的输入。请检查应用请求配置。',
  1301: '平台拦截了测试内容。未发送你的地址。',
  1302: rate,
  1305: overload,
  1308: limit,
  1309: '编程套餐已过期。请使用模型标准 API 的密钥。',
  1310: '已达每周或每月用量上限。请查看额度重置时间。',
  1311: access,
  1313: '平台根据使用政策限制了该账户。请查看平台通知。',
  1314: '企业套餐已失效。请联系管理员。',
  1315: '这把密钥仅供企业编程套餐使用。请改用模型标准 API 密钥。',
  1316: '已达 5 小时上限，超额额度不足。请查看重置时间。',
  1317: '已达 7 天上限，超额额度不足。请查看重置时间。',
  1318: '已达 5 小时及子账号消费上限。请联系管理员。',
  1319: '已达 7 天及子账号消费上限。请联系管理员。',
  1320: '已达 5 小时及企业消费上限。请联系管理员。',
  1321: '已达 7 天及企业消费上限。请联系管理员。',
}
const qwen: Record<string, string> = {
  InvalidApiKey: region,
  invalid_api_key: region,
  AccessDenied: access,
  access_denied: access,
  'BailianGateway.Workspace.NotAuthorised': access,
  Arrearage: billing,
  InsufficientBalance: billing,
  ModelNotFound: missingModel,
  NotFound: missingModel,
  model_not_found: missingModel,
  InvalidParameter: badParams,
  invalid_request_error: badParams,
  'Throttling.RateQuota': rate,
  'Throttling.AllocationQuota': limit,
  'Throttling.Requests': rate,
  'Throttling.Tokens': rate,
  rate_limit_exceeded: rate,
  insufficient_quota: limit,
  ServiceUnavailable: service,
  InternalError: service,
}

export function retrySeconds(headers: Headers) {
  const value = headers.get('retry-after')?.trim()
  if (!value) return
  const seconds = /^\d{1,8}$/u.test(value)
    ? Number(value)
    : value.endsWith(' GMT')
      ? Math.ceil((Date.parse(value) - Date.now()) / 1000)
      : NaN
  return seconds > 0 && seconds <= 31 * 86400 ? seconds : undefined
}

// Bound even chunked error bodies. A malformed or oversized response still
// yields its HTTP status. The caller's abort signal covers the entire read.
async function codeFrom(response: Response, codes: Record<string, string>) {
  if (!response.body) return
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let remaining = 8192
  let text = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      remaining -= value.byteLength
      if (remaining < 0) return
      text += decoder.decode(value, { stream: true })
    }
    const data = JSON.parse(text + decoder.decode())
    for (const candidate of [data?.error?.code, data?.code, data?.error?.type]) {
      if (typeof candidate !== 'string' && typeof candidate !== 'number') continue
      const known = String(candidate)
      if (Object.hasOwn(codes, known)) return known
    }
  } catch {
    // No raw provider text is needed, even when the response isn't JSON.
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export async function providerIssue(provider: Provider, response: Response) {
  const isQwen = isQwenProvider(provider)
  const codes = isQwen ? qwen : glm
  const code = await codeFrom(response, codes)
  const status = response.status
  const fallback: Record<number, string> = {
    400: badParams,
    401: isQwen ? region : '密钥验证失败。请核对密钥和签发站点。',
    402: billing,
    403: access,
    404: missingModel,
    429: '接口返回限流或额度限制，未能确认细分原因。请查看平台用量和速率限制。',
  }
  return {
    source: 'provider' as const,
    status,
    code,
    retryAfter: retrySeconds(response.headers),
    message:
      (code && codes[code]) || fallback[status] || (status >= 500 ? service : '平台未接受本次验证。'),
  }
}
