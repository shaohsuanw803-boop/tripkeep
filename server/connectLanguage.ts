// Translate only our static, nonce-protected setup template and curated errors.
// Never process credentials or vendor-provided text as markup.
const copy: [string, string][] = [
  [
    '，依次点 My Account → Profile → API tokens。连接时读取一次电车班次，不需要你的位置。',
    ' and open My Account → Profile → API tokens. Verification checks the tram feed once without your location.',
  ],
  [
    '选中班次，点铃铛开启车况提醒。想试智谱或千问，请在设置里打开「听不懂时用云端」，仅本次打开有效。',
    'Select a service and tap the bell for updates. In Settings, enable AI for unclear text or bilingual voice for the cat. Each choice lasts until you reload. Voice requires Qianwen AI (Beijing).',
  ],
  [
    '默认停止本机服务后清除密钥。可选择用当前 Windows 账户加密保存维州密钥。请勿把密钥发到聊天中。',
    'Keys are cleared when the local server stops unless you choose to save your Victoria token. Never send keys in chat.',
  ],
  ['在此 Windows 账户上记住维州密钥', 'Remember on this Windows account'],
  [
    '仅本次运行有效。勾选上方选项，再点「重新验证」即可保存。',
    'Session only. Tick Remember, then select Verify again to save.',
  ],
  [
    '仅本次运行有效。检查文件夹权限和剩余空间，然后重试保存。',
    'Session only. Check folder permissions and free space, then retry.',
  ],
  [
    '仅本次运行有效。请使用自己的 Windows 账户，重新验证并保存。',
    'Session only. Windows protection failed. Check your Windows account and retry.',
  ],
  [
    '仅本次运行有效。另一个连接已保存在此账户中。请在原窗口核对。',
    'Session only. Another connection is saved. Check the original window.',
  ],
  [
    '仅本次运行有效。未能确认已保存的密钥，请重新验证并保存。',
    'Session only. Couldn’t verify the saved copy. Tick Remember and try again.',
  ],
  [
    '仅本次运行有效。未能保存密钥，请勾选上方选项并重新验证。',
    'Session only. Saving failed. Tick Remember and try again.',
  ],
  [
    '已加密保存。断开连接将移除已保存的密钥。',
    'Saved with Windows protection. Disconnect to remove the saved token.',
  ],
  ['仅本次运行有效。停止本机服务后请重新连接。', 'Session only. Reconnect after stopping Tripkeep.'],
  [
    '本次已连接，但未能保存密钥。下次启动需重新连接。',
    'Connected for this session. Windows could not save the token.',
  ],
  [
    '无法读取已保存的密钥。请使用原 Windows 账户或仅连接本次。',
    'Cannot load the saved token. Use the original Windows account or connect for this session.',
  ],
  [
    '未能移除已保存的密钥。请检查文件权限后重试。',
    'Could not remove the saved token. Check file permissions and try Disconnect again.',
  ],
  [
    '这是套餐专用密钥。此处仅支持按量付费 API Key，切换地域不能解决。',
    'This is a plan key. Use a pay-as-you-go key. Changing the region will not help.',
  ],
  [
    '请使用所选平台的按量付费 API Key。编程套餐密钥不能用于此处。',
    'Use a pay-as-you-go key from this provider. Coding plan keys are unsupported.',
  ],
  [
    '请粘贴以 sk- 开头的完整千问 API Key，不能只填密钥编号。',
    'Paste the full Qwen key starting with sk-. A key ID cannot be used.',
  ],
  [
    '本机未收到验证结果。请确认 Tripkeep 仍在运行，再刷新本页。',
    'No result received. Check that Tripkeep is running, then refresh.',
  ],
  [
    '这个窗口仍在用旧服务。请打开新版连接页进行诊断。维州车况仍可使用。',
    'This tab is using an older server. Open the latest connection page for diagnostics. Victoria updates still work.',
  ],
  [
    '密钥列表中的星号是遮罩。请粘贴创建时保存的完整密钥，不加引号。',
    'The asterisks hide part of the key. Paste the full key saved at creation without quotes.',
  ],
  [
    '此密钥前缀不适用于当前接口。请选择按量付费 API Key。',
    'Unsupported key prefix. Use a pay-as-you-go key.',
  ],
  [
    '该平台在 60 秒内已验证 8 次。倒计时结束后可再试。',
    'Eight checks in 60 seconds. Wait for the timer to end.',
  ],
  [
    '这是千问工作空间密钥。请在上方选择签发密钥的千问平台。',
    'This looks like a Qwen workspace key. Select its issuing platform.',
  ],
  [
    '。选密钥签发地，使用标准 API，验证可能按量计费。',
    '. Choose the correct region and a standard API key. Verification may incur charges.',
  ],
  ['Tripkeep 核验失败 · 接口返回 HTTP ', 'Tripkeep check failed · HTTP '],
  ['请在本机浏览器开启 JavaScript 后重试。', 'Enable JavaScript in your browser and try again.'],
  [
    '密钥有效，数据时间异常或已过期，暂不作为实时预测。',
    'Valid key. The data is stale or has an invalid timestamp, so live estimates are paused.',
  ],
  [
    '请复制完整密钥，不能用密钥编号或带省略号的内容。',
    'Paste the full key. A key ID or masked value cannot be used.',
  ],
  [
    '。粘贴北京按量付费密钥，保留点号。验证可能计费。',
    '. Paste your Beijing pay-as-you-go key including the dot. Verification may incur charges.',
  ],
  [
    '请复制含英文点号的完整密钥，点号前后都要有内容。',
    'Paste the full API key with text on both sides of the dot.',
  ],
  [
    '接口已响应，但没有正确识别测试中的起点和终点。',
    'The response did not identify the correct start and destination.',
  ],
  ['仅测试「从 P0 去 P1」，不发真实地址。', ' Only a test trip from P0 to P1 is sent.'],
  ['，选择 Standard API Key。', '. Choose Standard API Key.'],
  ['密钥或权限不正确，请核对平台和密钥。', 'Check the key, provider and account permissions.'],
  ['平台未接受验证请求，请检查服务状态。', 'The provider declined the test. Check service status.'],
  ['等待平台响应超时。请检查网络后重试。', 'The provider timed out. Check your network and try again.'],
  [
    '本次较慢，日常问答超时后会回到本机。',
    'This check took longer. You can keep using local commands if the service times out.',
  ],
  [
    '平台已响应，但结果未通过应用校验。',
    'The provider replied, but Tripkeep could not validate the result.',
  ],
  ['Tripkeep 本机 · 未发往', 'Tripkeep · Stopped before reaching '],
  ['智谱 GLM-4.7-Flash', 'Zhipu GLM-4.7-Flash'],
  ['智谱国内站 · BigModel', 'Zhipu · BigModel (China)'],
  ['该接口暂时限制请求。请稍后再试。', 'Requests are limited. Try again shortly.'],
  ['千问 AI 平台 API Key', 'Qianwen AI API key'],
  ['千问 Qwen3.7-Flash', 'Qwen 3.7 Flash'],
  ['请重新启动本机预览，再刷新此页。', 'Restart the local preview, then refresh.'],
  ['已识别起点和终点 · 本次用时 ', 'Both locations recognised · '],
  ['连接服务 · Tripkeep', 'Connect services · Tripkeep'],
  ['千问 · 阿里云百炼（新加坡）', 'Qwen · Model Studio (Singapore)'],
  ['暂时无法连接服务，请检查网络。', 'Couldn’t connect. Check your network.'],
  ['，选择「模型标准 API」。', '. Select Standard API.'],
  ['千问 · 阿里云百炼（北京）', 'Qwen · Model Studio (Beijing)'],
  ['连接状态已变化，请刷新本页。', 'Connection changed. Refresh this page.'],
  ['格式不对。请只粘贴密钥本身。', 'Paste only the key.'],
  ['网络连接 · 未取得有效响应', 'Network · No valid response'],
  ['未能确定来源 · HTTP ', 'Unknown source · HTTP '],
  ['维州交通 API Key', 'Transport Victoria API token'],
  ['千问 AI 平台（北京）', 'Qianwen AI (Beijing)'],
  ['智谱国际站 · Z.ai', 'Zhipu · Z.ai (International)'],
  ['已有配置，请刷新后核对。', 'Already configured. Refresh to check.'],
  ['管理千问 API Key', 'Manage Qianwen keys'],
  ['正在核对官方返回的数据…', 'Checking the provider response…'],
  ['已从本机服务移除此密钥。', 'Key removed from the local service.'],
  ['登录维州交通官网 ↗', 'Sign in to Transport Victoria ↗'],
  ['维州 API Key', 'Victoria API token'],
  ['智谱 API Key', 'Zhipu API key'],
  ['申请 Z.ai 密钥', 'Get a Z.ai key'],
  ['阿里云百炼（新加坡）', 'Model Studio (Singapore)'],
  ['百炼 API Key', 'Model Studio API key'],
  ['验证未完成，请重试。', 'Verification incomplete. Try again.'],
  ['接口 · HTTP ', ' API · HTTP '],
  ['选择密钥的签发平台', 'API key provider'],
  ['打开设置与隐私 →', 'Open Settings & privacy →'],
  ['正在验证，请稍候。', 'Verifying. Please wait.'],
  ['阿里云百炼（北京）', 'Model Studio (Beijing)'],
  [' 查看速率限制 ↗', ' View rate limits ↗'],
  [' 查看平台说明 ↗', ' Provider help ↗'],
  [' 条电车班次更新。', ' tram updates. '],
  ['当前没有班次预报。', 'No predictions right now.'],
  ['维州申请图解 ↗', 'Victoria setup guide ↗'],
  ['千问 AI 平台', 'Qianwen AI'],
  [' 平台建议等待 ', ' Retry after '],
  ['打开地图 ↗', 'Open map ↗'],
  ['连接实时服务', 'Connect services'],
  ['维州实时车况', 'Victoria live departures'],
  ['申请智谱密钥', 'Get a Zhipu key'],
  ['试查电车 →', 'Try a tram search →'],
  ['百炼密钥说明', 'Model Studio key guide'],
  ['墨尔本时间 ', 'Melbourne time '],
  [' · 收到 ', ' · '],
  ['智谱国际站', 'Z.ai'],
  [' 秒后重试', ' s until retry'],
  ['本机已配置', 'Configured'],
  ['正在验证…', 'Verifying…'],
  ['正在断开…', 'Disconnecting…'],
  ['验证连接', 'Verify'],
  ['维州交通', 'Transport Victoria'],
  ['重新验证', 'Verify again'],
  [' 毫秒。', ' ms. '],
  ['检查中', 'Checking'],
  [' 分钟', ' minutes'],
  ['已连接', 'Connected'],
  ['未连接', 'Disconnected'],
  ['断开', 'Disconnect'],
  ['智谱', 'Zhipu'],
  [' 秒', ' seconds'],
]
const errors: Record<string, string> = {
  '当前账号没有模型访问权限。请核对密钥类型和模型授权。':
    'Account lacks access to this model. Check the key type and model permissions.',
  '平台不接受本次请求参数。请检查应用的模型配置。':
    'The provider rejected the request parameters. Check the model configuration.',
  '密钥已过期或失效。请到签发平台核对。': 'This key expired or was revoked. Check the provider account.',
  '达到调用速率上限。请降低请求频率，稍后再试。': 'Rate limit reached. Wait and slow down requests.',
  '模型当前繁忙。请稍后再试，无需更换密钥。': 'The model is busy. Try again later with the same key.',
  '用量已达上限。请在平台查看剩余额度和重置时间。':
    'Usage limit reached. Check your remaining quota and reset time.',
  '账户余额或资源包受限。请到平台核对账户状态。':
    'Check your balance or resource package with the provider.',
  '密钥验证失败。请核对密钥所属平台、签发地域和访问权限。':
    'Check the key issuer, region and access permissions.',
  '模型或接口不可用。请核对所选地域和模型。':
    'Model or endpoint unavailable. Check the region and model.',
  '平台服务暂时不可用。请稍后再试。': 'Provider unavailable. Try again later.',
  '平台未通过身份验证。请核对密钥和签发站点。': 'Authentication failed. Check the key and provider.',
  '平台未收到认证信息。请检查应用请求配置。': 'Authentication missing. Check the application request.',
  '平台要求二次认证。请登录平台完成验证。': 'Additional verification required. Sign in to the provider.',
  '接口已下线。请检查应用的接口配置。': 'Endpoint retired. Check the application configuration.',
  '平台报告网络异常。请稍后再试。': 'The provider reported a network problem. Try again later.',
  '平台拒绝了过长的输入。请检查应用请求配置。':
    'The request was too long. Check the application configuration.',
  '平台拦截了测试内容。未发送你的地址。': 'The provider blocked the test. Your address was not sent.',
  '编程套餐已过期。请使用模型标准 API 的密钥。': 'Coding plan expired. Use a standard model API key.',
  '已达每周或每月用量上限。请查看额度重置时间。': 'Weekly or monthly limit reached. Check reset time.',
  '平台根据使用政策限制了该账户。请查看平台通知。':
    'Account restricted by the provider. Check your notifications.',
  '企业套餐已失效。请联系管理员。': 'Enterprise plan expired. Contact your administrator.',
  '这把密钥仅供企业编程套餐使用。请改用模型标准 API 密钥。':
    'Use a standard model API key. This one is for enterprise coding.',
  '已达 5 小时上限，超额额度不足。请查看重置时间。': 'Five-hour allowance reached. Check reset time.',
  '已达 7 天上限，超额额度不足。请查看重置时间。': 'Seven-day allowance reached. Check reset time.',
  '已达 5 小时及子账号消费上限。请联系管理员。':
    'Five-hour and subaccount limits reached. Contact your administrator.',
  '已达 7 天及子账号消费上限。请联系管理员。':
    'Seven-day and subaccount limits reached. Contact your administrator.',
  '已达 5 小时及企业消费上限。请联系管理员。':
    'Five-hour and enterprise limits reached. Contact your administrator.',
  '已达 7 天及企业消费上限。请联系管理员。':
    'Seven-day and enterprise limits reached. Contact your administrator.',
  '密钥验证失败。请核对密钥和签发站点。': 'Key rejected. Check the key and issuing platform.',
  '接口返回限流或额度限制，未能确认细分原因。请查看平台用量和速率限制。':
    'The provider reported a usage or rate limit. Check both limits in your account.',
  '平台未接受本次验证。': 'The provider declined verification.',
}

export function connectionPage(html: string, chinese: boolean) {
  if (chinese) return html
  let page = html
    .replace('lang="zh-CN"', 'lang="en-AU"')
    .replace("'X-Tripkeep-Setup': '1'", "'X-Tripkeep-Setup': '1', 'X-Tripkeep-Language': 'en'")
  // Translate longer phrases before standalone provider names.
  for (const [original, english] of copy) page = page.replaceAll(original, english)
  return page.replaceAll("'。'", "'.'")
}
export function connectionMessage(message: unknown) {
  return typeof message === 'string' && Object.hasOwn(errors, message) ? errors[message] : undefined
}
