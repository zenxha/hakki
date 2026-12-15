/**
 * AudioWorkletProcessor wrapping the bit-accurate Yamaha DX7 Mark I / Modern engine.
 * Supports sample-accurate scheduled note events, live MIDI triggers, and instant cutoff.
 */

import { Dx7SynthEngine } from './engine.js';

class Dx7WorkletProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.engine = new Dx7SynthEngine(sampleRate, 'mark1');
    this.queue = [];
    this.gain = 0.85;

    this.port.onmessage = (e) => {
      const msg = e.data;
      if (!msg || typeof msg !== 'object') return;

      switch (msg.type) {
        case 'patch':
          if (msg.patch) {
            this.engine.loadPatch(new Uint8Array(msg.patch));
          }
          break;
        case 'engineMode':
          this.engine.setEngineMode(msg.mode);
          break;
        case 'schedule':
          if (Array.isArray(msg.events)) {
            this.queue = msg.events.slice().sort(
              (a, b) => a.frame - b.frame || (a.kind === 'off' ? -1 : 1)
            );
          }
          break;
        case 'noteOn':
          this.engine.noteOn(msg.midi, msg.velocity ?? 100);
          break;
        case 'noteOff':
          this.engine.noteOff(msg.midi);
          break;
        case 'panic':
          this.queue = [];
          this.engine.panic();
          break;
        case 'clearQueue':
          this.queue = [];
          break;
      }
    };
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const ch0 = output[0];
    const frames = ch0.length;
    const blockStart = currentFrame;
    const blockEnd = blockStart + frames;

    let pos = 0;
    while (pos < frames) {
      const nowFrame = blockStart + pos;
      while (this.queue.length > 0 && this.queue[0].frame <= nowFrame) {
        const ev = this.queue.shift();
        if (ev.kind === 'on') {
          this.engine.noteOn(ev.midi, ev.velocity ?? 100);
        } else {
          this.engine.noteOff(ev.midi);
        }
      }

      const nextFrame =
        this.queue.length > 0 && this.queue[0].frame < blockEnd
          ? this.queue[0].frame
          : blockEnd;
      const chunk = Math.max(1, Math.min(frames - pos, nextFrame - nowFrame));
      this.engine.render(ch0, chunk, pos);
      pos += chunk;
    }

    const g = this.gain;
    if (g !== 1) {
      for (let i = 0; i < frames; i++) {
        ch0[i] *= g;
      }
    }

    // Copy mono DX7 output to any additional output channels
    for (let c = 1; c < output.length; c++) {
      output[c].set(ch0);
    }

    return true;
  }
}

registerProcessor('dx7-worklet-processor', Dx7WorkletProcessor);
