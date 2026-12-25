import { Model } from 'vosk-browser'
import { createCapture } from './capture.ts'
import { microphone } from './microphone.ts'
import type { VoiceOptions } from './speech.ts'

// One worker per language while warm. No model download or microphone access
// until a user asks to dictate. Do not reuse a Mandarin decoder for English.
const capture = (file: string) =>
  createCapture({
    ...microphone(),
    model: () => new Model(new URL('/voice/' + file, location.origin).href, -1),
  })
const mandarin = capture('zh-0.22.tar.gz')
const english = capture('en-0.15.tar.gz')
export function dictate(o: VoiceOptions) {
  return o.language === 'zh-CN' ? mandarin(o) : english(o)
}
