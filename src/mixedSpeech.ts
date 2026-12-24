import { record, type Sink, type Decoder } from './capture.ts'
import type { VoiceOptions } from './speech.ts'
import { microphone } from './microphone.ts'
import {
  maxAudioBytes,
  sampleRate,
  speechErrors,
  speechPath,
  speechProtocol,
  type SpeechError,
} from './streamContract.ts'

export function speechUrl(page: URL) {
  if (
    !['127.0.0.1', 'localhost', '[::1]'].includes(page.hostname) ||
    !['https:', 'http:'].includes(page.protocol)
  )
    throw new Error(speechErrors.unavailable)
  return (page.protocol === 'https:' ? 'wss://' : 'ws://') + page.host + speechPath
}

// Web Audio has already resampled the microphone to 16 kHz. Serialize the
// signed samples in the little-endian wire format required by the ASR API.
function pcm16(input: Float32Array) {
  const view = new DataView(new ArrayBuffer(input.length * 2))
  for (let i = 0; i < input.length; i++) {
    const x = Math.max(-1, Math.min(1, input[i]))
    view.setInt16(i * 2, Math.min(32767, Math.round(x * 32768)), true)
  }
  return view.buffer
}

export function streamDecoder(
  rate: number,
  sink: Sink,
  open = () => new WebSocket(speechUrl(new URL(location.href)), speechProtocol),
): Decoder {
  if (rate !== sampleRate) throw new Error(speechErrors.invalid)
  const socket = open()
  let closed = false,
    finishing = false,
    total = 0,
    settled = false
  const queue: ArrayBuffer[] = []
  function fail(code: SpeechError = 'unavailable') {
    if (closed || settled) return
    settled = true
    sink.error(new Error(speechErrors[code]))
  }
  function finish() {
    if (finishing || closed || settled) return
    finishing = true
    if (socket.readyState === 1) socket.send('finish')
  }
  socket.onopen = () => {
    if (closed || settled) return
    try {
      for (const buf of queue) socket.send(buf)
      queue.length = 0
      if (finishing) socket.send('finish')
    } catch {
      fail()
    }
  }
  socket.onerror = socket.onclose = () => fail()
  socket.onmessage = (e) => {
    if (closed || settled) return
    try {
      const msg = JSON.parse(e.data)
      if (msg?.type === 'error')
        return fail(Object.hasOwn(speechErrors, msg.code) ? msg.code : 'unavailable')
      if (typeof msg?.text !== 'string' || msg.text.length > 240) return fail('invalid')
      if (msg.type === 'partial') {
        if (!finishing) sink.draft(msg.text)
      } else if (msg.type === 'final' && msg.text.trim()) {
        settled = true
        sink.final(msg.text)
      } else fail('empty')
    } catch {
      fail()
    }
  }
  return {
    write: (data) => {
      if (closed || settled || finishing) return
      const buf = pcm16(data)
      total += buf.byteLength
      if (total > maxAudioBytes) return finish()
      if (socket.readyState === 0) queue.push(buf)
      else if (socket.readyState === 1) socket.send(buf)
      else fail()
    },
    finish,
    close: () => {
      if (closed) return
      closed = true
      queue.length = 0
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null
      socket.close()
    },
  }
}
export const dictateMixed = (o: VoiceOptions) =>
  record(o, microphone(), { mixed: true, decode: streamDecoder })
