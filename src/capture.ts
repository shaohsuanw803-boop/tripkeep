import { tr } from './language.ts'
import { speechMs } from './streamContract.ts'
import type { Model } from 'vosk-browser'
import { previewFor, type VoiceOptions } from './speech.ts'

export type CaptureHost = {
  model: () => Model
  media: () => Promise<MediaStream>
  context: () => AudioContext
  processor: (audio: AudioContext) => AudioWorkletNode
  page: EventTarget & { readonly hidden: boolean }
  view: EventTarget
}

// A failed cleanup step must not mask the original result or skip other devices.
function safely(action: () => void) {
  try {
    action()
    return true
  } catch {
    return false
  }
}

function stopTracks(stream: MediaStream) {
  let tracks: MediaStreamTrack[] = []
  if (
    !safely(() => {
      tracks = stream.getTracks()
    })
  )
    safely(() => {
      tracks = stream.getAudioTracks()
    })
  for (const track of tracks) safely(() => track.stop())
}

const modelError = () =>
  new Error(
    tr(
      'Couldn’t load offline voice. Reconnect and tap the voice button again.',
      '离线语音包加载失败，请联网后重试。',
    ),
  )

function load(model: Model) {
  let cancel!: () => void
  const ready = new Promise<Model>((resolve, reject) => {
    let settled = false
    function finish(ok: boolean) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (ok) resolve(model)
      else reject(modelError())
    }
    cancel = () => finish(false)
    const timer = setTimeout(cancel, 45_000)
    try {
      model.on('error', cancel)
      model.on('load', (msg) => finish(msg.event === 'load' && msg.result))
    } catch {
      cancel()
    }
  })
  return {
    model,
    ready,
    cancel,
    users: 0,
    discard: false,
    idle: undefined as ReturnType<typeof setTimeout> | undefined,
  }
}

function permissionError(e: unknown) {
  const name = (e as Error)?.name
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return tr(
      'Microphone blocked. Allow it for this site, then try again.',
      '未获麦克风权限，可以直接输入文字。',
    )
  if (name === 'NotFoundError' || name === 'NotReadableError')
    return tr('No microphone found.', '找不到可用的麦克风。')
  return tr('Voice input is unavailable. Try typing.', '无法使用本机语音，请改用文字。')
}

// Share only the acoustic model. A cancelled request has no authority to
// listen later, and its cleanup must not tear down another active request.
export function createCapture(host: CaptureHost) {
  type Entry = ReturnType<typeof load>
  let warm: Entry | undefined
  function acquire() {
    const entry = (warm ??= load(host.model()))
    clearTimeout(entry.idle)
    entry.users++
    return entry
  }
  function release(entry: Entry, discard: boolean) {
    entry.discard ||= discard
    if (--entry.users > 0) return
    function dispose() {
      if (entry !== warm) return
      warm = undefined
      entry.cancel()
      safely(() => entry.model.terminate())
    }
    if (entry.discard) dispose()
    else entry.idle = setTimeout(dispose, 60_000)
  }

  return function dictate(o: VoiceOptions) {
    let entry: Entry | undefined
    let model: Model
    return record(o, host, {
      prepare: async () => {
        entry = acquire()
        model = await entry.ready
      },
      release: (discard) => {
        if (entry) release(entry, discard)
      },
      decode: (rate, sink) => {
        const rec = new model.KaldiRecognizer(rate)
        rec.on('partialresult', (e) => {
          if (e.event === 'partialresult') sink.draft(e.result.partial || '')
        })
        rec.on('result', (e) => {
          if (e.event === 'result') sink.final(e.result.text?.trim() || '')
        })
        rec.on('error', () =>
          sink.error(
            new Error(tr('Voice input stopped. Please try again.', '本机识别未完成，请重试。')),
          ),
        )
        return {
          write: (data) => rec.acceptWaveformFloat(data, rate),
          finish: () => rec.retrieveFinalResult(),
          close: () => rec.remove(),
        }
      },
    })
  }
}

export type MicrophoneHost = Omit<CaptureHost, 'model'>
export type Sink = {
  draft: (text: string) => void
  final: (text: string) => void
  error: (e: Error) => void
}
export type Decoder = { write: (data: Float32Array) => void; finish: () => void; close: () => void }
type Engine = {
  prepare?: () => Promise<void>
  release?: (discard: boolean) => void
  decode: (rate: number, sink: Sink) => Decoder
  mixed?: boolean
}

