import test from 'node:test'
import assert from 'node:assert/strict'

const modulePath = '../src/speech.ts'
const { listenOnce, tidyVoice } = await import(modulePath).catch(() => ({}))
const options = () => ({
  signal: new AbortController().signal,
  finish: new AbortController().signal,
  language: 'zh-CN',
  hints: ['墨大', 'Southern Cross Station'],
  status: (_label: string) => {},
})
function fake() {
  const events: string[] = []
  class Local {
    static availability = 'available'
    static async available({ langs, processLocally }: { langs: string[]; processLocally: boolean }) {
      assert.equal(processLocally, true)
      events.push('check-' + langs.join(','))
      return Local.availability
    }
    get processLocally() {
      return this.local
    }
    set processLocally(value: boolean) {
      this.local = value
    }
    local = false
    phrases: unknown[] = []
    lang = ''
    continuous = true
    interimResults = true
    onresult: ((e: unknown) => void) | null = null
    onend: (() => void) | null = null
    onaudiostart: (() => void) | null = null
    onstart: (() => void) | null = null
    onerror: ((e: unknown) => void) | null = null
    start() {
      assert.equal(this.local, true)
      assert.equal(this.continuous, false)
      assert.equal(this.interimResults, true)
      events.push('start-' + this.lang)
      last = this
    }
    say(s: string) {
      this.onresult?.({
        results: [Object.assign([{ transcript: s }], { isFinal: true })],
        resultIndex: 0,
      })
      this.onend?.()
    }
    stop() {
      events.push('stop')
      this.say('从 家 到 学 校。')
    }
    abort() {
      events.push('abort')
      this.onend?.()
    }
  }
  let last: Local
  return { Local, events, instance: () => last }
}
const turn = () => new Promise((resolve) => setTimeout(resolve, 0))
test('waiting for native microphone permission does not consume recording time', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] })
  const { instance, Local, events } = fake()
  const status: string[] = []
  const request = listenOnce(
    { ...options(), language: 'en-AU', status: (label: string) => status.push(label) },
    Local,
  )
  await new Promise((resolve) => setImmediate(resolve))
  const device = instance()
  const listening = () => status.filter((label) => /Listening|正在听/u.test(label)).length
  device.onstart?.()
  ctx.mock.timers.tick(15_000)
  assert.equal(listening(), 0)
  assert.ok(!events.includes('stop'))
  const audioStart = device.onaudiostart
  audioStart?.()
  assert.equal(listening(), 1)
  ctx.mock.timers.tick(11_999)
  assert.ok(!events.includes('stop'))
  audioStart?.()
  ctx.mock.timers.tick(1)
  assert.equal(await request, '从家到学校')
  assert.equal(listening(), 1)
  assert.equal(device.onaudiostart, null)
  audioStart?.()
  assert.equal(listening(), 1)
})
test('a stalled permission prompt expires without announcing recording or retrying', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] })
  const { instance, Local, events } = fake()
  const status: string[] = []
  const request = listenOnce({ ...options(), status: (s: string) => status.push(s) }, Local)
  await new Promise((resolve) => setImmediate(resolve))
  const audioStart = instance().onaudiostart
  const failure = assert.rejects(request, /timed out|超时/u)
  ctx.mock.timers.tick(30_000)
  await failure
  audioStart?.()
  assert.ok(!status.some((label) => /Listening|正在听/u.test(label)))
  assert.equal(events.filter((e) => e === 'abort').length, 1)
  assert.equal(instance().onaudiostart, null)
})
test('only a local pack may hear one utterance, and only the final text is returned', async () => {
  assert.equal(typeof listenOnce, 'function')
  const t = fake(),
    req = listenOnce(options(), t.Local)
  await turn()
  t.instance().say('去 莫 大')
  assert.equal(await req, '去莫大')
  assert.deepEqual(t.events.slice(0, 2), ['check-zh-CN', 'start-zh-CN'])
})
test('speech never starts with a cloud-only recognizer and never installs packs silently', async () => {
  const t = fake()
  t.Local.availability = 'downloadable'
  let local = 0
  async function fallback() {
    local++
    return '去学校'
  }
  assert.equal(await listenOnce(options(), t.Local, fallback), '去学校')
  assert.equal(
    await listenOnce(
      options(),
      class Cloud {
        start() {
          throw Error('no remote')
        }
      },
      fallback,
    ),
    '去学校',
  )
  assert.equal(local, 2)
  assert.deepEqual(t.events, ['check-zh-CN'])
})
test('cancellation closes capture, ignores late results, and prohibits late model prompts', async () => {
  const c = new AbortController(),
    t = fake()
  const pending = listenOnce({ ...options(), signal: c.signal }, t.Local)
  await turn()
  c.abort()
  t.instance().say('回家')
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(t.events.at(-1), 'abort')
  const off = new AbortController()
  const before = listenOnce({ ...options(), signal: off.signal }, t.Local)
  off.abort()
  await assert.rejects(before, { name: 'AbortError' })
  assert.equal(t.events.filter((s) => s.startsWith('start')).length, 1)
})
test('manual finish returns the final phrase once', async () => {
  const t = fake(),
    done = new AbortController()
  const pending = listenOnce({ ...options(), finish: done.signal }, t.Local)
  await turn()
  done.abort()
  assert.equal(await pending, '从家到学校')
  assert.ok(t.events.includes('stop'))
})
test('denying microphone access never restarts recording through a second engine', async () => {
  let retried = 0
  const t = fake(),
    req = listenOnce(options(), t.Local, async () => {
      retried++
      return ''
    })
  await turn()
  t.instance().onerror?.({ error: 'not-allowed' })
  await assert.rejects(req, /麦克风/)
  assert.equal(retried, 0)
})
test('clean ASR spacing without losing street numbers, questions, or names', () => {
  assert.equal(tidyVoice('  我 想 去 莫 纳 什  '), '我想去莫纳什')
  assert.equal(tidyVoice('100  Home Street. '), '100 Home Street')
  assert.equal(tidyVoice('Can I still catch tram 3?'), 'Can I still catch tram 3?')
  assert.equal(tidyVoice('三 路 电 车，哪 站 下？'), '三路电车，哪站下？')
})

