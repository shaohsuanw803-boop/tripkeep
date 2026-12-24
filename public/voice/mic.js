// This worklet only posts mono samples to the page. The chosen decoder handles them.
class TripkeepMic extends AudioWorkletProcessor {
  constructor() {
    super()
    this.next = new Float32Array(1024)
    this.size = 0
  }
  process(inputs) {
    const channel = inputs[0]?.[0]
    if (channel)
      for (let i = 0; i < channel.length; i++) {
        this.next[this.size++] = channel[i]
        if (this.size === this.next.length) {
          this.port.postMessage(this.next, [this.next.buffer])
          this.next = new Float32Array(1024)
          this.size = 0
        }
      }
    return true
  }
}
registerProcessor('tripkeep-mic', TripkeepMic)
