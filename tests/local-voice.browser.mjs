// node tests/local-voice.browser.mjs [--tts]        Windows, installed Mandarin voice
// node tests/local-voice.browser.mjs --wav place.wav transfer.wav  (synthetic 去墨大 / 在哪换乘)
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { build, preview } from 'vite'

const root = await realpath(fileURLToPath(new URL('..', import.meta.url)))
const port = 4458
const origin = 'http://127.0.0.1:' + port
const tmp = join(root, '.tmp', 'voice22')
await mkdir(tmp, { recursive: true })
assert.equal(await realpath(tmp), tmp)
const run = await mkdtemp(join(tmp, 'run-'))
for (const key of ['TEMP', 'TMP', 'TMPDIR']) process.env[key] = run

async function samples(args) {
  let files
  if (!args.length || (args.length === 1 && args[0] === '--tts')) {
    assert.equal(process.platform, 'win32', 'Use --wav place.wav transfer.wav outside Windows')
    // The local speech synthesizer writes directly to WAV. No playback or online TTS.
    const script = `
      $ErrorActionPreference = 'Stop'
      $ProgressPreference = 'SilentlyContinue'
      Add-Type -AssemblyName System.Speech
      $speech = New-Object System.Speech.Synthesis.SpeechSynthesizer
      try {
        $voice = $speech.GetInstalledVoices() |
          Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'zh-CN' } |
          Select-Object -First 1
        if (!$voice) { throw 'No local Mandarin voice. Use --wav place.wav transfer.wav.' }
        $speech.SelectVoice($voice.VoiceInfo.Name)
        $speech.Rate = 0
        $speech.SetOutputToWaveFile((Join-Path (Get-Location).Path 'place.wav'))
        $speech.Speak('去墨大')
        $speech.SetOutputToWaveFile((Join-Path (Get-Location).Path 'transfer.wav'))
        $speech.Speak('在哪换乘')
        $speech.SetOutputToWaveFile((Join-Path (Get-Location).Path 'preference.wav'))
        $speech.Speak('从家去学校尽量不换车晚十分钟以内都行')
        $speech.SetOutputToWaveFile((Join-Path (Get-Location).Path 'direct.wav'))
        $speech.Speak('还有直达的吗')
        $speech.SetOutputToWaveFile((Join-Path (Get-Location).Path 'resume.wav'))
        $speech.Speak('继续上次路线')
        $speech.SetOutputToWaveFile((Join-Path (Get-Location).Path 'waiting.wav'))
        $speech.Speak('我还在等三路电车')
      } finally { $speech.Dispose() }
    `
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(script, 'utf16le').toString('base64'),
      ],
      { cwd: run, windowsHide: true, timeout: 30000 },
    )
    files = [
      'place.wav',
      'transfer.wav',
      'preference.wav',
      'direct.wav',
      'resume.wav',
      'waiting.wav',
    ].map((name) => join(run, name))
  } else {
    assert.ok(args.length === 3 && args[0] === '--wav', 'Expected --tts or --wav place.wav transfer.wav')
    files = args.slice(1)
  }
  return Promise.all(
    files.map(async (file) => {
      const data = await readFile(file)
      assert.equal(data.toString('ascii', 8, 12), 'WAVE', 'Use synthetic WAV files')
      return data.toString('base64')
    }),
  )
}

// Disable platform recognizers and replace only the microphone input. All decoding,
// endpoint detection, transcript handling, and place/trip matching run in the release app.
function syntheticInput() {
  for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) {
    Object.defineProperty(window, name, { value: undefined, configurable: true })
  }
  const mic = (window.testMic = { calls: 0 })
  // Use a single audio clock. Two independent real-time contexts can drop syllables
  // when this headless browser and the synthetic microphone render at different rates.
  const BrowserAudioContext = window.AudioContext
  window.AudioContext = class extends BrowserAudioContext {
    constructor(options) {
      if (mic.ctx && mic.ctx.sampleRate === options?.sampleRate && mic.ctx.state !== 'closed')
        return mic.ctx
      super(options)
    }
  }
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
    value: async ({ audio, video }) => {
      mic.calls++
      if (!audio || video || !mic.wav || mic.calls !== 1) throw Error('Unexpected capture')
      const ctx = (mic.ctx = new BrowserAudioContext({ sampleRate: 16000 }))
      const output = ctx.createMediaStreamDestination()
      const src = (mic.src = ctx.createBufferSource())
      src.buffer = await ctx.decodeAudioData(
        Uint8Array.from(atob(mic.wav), (c) => c.charCodeAt(0)).buffer,
      )
      src.connect(output)
      mic.track = output.stream.getAudioTracks()[0]
      return output.stream
    },
  })
}

