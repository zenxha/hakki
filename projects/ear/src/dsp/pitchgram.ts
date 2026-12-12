/**
 * Multi-Resolution 88-Key Pitchgram (MIDI 21 A0 .. MIDI 108 C8)
 *
 * Uses 3 matched frequency bands so bass notes (A0 = 27.5Hz vs A#0 = 29.1Hz)
 * have razor-sharp pitch resolution while treble notes keep crisp ~46ms onset timing:
 *   - Bass band:   sr/4 (5512.5 Hz), N=4096 (1.35 Hz/bin) -> MIDI 21..47
 *   - Mid band:    sr   (22050 Hz),  N=4096 (5.38 Hz/bin) -> MIDI 48..71
 *   - Treble band: sr   (22050 Hz),  N=2048 (10.77 Hz/bin) -> MIDI 72..108
 */

import type { MonoAudio, Pitchgram } from '../types';
import {
  computeNormalizedMagnitude,
  createHannWindow,
  decimate4x,
  resampleMono,
} from './fft';

export const MIN_MIDI = 21; // A0
export const MAX_MIDI = 108; // C8
export const NUM_PITCHES = MAX_MIDI - MIN_MIDI + 1; // 88
export const ANALYSIS_SR = 22050;
export const HOP_SAMPLES = 512; // ~23.22 ms per frame at 22050 Hz

export function midiToFreq(midi: number, tuningCents = 0): number {
  return 440 * Math.pow(2, (midi - 69 + tuningCents / 100) / 12);
}

