import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import test, { type TestContext } from 'node:test'
import { createCapture, type CaptureHost } from '../src/capture.ts'

const turn = () => new Promise<void>((resolve) => setImmediate(resolve))

// All devices, model callbacks and clocks below are inert test doubles. Tests
// import no worker implementation and never replace the system microphone.
function fixture(t: TestContext, ...flags: string[]) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const events: string[] = []
  const fail = new Set(flags)
  function hit(name: string) {
    events.push(name)
    if (fail.has(name)) throw new Error(name)
  }
  const count = (name: string) => events.filter((e) => e === name).length
  const page = Object.assign(new EventTarget(), { hidden: false })
  const view = new EventTarget()
  const tracks = ['stop1', 'stop2'].map((name) =>
    Object.assign(new EventTarget(), { stop: () => hit(name) }),
  )
  const stream = {
    getTracks: () => {
      hit('getTracks')
      return tracks
    },
    getAudioTracks: () => (fail.has('noAudio') ? [] : tracks),
  }
  const port = {
    onmessageerror: null as null | (() => void),
    onmessage: null as null | ((e: { data: Float32Array }) => void),
    close: () => hit('closePort'),
  }
  const processor = {
    port,
    onprocessorerror: null as null | (() => void),
    connect: () => hit('start'),
    disconnect: () => hit('disconnectWorklet'),
  }
  let grant: () => void
  let loaded: (ok?: boolean) => void
  let say: (words: string) => void
  let preview: (words: string) => void
  let recognizeError: () => void
  class Decoder {
    constructor() {
      hit('decoder')
    }
    on(type: string, listener: (e: unknown) => void) {
      if (type === 'partialresult')
        preview = (partial) => listener({ event: 'partialresult', result: { partial } })
      if (type === 'result') say = (text) => listener({ event: 'result', result: { text } })
      if (type === 'error') recognizeError = () => listener({ event: 'error' })
    }
    acceptWaveformFloat() {
      hit('wave')
    }
    retrieveFinalResult() {
      hit('final')
    }
    remove() {
      hit('remove')
    }
  }
  const host = {
    page,
    view,
    model() {
      hit('model')
      return {
        KaldiRecognizer: Decoder,
        on(type: string, listener: (e: unknown) => void) {
          hit('register')
          if (type !== 'load') return
          loaded = (ok = true) => listener({ event: 'load', result: ok })
          if (!fail.has('loading')) queueMicrotask(() => loaded(!fail.has('badModel')))
        },
        terminate: () => hit('terminate'),
      }
    },
    async media() {
      hit('media')
      if (fail.has('denied')) throw new DOMException('denied', 'NotAllowedError')
      if (fail.has('permission'))
        await new Promise<void>((resolve) => {
          grant = resolve
        })
      return stream
    },
    context() {
      hit('context')
      return {
        sampleRate: 16000,
        audioWorklet: {
          addModule: async () => {
            hit('module')
            if (fail.has('pendingModule'))
              await new Promise<void>((r) => {
                grant = r
              })
          },
        },
        resume: async () => hit('resume'),
        close: () => {
          hit('close')
          return fail.has('rejectedClose') ? Promise.reject(new Error('closed')) : Promise.resolve()
        },
        createMediaStreamSource: () => ({
          connect: () => hit('connect'),
          disconnect: () => hit('disconnect'),
        }),
      }
    },
    processor() {
      hit('processor')
      return processor
    },
  } as unknown as CaptureHost
  const dictate = createCapture(host)
  function begin() {
    const cancel = new AbortController()
    const finish = new AbortController()
    const result = dictate({
      signal: cancel.signal,
      finish: finish.signal,
      status: (text) => hit(text),
      language: 'zh-CN',
      hints: [],
      partial: (value: string) => hit('draft:' + value),
    })
    // Attach a rejection handler before advancing the virtual clock.
    void result.catch(() => {})
    return { result, cancel, finish }
  }
  function noListeners(session: ReturnType<typeof begin>) {
    for (const link of [session.cancel, session.finish])
      assert.equal(getEventListeners(link.signal, 'abort').length, 0)
    assert.equal(getEventListeners(page, 'visibilitychange').length, 0)
    assert.equal(getEventListeners(view, 'pagehide').length, 0)
    for (const track of tracks) assert.equal(getEventListeners(track, 'ended').length, 0)
    assert.equal(port.onmessage, null)
    assert.equal(port.onmessageerror, null)
    assert.equal(processor.onprocessorerror, null)
  }
  return {
    begin,
    events,
    count,
    page,
    view,
    tracks,
    port,
    processor,
    fail,
    noListeners,
    grant: () => grant(),
    load: (ok?: boolean) => loaded(ok),
    say: (s: string) => say(s),
    preview: (s: string) => preview(s),
    error: () => recognizeError(),
    tick: (ms: number) => t.mock.timers.tick(ms),
  }
}

