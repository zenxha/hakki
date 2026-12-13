/**
 * Hybrid Felt Piano Voice & Lazy Salamander Sample Bank.
 *
 * - Layer A (Instant / Offline): Multi-partial inharmonic felt synth
 *   (2 detuned warm PeriodicWave unison oscillators + stretched upper partial
 *    f_k = f_0 * k * sqrt(1 + B * k^2) + 45ms procedural bandpass felt hammer thump).
 * - Layer B (Lazy Background Upgrade): 18 minor-third Salamander Grand Piano MP3 anchors
 *   (A1..C6, middle register C3..C5 prioritized first).
 * - Common per-voice felt chain: velocity-sensitive LP rolloff -> bench-perspective
 *   StereoPanner (-0.45..+0.45) -> click-free exponential damper release.
 */

import type { ActiveVoice, AnchorMatch, SampleLoadState } from './types';

export const PIANO_ATTRIBUTION = 'Salamander Grand Piano by Alexander Holm (CC-BY 3.0)';

export const DEFAULT_SAMPLE_BASE_URL = 'https://tonejs.github.io/audio/salamander/';

export interface SalamanderAnchor {
  readonly midi: number;
  readonly file: string;
}

/**
 * 18 minor-third anchors spanning A1 (33) to C6 (84).
 * Ordered with middle register C3..C5 prioritized first so harmony playback upgrades quickly.
 */
export const SALAMANDER_ANCHORS: readonly SalamanderAnchor[] = [
  // Middle register priority (C3..C5)
  { midi: 60, file: 'C4.mp3' },
  { midi: 57, file: 'A3.mp3' },
  { midi: 63, file: 'Ds4.mp3' },
  { midi: 54, file: 'Fs3.mp3' },
  { midi: 66, file: 'Fs4.mp3' },
  { midi: 51, file: 'Ds3.mp3' },
  { midi: 69, file: 'A4.mp3' },
  { midi: 48, file: 'C3.mp3' },
  { midi: 72, file: 'C5.mp3' },
  // Outer registers (bass + upper treble)
  { midi: 45, file: 'A2.mp3' },
  { midi: 75, file: 'Ds5.mp3' },
  { midi: 42, file: 'Fs2.mp3' },
  { midi: 78, file: 'Fs5.mp3' },
  { midi: 39, file: 'Ds2.mp3' },
  { midi: 81, file: 'A5.mp3' },
  { midi: 36, file: 'C2.mp3' },
  { midi: 84, file: 'C6.mp3' },
  { midi: 33, file: 'A1.mp3' },
];

const MAX_ANCHOR_SHIFT_SEMITONES = 3;

/**
 * Pure anchor selection helper (Node-testable, zero Web Audio dependency).
 * Finds the nearest loaded anchor within ±3 semitones. On an exact distance tie,
 * prefers pitching down from the higher anchor (warmer piano timbre).
 */
export function pickAnchor(
  midi: number,
  loadedMidis: Iterable<number>
): AnchorMatch | null {
  let bestAnchor: number | null = null;
  let bestAbsDist = Infinity;
  let bestOffset = 0;

  for (const anchorMidi of loadedMidis) {
    const offset = midi - anchorMidi;
    const absDist = Math.abs(offset);
    if (absDist > MAX_ANCHOR_SHIFT_SEMITONES) continue;

    if (
      absDist < bestAbsDist ||
      (absDist === bestAbsDist && offset < bestOffset)
    ) {
      bestAbsDist = absDist;
      bestAnchor = anchorMidi;
      bestOffset = offset;
    }
  }

  if (bestAnchor === null) return null;
  return { anchorMidi: bestAnchor, semitoneOffset: bestOffset };
}

/** Converts a MIDI note number to frequency in Hz (A4 = 440 Hz). */
export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Lazy background loader for Salamander Grand Piano anchor samples.
 * Fails gracefully to 'fallback' when offline or blocked without throwing.
 */
export class SampleBank {
  private readonly baseUrl: string;
  private readonly buffers = new Map<number, AudioBuffer>();
  private readonly listeners = new Set<(state: SampleLoadState) => void>();
  private _state: SampleLoadState = 'idle';
  private loadPromise: Promise<SampleLoadState> | null = null;
  private abortController: AbortController | null = null;

  constructor(sampleBaseUrl: string = DEFAULT_SAMPLE_BASE_URL) {
    this.baseUrl = sampleBaseUrl.endsWith('/') ? sampleBaseUrl : `${sampleBaseUrl}/`;
  }

