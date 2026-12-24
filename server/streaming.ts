import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocket, WebSocketServer } from 'ws'
import {
  maxAudioBytes,
  maxFrame,
  sampleRate,
  speechMs,
  speechPath,
  speechProtocol,
  type SpeechError,
  type Transcript,
} from '../src/streamContract.ts'

type Account = { provider: string; key: string }
type Usage = { duration: number; input_tokens: number; output_tokens: number }
export type SpeechOptions = {
  server: {
    on(
      event: 'upgrade',
      listener: (request: IncomingMessage, socket: Duplex, head: Buffer) => void,
    ): unknown
    on(event: 'close', listener: () => void): unknown
  }
  connect?: (key: string) => WebSocket
  onUsage?: (count: Usage) => void
}
const endpoint = 'wss://cn-beijing.maas.qianwenaiapi.com/api-ws/v1/inference'
function connect(key: string) {
  return new WebSocket(endpoint, {
    headers: { Authorization: 'Bearer ' + key },
    perMessageDeflate: false,
    followRedirects: false,
    handshakeTimeout: 7500,
    maxPayload: 128 * 1024,
  })
}

// Bias every session identically. No route, microphone hints, contacts, history or
// favourites are ever added to this short public Melbourne vocabulary.
const vocabulary = Object.fromEntries(
  [
    'Melbourne Central',
    'Southern Cross',
    'Flinders Street',
    'Box Hill',
    'Caulfield',
    'Clayton',
    'Monash',
    'RMIT',
    'Parkville',
    '墨大',
    '墨尔本大学',
    'University of Melbourne',
    'Richmond',
    'Docklands',
    'St Kilda',
    'Footscray',
    'Fitzroy',
    'Carlton',
    'UniMelb',
    'State Library Victoria',
  ].map((name) => [name, 3]),
)
function providerError(code: unknown): SpeechError {
  if (typeof code !== 'string') return 'unavailable'
  if (/auth|denied|permission|apikey/iu.test(code)) return 'access'
  if (/throttl|limit|quota|busy/iu.test(code)) return 'busy'
  return 'unavailable'
}