test('a spoken draft can be revised or removed, only a fully final utterance is submitted', async () => {
  const t = fake()
  const drafts: string[] = []
  let submitted = false
  const req = listenOnce({ ...options(), partial: (draft: string) => drafts.push(draft) }, t.Local).then(
    (s: string) => {
      submitted = true
      return s
    },
  )
  await turn()
  const device = t.instance()
  const result = (text: string, final = false) =>
    Object.assign([{ transcript: text }], { isFinal: final })
  device.onresult?.({ results: [result('去 莫')], resultIndex: 0 })
  device.onresult?.({ results: [result('去 墨 大')], resultIndex: 0 })
  device.onresult?.({ results: [], resultIndex: 0 })
  device.onresult?.({ results: [result('去', true), result('学 校')], resultIndex: 1 })
  await turn()
  assert.deepEqual(drafts, ['去莫', '去墨大', '', '去学校'])
  assert.equal(submitted, false)
  device.onresult?.({ results: [result('去', true), result('学 校', true)], resultIndex: 1 })
  assert.equal(await req, '去学校')
})

test('an interim result never becomes an instruction at end or cancellation', async () => {
  for (const cancel of [false, true]) {
    const t = fake(),
      c = new AbortController()
    const drafts: string[] = []
    const pending = listenOnce(
      { ...options(), signal: c.signal, partial: (v: string) => drafts.push(v) },
      t.Local,
    )
    await turn()
    const device = t.instance()
    const emit = device.onresult!
    const partial = {
      results: [Object.assign([{ transcript: '回 家' }], { isFinal: false })],
      resultIndex: 0,
    }
    emit(partial)
    if (cancel) c.abort()
    else device.onend?.()
    emit(partial)
    await assert.rejects(pending, cancel ? { name: 'AbortError' } : /没有听清/)
    assert.deepEqual(drafts, ['回家'])
  }
})