test('disconnect and remove exceptions cannot strand a track or an already completed phrase', async (t) => {
  const f = fixture(t, 'disconnect', 'disconnectWorklet', 'close', 'closePort', 'remove')
  const s = f.begin()
  await turn()
  assert.doesNotThrow(() => f.say('  在哪换乘  '))
  assert.deepEqual(
    f.events.filter((e) => e.startsWith('stop')),
    ['stop1', 'stop2'],
  )
  assert.ok(f.events.indexOf('stop2') < f.events.indexOf('disconnect'))
  for (const name of ['disconnect', 'disconnectWorklet', 'close', 'remove'])
    assert.equal(f.count(name), 1)
  assert.equal(await s.result, '在哪换乘')
  f.noListeners(s)
  f.say('迟到的重复结果')
  f.tick(80_000)
  assert.equal(f.count('remove'), 1)
  assert.equal(f.count('final'), 0)
  assert.equal(f.count('terminate'), 1)
})

test('manual finish releases every track before flushing, even if a track and audio close fail', async (t) => {
  const f = fixture(t, 'stop1', 'rejectedClose')
  const s = f.begin()
  await turn()
  const send = f.port.onmessage!
  s.finish.abort()
  assert.ok(f.events.indexOf('stop2') < f.events.indexOf('final'))
  send({ data: new Float32Array(1) })
  assert.equal(f.count('wave'), 0)
  assert.equal(f.count('remove'), 0)
  f.say('原班')
  assert.equal(await s.result, '原班')
  f.noListeners(s)
  f.tick(80_000)
  for (const e of ['stop1', 'stop2', 'final', 'remove', 'close', 'terminate'])
    assert.equal(f.count(e), 1, e)
})

for (const exit of ['cancel', 'finish', 'hidden', 'pagehide', 'timeout']) {
  test('late microphone access after ' + exit + ' stops the granted tracks immediately', async (t) => {
    const f = fixture(t, 'permission', 'stop1')
    const s = f.begin()
    await turn()
    if (exit === 'cancel') s.cancel.abort()
    if (exit === 'finish') s.finish.abort()
    if (exit === 'hidden') {
      f.page.hidden = true
      f.page.dispatchEvent(new Event('visibilitychange'))
    }
    if (exit === 'pagehide') f.view.dispatchEvent(new Event('pagehide'))
    if (exit === 'timeout') f.tick(30_000)
    await assert.rejects(s.result, exit === 'timeout' ? /超时/ : { name: 'AbortError' })
    f.grant()
    await turn()
    assert.equal(f.count('stop2'), 1)
    assert.equal(f.count('context'), 0)
    f.noListeners(s)
  })
}

for (const point of [
  'context',
  'module',
  'resume',
  'decoder',
  'processor',
  'connect',
  'start',
  'wave',
  'error',
  'processorError',
  'messageError',
  'final',
]) {
  test('cleanup and rejection after failure in ' + point, async (t) => {
    const f = fixture(t, point, 'disconnect', 'remove', 'terminate')
    const s = f.begin()
    await turn()
    if (point === 'wave') f.port.onmessage!({ data: new Float32Array(1) })
    if (point === 'error') f.error()
    if (point === 'processorError') f.processor.onprocessorerror!()
    if (point === 'messageError') f.port.onmessageerror!()
    if (point === 'final') s.finish.abort()
    await assert.rejects(s.result, /语音|识别/)
    f.tick(100_000)
    f.noListeners(s)
    assert.equal(f.count('stop1'), 1)
    assert.equal(f.count('stop2'), 1)
    assert.equal(f.count('close'), point === 'context' ? 0 : 1)
    assert.equal(f.count('terminate'), 1)
  })
}

test('model initialization failure and termination exceptions leave a fresh retry possible', async (t) => {
  const f = fixture(t, 'badModel', 'terminate')
  const s = f.begin()
  await assert.rejects(s.result, /语音包/)
  assert.equal(f.count('terminate'), 1)
  assert.equal(f.count('media'), 0)
  f.noListeners(s)
  f.fail.clear()
  const next = f.begin()
  await turn()
  f.say('几号站台')
  assert.equal(await next.result, '几号站台')
  assert.equal(f.count('model'), 2)
  f.noListeners(next)
})

for (const exit of ['cancel', 'timeout', 'register']) {
  test('no permission prompt or leaked worker after model ' + exit, async (t) => {
    const f = fixture(t, 'loading', exit, 'terminate')
    const s = f.begin()
    if (exit === 'cancel') s.cancel.abort()
    if (exit === 'timeout') f.tick(45_000)
    await assert.rejects(s.result, exit === 'cancel' ? { name: 'AbortError' } : /语音包/)
    if (exit !== 'register') f.load()
    f.tick(120_000)
    assert.equal(f.count('terminate'), 1)
    assert.equal(f.count('media'), 0)
    f.noListeners(s)
  })
}

