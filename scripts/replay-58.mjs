// Reproduce the Tram 58 wake-up timing comparison. Run from the repo root with Node 24 and installed project dependencies.
// No real APIs, no account, no contact file, and no working-tree checkout.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { realpathSync, mkdtempSync, mkdirSync, rmSync, lstatSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { setTimeout as tick } from 'node:timers/promises'
import { chromium } from 'playwright'
import { now, tram, tramFeed } from '../tests/tram58.fixture.mjs'
import { preview, build } from 'vite'
const branches = ['2a0ff4ed8690c055d5c55004fd2b0465a9c682ee', 'e4cb4fa531eb8a13e349e8c3119b8f0b28b2be52']
const root = realpathSync(process.cwd())
const git = (args) => execFileSync('git', args, { cwd: root, maxBuffer: 20 * 1024 * 1024 })
const readGit = (args) => git(args).toString('utf8').trim()
const here = fileURLToPath(import.meta.url)
const config = (where) => ({
  root: where,
  envDir: false,
  configLoader: 'native',
  publicDir: join(root, 'public'),
  cacheDir: join(where, 'cache'),
  define: { 'import.meta.env.VITE_PROJECT_CONTACT': JSON.stringify('https://example.org/tripkeep') },
  build: { outDir: join(where, 'dist') },
  logLevel: 'error',
})
async function prepare(where, ref) {
  const source = ['src', 'server', 'index.html', 'vite.config.ts', 'package.json', 'tsconfig.json']
  assert.equal(
    readGit(['rev-parse', '--verify', ref + '^{commit}']),
    ref,
    'This replay needs full Git history.',
  )
  git(['diff', '--quiet', ref, '--', 'public', 'package.json', 'package-lock.json'])
  const entries = readGit(['ls-tree', '-r', ref, '--', ...source]).split('\n')
  for (const row of entries) {
    const [head, name] = row.split('\t')
    assert.ok(
      /^100(644|755) blob /.test(head) && name && !name.includes('..') && /^[\w./-]+$/.test(name),
    )
  }
  mkdirSync(where)
  execFileSync(process.platform === 'win32' ? 'tar.exe' : 'tar', ['-xf', '-', '-C', where], {
    input: git(['archive', '--format=tar', ref, '--', ...source]),
  })
  execFileSync(process.execPath, ['--experimental-strip-types', here, '--build', where], {
    stdio: 'inherit',
    env: { ...process.env, GOMAXPROCS: '1', RAYON_NUM_THREADS: '1', UV_THREADPOOL_SIZE: '2' },
  })
}
const load = (where, path) => import(pathToFileURL(join(where, path)).href)
async function run(where, ref, browser, pair) {
  const { createVictoria } = await load(where, 'server/victoria.ts')
  const { gateway } = await load(where, 'server/gateway.ts')
  const { featuresPath, updatesPath } = await load(where, 'src/cloudContract.ts')
  let ms = 0,
    aborts = 0
  const reads = [],
    upstream = [],
    responses = [],
    exceptions = []
  const watch = createVictoria(
    'fixture',
    async (url, { signal }) => {
      upstream.push(ms)
      if (upstream.length === 1)
        return new Promise((_, reject) =>
          signal.addEventListener(
            'abort',
            () => {
              aborts++
              reject(signal.reason)
            },
            { once: true },
          ),
        )
      return tramFeed(now + ms, 2, 4, 5)
    },
    () => now + ms,
  )
  const plugin = {
    name: 'replay-offline',
    enforce: 'pre',
    configurePreviewServer(server) {
      const handle = gateway(
        {},
        (body, signal, notify) => {
          reads.push(ms)
          return watch(body, signal, notify)
        },
        async () => {
          throw Error('Not in fixture')
        },
      )
      server.middlewares.use((req, res, next) => {
        if (req.url === featuresPath || req.url === updatesPath) return handle(req, res, next)
        return next()
      })
    },
  }
  const srv = await preview({
    ...config(where),
    plugins: [plugin],
    preview: { host: '127.0.0.1', port: 0, open: false },
  })
  const ctx = await browser.newContext({
    locale: 'en-AU',
    timezoneId: 'Australia/Melbourne',
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
  })
  try {
    const origin = 'http://127.0.0.1:' + srv.httpServer.address().port
    const p = await ctx.newPage()
    p.setDefaultTimeout(9000)
    p.on('pageerror', (e) => exceptions.push(e.message))
    p.on('response', (r) => {
      if (r.url().endsWith(updatesPath))
        responses.push({ ms, code: r.status(), retry: r.headers()['retry-after'] ?? null })
    })
    await ctx.route('https://**/*', (r) => {
      const u = new URL(r.request().url())
      return u.hostname === 'api.transitous.org' && u.pathname.endsWith('/plan')
        ? r.fulfill({ json: { itineraries: [{ transfers: 0, legs: [tram] }] } })
        : r.abort()
    })
    const click = (name) => p.getByRole('button', { name, exact: true }).click()
    const until = async (fn) => {
      for (let i = 0; i < 200 && !fn(); i++) await tick(20)
      assert.ok(fn(), JSON.stringify({ ms, upstream, reads, responses }))
    }
    const show = (value) =>
      p.evaluate((v) => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: !v })
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          value: v ? 'visible' : 'hidden',
        })
        document.dispatchEvent(new Event('visibilitychange'))
      }, value)
    const go = async (next) => {
      const delta = next - ms
      ms = next
      await p.clock.fastForward(delta)
    }
    const status = p.locator('.activeInfo')
    await p.clock.install({ time: new Date(now - 10000) })
    await p.clock.pauseAt(new Date(now))
    await p.addInitScript((path) => {
      const original = window.fetch.bind(window)
      window.replayEvents = []
      window.fetch = function (request, ...args) {
        if (new URL(request.url ?? request, location.href).pathname === path)
          window.replayEvents.push(Date.now())
        return original(request, ...args)
      }
    }, updatesPath)
    await p.goto(origin + '/?view=tram58&lang=en')
    await click('Transit')
    await p.locator('.routeRow').filter({ hasText: '58' }).first().click()
    await click('Get alerts for this trip')
    await until(() => upstream.length === 1)
    await go(100)
    await show(false)
    await until(() => aborts === 1)
    await go(59000)
    await show(true)
    await until(() => responses.length === 1)
    await status.filter({ hasText: 'Updates paused' }).waitFor({ state: 'attached' })
    assert.equal(responses[0].code, 503)
    await go(59999)
    assert.equal(upstream.length, 1)
    // Do not pick a second based on the revision. Observe the request in the same 1 s windows.
    for (let s = 60; s <= 121 && reads.length < 3; s++) {
      await go(s * 1000)
      for (let i = 0; i < 5 && reads.length < 3; i++) await tick(10)
    }
    await until(() => responses.length >= 2)
    await status.filter({ hasText: 'Live updates' }).waitFor({ state: 'attached' })
    const text = await p.locator('.journeyTimeline').textContent()
    for (const t of ['15:57', '15:59', '16:14']) assert.ok(text.includes(t), t)
    const events = await p.evaluate(() => window.replayEvents)
    await show(false)
    await status.filter({ hasText: 'Live updates' }).waitFor({ state: 'detached' })
    await go(ms + 130000)
    assert.deepEqual(exceptions, [])
    assert.deepEqual(
      responses.map((x) => x.code),
      [503, 200],
    )
    assert.equal(aborts, 1)
    assert.equal(upstream.length, 2)
    assert.equal(reads.length, 3)
    assert.deepEqual(reads, [0, 59000, upstream[1]])
    assert.deepEqual(
      events.map((v) => v - now),
      reads,
    )
    return {
      pair,
      ref: ref.slice(0, 7),
      client: reads,
      upstream,
      aborts,
      responses,
      firstOK: responses[1].ms / 1000,
      waitFromReturn: (responses[1].ms - 59000) / 1000,
      displayed: ['15:57', '15:59', '16:14'],
      pageErrors: exceptions.length,
    }
  } finally {
    await ctx.close()
    await srv.close()
  }
}
async function benchmark() {
  const parent = join(root, '.tmp')
  mkdirSync(parent, { recursive: true })
  assert.equal(realpathSync(parent), parent)
  const scratch = mkdtempSync(join(parent, 'paired-58-'))
  assert.equal(realpathSync(scratch), scratch)
  const dir = (ref) => join(scratch, ref.slice(0, 7))
  process.env.TMPDIR = process.env.TEMP = process.env.TMP = scratch
  let browser
  try {
    console.log(
      'Controlled virtual time • Node',
      process.version,
      '• two builds • mock Tram 58, no live calls',
    )
    for (const ref of branches) await prepare(dir(ref), ref)
    browser = await chromium.launch({
      channel: process.platform === 'win32' ? 'msedge' : 'chromium',
      proxy: { server: 'http://127.0.0.1:1', bypass: '127.0.0.1,localhost' },
      args: ['--disable-background-networking', '--no-first-run'],
    })
    console.log('Browser', browser.version())
    const stats = {}
    for (let pair = 0; pair <= 5; pair++)
      for (const ref of branches) {
        const obs = await run(dir(ref), ref, browser, pair)
        console.log(pair ? 'PAIR' : 'WARMUP', JSON.stringify(obs))
        if (pair) (stats[ref.slice(0, 7)] ??= []).push(obs.firstOK)
      }
    for (const [ref, obs] of Object.entries(stats)) {
      obs.sort((a, b) => a - b)
      console.log('SUMMARY', ref, 'n', obs.length, 'median (s)', obs[2], 'range', obs[0], obs[4])
    }
  } finally {
    await browser?.close()
    if (
      dirname(realpathSync(scratch)) !== parent ||
      realpathSync(scratch) !== scratch ||
      lstatSync(scratch).isSymbolicLink()
    )
      throw Error('Check temp folder')
    rmSync(scratch, { recursive: true, maxRetries: 4, retryDelay: 200 })
  }
}
if (process.argv[2] === '--build') {
  const where = realpathSync(process.argv[3])
  assert.match(
    dirname(where)
      .split(/[\\\/]/)
      .pop(),
    /^paired-58-[\w-]+$/,
  )
  assert.equal(dirname(dirname(where)), join(root, '.tmp'))
  assert.ok(branches.some((ref) => where.endsWith(ref.slice(0, 7))))
  await build(config(where))
} else await benchmark()
