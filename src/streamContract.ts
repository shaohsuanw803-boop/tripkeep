import { tr } from './language.ts'
// One user gesture, one sentence of little-endian 16-bit mono PCM.
export const speechPath = '/api/tripkeep/speech'
export const speechProtocol = 'tripkeep.speech.v1'
export const sampleRate = 16_000
export const speechMs = 12_000
export const maxAudioBytes = sampleRate * 2 * (speechMs / 1000)
export const maxFrame = 4096
export const speechErrors = {
  invalid: tr('Couldn’t read this audio. Try again.', '语音格式异常，请重新说一次。'),
  unavailable: tr(
    'Qwen voice is unavailable. Try typing or turn off bilingual voice.',
    '千问听写暂不可用。可以打字，或关闭中英混合听写。',
  ),
  timeout: tr('Qwen timed out. Try again or type.', '千问听写超时，请重试或改用文字。'),
  empty: tr('I didn’t catch that. Try again or type.', '没有听清，请再说一次或改用文字。'),
  busy: tr('Qwen voice is busy. Try again shortly.', '千问听写繁忙，请稍后再试。'),
  access: tr(
    'Check voice access for your Qwen Beijing account.',
    '千问语音未获授权，请检查北京平台的语音权限。',
  ),
} as const
export type SpeechError = keyof typeof speechErrors
export type Transcript =
  { type: 'partial' | 'final'; text: string } | { type: 'error'; code: SpeechError }