export function freqToMidi(freq: number): number {
  return 69 + 12 * Math.log2(Math.max(1e-6, freq) / 440);
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToName(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[pc]}${octave}`;
}

/**
 * Sample a narrow semitone band around exact frequency `f` from a magnitude spectrum.
 * Uses quadratic peak interpolation when a local maximum lies within ±0.45 semitone
 * so off-bin pure tones preserve exact amplitude and avoid leaking into adjacent semitones.
 */
function samplePitchMagnitude(
  mag: Float32Array,
  freq: number,
  sampleRate: number,
  fftSize: number
): number {
  const binSpacing = sampleRate / fftSize;
  const exactBin = freq / binSpacing;
  const halfSemitoneBins = (freq * (Math.pow(2, 0.42 / 12) - 1)) / binSpacing;
  const lo = Math.max(1, Math.floor(exactBin - Math.max(0.65, halfSemitoneBins)));
  const hi = Math.min(mag.length - 2, Math.ceil(exactBin + Math.max(0.65, halfSemitoneBins)));

  let bestBin = Math.round(exactBin);
  let bestVal = 0;
  for (let b = lo; b <= hi; b++) {
    if (mag[b] > bestVal) {
      bestVal = mag[b];
      bestBin = b;
    }
  }

  if (bestVal <= 0) return 0;

  // Check if peak actually belongs to this semitone (not leaking from an adjacent semitone)
  const yL = mag[bestBin - 1];
  const yC = mag[bestBin];
  const yR = mag[bestBin + 1];
  let refinedBin = bestBin;
  let refinedMag = yC;

  if (yC >= yL && yC >= yR) {
    const denom = yL - 2 * yC + yR;
    if (Math.abs(denom) > 1e-12) {
      const delta = 0.5 * (yL - yR) / denom;
      if (Math.abs(delta) <= 0.55) {
        refinedBin = bestBin + delta;
        refinedMag = yC - 0.25 * (yL - yR) * delta;
      }
    }
  } else {
    // Not a local spectral peak (shoulder of a louder neighbor): fall back to linear interp at exactBin
    const b0 = Math.max(0, Math.min(mag.length - 2, Math.floor(exactBin)));
    const frac = exactBin - b0;
    const interp = mag[b0] * (1 - frac) + mag[b0 + 1] * frac;
    // Attenuate non-peak shoulders so adjacent semitones stay crisp
    return interp * 0.45;
  }

  const peakFreq = refinedBin * binSpacing;
  const centsDiff = Math.abs(1200 * Math.log2(Math.max(1e-6, peakFreq) / freq));
  if (centsDiff > 52) {
    return 0;
  }
  // Smooth cosine taper from 0..50 cents off-center
  const weight = Math.cos((centsDiff / 52) * (Math.PI * 0.5));
  return Math.max(0, refinedMag * (0.25 + 0.75 * weight));
}

/**
 * Estimate global tuning deviation in cents (±45 cents) from strong spectral peaks
 * in the mid-band (150 Hz .. 2400 Hz).
 */
function estimateTuningCents(
  samples: Float32Array,
  sampleRate: number,
  hop: number
): number {
  const n = 4096;
  const win = createHannWindow(n);
  let gain = 0;
  for (let i = 0; i < n; i++) gain += win[i];
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  const mag = new Float32Array((n >> 1) + 1);
  const binSpacing = sampleRate / n;

  // Circular histogram of cent deviations in [-50, +50) -> map to angle in [-pi, pi)
  let cosSum = 0;
  let sinSum = 0;
  let totalW = 0;

  const numFrames = Math.max(1, Math.floor(samples.length / hop));
  const step = Math.max(1, Math.floor(numFrames / 48)); // sample up to ~48 frames

  const minBin = Math.max(2, Math.floor(150 / binSpacing));
  const maxBin = Math.min(mag.length - 2, Math.ceil(2400 / binSpacing));

  for (let f = 0; f < numFrames; f += step) {
    computeNormalizedMagnitude(samples, f * hop, win, re, im, mag, gain);
    for (let b = minBin; b <= maxBin; b++) {
      const yL = mag[b - 1];
      const yC = mag[b];
      const yR = mag[b + 1];
      if (yC > 0.015 && yC > yL && yC > yR) {
        const denom = yL - 2 * yC + yR;
        if (Math.abs(denom) < 1e-12) continue;
        const delta = (0.5 * (yL - yR)) / denom;
        if (Math.abs(delta) > 0.5) continue;
        const freq = (b + delta) * binSpacing;
        const midi = freqToMidi(freq);
        const cents = (midi - Math.round(midi)) * 100; // [-50, 50]
        const theta = (cents / 50) * Math.PI;
        cosSum += Math.cos(theta) * yC;
        sinSum += Math.sin(theta) * yC;
        totalW += yC;
      }
    }
  }

  if (totalW < 0.05) return 0;
  const meanTheta = Math.atan2(sinSum, cosSum);
  const est = (meanTheta / Math.PI) * 50;
  // Ignore tiny noise offsets < 4 cents
  return Math.abs(est) < 4 ? 0 : Math.max(-45, Math.min(45, est));
}

export function computePitchgram(audio: MonoAudio): Pitchgram {
  const sig = resampleMono(audio.samples, audio.sampleRate, ANALYSIS_SR);
  const sigBass = decimate4x(sig);
  const bassSr = ANALYSIS_SR / 4;

  const numFrames = Math.max(1, Math.floor(sig.length / HOP_SAMPLES));
  const hopSec = HOP_SAMPLES / ANALYSIS_SR;
  const times = new Float32Array(numFrames);
  const magnitudes = new Float32Array(numFrames * NUM_PITCHES);

  const tuningCents = estimateTuningCents(sig, ANALYSIS_SR, HOP_SAMPLES);

  // Pre-build frequency table for MIDI 21..108
  const freqs = new Float32Array(NUM_PITCHES);
  for (let p = 0; p < NUM_PITCHES; p++) {
    freqs[p] = midiToFreq(MIN_MIDI + p, tuningCents);
  }

  // Band buffers
  const nBass = 4096;
  const winBass = createHannWindow(nBass);
  let gainBass = 0;
  for (let i = 0; i < nBass; i++) gainBass += winBass[i];
  const reBass = new Float32Array(nBass);
  const imBass = new Float32Array(nBass);
  const magBass = new Float32Array((nBass >> 1) + 1);

  const nMid = 4096;
  const winMid = createHannWindow(nMid);
  let gainMid = 0;
  for (let i = 0; i < nMid; i++) gainMid += winMid[i];
  const reMid = new Float32Array(nMid);
  const imMid = new Float32Array(nMid);
  const magMid = new Float32Array((nMid >> 1) + 1);

  const nHigh = 2048;
  const winHigh = createHannWindow(nHigh);
  let gainHigh = 0;
  for (let i = 0; i < nHigh; i++) gainHigh += winHigh[i];
  const reHigh = new Float32Array(nHigh);
  const imHigh = new Float32Array(nHigh);
  const magHigh = new Float32Array((nHigh >> 1) + 1);

  for (let f = 0; f < numFrames; f++) {
    const center = f * HOP_SAMPLES;
    times[f] = center / ANALYSIS_SR;

    computeNormalizedMagnitude(sigBass, center >> 2, winBass, reBass, imBass, magBass, gainBass);
    computeNormalizedMagnitude(sig, center, winMid, reMid, imMid, magMid, gainMid);
    computeNormalizedMagnitude(sig, center, winHigh, reHigh, imHigh, magHigh, gainHigh);

    const rowOffset = f * NUM_PITCHES;
    for (let p = 0; p < NUM_PITCHES; p++) {
      const midi = MIN_MIDI + p;
      const freq = freqs[p];
      let val: number;
      if (midi <= 47) {
        val = samplePitchMagnitude(magBass, freq, bassSr, nBass);
      } else if (midi <= 71) {
        val = samplePitchMagnitude(magMid, freq, ANALYSIS_SR, nMid);
      } else {
        val = samplePitchMagnitude(magHigh, freq, ANALYSIS_SR, nHigh);
      }
      magnitudes[rowOffset + p] = val;
    }
  }

  return {
    times,
    magnitudes,
    numFrames,
    numPitches: NUM_PITCHES,
    minMidi: MIN_MIDI,
    hopSec,
    tuningCents,
  };
}
