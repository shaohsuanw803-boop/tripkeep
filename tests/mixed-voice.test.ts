import test from 'node:test'
import assert from 'node:assert/strict'
import { listenOnce } from '../src/speech.ts'
import { streamDecoder, speechUrl } from '../src/mixedSpeech.ts'
import { speechErrors } from '../src/streamContract.ts'

function fixture() {
  const wire: unknown[] = [],
    events: string[] = []
  const socket = {
    readyState: 0,
    bufferedAmount: 0,
    onopen: null as null | (() => void),
    onmessage: null as null | ((event: { data: string }) => void),
    onclose: null as null | (() => void),
    send: (item: unknown) => wire.push(item),
    close: () => {
      socket.readyState = 3
      events.push('close')
    },
  }
  const decoder = streamDecoder(
    16000,
    {
      draft: (s: string) => events.push('draft ' + s),
      final: (s: string) => events.push('final ' + s),
      error: (e: Error) => events.push(e.message),
    },
    () => socket as unknown as WebSocket,
  )
  const emit = (value: unknown) => socket.onmessage?.({ data: JSON.stringify(value) })
  const open = () => {
    socket.readyState = 1
    socket.onopen?.()
  }
  return { wire, events, decoder, emit, open, socket }
}
test('speech only connects back to the local app', () => {
  assert.equal(
    speechUrl(new URL('http://127.0.0.1:4190/?secret=test')),
    'ws://127.0.0.1:4190/api/tripkeep/speech',
  )
  assert.equal(speechUrl(new URL('https://localhost:5190')), 'wss://localhost:5190/api/tripkeep/speech')
  assert.throws(() => speechUrl(new URL('https://remote.example/')))
})
test('queue audio during connection and flush PCM before manual finish', () => {
  const { decoder, wire, events, open, emit } = fixture()
  decoder.write(new Float32Array([-1, 0, 0.5, 1]))
  decoder.finish()
  assert.deepEqual(wire, [])
  open()
  assert.equal(wire.length, 2)
  assert.deepEqual(Array.from(new Uint8Array(wire[0] as ArrayBuffer)), [0, 128, 0, 0, 0, 64, 255, 127])
  assert.equal(wire[1], 'finish')
  emit({ type: 'partial', text: '去' })
  emit({ type: 'final', text: '去墨大' })
  assert.deepEqual(events, ['final 去墨大'])
  decoder.close()
})
test('a cancelled cloud dictation discards queued audio, drafts and late finals', () => {
  const { decoder, wire, events, open, emit } = fixture()
  decoder.write(new Float32Array([0.1]))
  decoder.close()
  open()
  emit({ type: 'final', text: '去墨大' })
  assert.deepEqual(wire, [])
  assert.deepEqual(events, ['close'])
})
test('failure never upgrades a partial or shows a provider message', () => {
  const { decoder, events, open, emit } = fixture()
  open()
  emit({ type: 'partial', text: '去' })
  emit({ type: 'error', code: 'secret upstream message' })
  assert.deepEqual(events, ['draft 去', speechErrors.unavailable])
  decoder.close()
})
test('mixed speech needs explicit opt in and receives no hints or bookmark aliases', async () => {
  let local = 0,
    cloud = 0
  const o = {
    signal: new AbortController().signal,
    finish: new AbortController().signal,
    language: 'zh-CN',
    hints: ['private'],
    status(_label: string) {},
  }
  const device = async () => {
    local++
    return '本机'
  }
  const mixed = async (input: typeof o) => {
    cloud++
    assert.deepEqual(input.hints, [])
    return '去Box Hill。'
  }
  assert.equal(await listenOnce(o, undefined, device, mixed), '本机')
  assert.equal(cloud, 0)
  assert.equal(await listenOnce({ ...o, mixed: true }, undefined, device, mixed), '去Box Hill')
  assert.equal(cloud, 1)
  assert.equal(local, 1)
})
