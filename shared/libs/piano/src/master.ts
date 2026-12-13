/**
 * Procedural warm wood-room impulse response and master bus for the felt piano.
 *
 * Signal flow:
 *   input
 *     ├── dry (0.78) ───────────────────────────────────────────┐
 *     └── preDelay (14ms) -> ConvolverNode -> wetLP (3kHz) -> wet (0.26) ─┤
 *                                                                ▼
 *   lowShelf (+2.5dB @ 160Hz) -> highShelf (-3.5dB @ 4.5kHz)
 *     -> WaveShaper (soft tanh, 2x oversample)
 *     -> DynamicsCompressor (glue)
 *     -> masterGain -> destination
 */

/** Deterministic PRNG (Mulberry32) so procedural room IR is consistent across sessions. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a procedural stereo warm wood-room impulse response (zero audio files).
 * Combines 4 stereo early reflections with an exponentially decaying diffused tail
 * shaped by a 1-pole lowpass damping filter.
 */
export function generateWarmRoomIR(
  ctx: BaseAudioContext,
  durationSec = 1.6
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const safeDuration = Math.max(0.25, durationSec);
  const length = Math.max(1, Math.floor(sampleRate * safeDuration));
  const buffer = ctx.createBuffer(2, length, sampleRate);

  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  // 4 early reflections representing floor, side wood walls, and ceiling.
  const earlyReflections: ReadonlyArray<{
    delayMsL: number;
    delayMsR: number;
    gainL: number;
    gainR: number;
  }> = [
    { delayMsL: 11.4, delayMsR: 13.1, gainL: 0.42, gainR: 0.36 },
    { delayMsL: 19.7, delayMsR: 17.8, gainL: -0.28, gainR: 0.31 },
    { delayMsL: 29.3, delayMsR: 32.6, gainL: 0.21, gainR: -0.19 },
    { delayMsL: 43.8, delayMsR: 41.2, gainL: -0.15, gainR: -0.16 },
  ];

  for (const er of earlyReflections) {
    const idxL = Math.floor((er.delayMsL / 1000) * sampleRate);
    const idxR = Math.floor((er.delayMsR / 1000) * sampleRate);
    // Spread each reflection over a 3-sample warm kernel instead of a harsh 1-sample spike.
    if (idxL > 0 && idxL < length - 1) {
      left[idxL - 1] += er.gainL * 0.25;
      left[idxL] += er.gainL * 0.5;
      left[idxL + 1] += er.gainL * 0.25;
    }
    if (idxR > 0 && idxR < length - 1) {
      right[idxR - 1] += er.gainR * 0.25;
      right[idxR] += er.gainR * 0.5;
      right[idxR + 1] += er.gainR * 0.25;
    }
  }

  // Exponentially decaying stereo diffused tail with 1-pole lowpass damping baked in.
  const randL = mulberry32(0x51a7f301);
  const randR = mulberry32(0x9b2c4e17);
  const tailStartIdx = Math.floor(0.018 * sampleRate);
  const decayRate = 6.9 / safeDuration; // ~-60 dB by durationSec

  // 1-pole lowpass state for wood absorption (progressively darker over time).
  let lpL = 0;
  let lpR = 0;
  const baseCutoffHz = 3600;
  const tailCutoffHz = 1100;

  for (let i = tailStartIdx; i < length; i++) {
    const t = i / sampleRate;
    const progress = t / safeDuration;

    // Smooth fade-in of the diffuse tail over the first 28 ms so early reflections stay clear.
    const attackEnv = Math.min(1, (i - tailStartIdx) / (0.028 * sampleRate));
    const decayEnv = Math.exp(-decayRate * t) * attackEnv;

    // 1-pole lowpass coefficient moving from baseCutoffHz down to tailCutoffHz.
    const cutoff = baseCutoffHz * (1 - progress) + tailCutoffHz * progress;
    const alpha = Math.min(1, (2 * Math.PI * cutoff) / (sampleRate + 2 * Math.PI * cutoff));

    const noiseL = randL() * 2 - 1;
    const noiseR = randR() * 2 - 1;

    // Slight cross-feed (12%) keeps the room cohesive without collapsing stereo width.
    const inL = noiseL * 0.88 + noiseR * 0.12;
    const inR = noiseR * 0.88 + noiseL * 0.12;

    lpL += alpha * (inL - lpL);
    lpR += alpha * (inR - lpR);

    left[i] += lpL * decayEnv * 0.28;
    right[i] += lpR * decayEnv * 0.28;
  }

  // Gentle RMS normalization so ConvolverNode output is predictable across sample rates.
  let peak = 0;
  for (let i = 0; i < length; i++) {
    const aL = Math.abs(left[i]);
    const aR = Math.abs(right[i]);
    if (aL > peak) peak = aL;
    if (aR > peak) peak = aR;
  }
  if (peak > 0.0001) {
    const scale = 0.85 / peak;
    for (let i = 0; i < length; i++) {
      left[i] *= scale;
      right[i] *= scale;
    }
  }

  return buffer;
}