  get state(): SampleLoadState {
    return this._state;
  }

  get loadedCount(): number {
    return this.buffers.size;
  }

  onStateChange(listener: (state: SampleLoadState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setState(next: SampleLoadState): void {
    if (this._state === next) return;
    this._state = next;
    for (const cb of this.listeners) {
      try {
        cb(next);
      } catch {
        // Ignore listener errors
      }
    }
  }

  /**
   * Begins lazy background loading of Salamander anchors (idempotent).
   * Never rejects; transitions to 'ready' or 'fallback'.
   */
  preload(ctx: AudioContext): Promise<SampleLoadState> {
    if (this.loadPromise) return this.loadPromise;
    if (typeof fetch !== 'function') {
      this.setState('fallback');
      return Promise.resolve('fallback');
    }

    this.setState('loading');
    this.abortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const signal = this.abortController?.signal;

    this.loadPromise = (async (): Promise<SampleLoadState> => {
      const queue = [...SALAMANDER_ANCHORS];
      const concurrency = 3;

      const isClosed = (): boolean => ctx.state === 'closed';

      const worker = async (): Promise<void> => {
        while (queue.length > 0) {
          if (signal?.aborted || isClosed()) return;
          const anchor = queue.shift();
          if (!anchor) return;

          try {
            const resp = await fetch(`${this.baseUrl}${anchor.file}`, {
              mode: 'cors',
              signal,
            });
            if (!resp.ok) continue;
            const raw = await resp.arrayBuffer();
            if (signal?.aborted || isClosed()) return;
            const decoded = await ctx.decodeAudioData(raw.slice(0));
            this.buffers.set(anchor.midi, decoded);

            // Upgrade state to 'ready' once core middle register is available.
            if (this._state === 'loading' && this.buffers.size >= 6) {
              this.setState('ready');
            }
          } catch {
            // Offline, blocked, or decode error: silently skip this anchor
          }
        }
      };

      try {
        await Promise.all(Array.from({ length: concurrency }, () => worker()));
      } catch {
        // Defensive catch
      }

      if (this.buffers.size > 0) {
        this.setState('ready');
        return 'ready';
      }

      this.setState('fallback');
      return 'fallback';
    })();

    return this.loadPromise;
  }

  getBufferForMidi(
    midi: number
  ): { buffer: AudioBuffer; anchorMidi: number; semitoneOffset: number } | null {
    if (this.buffers.size === 0) return null;
    const match = pickAnchor(midi, this.buffers.keys());
    if (!match) return null;
    const buffer = this.buffers.get(match.anchorMidi);
    if (!buffer) return null;
    return {
      buffer,
      anchorMidi: match.anchorMidi,
      semitoneOffset: match.semitoneOffset,
    };
  }

  dispose(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.buffers.clear();
    this.listeners.clear();
    this.loadPromise = null;
  }
}

/** Per-AudioContext cached synthesis primitives (warm PeriodicWave + 45ms hammer noise). */
interface SynthCache {
  warmWave: PeriodicWave;
  hammerNoise: AudioBuffer;
}

const synthCacheMap = new WeakMap<AudioContext, SynthCache>();

function getSynthCache(ctx: AudioContext): SynthCache {
  const existing = synthCacheMap.get(ctx);
  if (existing) return existing;

  // Warm felt PeriodicWave: strong fundamental, mellow 2nd & 3rd, steeply rolled upper harmonics.
  const harmonicAmps = [0, 1.0, 0.42, 0.2, 0.11, 0.055, 0.028, 0.014, 0.006];
  const real = new Float32Array(harmonicAmps.length);
  const imag = new Float32Array(harmonicAmps.length);
  for (let i = 1; i < harmonicAmps.length; i++) {
    imag[i] = harmonicAmps[i];
  }
  const warmWave = ctx.createPeriodicWave(real, imag, { disableNormalization: false });

  // 45 ms procedural hammer felt thump noise buffer (deterministic).
  const noiseDurationSec = 0.045;
  const noiseLen = Math.max(1, Math.floor(ctx.sampleRate * noiseDurationSec));
  const hammerNoise = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
  const data = hammerNoise.getChannelData(0);
  let seed = 0x2f6e2b1;
  for (let i = 0; i < noiseLen; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const white = (seed / 0xffffffff) * 2 - 1;
    const env = Math.sin(Math.min(1, i / (noiseLen * 0.18)) * (Math.PI / 2)) *
      Math.exp((-i / noiseLen) * 5.2);
    data[i] = white * env;
  }

  const cache: SynthCache = { warmWave, hammerNoise };
  synthCacheMap.set(ctx, cache);
  return cache;
}

/** Maps MIDI pitch to bench-perspective stereo pan (-0.45 bass to +0.45 treble). */
function midiToBenchPan(midi: number): number {
  const norm = (midi - 28) / (96 - 28); // E1..C7
  const clamped = Math.max(0, Math.min(1, norm));
  return -0.45 + clamped * 0.9;
}

export interface TriggerFeltNoteParams {
  ctx: AudioContext;
  destination: AudioNode;
  midi: number;
  startTime: number;
  durationSec: number;
  velocity: number;
  sampleBank?: SampleBank | null;
  feltWarmth?: number;
}

/**
 * Triggers a single felt-piano note (using Salamander sample if ready, otherwise
 * the inharmonic physical-inspired FeltSynthVoice), routed through a per-voice
 * velocity-sensitive lowpass filter, bench-perspective StereoPannerNode, and
 * click-free exponential damper release.
 */
export function triggerFeltNote(params: TriggerFeltNoteParams): ActiveVoice {
  const {
    ctx,
    destination,
    midi,
    startTime,
    durationSec,
    sampleBank,
    feltWarmth = 0.72,
  } = params;

  const t0 = Math.max(ctx.currentTime, startTime);
  const dur = Math.max(0.05, durationSec);
  const vel = Math.max(0.04, Math.min(1, params.velocity));
  const warmth = Math.max(0, Math.min(1, feltWarmth));
  const freq = midiToFreq(midi);

  // Per-voice felt lowpass filter: velocity-keyed attack cutoff -> exponential rolloff.
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = 0.75;

  const warmthFactor = 1.15 - warmth * 0.45; // 0.70 (very dark felt) .. 1.15 (brighter)
  const fStart = Math.min(
    7500,
    Math.max(420, freq * (2.2 + vel * 5.4) * warmthFactor)
  );
  const fEnd = Math.min(
    fStart,
    Math.max(240, freq * (1.2 + vel * 0.85) * warmthFactor)
  );
  filter.frequency.setValueAtTime(fStart, t0);
  filter.frequency.exponentialRampToValueAtTime(
    fEnd,
    t0 + Math.max(0.18, Math.min(2.6, dur * 0.85))
  );

  // Per-voice amplitude envelope with click-free exponential damper release.
  const amp = ctx.createGain();
  const releaseTimeConstant = 0.035;
  const tailSafetySec = 0.24; // ~6.8 time constants -> <-60 dB before hard stop
  const releaseStart = t0 + dur;
  const hardStopTime = releaseStart + tailSafetySec;

  // Bench-perspective stereo panner (-0.45 bass .. +0.45 treble).
  const panner = ctx.createStereoPanner();
  panner.pan.setValueAtTime(midiToBenchPan(midi), t0);

  filter.connect(amp);
  amp.connect(panner);
  panner.connect(destination);

  const sources: AudioScheduledSourceNode[] = [];
  const allNodes: AudioNode[] = [filter, amp, panner];

  const sampleMatch = sampleBank?.getBufferForMidi(midi) ?? null;

  if (sampleMatch) {
    // --- Layer B: Salamander Grand Piano sample voice ---
    const src = ctx.createBufferSource();
    src.buffer = sampleMatch.buffer;
    src.playbackRate.setValueAtTime(Math.pow(2, sampleMatch.semitoneOffset / 12), t0);
    src.connect(filter);

    const peak = 0.36 * Math.pow(vel, 1.35);
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.linearRampToValueAtTime(peak, t0 + 0.006);
    amp.gain.setValueAtTime(peak, releaseStart);
    amp.gain.setTargetAtTime(0.0001, releaseStart, releaseTimeConstant);

    src.start(t0);
    src.stop(hardStopTime);
    sources.push(src);
    allNodes.push(src);
  } else {
    // --- Layer A: Inharmonic FeltSynthVoice ---
    const cache = getSynthCache(ctx);

    // Register-scaled natural string decay (longer in bass, shorter in treble).
    const registerNorm = Math.max(0, Math.min(1, (midi - 28) / 68));
    const naturalDecaySec = 4.6 - registerNorm * 3.1; // 4.6s bass .. 1.5s treble

    // 2 detuned warm PeriodicWave unison oscillators.
    const detuneCents = 2.6 - registerNorm * 1.1; // slightly richer chorus in bass
    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    oscA.setPeriodicWave(cache.warmWave);
    oscB.setPeriodicWave(cache.warmWave);
    oscA.frequency.setValueAtTime(freq, t0);
    oscB.frequency.setValueAtTime(freq, t0);
    oscA.detune.setValueAtTime(-detuneCents, t0);
    oscB.detune.setValueAtTime(detuneCents, t0);

    const unisonGain = ctx.createGain();
    unisonGain.gain.value = 0.52;
    oscA.connect(unisonGain);
    oscB.connect(unisonGain);
    unisonGain.connect(filter);

    // Stretched inharmonic upper partial: f_k = f_0 * k * sqrt(1 + B * k^2)
    const k = 3;
    const B = Math.min(0.0025, Math.max(0.00005, 0.00016 * Math.pow(2, (midi - 60) / 20)));
    const partialFreq = freq * k * Math.sqrt(1 + B * k * k);
    const partialOsc = ctx.createOscillator();
    partialOsc.type = 'sine';
    partialOsc.frequency.setValueAtTime(Math.min(ctx.sampleRate * 0.45, partialFreq), t0);

    const partialGain = ctx.createGain();
    const partialPeak = (0.09 + vel * 0.12) * (1 - registerNorm * 0.35);
    partialGain.gain.setValueAtTime(0.0001, t0);
    partialGain.gain.linearRampToValueAtTime(partialPeak, t0 + 0.005);
    partialGain.gain.exponentialRampToValueAtTime(
      0.0001,
      t0 + Math.min(dur + 0.05, naturalDecaySec * 0.42)
    );
    partialOsc.connect(partialGain);
    partialGain.connect(filter);

    // 45 ms procedural bandpass-filtered felt hammer noise thump.
    const thumpSrc = ctx.createBufferSource();
    thumpSrc.buffer = cache.hammerNoise;
    const thumpFilter = ctx.createBiquadFilter();
    thumpFilter.type = 'bandpass';
    thumpFilter.frequency.setValueAtTime(
      Math.min(1400, Math.max(260, 320 + registerNorm * 580 + vel * 320)),
      t0
    );
    thumpFilter.Q.value = 1.4;
    const thumpGain = ctx.createGain();
    thumpGain.gain.setValueAtTime(0.11 + vel * 0.16, t0);

    thumpSrc.connect(thumpFilter);
    thumpFilter.connect(thumpGain);
    thumpGain.connect(filter);

    // Main felt amplitude envelope: soft 8ms hammer bloom, natural decay, damper release.
    const peak = 0.24 * Math.pow(vel, 1.25);
    const decayTarget = Math.max(0.001, peak * Math.exp(-dur / naturalDecaySec));
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.linearRampToValueAtTime(peak, t0 + 0.008);
    amp.gain.exponentialRampToValueAtTime(decayTarget, releaseStart);
    amp.gain.setTargetAtTime(0.0001, releaseStart, releaseTimeConstant);

    oscA.start(t0);
    oscB.start(t0);
    partialOsc.start(t0);
    thumpSrc.start(t0);

    oscA.stop(hardStopTime);
    oscB.stop(hardStopTime);
    partialOsc.stop(hardStopTime);
    thumpSrc.stop(t0 + 0.05);

    sources.push(oscA, oscB, partialOsc, thumpSrc);
    allNodes.push(
      oscA,
      oscB,
      unisonGain,
      partialOsc,
      partialGain,
      thumpSrc,
      thumpFilter,
      thumpGain
    );
  }

  let stopped = false;
  const disconnectAll = (): void => {
    for (const node of allNodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore already disconnected nodes
      }
    }
  };

  // Cleanup when primary source finishes.
  const primary = sources[0];
  if (primary) {
    primary.onended = disconnectAll;
  }

  return {
    endTime: hardStopTime,
    stop(atTime?: number): void {
      if (stopped) return;
      stopped = true;
      const now = Math.max(ctx.currentTime, atTime ?? ctx.currentTime);
      try {
        amp.gain.cancelScheduledValues(now);
        const currentVal = Math.max(0.0001, amp.gain.value);
        amp.gain.setValueAtTime(currentVal, now);
        amp.gain.setTargetAtTime(0.0001, now, releaseTimeConstant);
      } catch {
        // Context may already be closed
      }
      const stopAt = now + tailSafetySec;
      for (const src of sources) {
        try {
          src.stop(stopAt);
        } catch {
          // Source may already be stopped
        }
      }
    },
  };
}