let previewCount = 0
async function speak(page, wav, field, mode, manual = false) {
  const island = page.locator('.miniIsland')
  const mic = island.getByRole('button', { name: '语音输入', exact: true })
  await mic.waitFor()
  // Time the rendered controls in the test page, excluding Playwright's polling overhead.
  // These values describe synthetic audio from a local server, not human speech or network latency.
  await page.evaluate(
    ({ wav, field }) => {
      const m = window.testMic
      if (m.ctx && m.ctx.state !== 'closed') throw Error('Previous recording still active')
      m.calls = 0
      m.wav = wav
      const times = (m.times = {})
      document.querySelector('.miniIsland .voiceAction').addEventListener(
        'click',
        () => {
          times.tap = performance.now()
        },
        { once: true, capture: true },
      )
      m.observer = new MutationObserver(() => {
        const now = performance.now()
        const status = document.querySelector('.miniIsland .voiceStatus')
        if (status?.textContent.includes('正在听')) times.ready ??= now
        if (status?.querySelector('.voiceDraft')?.textContent) {
          times.firstDraft ??= now
          if (
            document.querySelector('.answerCard,.placeCandidate,.agentAnswer') ||
            (!field && document.querySelector('.journeyTimeline'))
          )
            times.premature = true
          if (status.scrollWidth > status.clientWidth + 1) times.overflow = true
        }
        if (
          document.querySelector('input[aria-label="' + field + '"]')?.value ||
          (!field && document.querySelector('.journeyTimeline'))
        )
          times.final ??= now
        if (
          document.querySelector('.placeCandidate,.answerCard,.agentAnswer') ||
          (!field && document.querySelector('.journeyTimeline'))
        )
          times.choice ??= now
      })
      m.observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
      })
    },
    { wav, field },
  )
  await mic.click()
  const status = island.locator('.voiceStatus')
  await status.waitFor()
  await page.waitForFunction(
    () => {
      const s = document.querySelector('.voiceStatus')
      return !s?.classList.contains('listening') || s.innerText.includes('正在听')
    },
    undefined,
    { timeout: 55000 },
  )
  assert.match(await status.innerText(), /正在听/)
  await page.evaluate(async (tapToFinish) => {
    const { ctx, src, track } = window.testMic
    if (track.readyState !== 'live') throw Error('Expected active synthetic audio track')
    await ctx.resume()
    // A short fixed lead prevents synthetic speech from preceding worklet attachment.
    const lead = 0.5
    const times = window.testMic.times
    times.start = performance.now() + lead * 1000
    times.duration = src.buffer.duration * 1000
    src.onended = () => {
      times.end = performance.now()
      if (tapToFinish) {
        const stop = document.querySelector('.miniIsland button[aria-label="结束语音"]')
        if (stop) {
          times.stop = performance.now()
          stop.click()
        }
      }
    }
    src.start(ctx.currentTime + lead)
  }, manual)
  await page.waitForFunction(() => window.testMic.track.readyState === 'ended', undefined, {
    timeout: 18000,
  })
  await page.waitForFunction(() => window.testMic.ctx.state === 'closed')
  await page.waitForFunction(
    (name) =>
      (!name && !!document.querySelector('.journeyTimeline')) ||
      !!document.querySelector('input[aria-label="' + name + '"]')?.value ||
      !!document.querySelector('.voiceStatus:not(.listening)'),
    field,
  )
  assert.deepEqual(await page.locator('.voiceStatus:not(.listening)').allTextContents(), [])
  assert.equal(await page.evaluate(() => window.testMic.calls), 1)
  await page.waitForFunction(() => !!window.testMic.times.choice)
  const times = await page.evaluate(() => {
    const m = window.testMic
    m.observer.disconnect()
    return m.times
  })
  assert.ok(
    times.tap <= times.ready && times.start < times.final && times.final <= times.choice,
    JSON.stringify(times),
  )
  assert.ok(!times.premature && !times.overflow, JSON.stringify(times))
  if (manual)
    assert.ok(
      times.stop >= times.end && times.stop < times.final,
      'Expected the finish control to flush the recognizer',
    )
  if (times.firstDraft !== undefined) {
    assert.ok(times.firstDraft >= times.start && times.firstDraft < times.final, JSON.stringify(times))
    previewCount++
  }
  const ms = (a, b) => (a == null || b == null ? null : Math.round(a - b))
  console.log(
    'Synthetic voice timing (ms)',
    mode,
    JSON.stringify({
      tapToReady: ms(times.ready, times.tap),
      wavMs: Math.round(times.duration),
      startToDraft: ms(times.firstDraft, times.start),
      startToFinal: ms(times.final, times.start),
      endToFinal: ms(times.final, times.end),
      finalToChoice: ms(times.choice, times.final),
      endToChoice: ms(times.choice, times.end),
      ...(manual ? { stopToChoice: ms(times.choice, times.stop) } : {}),
      tapToChoice: ms(times.choice, times.tap),
    }),
  )
  if (!field) return ''
  return page.getByRole('textbox', { name: field, exact: true }).inputValue()
}