test('a previously established language availability may be reused, never a microphone or transcript', async () => {
  const t = fake()
  for (const words of ['出发', '回家']) {
    const r = listenOnce(options(), t.Local)
    await turn()
    t.instance().say(words)
    assert.equal(await r, words)
  }
  const en = listenOnce({ ...options(), language: 'en-AU' }, t.Local)
  await turn()
  t.instance().say('Go home')
  assert.equal(await en, 'Go home')
  assert.deepEqual(
    t.events.filter((e) => e.startsWith('check-')),
    ['check-zh-CN', 'check-en-AU'],
  )
  assert.equal(t.events.filter((e) => e === 'abort').length, 3)
})

test('native contextual hints include single-character nicknames and stay per session', async () => {
  const t = fake()
  const key = 'SpeechRecognitionPhrase'
  const old = Object.getOwnPropertyDescriptor(globalThis, key)
  try {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value: class {
        phrase: string
        constructor(phrase: string) {
          this.phrase = phrase
        }
      },
    })
    for (const hint of ['家', '学校']) {
      const r = listenOnce({ ...options(), hints: [hint, '  '] }, t.Local)
      await turn()
      assert.deepEqual(
        t.instance().phrases.map((v) => (v as { phrase: string }).phrase),
        [hint],
      )
      t.instance().say('去' + hint)
      assert.equal(await r, '去' + hint)
    }
  } finally {
    if (old) Object.defineProperty(globalThis, key, old)
    else Reflect.deleteProperty(globalThis, key)
  }
})
test('a stalled platform check has a deadline, never launching a late second listener', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] })
  const t = fake()
  let reply!: (value: string) => void
  t.Local.available = async () =>
    new Promise<string>((resolve) => {
      reply = resolve
    })
  let fallbackCalls = 0
  const r = listenOnce(options(), t.Local, async () => {
    fallbackCalls++
    return '去学校'
  })
  ctx.mock.timers.tick(650)
  assert.equal(await r, '去学校')
  reply('available')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(fallbackCalls, 1)
  assert.equal(t.events.filter((e) => e.startsWith('start-')).length, 0)
})
test('a language pack still being installed is rechecked at the next tap', async () => {
  const t = fake()
  t.Local.availability = 'downloading'
  assert.equal(await listenOnce(options(), t.Local, async () => '去学校'), '去学校')
  t.Local.availability = 'available'
  const r = listenOnce(options(), t.Local)
  await turn()
  t.instance().say('去墨大')
  assert.equal(await r, '去墨大')
  assert.equal(t.events.filter((e) => e.startsWith('check-')).length, 2)
})
test('an unsupported local English pack can fall back once without a cloud request', async () => {
  for (const code of ['language-not-supported', 'phrases-not-supported']) {
    const t = fake()
    let attempts = 0
    const req = listenOnce(
      { ...options(), language: 'en-AU' },
      t.Local,
      async (o: { language: string }) => {
        assert.equal(o.language, 'en-AU')
        attempts++
        return 'Flinders Street Station'
      },
      async () => {
        throw Error('unexpected cloud dictation')
      },
    )
    await turn()
    t.instance().onerror?.({ error: code })
    assert.equal(await req, 'Flinders Street Station')
    assert.equal(attempts, 1)
    assert.equal(t.events.filter((e) => e === 'abort').length, 1)
  }
})
test('an unavailable English pack never retries on a denial, a capture error or silence', async () => {
  for (const code of ['not-allowed', 'service-not-allowed', 'no-speech', 'audio-capture']) {
    const t = fake()
    let attempts = 0
    const req = listenOnce({ ...options(), language: 'en-AU' }, t.Local, async () => {
      attempts++
      return ''
    })
    await turn()
    t.instance().onerror?.({ error: code })
    await assert.rejects(req)
    assert.equal(attempts, 0)
  }
})
