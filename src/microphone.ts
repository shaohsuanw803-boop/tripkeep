import type { MicrophoneHost } from './capture.ts'
import { sampleRate } from './streamContract.ts'
export function microphone(): MicrophoneHost {
  return {
    page: document,
    view: window,
    media: () =>
      navigator.mediaDevices.getUserMedia({
        video: false,
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      }),
    context: () => new AudioContext({ sampleRate }),
    processor: (audio) =>
      new AudioWorkletNode(audio, 'tripkeep-mic', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      }),
  }
}
