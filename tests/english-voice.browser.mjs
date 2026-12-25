// node tests/english-voice.browser.mjs   (Windows, Microsoft Zira and David Desktop)
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { build, preview } from 'vite'

const root = await realpath(fileURLToPath(new URL('..', import.meta.url)))
const tmp = join(root, '.tmp', 'en-qa')
await mkdir(tmp, { recursive: true })
assert.equal(await realpath(tmp), tmp)
const run = await mkdtemp(join(tmp, 'run-'))
for (const key of ['TEMP', 'TMP', 'TMPDIR', 'npm_config_cache']) process.env[key] = run

const prompts = [
  ['I want to go to Flinders Street Station', 'Flinders Street Station'],
  ['Take me to Southern Cross Station', 'Southern Cross Station'],
  ['I want to go to Melbourne Museum', 'Melbourne Museum'],
  ['I wanna go to Flinders Street', 'Flinders Street Station'],
  ['Take me to Melbourne Central', 'Melbourne Central Station'],
  ['Walk to the University of Melbourne', 'The University of Melbourne'],
  ['I wanna go to Docklands', 'Docklands'],
  ['Take me to Saint Kilda Beach', 'St Kilda Beach'],
  ['I wanna go to Queen Victoria Market', 'Queen Victoria Market'],
  ['Take me to Melbourne Airport', 'Melbourne Airport'],
  ['I want to go to Southbank', 'Southbank'],
  ['Take me to Marvel Stadium', 'Marvel Stadium'],
]
const recommendations = [
  ['Recommend the best beach in Melbourne', 'St Kilda Beach'],
  ['What is the most popular beach in Melbourne', 'St Kilda Beach'],
  ['I want to go to a quiet beach', 'Sandridge Beach'],
  ['Which beach is best for photos', 'Dendy Street Beach'],
  ['Where is the best beach for a picnic', 'Elwood Beach'],
  ['Take me to the most popular beach', 'St Kilda Beach'],
]
const cases = ['Zira', 'David'].flatMap((voice) => [
  ...prompts.map(([phrase, expected]) => ({ voice, phrase, expected, discovery: false })),
  ...recommendations.map(([phrase, expected]) => ({ voice, phrase, expected, discovery: true })),
])

