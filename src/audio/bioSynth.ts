import type { VocalProfile } from '../procgen/genome';

class BioSynthEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;

  unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 0.6;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Stepped 4-bit-ish LFSR feel for retro grit
    let hold = 0;
    for (let i = 0; i < length; i++) {
      if (i % 6 === 0) {
        hold = Math.random() * 2 - 1;
      }
      data[i] = hold;
    }
    return buffer;
  }

  playCreatureCry(vocal: VocalProfile, volume = 0.16): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;

    const now = ctx.currentTime + 0.01;
    const gap = vocal.chirpDuration * 1.35;

    for (let i = 0; i < vocal.chirps; i++) {
      const start = now + i * gap;
      const end = start + vocal.chirpDuration;
      const pitchShift = i === 0 ? 1 : 1 + (i % 2 === 1 ? 0.12 : -0.08);

      // Main retro tone oscillator
      const osc = ctx.createOscillator();
      osc.type = vocal.waveform;
      osc.frequency.setValueAtTime(Math.max(55, vocal.baseFreq * pitchShift), start);
      osc.frequency.exponentialRampToValueAtTime(Math.max(55, vocal.endFreq * pitchShift), end);

      if (vocal.vibratoHz > 1) {
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        lfo.frequency.setValueAtTime(vocal.vibratoHz, start);
        lfoGain.gain.setValueAtTime(vocal.baseFreq * 0.08, start);
        lfo.connect(lfoGain).connect(osc.frequency);
        lfo.start(start);
        lfo.stop(end);
      }

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2600, start);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(volume, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);

      osc.connect(filter).connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(end + 0.01);

      // Optional noise channel layer
      if (this.noiseBuffer && vocal.noiseMix > 0.05) {
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const nFilter = ctx.createBiquadFilter();
        nFilter.type = 'bandpass';
        nFilter.frequency.setValueAtTime(Math.min(4000, vocal.baseFreq * 2.2), start);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(volume * vocal.noiseMix * 0.55, start);
        nGain.gain.exponentialRampToValueAtTime(0.0001, end);

        noise.connect(nFilter).connect(nGain).connect(ctx.destination);
        noise.start(start);
        noise.stop(end + 0.01);
      }
    }
  }

  playScanPing(progress: number): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520 + progress * 480, now);
    gain.gain.setValueAtTime(0.04, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
    osc.connect(gain).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  playDiscoveryChime(): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    const now = ctx.currentTime + 0.01;
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.065;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.06, start);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.17);
    });
  }
}

export const bioSynth = new BioSynthEngine();