test('hidden page aborts during capture and ignores results during teardown', async (t) => {
  const f = fixture(t)
  const s = f.begin()
  await turn()
  f.page.hidden = true
  f.page.dispatchEvent(new Event('visibilitychange'))
  f.say('不应提交')
  await assert.rejects(s.result, { name: 'AbortError' })
  assert.equal(f.count('stop1'), 1)
  assert.equal(f.count('final'), 0)
  f.noListeners(s)
  const off = f.begin()
  await assert.rejects(off.result, { name: 'AbortError' })
  assert.equal(f.count('media'), 1)
})

test('listen and final-result deadlines release capture once, then expire the warm model', async (t) => {
  const f = fixture(t)
  const s = f.begin()
  await turn()
  f.tick(12_000)
  assert.equal(f.count('stop2'), 1)
  assert.equal(f.count('final'), 1)
  f.tick(3500)
  assert.equal(await s.result, '')
  f.noListeners(s)
  assert.equal(f.count('terminate'), 0)
  f.tick(60_000)
  assert.equal(f.count('terminate'), 1)
  assert.equal(f.count('remove'), 1)
})

test('a reused warm model is not terminated by its previous idle timer', async (t) => {
  const f = fixture(t)
  for (const words of ['在哪换乘', '几号站台']) {
    const session = f.begin()
    await turn()
    f.tick(1100)
    assert.equal(f.count('terminate'), 0)
    f.say(words)
    assert.equal(await session.result, words)
    f.noListeners(session)
    f.tick(59_000)
  }
  assert.equal(f.count('model'), 1)
  assert.equal(f.count('remove'), 2)
  f.tick(1000)
  assert.equal(f.count('terminate'), 1)
})

test('cancelling one pending request cannot disrupt another waiting on the same model', async (t) => {
  const f = fixture(t, 'loading')
  const a = f.begin(),
    b = f.begin()
  a.cancel.abort()
  await assert.rejects(a.result, { name: 'AbortError' })
  assert.equal(f.count('terminate'), 0)
  f.load()
  await turn()
  assert.equal(f.count('media'), 1)
  f.say('在哪下车')
  assert.equal(await b.result, '在哪下车')
  f.noListeners(a)
  f.noListeners(b)
  f.tick(100_000)
  assert.equal(f.count('terminate'), 1)
})

test('track loss stops all inputs and only requests a final result once', async (t) => {
  const f = fixture(t, 'getTracks')
  const s = f.begin()
  await turn()
  f.tracks[0].dispatchEvent(new Event('ended'))
  s.finish.abort()
  assert.equal(f.count('stop2'), 1)
  assert.equal(f.count('final'), 1)
  f.say('换车')
  assert.equal(await s.result, '换车')
  f.noListeners(s)
})

test('page exit during worklet loading closes audio and cannot resume it later', async (t) => {
  const f = fixture(t, 'pendingModule')
  const s = f.begin()
  await turn()
  f.view.dispatchEvent(new Event('pagehide'))
  await assert.rejects(s.result, { name: 'AbortError' })
  assert.equal(f.count('stop2'), 1)
  assert.equal(f.count('close'), 1)
  f.grant()
  await turn()
  f.tick(100_000)
  assert.equal(f.count('resume'), 0)
  assert.equal(f.count('decoder'), 0)
  f.noListeners(s)
})

for (const reason of ['denied', 'noAudio']) {
  test('unavailable input cannot start capture: ' + reason, async (t) => {
    const f = fixture(t, reason)
    const s = f.begin()
    await turn()
    assert.equal(f.count('context'), 0)
    await assert.rejects(s.result, reason === 'denied' ? /权限/ : /麦克风/)
    assert.equal(f.count('terminate'), 1)
    assert.equal(f.count('stop2'), reason === 'denied' ? 0 : 1)
    f.noListeners(s)
  })
}

test('Vosk drafts are revocable, never submitted, and never shown after stop', async (t) => {
  const f = fixture(t)
  const session = f.begin()
  await turn()
  f.preview('去 莫')
  f.preview('去 莫')
  f.preview('')
  f.preview('去 莫 大')
  assert.equal(f.count('stop1'), 0)
  session.finish.abort()
  f.preview('迟到')
  f.say('去 墨 大')
  assert.equal(await session.result, '去 墨 大')
  f.preview('更迟到')
  assert.deepEqual(
    f.events.filter((e) => e.startsWith('draft:')),
    ['draft:去莫', 'draft:', 'draft:去莫大'],
  )
  f.noListeners(session)
})
test('a draft followed by cancellation never emits an instruction or a late preview', async (t) => {
  const f = fixture(t)
  const session = f.begin()
  await turn()
  f.preview('先 回 家')
  session.cancel.abort()
  await assert.rejects(session.result, { name: 'AbortError' })
  f.preview('不许 迟到')
  f.say('不许 提交')
  assert.deepEqual(
    f.events.filter((e) => e.startsWith('draft:')),
    ['draft:先回家'],
  )
  f.noListeners(session)
})