/** Creates a gentle soft-clipping tanh transfer curve for warm analog-style saturation. */
function createSoftTanhCurve(drive = 1.45, samples = 2048): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(samples);
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
}

export interface FeltMasterOptions {
  masterGain?: number;
  reverbWet?: number;
  roomDurationSec?: number;
}

/**
 * Per-AudioContext master processing bus for the felt piano engine.
 */
export class FeltMasterChain {
  readonly input: GainNode;

  private readonly dryGain: GainNode;
  private readonly preDelay: DelayNode;
  private readonly convolver: ConvolverNode;
  private readonly wetLowpass: BiquadFilterNode;
  private readonly wetGain: GainNode;
  private readonly eqLow: BiquadFilterNode;
  private readonly eqHigh: BiquadFilterNode;
  private readonly saturator: WaveShaperNode;
  private readonly compressor: DynamicsCompressorNode;
  private readonly masterGain: GainNode;

  constructor(ctx: AudioContext, options: FeltMasterOptions = {}) {
    this.input = ctx.createGain();
    // Polyphonic headroom trim so 5–10 simultaneous chord voices never clip downstream
    this.input.gain.value = 0.48;

    // Dry path
    this.dryGain = ctx.createGain();
    this.dryGain.gain.value = 0.82;

    // Wet warm room path: pre-delay 14ms -> ConvolverNode (RMS normalized) -> wet LP 3kHz -> wet 0.24
    this.preDelay = ctx.createDelay(0.1);
    this.preDelay.delayTime.value = 0.014;

    this.convolver = ctx.createConvolver();
    this.convolver.normalize = true;
    this.convolver.buffer = generateWarmRoomIR(ctx, options.roomDurationSec ?? 1.6);

    this.wetLowpass = ctx.createBiquadFilter();
    this.wetLowpass.type = 'lowpass';
    this.wetLowpass.frequency.value = 2800;
    this.wetLowpass.Q.value = 0.707;

    this.wetGain = ctx.createGain();
    this.wetGain.gain.value = options.reverbWet ?? 0.24;

    // Warm tone shaping shelves (restrained so low chords never boom)
    this.eqLow = ctx.createBiquadFilter();
    this.eqLow.type = 'lowshelf';
    this.eqLow.frequency.value = 140;
    this.eqLow.gain.value = 1.5;

    this.eqHigh = ctx.createBiquadFilter();
    this.eqHigh.type = 'highshelf';
    this.eqHigh.frequency.value = 4500;
    this.eqHigh.gain.value = -3.0;

    // Glue compressor BEFORE gentle saturation so chord transients stay inside [-1, 1]
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -16;
    this.compressor.knee.value = 20;
    this.compressor.ratio.value = 3.0;
    this.compressor.attack.value = 0.008;
    this.compressor.release.value = 0.16;

    // Subtle soft tanh warmth (never hard-clips)
    this.saturator = ctx.createWaveShaper();
    this.saturator.curve = createSoftTanhCurve(1.12);
    this.saturator.oversample = '2x';

    // Master output gain
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = options.masterGain ?? 0.82;

    // Wire dry & wet branches into EQ -> Compressor -> Saturator -> Master -> Destination
    this.input.connect(this.dryGain);
    this.dryGain.connect(this.eqLow);

    this.input.connect(this.preDelay);
    this.preDelay.connect(this.convolver);
    this.convolver.connect(this.wetLowpass);
    this.wetLowpass.connect(this.wetGain);
    this.wetGain.connect(this.eqLow);

    this.eqLow.connect(this.eqHigh);
    this.eqHigh.connect(this.compressor);
    this.compressor.connect(this.saturator);
    this.saturator.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);
  }

  setMasterGain(value: number): void {
    const clamped = Math.max(0, Math.min(1.5, value));
    this.masterGain.gain.value = clamped;
  }

  setReverbWet(value: number): void {
    const clamped = Math.max(0, Math.min(1, value));
    this.wetGain.gain.value = clamped;
  }

  dispose(): void {
    const nodes: AudioNode[] = [
      this.input,
      this.dryGain,
      this.preDelay,
      this.convolver,
      this.wetLowpass,
      this.wetGain,
      this.eqLow,
      this.eqHigh,
      this.saturator,
      this.compressor,
      this.masterGain,
    ];
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        // Already disconnected
      }
    }
  }
}
