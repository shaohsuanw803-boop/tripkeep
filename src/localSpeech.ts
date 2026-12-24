import { Model } from 'vosk-browser'
import { createCapture } from './capture.ts'

import { microphone } from './microphone.ts'
// The browser adapter is loaded on demand, after the user requests dictation.
export const dictate = createCapture({
  ...microphone(),
  model: () => new Model(new URL('/voice/zh-0.22.tar.gz', location.origin).href, -1),
})