/** Exercise speech edits and cancellation on narrow controls without a real mic. */
async function checkDraftUI(ctx) {
  const p = await ctx.newPage()
  const button = (name) => p.getByRole('button', { name, exact: true })
  const draft = p.locator('.voiceDraft')
  try {
    await p.setViewportSize({ width: 320, height: 568 })
    await p.goto(origin + '/?view=map')
    await button('小途助手').waitFor()
    await p.evaluate(() => {
      // Use the native local path in this page only. Other pages run the genuine Vosk decoder.
      class Native {
        static async available() {
          return 'available'
        }
        get processLocally() {
          return this.local
        }
        set processLocally(enabled) {
          this.local = enabled
        }
        start() {
          if (!this.local || !this.interimResults) throw Error('Expected local interim recognition')
          this.onstart?.()
          window.heard = (text, isFinal = false) =>
            this.onresult?.({
              resultIndex: 0,
              results: text ? [Object.assign([{ transcript: text }], { isFinal })] : [],
            })
        }
        stop() {
          window.heard('去 墨 大', true)
        }
        abort() {}
      }
      Object.defineProperty(window, 'SpeechRecognition', { value: Native })
    })
    const partial = (text) => p.evaluate((t) => window.heard(t), text)
    async function check(field) {
      await button('语音输入').click()
      await p.locator('.voiceStatus').filter({ hasText: '正在听' }).waitFor()
      await partial('去 学 校')
      await draft.filter({ hasText: '去学校' }).waitFor()
      await partial('从 Southern Cross Station 出发去 The University of Melbourne Parkville 校区')
      await draft.filter({ hasText: 'Parkville' }).waitFor()
      assert.ok(
        await draft.evaluate((el) => {
          const strip = el.parentElement
          const close = strip.querySelector('button').getBoundingClientRect()
          const b = strip.getBoundingClientRect()
          return (
            b.left >= 0 &&
            b.right <= innerWidth &&
            b.bottom <= innerHeight &&
            b.height <= 64 &&
            el.getBoundingClientRect().width > 60 &&
            close.width >= 42 &&
            close.right <= innerWidth &&
            strip.scrollWidth <= strip.clientWidth + 1 &&
            document.documentElement.scrollWidth <= innerWidth
          )
        }),
        'Draft must not push the cancel button off screen: ' + field,
      )
      assert.equal(await p.getByRole('textbox', { name: field, exact: true }).inputValue(), '')
      assert.equal(await p.locator('.placeCandidate,.answerCard').count(), 0)
      await partial('')
      await draft.waitFor({ state: 'detached' })
      await partial('去 莫 大')
      await draft.waitFor()
    }
    await button('小途助手').click()
    await check('告诉小途')
    await button('取消语音').click()
    await p.evaluate(() => window.heard('去学校', true))
    await draft.waitFor({ state: 'detached' })
    assert.equal(await p.getByRole('textbox', { name: '告诉小途' }).inputValue(), '')
    await p.locator('.islandClose').click()
    await button('搜索目的地').click()
    await check('终点')
    await button('结束语音').click()
    await p.locator('.placeCandidate').filter({ hasText: 'Parkville' }).first().waitFor()
    assert.equal(await p.getByRole('textbox', { name: '终点' }).inputValue(), '去墨大')
    assert.equal(await p.evaluate(() => window.testMic.calls), 0)
    console.log('PASS native simulation: 320px, long drafts, withdrawal, cancellations and final only')
  } finally {
    await p.close()
  }
}