// Hold a bounded prefix during the TLS handshake. Neither side can supply a
// URL, model, region, arbitrary prompt or credentials. No redial/rebilling.
function transcribe(
  client: WebSocket,
  up: WebSocket,
  valid: () => boolean,
  release: () => void,
  onUsage?: SpeechOptions['onUsage'],
) {
  const id = randomUUID().replaceAll('-', '')
  const queue: Buffer[] = []
  let bytes = 0,
    ready = false,
    finishing = false,
    closed = false,
    sentFinish = false
  let final = ''
  let timer: ReturnType<typeof setTimeout>
  const lifetime = setTimeout(() => fail('timeout'), speechMs + 4800)
  function arm(ms: number) {
    clearTimeout(timer)
    timer = setTimeout(() => fail('timeout'), ms)
  }
  function send(event: Transcript) {
    if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(event))
  }
  function close() {
    if (closed) return
    closed = true
    clearTimeout(timer)
    clearTimeout(lifetime)
    queue.length = 0
    release()
    if (up.readyState === WebSocket.OPEN && sentFinish && final) up.close()
    else if (up.readyState !== WebSocket.CLOSED) up.terminate()
    if (client.readyState === WebSocket.OPEN) client.close()
  }
  function fail(code: SpeechError) {
    if (closed) return
    if (!final) send({ type: 'error', code })
    close()
  }
  function allowed() {
    if (!closed && !valid()) fail('unavailable')
    return !closed
  }
  function control(action: 'run-task' | 'finish-task') {
    if (up.readyState !== WebSocket.OPEN) return fail('unavailable')
    const payload =
      action === 'run-task'
        ? {
            task_group: 'audio',
            task: 'asr',
            function: 'recognition',
            model: 'qwen-audio-3.1-asr-flash-streaming',
            parameters: {
              format: 'pcm',
              sample_rate: sampleRate,
              vad_model: 'far_field_meeting_16k',
              max_sentence_silence: 720,
              vocabulary,
            },
            input: {},
          }
        : { input: {} }
    up.send(JSON.stringify({ header: { action, task_id: id, streaming: 'duplex' }, payload }))
  }
  function finish() {
    finishing = true
    if (!ready || sentFinish) return
    sentFinish = true
    arm(3500)
    control('finish-task')
  }
  client.on('error', close)
  client.on('close', () => {
    if (!final) close()
  })
  client.on('message', (data, binary) => {
    if (!allowed() || finishing) return
    if (!binary) {
      if (data.toString() !== 'finish') return fail('invalid')
      if (!bytes) return fail('empty')
      return finish()
    }
    if (
      !Buffer.isBuffer(data) ||
      !data.length ||
      data.length > maxFrame ||
      data.length % 2 ||
      bytes + data.length > maxAudioBytes
    )
      return fail('invalid')
    bytes += data.length
    if (!ready) queue.push(data)
    else if (up.readyState === WebSocket.OPEN) up.send(data)
    else return fail('unavailable')
    if (bytes === maxAudioBytes) finish()
  })
  up.on('error', (e) => fail(/timed out|timeout/iu.test(e.message) ? 'timeout' : 'unavailable'))
  up.on('close', () => fail('unavailable'))
  up.on('unexpected-response', (_, res) => {
    const code = res.statusCode
    res.destroy()
    fail(code === 401 || code === 403 ? 'access' : code === 429 ? 'busy' : 'unavailable')
  })
  up.on('open', () => {
    if (allowed()) control('run-task')
  })
  up.on('message', (raw, binary) => {
    if (!allowed()) return
    try {
      if (binary) return fail('unavailable')
      const { header: h, payload: p } = JSON.parse(raw.toString())
      if (h?.event === 'task-failed') return fail(providerError(h.error_code))
      if (h?.task_id !== id) return fail('unavailable')
      if (h.event === 'task-started') {
        if (ready) return fail('unavailable')
        ready = true
        clearTimeout(timer)
        for (const pcm of queue) up.send(pcm)
        queue.length = 0
        if (finishing) finish()
      } else if (h.event === 'result-generated' && ready) {
        const s = p?.output?.sentence
        if (!s || s.heartbeat || s.sentence_begin || final) return
        if (typeof s.text !== 'string' || s.text.length > 240) return fail('invalid')
        if (s.sentence_end === true && s.text.trim()) {
          final = s.text.trim()
          // A single-utterance UI may render a committed sentence immediately. Keep
          // only the upstream task alive briefly to drain its finish/usage frame.
          send({ type: 'final', text: final })
          finish()
        } else if (!finishing) send({ type: 'partial', text: s.text })
      } else if (h.event === 'task-finished' && ready) {
        const u = p?.usage
        if (
          onUsage &&
          u &&
          [u.duration, u.input_tokens, u.output_tokens].every((n) => Number.isFinite(n) && n >= 0)
        )
          onUsage({ duration: u.duration, input_tokens: u.input_tokens, output_tokens: u.output_tokens })
        if (!final) return fail('empty')
        close()
      }
    } catch {
      fail('unavailable')
    }
  })
  arm(8000)
  return close
}

// Only attach to a real loopback server. Vite owns all other upgrade paths.
export function attachSpeech(
  options: SpeechOptions,
  loopback: (request: IncomingMessage) => boolean,
  account: () => Account | undefined,
) {
  const bridge = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    perMessageDeflate: false,
    maxPayload: maxFrame,
  })
  let active: (() => void) | undefined
  const attempts: number[] = []
  const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (req.url?.split('?')[0] !== speechPath) return
    const config = account()
    const now = Date.now()
    while (attempts.length && attempts[0] <= now - 60_000) attempts.shift()
    if (
      req.url !== speechPath ||
      req.method !== 'GET' ||
      !req.headers.origin ||
      !loopback(req) ||
      req.headers['sec-websocket-protocol'] !== speechProtocol ||
      !config ||
      config.provider !== 'qianwen-cn' ||
      active ||
      attempts.length >= 12
    ) {
      socket.destroy()
      return
    }
    bridge.handleUpgrade(req, socket, head, (client) => {
      attempts.push(now)
      try {
        const up = (options.connect ?? connect)(config.key)
        active = transcribe(
          client,
          up,
          () => config === account(),
          () => {
            active = undefined
          },
          options.onUsage,
        )
      } catch {
        client.on('error', () => {})
        client.close()
      }
    })
  }
  options.server.on('upgrade', upgrade)
  options.server.on('close', () => {
    active?.()
    bridge.close()
  })
  return () => active?.()
}