// The two recognizers share the same cancellation, microphone and page lifecycle.
export function record(o: VoiceOptions, host: MicrophoneHost, engine: Engine) {
  return new Promise<string>((resolve, reject) => {
    const listeners = new AbortController()
    const options = { signal: listeners.signal }
    let finished = false,
      stopping = false
    let decoder: Decoder | undefined
    let stream: MediaStream | undefined, audio: AudioContext | undefined
    let input: MediaStreamAudioSourceNode | undefined, worklet: AudioWorkletNode | undefined
    let timer: ReturnType<typeof setTimeout>

    function releaseAudio() {
      if (stream) stopTracks(stream)
      stream = undefined
      const node = worklet
      if (node) {
        safely(() => {
          node.port.onmessage = null
        })
        safely(() => {
          node.port.onmessageerror = null
        })
        safely(() => {
          node.onprocessorerror = null
        })
        safely(() => node.port.close())
        safely(() => node.disconnect())
      }
      safely(() => input?.disconnect())
      safely(() => {
        if (audio && audio.state !== 'closed') void audio.close().catch(() => {})
      })
      input = undefined
      worklet = undefined
      audio = undefined
    }

    function done(text = '', error?: Error) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      releaseAudio()
      listeners.abort()
      const removed = safely(() => decoder?.close())
      decoder = undefined
      engine.release?.(!!error || !removed)
      if (error) reject(error)
      else resolve(text)
    }
    const cancel = () => done('', new DOMException(tr('Cancelled', '取消'), 'AbortError'))
    const failed = () =>
      done(
        '',
        new Error(
          engine.mixed
            ? tr('Bilingual dictation stopped. Try again.', '中英听写未完成，请重试。')
            : tr('Voice input stopped. Please try again.', '本机识别未完成，请重试。'),
        ),
      )
    function stop() {
      if (finished || stopping) return
      if (!decoder) return cancel()
      stopping = true
      clearTimeout(timer)
      releaseAudio()
      // Final recognition needs the decoder, never the microphone.
      timer = setTimeout(
        () =>
          engine.mixed
            ? done(
                '',
                new Error(tr('Qwen timed out. Try again or type.', '千问听写超时，请重试或改用文字。')),
              )
            : done(),
        engine.mixed ? 9000 : 3500,
      )
      try {
        o.status(tr('Transcribing…', '正在识别…'))
        decoder?.finish()
      } catch {
        failed()
      }
    }

    async function start() {
      if (o.signal.aborted || o.finish.aborted || host.page.hidden) return cancel()
      o.signal.addEventListener('abort', cancel, options)
      o.finish.addEventListener('abort', stop, options)
      host.view.addEventListener('pagehide', cancel, options)
      host.page.addEventListener(
        'visibilitychange',
        () => {
          if (host.page.hidden) cancel()
        },
        options,
      )
      try {
        if (engine.prepare) await engine.prepare()
      } catch {
        return done('', modelError())
      }
      if (finished) return
      o.status(tr('Waiting for microphone access…', '等待麦克风权限…'))
      if (finished) return
      timer = setTimeout(
        () =>
          done('', new Error(tr('Microphone access timed out. Try again.', '启用麦克风超时，请重试。'))),
        30_000,
      )
      const source = await host.media()
      if (finished) return stopTracks(source)
      stream = source
      const tracks = source.getAudioTracks()
      if (!tracks.length || tracks.some((track) => track.readyState === 'ended'))
        return done('', new Error(tr('No microphone found.', '找不到可用的麦克风。')))
      for (const track of tracks) {
        track.addEventListener('ended', stop, options)
      }
      audio = host.context()
      await audio.audioWorklet.addModule('./voice/mic.js')
      if (finished) return
      await audio.resume()
      if (finished) return
      const rate = audio.sampleRate
      const preview = previewFor(o)
      const rec = (decoder = engine.decode(rate, {
        draft: (text) => {
          if (!finished && !stopping) preview(text)
        },
        final: (text) => {
          if (!finished && (text || stopping)) done(text)
        },
        error: (error) => done('', error),
      }))
      input = audio.createMediaStreamSource(source)
      const processor = (worklet = host.processor(audio))
      processor.onprocessorerror = failed
      processor.port.onmessageerror = failed
      processor.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
        if (finished || stopping) return
        try {
          rec.write(data)
        } catch {
          failed()
        }
      }
      input.connect(processor)
      // The worklet writes silence to its output.
      processor.connect(audio.destination)
      clearTimeout(timer)
      timer = setTimeout(stop, speechMs)
      o.status(
        engine.mixed
          ? tr('Listening · Qwen', '正在听 · 千问中英听写')
          : tr('Listening · Tap ■ to finish', '正在听，说完可点 ■'),
      )
    }
    void start().catch((e) => done('', new Error(permissionError(e))))
  })
}