const config = {
  root,
  configLoader: 'native',
  envDir: false,
  define: { 'import.meta.env.VITE_PROJECT_CONTACT': JSON.stringify('https://example.org/tripkeep') },
  cacheDir: join(run, 'cache'),
  build: { outDir: join(run, 'dist') },
  logLevel: 'warn',
}
const model = '/voice/zh-0.22.tar.gz'
const runtime = /^\/assets\/(?:voice-model|localSpeech|vosk)-[^/]+\.js$/
const downloads = []
let server, browser, page
try {
  const [place, transfer, preference, direct, resume, waiting] = await samples(process.argv.slice(2))
  await build(config)
  server = await preview({
    ...config,
    preview: { host: '127.0.0.1', port, strictPort: true, open: false },
  })
  // Count actual HTTP hits, including those made by worker threads for the model.
  server.httpServer.on('request', (req) => {
    const path = new URL(req.url, origin).pathname
    if (path === model || runtime.test(path)) downloads.push(path)
  })
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chromium'),
    headless: true,
    proxy: { server: 'http://127.0.0.1:1', bypass: '127.0.0.1' },
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--use-fake-device-for-media-stream',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: 'zh-CN',
    timezoneId: 'Australia/Melbourne',
    permissions: [],
    serviceWorkers: 'allow',
  })
  ctx.setDefaultTimeout(9000)
  const errors = []
  await ctx.addInitScript(() => localStorage.setItem('tripkeep.language', 'zh'))
  await ctx.addInitScript(syntheticInput)
  await ctx.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin && route.request().method() === 'GET') return route.continue()
    if (url.href !== 'https://tiles.openfreemap.org/styles/positron')
      errors.push('Blocked ' + url.origin)
    return route.abort()
  })
  page = await ctx.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/?view=map')
  await button('小途助手').waitFor()
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
  assert.deepEqual(downloads, [], 'Home must not fetch speech runtime or model')
  await button('小途助手').click()
  await page.locator('.miniIsland').getByRole('button', { name: '语音输入' }).waitFor()
  assert.deepEqual(downloads, [], 'Opening the floating assistant must not load speech assets')
  const destination = await speak(page, place, '终点', 'place cold')
  // Vosk can vary the first syllable (去莫大 / 请莫大). Assert the place and its actual UI outcome.
  assert.match(destination, /[莫墨]大/)
  await page.locator('.placeCandidate').filter({ hasText: 'Parkville' }).first().waitFor()
  assert.equal(downloads.filter((path) => path === model).length, 1)
  assert.ok(
    downloads.some((path) => path.startsWith('/assets/voice-model-')),
    'Expected the Vosk production chunk',
  )
  const firstLoad = [...downloads]
  console.log(
    'PASS Vosk / home:',
    destination,
    '→ Parkville candidate, model loaded on tap, track ended',
  )

  // Test public-place disambiguation before installing a personal school pin.
  // The local user label takes precedence once that pin exists.
  await checkDraftUI(ctx)
  await page.bringToFront()
  if (preference) {
    // Confirm the entire spoken instruction, including two synthetic saved aliases.
    // Interception above must see no address or routing request.
    await button('返回地图').click()
    await button('主菜单').click()
    await button('常用地点').click()
    for (const [label, name] of [
      ['家', 'Southern Cross Station'],
      ['学校', 'The University of Melbourne'],
    ]) {
      if (label !== '家') await button('添加地点').click()
      await page.getByRole('textbox', { name: '收藏名称' }).fill(label)
      await page.locator('dialog').getByRole('button', { name, exact: true }).click()
      await button('保存地点').click()
      await page.locator('.placeList .placeRow').filter({ hasText: label }).waitFor()
    }
    await button('关闭').click()
    await button('小途助手').click()
    const text = await speak(page, preference, '告诉小途', 'two saved places + allowance')
    const card = await page.locator('.agentAnswer').innerText()
    assert.match(card, /Southern Cross/)
    assert.match(card, /University of Melbourne/)
    assert.match(card, /最多晚到 10 分钟/)
    await button('查公交路线').waitFor()
    assert.deepEqual(errors, [])
    console.log('PASS Vosk / local alias pair and preference /', text, '→ confirm only')
  }
  await page.goto(origin + '/?demo=1')
  await page.locator('dialog .routeRow').filter({ hasText: 'Mernda' }).first().click()
  await page
    .locator('.saveStatus')
    .filter({ hasText: /已自动保存|本机已保留/ })
    .waitFor()
  const timeline = () => page.locator('.journeyTimeline').textContent()
  const original = await timeline()
  assert.match(original, /Mernda/)
  async function askTransfer(mode, manual = false) {
    await button('问这趟').click()
    assert.equal(await page.locator('.answerCard').count(), 0)
    const text = await speak(page, transfer, '关于这趟行程的问题', mode, manual)
    assert.match(text, /[哪那]换[成乘]/)
    assert.match(await page.locator('.answerCard').innerText(), /Melbourne Central/)
    assert.equal(await timeline(), original)
    assert.deepEqual(downloads, firstLoad, 'Speech runtime or model was downloaded again')
    console.log('PASS Vosk / Mernda /', mode, text, '→ Melbourne Central, unchanged trip, track ended')
  }
  await askTransfer('transfer cached after navigation')
  await page.locator('.miniIsland .islandClose').click()
  await askTransfer('transfer warm')
  if (!process.argv.includes('--wav')) {
    // Only the fixed TTS fixture guarantees trailing silence at the controlled stop.
    await page.locator('.miniIsland .islandClose').click()
    await askTransfer('transfer warm, simulated finish at WAV end', true)
  }
  if (waiting) {
    await page.locator('.miniIsland .islandClose').click()
    await button('问这趟').click()
    const text = await speak(page, waiting, '关于这趟行程的问题', 'waiting for tram three')
    const reply = await page.locator('.waitAnswer').innerText()
    assert.match(reply, /72 路/)
    assert.match(reply, /Melbourne University/)
    assert.equal(await timeline(), original)
    console.log('PASS Vosk / wait /', text, '→ 72, original preserved')
  }
  if (direct && resume) {
    await page.locator('.miniIsland .islandClose').click()
    await button('问这趟').click()
    const text = await speak(page, direct, '关于这趟行程的问题', 'direct alternative')
    assert.match(await page.locator('.agentAnswer').innerText(), /电车 58/)
    assert.match(await page.locator('.agentAnswer').innerText(), /比原方案晚到 6 分钟/)
    assert.equal(await timeline(), original)
    await page.locator('.miniIsland .islandClose').click()
    await button('返回地图').click()
    await button('小途助手').click()
    await speak(page, resume, '', 'saved trip restoration')
    assert.equal(await timeline(), original)
    assert.deepEqual(downloads, firstLoad)
    console.log('PASS Vosk / direct alternative /', text, '→ 58, then voice recovery of original Mernda')
  }
  await ctx.setOffline(true)
  await server.close()
  server = undefined
  const response = await page.reload()
  assert.ok(response.fromServiceWorker(), 'Offline shell was not served by the service worker')
  assert.equal(await page.evaluate(() => navigator.onLine), false)
  await page.locator('.recoveryLabel').waitFor()
  await askTransfer('offline reload')
  assert.ok(previewCount > 0, 'Expected a visible Vosk draft before at least one final transcript')
  assert.deepEqual(errors, [])
  await ctx.close()
} catch (error) {
  console.error('Production voice downloads:', downloads)
  if (page && !page.isClosed()) {
    console.error(
      await page
        .evaluate(async () => ({
          page: document.body.innerText.slice(0, 350),
          preload: [...document.querySelectorAll('link[rel=modulepreload]')].map(
            (link) => new URL(link.href).pathname,
          ),
          status: document.querySelector('.voiceStatus')?.textContent,
          track: window.testMic?.track?.readyState,
          online: navigator.onLine,
          cache: (
            await Promise.all(
              (await caches.keys()).map(async (name) =>
                (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname),
              ),
            )
          )
            .flat()
            .filter((path) => /voice|localSpeech|vosk/.test(path)),
        }))
        .catch(() => 'Page unavailable'),
    )
  }
  throw error
} finally {
  try {
    await Promise.all([browser?.close(), server?.close()])
  } finally {
    assert.equal(dirname(await realpath(run)), tmp)
    await rm(run, { recursive: true, force: true, maxRetries: 3 })
  }
}
