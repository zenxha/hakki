/**
 * Deterministic acoustic & full-mix synthesizer.
 * Used BOTH for our quantitative ground-truth test suite AND for the 1-click demos in the UI!
 */

import type { MonoAudio } from '../types';
import { midiToFreq } from '../dsp/pitchgram';

const TWO_PI = Math.PI * 2;

export interface SynthNoteEvent {
  midi: number;
  startSec: number;
  durationSec: number;
  velocity?: number; // 0..1
}

export interface ChordTrackEvent {
  notes: number[];
  bassMidi: number;
  startSec: number;
  durationSec: number;
}

/**
 * Pure sine wave tone for exact mathematical DSP verification.
 */
export function synthSine(
  freqHz: number,
  durationSec: number,
  sampleRate = 22050,
  amplitude = 0.8
): MonoAudio {
  const len = Math.floor(durationSec * sampleRate);
  const samples = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    samples[i] = amplitude * Math.sin((TWO_PI * freqHz * i) / sampleRate);
  }
  return { samples, sampleRate };
}

/**
 * Realistic acoustic solo piano synthesizer:
 * - Crisp hammer strike transient (~5ms attack + slight hammer thump)
 * - 6 harmonics with realistic high-harmonic faster decay + subtle piano string inharmonicity (B)
 * - Clean release damper fade
 */
export function synthPianoTrack(
  events: SynthNoteEvent[],
  durationSec: number,
  sampleRate = 22050,
  tuningCents = 0
): MonoAudio {
  const len = Math.floor(durationSec * sampleRate);
  const samples = new Float32Array(len);

  // Relative harmonic weights for realistic acoustic piano timbre
  const harmWeights = [1.0, 0.46, 0.25, 0.14, 0.08, 0.04];
  const harmDecayRates = [1.5, 2.3, 3.4, 4.8, 6.2, 8.0];

  for (const ev of events) {
    const f0 = midiToFreq(ev.midi, tuningCents);
    const vel = ev.velocity ?? 0.85;
    const startIdx = Math.max(0, Math.floor(ev.startSec * sampleRate));
    const releaseSec = 0.12;
    const totalSec = ev.durationSec + releaseSec;
    const endIdx = Math.min(len, Math.floor((ev.startSec + totalSec) * sampleRate));

    // Slight authentic piano string inharmonicity coefficient
    const B = 0.00018;
    // Higher notes decay faster on a real piano
    const registerDecay = 0.75 + Math.max(0, (ev.midi - 48) / 36) * 0.9;

    for (let i = startIdx; i < endIdx; i++) {
      const t = (i - startIdx) / sampleRate;
      const attack = Math.min(1, t / 0.005);
      const release =
        t > ev.durationSec ? Math.max(0, 1 - (t - ev.durationSec) / releaseSec) : 1;

      let val = 0;
      for (let h = 0; h < harmWeights.length; h++) {
        const k = h + 1;
        const fk = f0 * k * Math.sqrt(1 + B * k * k);
        if (fk >= sampleRate * 0.47) break;
        const env = Math.exp(-harmDecayRates[h] * registerDecay * t);
        val += harmWeights[h] * env * Math.sin(TWO_PI * fk * t);
      }

      samples[i] += val * attack * release * vel * 0.28;
    }
  }

  normalizePeak(samples, 0.92);
  return { samples, sampleRate };
}

/**
 * Deterministic PRNG (Mulberry32) so synthesized drums/hi-hats are 100% reproducible in tests.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Realistic full-band mix synthesizer (sustained warm pad/organ chords + sub-bass + kick + snare + hi-hat).
 */