async function samples() {
  // Fixed local TTS samples only. Nothing is played through speakers or recorded.
  const script = `
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    Add-Type -AssemblyName System.Speech
    $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
    try {
      $cases = ConvertFrom-Json -InputObject '${JSON.stringify(cases).replaceAll("'", "''")}'
      $i = 0
      foreach ($case in $cases) {
        $s.SelectVoice('Microsoft ' + $case.voice + ' Desktop')
        $s.SetOutputToWaveFile((Join-Path (Get-Location).Path "$i.wav"))
        $s.Speak($case.phrase)
        $s.SetOutputToNull()
        $i++
      }
    } finally { $s.Dispose() }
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
  return Promise.all(
    cases.map(async (_, i) => {
      const data = await readFile(join(run, i + '.wav'))
      assert.equal(data.toString('ascii', 8, 12), 'WAVE')
      return data.toString('base64')
    }),
  )
}

function syntheticInput() {
  for (const name of ['SpeechRecognition', 'webkitSpeechRecognition'])
    Object.defineProperty(window, name, { value: undefined, configurable: true })
  const m = (window.testMic = { calls: 0, gps: 0 })
  for (const fn of ['getCurrentPosition', 'watchPosition'])
    Object.defineProperty(navigator.geolocation, fn, {
      value: () => {
        m.gps++
        throw Error('Unexpected GPS request')
      },
    })
  // Observe the untouched Vosk result before any route or place-name correction.
  window.Worker = class extends Worker {
    constructor(...args) {
      super(...args)
      this.addEventListener('message', ({ data }) => {
        if (data?.event === 'error' && m.tap) m.workerError = data.error
        if (data?.event === 'result' && data.recognizerId && data.result?.text) {
          m.raw = data.result.text
          m.final = performance.now()
        }
      })
    }
  }
  // Same single audio clock as local-voice.browser.mjs. Keep the application's
  // own worklet, endpoint detector, recognizer, worker and route editor intact.
  const Audio = window.AudioContext
  window.AudioContext = class extends Audio {
    constructor(options) {
      if (m.ctx && m.ctx.sampleRate === options?.sampleRate) return m.ctx
      super(options)
    }
  }
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
    value: async ({ audio, video }) => {
      if (++m.calls !== 1 || !m.tap || !audio || video) throw Error('Unexpected capture')
      const ctx = (m.ctx = new Audio({ sampleRate: 16000 }))
      const output = ctx.createMediaStreamDestination()
      const src = (m.src = ctx.createBufferSource())
      src.buffer = await ctx.decodeAudioData(Uint8Array.from(atob(m.wav), (c) => c.charCodeAt(0)).buffer)
      src.connect(output)
      m.track = output.stream.getAudioTracks()[0]
      return output.stream
    },
  })
}

async function speak(page, wav) {
  await page.evaluate((wav) => {
    const m = window.testMic
    m.wav = wav
    document.querySelector('.miniIsland .voiceAction').addEventListener(
      'click',
      () => {
        m.tap = performance.now()
      },
      { once: true, capture: true },
    )
    new MutationObserver(() => {
      const status = document.querySelector('.voiceStatus')
      if (status?.textContent.includes('Listening')) m.ready ??= performance.now()
      if (status?.querySelector('.voiceDraft')?.textContent) m.draft ??= performance.now()
      if (document.querySelector('.placeCandidate, .instantPlace, .ideaTitle'))
        m.choice ??= performance.now()
      else if (m.choice !== undefined) m.lostChoices = true
    }).observe(document.body, { childList: true, characterData: true, subtree: true })
  }, wav)
  const island = page.locator('.miniIsland')
  await island.getByRole('button', { name: 'Voice input', exact: true }).click()
  await page.waitForFunction(
    () => window.testMic.ready || document.querySelector('.voiceStatus:not(.listening)'),
    undefined,
    { timeout: 55000 },
  )
  await page.evaluate(async () => {
    const m = window.testMic
    if (!m.ready || m.track?.readyState !== 'live')
      throw Error(
        m.workerError ||
          document.querySelector('.voiceStatus')?.textContent ||
          'No active synthetic input',
      )
    await m.ctx.resume()
    m.start = performance.now() + 500
    m.src.onended = () => {
      m.end = performance.now()
    }
    m.src.start(m.ctx.currentTime + 0.5)
  })
  await page.waitForFunction(
    () => window.testMic.track.readyState === 'ended' && window.testMic.ctx.state === 'closed',
    undefined,
    { timeout: 18000 },
  )
  // Report a failed match alongside the transcript and continue testing other voices.
  await page
    .locator('.placeCandidate, .instantPlace, .ideaTitle')
    .first()
    .waitFor({ timeout: 3000 })
    .catch(() => {})
  return page.evaluate(() => {
    const m = window.testMic
    const ms = (a, b) => (a && b ? Math.round(a - b) : null)
    const island = document.querySelector('.miniIsland .placeCandidate b, .miniIsland .ideaTitle')
    const field = island ? 'Ask about a route' : 'Destination'
    const first =
      island ?? document.querySelector('.placeCandidate b, .instantPlace .instantText strong')
    return {
      transcript: m.raw ?? '',
      editor: document.querySelector('input[aria-label="' + field + '"]')?.value ?? '',
      surface: island ? 'island' : first ? 'planner' : 'none',
      suggestion: first?.innerText.trim() ?? '',
      status: document.querySelector('.voiceStatus')?.textContent ?? '',
      tapToReady: ms(m.ready, m.tap),
      startToDraft: ms(m.draft, m.start),
      wavMs: Math.round(m.src.buffer.duration * 1000),
      endToTranscript: ms(m.final, m.end),
      endToSuggestion: ms(m.choice, m.end),
      calls: m.calls,
      gps: m.gps,
      premature: m.choice !== undefined && (m.final === undefined || m.choice < m.final),
      lostChoices: !!m.lostChoices,
      startedRoute: !!document.querySelector('.routeRow, .journeyTimeline, .transportTabs'),
    }
  })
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
const port = 4467
const origin = 'http://127.0.0.1:' + port
const model = '/voice/en-0.15.tar.gz'
const downloads = [],
  errors = [],
  results = []
let server, browser
try {
  const audio = await samples()
  await build(config)
  server = await preview({
    ...config,
    preview: { host: '127.0.0.1', port, strictPort: true, open: false },
  })
  server.httpServer.on('request', (req) => {
    const { pathname } = new URL(req.url, origin)
    if (pathname.endsWith('.tar.gz') || /^\/assets\/(voice-model|localSpeech|vosk)-/.test(pathname))
      downloads.push(pathname)
    if (req.method !== 'GET' || (pathname.startsWith('/api/') && pathname !== '/api/tripkeep/features'))
      errors.push('Unexpected preview request ' + pathname)
  })
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'msedge',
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
    locale: 'en-AU',
    timezoneId: 'Australia/Melbourne',
    permissions: [],
    serviceWorkers: 'allow',
  })
  ctx.setDefaultTimeout(11000)
  await ctx.addInitScript(syntheticInput)
  await ctx.routeWebSocket('**/*', (socket) => {
    errors.push('Unexpected WebSocket')
    return socket.close()
  })
  await ctx.route('**/*', (route) => {
    const req = route.request()
    const u = new URL(req.url())
    if (
      u.origin === origin &&
      req.method() === 'GET' &&
      (!u.pathname.startsWith('/api/') || u.pathname === '/api/tripkeep/features')
    )
      return route.continue()
    if (u.href !== 'https://tiles.openfreemap.org/styles/positron')
      errors.push('Blocked request to ' + u.origin + u.pathname)
    return route.abort()
  })

  for (const [i, sample] of cases.entries()) {
    const offline = sample.voice === 'David'
    if (offline && server) {
      await ctx.setOffline(true)
      await server.close()
      server = undefined
    }
    const page = await ctx.newPage()
    page.on('pageerror', (err) => errors.push(err.message))
    try {
      const response = await page.goto(origin + '/?view=map&lang=en', { waitUntil: 'domcontentloaded' })
      await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
      assert.equal(await page.evaluate(() => navigator.onLine), !offline)
      if (offline) assert.ok(response.fromServiceWorker(), 'Expected a cached app')
      await page.getByRole('button', { name: 'Ask Tripkeep', exact: true }).click()
      await page.locator('.miniIsland .voiceAction').waitFor()
      if (!i) assert.deepEqual(downloads, [], 'Speech assets loaded before tapping the mic')
      const r = await speak(page, audio[i])
      const ok =
        r.suggestion === sample.expected &&
        r.surface === 'island' &&
        (await page.locator('.miniIsland .ideaTitle').count()) === Number(sample.discovery)
      results[i] = { ...r, ok }
      console.log(JSON.stringify({ voice: sample.voice, phrase: sample.phrase, offline, ...r, ok }))
      assert.ok(r.transcript, 'No final transcript')
      assert.ok(r.editor && !r.status, 'No editable destination or request')
      assert.equal(r.calls, 1)
      assert.equal(r.gps, 0)
      assert.equal(r.startedRoute, false)
      assert.equal(r.lostChoices, false, 'Map resizing must not remove the available options')
      assert.equal(r.premature, false, 'Interim words must not submit a destination')
      assert.deepEqual(
        downloads.filter((x) => x.endsWith('.tar.gz')),
        [model],
        'Expected one English pack download',
      )
      assert.ok(ok, 'Incorrect first destination')
      assert.equal(new Set(downloads).size, downloads.length, 'Repeated model or voice runtime download')
      if (r.surface === 'island') {
        if (!sample.discovery) assert.equal(r.editor, r.transcript, 'Keep the original words editable')
        const destination = page.getByRole('textbox', { name: 'Destination', exact: true })
        assert.equal(await destination.count(), 0, 'Planner opened before confirmation')
        const street = page.getByRole('button', {
          name: 'Find an address on Flinders Street',
          exact: true,
        })
        assert.equal(await street.count(), sample.phrase.endsWith(' Street') ? 1 : 0)
        if (sample.discovery) await page.getByRole('button', { name: 'Directions', exact: true }).click()
        else await page.locator('.miniIsland .placeCandidate').first().click()
        await page.locator('input[aria-label="Start"]:focus').waitFor({ timeout: 3000 })
        assert.equal(await destination.inputValue(), sample.expected)
        assert.equal(await page.getByRole('textbox', { name: 'Start', exact: true }).inputValue(), '')
        assert.equal(await page.evaluate(() => window.testMic.gps), 0)
        assert.equal(await page.locator('.journeyTimeline,.routeRow').count(), 0)
      }
    } catch (e) {
      const summary = sample.voice + ' / ' + sample.phrase + ' / ' + e.message.split('\n')[0]
      console.error(summary)
      errors.push(summary)
    } finally {
      await page.close()
    }
  }
  console.log(
    'English place and recommendation matches',
    results.filter((r) => r.ok).length,
    '/',
    cases.length,
    'voice assets',
    downloads,
  )
  console.log(
    'Exact transcripts',
    results.filter((r, i) => r.transcript === cases[i].phrase.toLowerCase()).length,
    '/',
    cases.length,
  )
  assert.equal(errors.length, 0, errors.join('\n'))
  assert.ok(
    downloads.some((path) => path.startsWith('/assets/voice-model-')),
    'Missing Vosk runtime',
  )
  assert.ok(
    results.some((r) => r.startToDraft !== null),
    'Expected at least one live draft',
  )
  await ctx.close()
} finally {
  try {
    await Promise.all([browser?.close(), server?.close()])
  } finally {
    assert.equal(dirname(await realpath(run)), tmp)
    await rm(run, { recursive: true, force: true, maxRetries: 3 })
  }
}
