// Hands the mic's samples to the page in blocks of 2048 (AudioWorklet; ScriptProcessorNode is deprecated), for the Ear
// tab's recorder. With processorOptions { stamp: true } each block comes as { t, x }, t being the context time of its
// first sample, so a rhythm run's recording can be lined up with the click.
class Tap extends AudioWorkletProcessor {
  constructor(o) { super(); this.buf = new Float32Array(2048); this.n = 0; this.stamp = !!(o && o.processorOptions && o.processorOptions.stamp); this.t = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) for (let i = 0; i < ch.length; i++) {
      if (!this.n) this.t = (currentFrame + i) / sampleRate;
      this.buf[this.n++] = ch[i];
      if (this.n === this.buf.length) { const x = this.buf.slice(0); this.port.postMessage(this.stamp ? { t: this.t, x } : x); this.n = 0; }
    }
    return true;
  }
}
registerProcessor("fc-tap", Tap);