export function synthFullMix(
  chords: ChordTrackEvent[],
  durationSec: number,
  sampleRate = 22050,
  bpm = 110
): MonoAudio {
  const len = Math.floor(durationSec * sampleRate);
  const samples = new Float32Array(len);
  const rand = mulberry32(1337);

  // 1. Sustained lush synth pad + electric bass
  for (const ch of chords) {
    const startIdx = Math.max(0, Math.floor(ch.startSec * sampleRate));
    const endIdx = Math.min(len, Math.floor((ch.startSec + ch.durationSec) * sampleRate));

    for (let i = startIdx; i < endIdx; i++) {
      const t = (i - startIdx) / sampleRate;
      const globalT = i / sampleRate;
      const attack = Math.min(1, t / 0.04);
      const release = Math.min(1, Math.max(0, (ch.durationSec - t) / 0.04));
      const env = attack * release;

      let chordSum = 0;
      for (const midi of ch.notes) {
        const f = midiToFreq(midi);
        // Warm slightly detuned chorus pad (fundamental + 2nd + 3rd harmonic)
        chordSum +=
          0.62 * Math.sin(TWO_PI * f * globalT) +
          0.24 * Math.sin(TWO_PI * (f * 1.003) * globalT) +
          0.22 * Math.sin(TWO_PI * (f * 2) * globalT) +
          0.08 * Math.sin(TWO_PI * (f * 3) * globalT);
      }

      // Sustained deep bass
      const fb = midiToFreq(ch.bassMidi);
      const bass =
        0.55 * Math.sin(TWO_PI * fb * globalT) +
        0.25 * Math.sin(TWO_PI * fb * 2 * globalT);

      samples[i] += (chordSum * 0.16 + bass * 0.28) * env;
    }
  }

  // 2. Drum groove (kick on 1 & 3, snare on 2 & 4, crisp 8th-note hi-hats)
  const beatSec = 60 / bpm;
  const eighthSec = beatSec / 2;
  const totalEighths = Math.floor(durationSec / eighthSec);

  for (let step = 0; step < totalEighths; step++) {
    const t0 = step * eighthSec;
    const startIdx = Math.floor(t0 * sampleRate);

    // Kick on beats 0 and 4 (1 and 3)
    if (step % 8 === 0 || step % 8 === 4) {
      const kickLen = Math.min(len - startIdx, Math.floor(0.18 * sampleRate));
      for (let i = 0; i < kickLen; i++) {
        const t = i / sampleRate;
        const f = 46 + 95 * Math.exp(-t * 28);
        const env = Math.exp(-t * 14);
        samples[startIdx + i] += 0.42 * env * Math.sin(TWO_PI * f * t);
      }
    }

    // Snare on beats 2 and 6 (2 and 4)
    if (step % 8 === 2 || step % 8 === 6) {
      const snareLen = Math.min(len - startIdx, Math.floor(0.14 * sampleRate));
      let prevNoise = 0;
      for (let i = 0; i < snareLen; i++) {
        const t = i / sampleRate;
        const raw = rand() * 2 - 1;
        const hp = raw - prevNoise * 0.7;
        prevNoise = raw;
        const body = Math.sin(TWO_PI * 190 * t) * Math.exp(-t * 24);
        samples[startIdx + i] += (hp * 0.24 * Math.exp(-t * 20) + body * 0.16);
      }
    }

    // Hi-hat on every 8th note (broadband high-frequency energy)
    const hatLen = Math.min(len - startIdx, Math.floor(0.055 * sampleRate));
    let prev = 0;
    for (let i = 0; i < hatLen; i++) {
      const t = i / sampleRate;
      const raw = rand() * 2 - 1;
      const hp = raw - prev * 0.88;
      prev = raw;
      samples[startIdx + i] += hp * 0.14 * Math.exp(-t * 52);
    }
  }

  normalizePeak(samples, 0.92);
  return { samples, sampleRate };
}

function normalizePeak(samples: Float32Array, targetPeak: number): void {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
  }
  if (peak > 1e-6) {
    const gain = targetPeak / peak;
    for (let i = 0; i < samples.length; i++) {
      samples[i] *= gain;
    }
  }
}
