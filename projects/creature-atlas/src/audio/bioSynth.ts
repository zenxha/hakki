import type { VocalProfile } from '../procgen/genome';

export interface SpatialAudioOptions {
  pos: [number, number, number];
  refDistance?: number;
  maxDistance?: number;
  rolloffFactor?: number;
  /** When false, sounds beyond `maxDistance` remain spatialized & muffled at a floor gain instead of culling. */
  cullOutsideMaxDist?: boolean;
  minGainFloor?: number;
}

export function getCreatureAcousticRange(
  effectiveScale: number,
  isGargantuan: boolean,
): { refDistance: number; maxDistance: number; rolloff: number } {
  const s = Math.max(0.3, effectiveScale);
  if (isGargantuan) {
    return {
      refDistance: Math.min(30, 18 + s * 1.4),
      maxDistance: Math.min(180, 125 + s * 6.5),
      rolloff: 0.82,
    };
  }
  return {
    refDistance: Math.min(16, 2.8 + Math.pow(s, 0.9) * 3.2),
    maxDistance: Math.min(96, 20 + Math.pow(s, 0.85) * 24),
    rolloff: 1.12,
  };
}

class BioSynthEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private guitarCurve: Float32Array<ArrayBuffer> | null = null;
  private muted = false;
  private volume = 0.85;
  private masterGain: GainNode | null = null;
  private listenerPos: [number, number, number] = [0, 0, 0];

  unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(muted ? 0 : this.volume, this.ctx.currentTime);
    }
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setValueAtTime(this.volume, this.ctx.currentTime);
    }
  }

  getVolume(): number {
    return this.volume;
  }

  private get out(): AudioNode {
    return this.masterGain ?? this.ctx!.destination;
  }

  /** Syncs the WebAudio 3D HRTF listener with the camera's world position & orientation. */
  updateListener(
    x: number,
    y: number,
    z: number,
    fx: number,
    fy: number,
    fz: number,
    ux = 0,
    uy = 1,
    uz = 0,
  ): void {
    if (
      !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) ||
      !Number.isFinite(fx) || !Number.isFinite(fy) || !Number.isFinite(fz) ||
      !Number.isFinite(ux) || !Number.isFinite(uy) || !Number.isFinite(uz)
    ) {
      return;
    }
    this.listenerPos[0] = x;
    this.listenerPos[1] = y;
    this.listenerPos[2] = z;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const listener = ctx.listener;
    if (!listener) return;
    if (listener.positionX) {
      listener.positionX.value = x;
      listener.positionY.value = y;
      listener.positionZ.value = z;
      listener.forwardX.value = fx;
      listener.forwardY.value = fy;
      listener.forwardZ.value = fz;
      listener.upX.value = ux;
      listener.upY.value = uy;
      listener.upZ.value = uz;
    } else {
      const legacy = listener as unknown as {
        setPosition?: (px: number, py: number, pz: number) => void;
        setOrientation?: (
          ofX: number, ofY: number, ofZ: number,
          ouX: number, ouY: number, ouZ: number,
        ) => void;
      };
      legacy.setPosition?.(x, y, z);
      legacy.setOrientation?.(fx, fy, fz, ux, uy, uz);
    }
  }

  /**
   * Creates a 3D HRTF-panned output bus for a world-space sound, or returns `null` if out of hearing range.
   * Applies distance fade near `maxDistance` and realistic low-pass muffling underwater / across water surface.
   * Callers should attach `cleanup` to the `onended` handler of the longest-running source node.
   */
  private createSpatialOut(
    spatial?: SpatialAudioOptions,
  ): { dest: AudioNode; gainScale: number; cleanup: () => void } | null {
    const ctx = this.ctx;
    if (!ctx) return null;
    const noop = () => {};
    if (!spatial) return { dest: this.out, gainScale: 1.0, cleanup: noop };

    const [sx, sy, sz] = spatial.pos;
    const [lx, ly, lz] = this.listenerPos;
    if (
      !Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz) ||
      !Number.isFinite(lx) || !Number.isFinite(ly) || !Number.isFinite(lz)
    ) {
      return null;
    }

    const dx = sx - lx;
    const dy = sy - ly;
    const dz = sz - lz;
    const dist = Math.hypot(dx, dy, dz);
    if (!Number.isFinite(dist)) return null;

    const maxDist = Math.max(1, Number.isFinite(spatial.maxDistance) ? (spatial.maxDistance as number) : 60);
    const cull = spatial.cullOutsideMaxDist !== false;
    if (cull && dist > maxDist) return null;

    const floorGain = Math.max(0.001, spatial.minGainFloor ?? 0.001);
    const fadeStart = maxDist * 0.72;
    const clampedDist = Math.min(dist, maxDist);
    const edgeFade =
      clampedDist > fadeStart
        ? Math.max(floorGain, 1 - (clampedDist - fadeStart) / Math.max(1, maxDist - fadeStart))
        : 1.0;

    // For non-culled distant global events, clamp panner distance so direction & muffling stay intact smoothly
    let px = sx;
    let py = sy;
    let pz = sz;
    if (!cull && dist > maxDist && dist > 0.001) {
      const s = maxDist / dist;
      px = lx + dx * s;
      py = ly + dy * s;
      pz = lz + dz * s;
    }

    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = Math.max(0.1, Number.isFinite(spatial.refDistance) ? (spatial.refDistance as number) : 6);
    panner.maxDistance = maxDist;
    panner.rolloffFactor = Math.max(0, Number.isFinite(spatial.rolloffFactor) ? (spatial.rolloffFactor as number) : 1.1);
    if (panner.positionX) {
      panner.positionX.setValueAtTime(px, ctx.currentTime);
      panner.positionY.setValueAtTime(py, ctx.currentTime);
      panner.positionZ.setValueAtTime(pz, ctx.currentTime);
    } else {
      (panner as unknown as { setPosition?: (x: number, y: number, z: number) => void }).setPosition?.(px, py, pz);
    }
    panner.connect(this.out);

    // Subtle underwater / air-water boundary acoustic muffling
    const listenerUw = ly < 0;
    const soundUw = sy < 0;
    if (listenerUw || soundUw) {
      const muffle = ctx.createBiquadFilter();
      muffle.type = 'lowpass';
      const crossingSurface = listenerUw !== soundUw;
      muffle.frequency.setValueAtTime(crossingSurface ? 520 : 1250, ctx.currentTime);
      muffle.connect(panner);
      const cleanup = () => {
        try {
          muffle.disconnect();
          panner.disconnect();
        } catch {
          // Already disconnected
        }
      };
      return { dest: muffle, gainScale: edgeFade * (crossingSurface ? 0.58 : 0.92), cleanup };
    }

    const cleanup = () => {
      try {
        panner.disconnect();
      } catch {
        // Already disconnected
      }
    };
    return { dest: panner, gainScale: edgeFade, cleanup };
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

  playCreatureCry(vocal: VocalProfile, volume = 0.16, spatial?: SpatialAudioOptions): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;

    const routed = this.createSpatialOut(spatial);
    if (!routed) return;
    const dest = routed.dest;
    const effVol = Math.max(0.001, volume * routed.gainScale);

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
      gain.gain.linearRampToValueAtTime(effVol, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);

      osc.connect(filter).connect(gain).connect(dest);
      osc.start(start);
      osc.stop(end + 0.01);
      if (i === vocal.chirps - 1) {
        osc.onended = routed.cleanup;
      }

      // Optional noise channel layer
      if (this.noiseBuffer && vocal.noiseMix > 0.05) {
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const nFilter = ctx.createBiquadFilter();
        nFilter.type = 'bandpass';
        nFilter.frequency.setValueAtTime(Math.min(4000, vocal.baseFreq * 2.2), start);
        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(effVol * vocal.noiseMix * 0.55, start);
        nGain.gain.exponentialRampToValueAtTime(0.0001, end);

        noise.connect(nFilter).connect(nGain).connect(dest);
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
    osc.connect(gain).connect(this.out);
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
      osc.connect(gain).connect(this.out);
      osc.start(start);
      osc.stop(start + 0.17);
    });
  }

  playSwordSlash(): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.16);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
    osc.connect(gain).connect(this.out);
    osc.start(now);
    osc.stop(now + 0.18);

    if (this.noiseBuffer) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2400, now);
      filter.frequency.exponentialRampToValueAtTime(650, now + 0.15);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.18, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      n.connect(filter).connect(ng).connect(this.out);
      n.start(now);
      n.stop(now + 0.17);
    }
  }

  playShotgunBlast(): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;

    // Punchy low-end kick
    const thump = ctx.createOscillator();
    const tGain = ctx.createGain();
    thump.type = 'triangle';
    thump.frequency.setValueAtTime(170, now);
    thump.frequency.exponentialRampToValueAtTime(38, now + 0.18);
    tGain.gain.setValueAtTime(0.32, now);
    tGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
    thump.connect(tGain).connect(this.out);
    thump.start(now);
    thump.stop(now + 0.21);

    // Wide noise crack
    if (this.noiseBuffer) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(3400, now);
      filter.frequency.exponentialRampToValueAtTime(420, now + 0.24);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.28, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);
      n.connect(filter).connect(ng).connect(this.out);
      n.start(now);
      n.stop(now + 0.26);
    }
  }

  playBazookaLaunch(): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(95, now);
    osc.frequency.exponentialRampToValueAtTime(240, now + 0.24);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    osc.connect(gain).connect(this.out);
    osc.start(now);
    osc.stop(now + 0.27);

    if (this.noiseBuffer) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(900, now);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.22, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
      n.connect(filter).connect(ng).connect(this.out);
      n.start(now);
      n.stop(now + 0.29);
    }
  }

  playExplosion(pos?: [number, number, number]): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const routed = this.createSpatialOut(
      pos ? { pos, refDistance: 16, maxDistance: 145, rolloffFactor: 0.9 } : undefined,
    );
    if (!routed) return;
    const dest = routed.dest;
    const gs = routed.gainScale;
    const now = ctx.currentTime;

    const sub = ctx.createOscillator();
    const sGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(125, now);
    sub.frequency.exponentialRampToValueAtTime(26, now + 0.55);
    sGain.gain.setValueAtTime(0.45 * gs, now);
    sGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.58);
    sub.connect(sGain).connect(dest);
    sub.start(now);
    sub.stop(now + 0.6);
    sub.onended = routed.cleanup;

    if (this.noiseBuffer) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1800, now);
      filter.frequency.exponentialRampToValueAtTime(160, now + 0.55);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.38 * gs, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.56);
      n.connect(filter).connect(ng).connect(dest);
      n.start(now);
      n.stop(now + 0.58);
    }
  }

  playHitImpact(heavy = false, pos?: [number, number, number]): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const routed = this.createSpatialOut(
      pos ? { pos, refDistance: 6, maxDistance: 56, rolloffFactor: 1.05 } : undefined,
    );
    if (!routed) return;
    const dest = routed.dest;
    const gs = routed.gainScale;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(heavy ? 180 : 280, now);
    osc.frequency.exponentialRampToValueAtTime(55, now + 0.09);
    gain.gain.setValueAtTime((heavy ? 0.16 : 0.09) * gs, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
    osc.connect(gain).connect(dest);
    osc.start(now);
    osc.stop(now + 0.11);
    osc.onended = routed.cleanup;
  }

  playWaterSplash(entering: boolean, pos?: [number, number, number]): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuffer) return;
    const routed = this.createSpatialOut(
      pos ? { pos, refDistance: 6, maxDistance: 46, rolloffFactor: 1.1 } : undefined,
    );
    if (!routed) return;
    const dest = routed.dest;
    const gs = routed.gainScale;
    const now = ctx.currentTime;
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(entering ? 700 : 1200, now);
    filter.frequency.exponentialRampToValueAtTime(entering ? 320 : 650, now + 0.25);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.16 * gs, now);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    n.connect(filter).connect(ng).connect(dest);
    n.start(now);
    n.stop(now + 0.3);
    n.onended = routed.cleanup;
  }

  playGrappleFire(latched: boolean, pos?: [number, number, number]): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;

    const routed = this.createSpatialOut(
      latched && pos ? { pos, refDistance: 8, maxDistance: 68, rolloffFactor: 1.0 } : undefined,
    );
    const latchDest = routed?.dest ?? this.out;
    const latchScale = routed?.gainScale ?? 1.0;

    if (!latched) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(180, now + 0.08);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
      osc.connect(gain).connect(this.out);
      osc.start(now);
      osc.stop(now + 0.13);
      return;
    }

    if (routed) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(860, now + 0.08);
      gain.gain.setValueAtTime(0.14 * latchScale, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
      osc.connect(gain).connect(latchDest);
      osc.start(now);
      osc.stop(now + 0.13);

      const snap = ctx.createOscillator();
      const sGain = ctx.createGain();
      snap.type = 'square';
      snap.frequency.setValueAtTime(620, now + 0.055);
      snap.frequency.exponentialRampToValueAtTime(240, now + 0.13);
      sGain.gain.setValueAtTime(0.12 * latchScale, now + 0.055);
      sGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
      snap.connect(sGain).connect(latchDest);
      snap.start(now + 0.055);
      snap.stop(now + 0.15);
      snap.onended = routed.cleanup;
    }
  }

  playGrappleRelease(): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(190, now + 0.09);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
    osc.connect(gain).connect(this.out);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  private getGuitarCurve(): Float32Array<ArrayBuffer> {
    if (!this.guitarCurve) {
      const n = 512;
      const curve = new Float32Array(new ArrayBuffer(n * 4));
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / (n - 1) - 1;
        // Asymmetric warm tube overdrive saturation
        curve[i] = Math.tanh(x * 5.2 + x * x * 0.65);
      }
      this.guitarCurve = curve;
    }
    return this.guitarCurve;
  }

  playGuitarNote(
    freq: number,
    options?: { powerChord?: boolean; duration?: number; delay?: number; bendFrom?: number; volume?: number },
  ): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;

    const delay = options?.delay ?? 0;
    const dur = options?.duration ?? 0.55;
    const power = options?.powerChord ?? false;
    const vol = options?.volume ?? (power ? 0.14 : 0.13);
    const start = ctx.currentTime + delay;
    const end = start + dur;

    const shaper = ctx.createWaveShaper();
    shaper.curve = this.getGuitarCurve();
    shaper.oversample = '2x';

    const cab = ctx.createBiquadFilter();
    cab.type = 'lowpass';
    cab.frequency.setValueAtTime(power ? 2400 : 3200, start);
    cab.frequency.exponentialRampToValueAtTime(1100, end);
    cab.Q.setValueAtTime(1.8, start);

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.linearRampToValueAtTime(vol, start + 0.008);
    amp.gain.exponentialRampToValueAtTime(vol * 0.42, start + 0.11);
    amp.gain.exponentialRampToValueAtTime(0.0001, end);

    shaper.connect(cab).connect(amp).connect(this.out);

    const harmonics = power ? [1, 1.498, 2.0] : [1, 1.0035];
    for (let h = 0; h < harmonics.length; h++) {
      const f = Math.max(40, freq * harmonics[h]);
      const osc = ctx.createOscillator();
      osc.type = h === 0 ? 'sawtooth' : power ? 'sawtooth' : 'triangle';
      if (options?.bendFrom && h === 0) {
        osc.frequency.setValueAtTime(Math.max(40, options.bendFrom), start);
        osc.frequency.exponentialRampToValueAtTime(f, start + 0.065);
      } else {
        osc.frequency.setValueAtTime(f, start);
      }

      const voiceGain = ctx.createGain();
      voiceGain.gain.setValueAtTime(power ? (h === 0 ? 0.65 : h === 1 ? 0.52 : 0.35) : 0.55, start);
      osc.connect(voiceGain).connect(shaper);
      osc.start(start);
      osc.stop(end + 0.02);
    }

    // Subtle pick transient snap
    if (this.noiseBuffer) {
      const pick = ctx.createBufferSource();
      pick.buffer = this.noiseBuffer;
      const pf = ctx.createBiquadFilter();
      pf.type = 'bandpass';
      pf.frequency.setValueAtTime(2200, start);
      const pg = ctx.createGain();
      pg.gain.setValueAtTime(0.06, start);
      pg.gain.exponentialRampToValueAtTime(0.0001, start + 0.028);
      pick.connect(pf).connect(pg).connect(shaper);
      pick.start(start);
      pick.stop(start + 0.032);
    }
  }

  playPhoneSwipe(reelSeed: number, vocal?: VocalProfile, format?: string): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;

    // Soft thumb flick click
    if (this.noiseBuffer) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.setValueAtTime(1600, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.06, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
      n.connect(f).connect(g).connect(this.out);
      n.start(now);
      n.stop(now + 0.05);
    }

    // Vine Boom sub hit on dramatic brainrot formats!
    if (format === 'caught-3am' || format === 'fact-cap' || format === 'hydraulic-press' || format === 'tier-list') {
      const boom = ctx.createOscillator();
      const bg = ctx.createGain();
      boom.type = 'sine';
      boom.frequency.setValueAtTime(115, now + 0.03);
      boom.frequency.exponentialRampToValueAtTime(34, now + 0.48);
      bg.gain.setValueAtTime(0.28, now + 0.03);
      bg.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);
      boom.connect(bg).connect(this.out);
      boom.start(now + 0.03);
      boom.stop(now + 0.54);
    }

    // Sped-up / stuttered brainrot remix of the featured creature's procedural voice!
    if (vocal && (format === 'italian-brainrot' || format === 'subway-split' || format === 'soundboard-jam' || format === 'caught-3am')) {
      const pitchBoost = format === 'italian-brainrot' ? 1.55 : format === 'subway-split' ? 1.32 : 0.85;
      const chopped: VocalProfile = {
        ...vocal,
        baseFreq: Math.min(1200, Math.max(85, vocal.baseFreq * pitchBoost)),
        endFreq: Math.min(1400, Math.max(85, vocal.endFreq * pitchBoost)),
        chirpDuration: 0.075,
        chirps: 3,
      };
      setTimeout(() => this.playCreatureCry(chopped, 0.11), 90);
      return;
    }

    // Sigma phonk cowbell / bass riff fallback
    const baseScale = format === 'sigma-edit' ? [196, 233.08, 261.63, 293.66, 311.13, 392] : [261.63, 293.66, 329.63, 392.0, 440.0, 523.25];
    const startIdx = Math.abs(Math.floor(reelSeed * 7)) % baseScale.length;
    for (let i = 0; i < 4; i++) {
      const freq = baseScale[(startIdx + i * 2) % baseScale.length] * (format === 'sigma-edit' ? 1.5 : 1);
      const t0 = now + 0.05 + i * 0.11;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = format === 'sigma-edit' ? 'square' : 'triangle';
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(0.055, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
      osc.connect(gain).connect(this.out);
      osc.start(t0);
      osc.stop(t0 + 0.2);
    }
  }

  playPhoneLike(): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.08);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
    osc.connect(gain).connect(this.out);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  playUiTick(freq = 640): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.18, now + 0.038);
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
    osc.connect(gain).connect(this.out);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  playUiConfirm(open = true): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const freqs = open ? [523.25, 783.99] : [659.25, 440];
    freqs.forEach((f, idx) => {
      const t0 = now + idx * 0.045;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t0);
      gain.gain.setValueAtTime(0.06, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.085);
      osc.connect(gain).connect(this.out);
      osc.start(t0);
      osc.stop(t0 + 0.095);
    });
  }

  playCrystalHit(pos?: [number, number, number]): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const spatial = pos ? this.createSpatialOut({ pos, refDistance: 5, maxDistance: 45, rolloffFactor: 1.1 }) : null;
    if (pos && !spatial) return;
    const dest = spatial ? spatial.dest : this.out;
    const scale = spatial ? spatial.gainScale : 1;
    const now = ctx.currentTime;

    const base = 1150 + Math.random() * 480;
    const ratios = [1, 1.52, 2.38];
    for (let i = 0; i < ratios.length; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(base * ratios[i], now);
      osc.frequency.exponentialRampToValueAtTime(base * ratios[i] * 0.94, now + 0.14);
      const amp = (i === 0 ? 0.14 : 0.07) * scale;
      gain.gain.setValueAtTime(amp, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12 + i * 0.03);
      osc.connect(gain).connect(dest);
      osc.start(now);
      osc.stop(now + 0.18 + i * 0.03);
      if (spatial && i === ratios.length - 1) {
        osc.onended = spatial.cleanup;
      }
    }
  }

  playCrystalShatter(pos?: [number, number, number]): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const spatial = pos ? this.createSpatialOut({ pos, refDistance: 6, maxDistance: 65, rolloffFactor: 1.0 }) : null;
    if (pos && !spatial) return;
    const dest = spatial ? spatial.dest : this.out;
    const scale = spatial ? spatial.gainScale : 1;
    const now = ctx.currentTime;

    // Cascading crystalline glass-bell shards
    const notes = [1760, 2349, 2793, 3520, 1975, 3135];
    for (let i = 0; i < notes.length; i++) {
      const t0 = now + i * 0.022 + Math.random() * 0.015;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(notes[i] * (0.94 + Math.random() * 0.12), t0);
      osc.frequency.exponentialRampToValueAtTime(notes[i] * 0.88, t0 + 0.28);
      gain.gain.setValueAtTime(0.095 * scale, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.30);
      osc.connect(gain).connect(dest);
      osc.start(t0);
      osc.stop(t0 + 0.32);
      if (spatial && i === notes.length - 1) {
        osc.onended = spatial.cleanup;
      }
    }
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(3200, now);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.16 * scale, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      src.connect(hp).connect(ng).connect(dest);
      src.start(now);
      src.stop(now + 0.24);
    }
  }

  playNukeBeep(cancel = false): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const freqs = cancel ? [520, 320] : [740, 1180];
    freqs.forEach((f, idx) => {
      const t0 = now + idx * 0.06;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(f, t0);
      gain.gain.setValueAtTime(0.075, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.07);
      osc.connect(gain).connect(this.out);
      osc.start(t0);
      osc.stop(t0 + 0.08);
    });
  }

  playNukeConfirm(): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const freqs = [880, 880, 1320];
    freqs.forEach((f, idx) => {
      const t0 = now + idx * 0.095;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2200, t0);
      osc.frequency.setValueAtTime(f, t0);
      gain.gain.setValueAtTime(0.10, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.085);
      osc.connect(lp).connect(gain).connect(this.out);
      osc.start(t0);
      osc.stop(t0 + 0.095);
    });
  }

  playNukeWhistle(pos: [number, number, number], duration = 2.0): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const dur = Math.max(0.2, Number.isFinite(duration) ? duration : 2.0);
    const spatial = this.createSpatialOut({
      pos,
      refDistance: 28,
      maxDistance: 280,
      rolloffFactor: 0.6,
      cullOutsideMaxDist: false,
      minGainFloor: 0.35,
    });
    const dest = spatial ? spatial.dest : this.out;
    const scale = spatial ? spatial.gainScale : 0.35;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1480, now);
    osc.frequency.exponentialRampToValueAtTime(260, now + dur);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.16 * scale, now + Math.min(0.35, dur * 0.35));
    gain.gain.linearRampToValueAtTime(0.24 * scale, now + Math.max(0.1, dur - 0.08));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain).connect(dest);
    osc.start(now);
    osc.stop(now + dur + 0.04);
    if (spatial) osc.onended = spatial.cleanup;
  }

  playNukeExplosion(pos: [number, number, number], intensity = 1.0): void {
    if (this.muted) return;
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;
    const clampedIntensity = Number.isFinite(intensity) ? Math.min(1.85, Math.max(0.75, intensity)) : 1.0;
    const spatial = this.createSpatialOut({
      pos,
      refDistance: 36 * clampedIntensity,
      maxDistance: 340 * clampedIntensity,
      rolloffFactor: 0.55,
      cullOutsideMaxDist: false,
      minGainFloor: 0.45,
    });
    const dest = spatial ? spatial.dest : this.out;
    const scale = (spatial ? spatial.gainScale : 0.45) * Math.min(1.45, clampedIntensity);
    const tailScale = clampedIntensity;
    const now = ctx.currentTime;

    // Massive seismic sub-bass drop
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(115 / Math.sqrt(tailScale), now);
    sub.frequency.exponentialRampToValueAtTime(18, now + 1.85 * tailScale);
    subGain.gain.setValueAtTime(0.55 * scale, now);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.2 * tailScale);
    sub.connect(subGain).connect(dest);
    sub.start(now);
    sub.stop(now + 2.3 * tailScale);

    // Secondary low pressure thump
    const mid = ctx.createOscillator();
    const midGain = ctx.createGain();
    mid.type = 'sawtooth';
    const mlp = ctx.createBiquadFilter();
    mlp.type = 'lowpass';
    mlp.frequency.setValueAtTime(340, now);
    mlp.frequency.exponentialRampToValueAtTime(42, now + 1.4 * tailScale);
    mid.frequency.setValueAtTime(72, now);
    mid.frequency.exponentialRampToValueAtTime(22, now + 1.5 * tailScale);
    midGain.gain.setValueAtTime(0.28 * scale, now);
    midGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.7 * tailScale);
    mid.connect(mlp).connect(midGain).connect(dest);
    mid.start(now);
    mid.stop(now + 1.8 * tailScale);

    // Long roaring shockwave crackle & thunder tail
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(3000, now);
      lp.frequency.exponentialRampToValueAtTime(120, now + 2.6 * tailScale);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.48 * scale, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 2.8 * tailScale);
      src.connect(lp).connect(ng).connect(dest);
      src.start(now);
      src.stop(now + 2.9 * tailScale);
      if (spatial) src.onended = spatial.cleanup;
    } else if (spatial) {
      sub.onended = spatial.cleanup;
    }
  }
}

export const bioSynth = new BioSynthEngine();
