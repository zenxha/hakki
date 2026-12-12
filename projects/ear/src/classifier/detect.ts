/**
 * Piano vs. General-Mix Auto-Classifier.
 *
 * Extracts 5 interpretable acoustic descriptors (high-frequency spectral flatness,
 * post-onset exponential decay ratio, harmonic onset sharpness, harmonicity, and sub-bass ratio)
 * and combines them through a calibrated logistic score to decide:
 *   - 'piano'  -> run polyphonic MIDI note transcription
 *   - 'chords' -> run tonic-relative Roman numeral harmony extraction
 *
 * Swappable interface: a custom-trained ONNX/WebGPU CNN classifier can drop in here later.
 */

import type {
  ClassificationFeatures,
  ClassificationResult,
  MonoAudio,
  Pitchgram,
} from '../types';
import {
  computeNormalizedMagnitude,
  createHannWindow,
  resampleMono,
} from '../dsp/fft';
import { ANALYSIS_SR, HOP_SAMPLES } from '../dsp/pitchgram';

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

export function extractClassificationFeatures(
  audio: MonoAudio,
  pitchgram: Pitchgram
): ClassificationFeatures {
  const sig = resampleMono(audio.samples, audio.sampleRate, ANALYSIS_SR);
  const n = 2048;
  const win = createHannWindow(n);
  let gain = 0;
  for (let i = 0; i < n; i++) gain += win[i];

  const re = new Float32Array(n);
  const im = new Float32Array(n);
  const mag = new Float32Array((n >> 1) + 1);
  const binHz = ANALYSIS_SR / n;

  const hfLo = Math.max(1, Math.floor(3500 / binHz));
  const hfHi = Math.min(mag.length - 1, Math.ceil(9500 / binHz));
  const subHi = Math.max(2, Math.floor(110 / binHz));
  const midLo = Math.max(subHi + 1, Math.floor(130 / binHz));
  const midHi = Math.min(mag.length - 1, Math.ceil(2200 / binHz));

  const numFrames = pitchgram.numFrames;
  const frameRms = new Float32Array(numFrames);

  let flatnessSum = 0;
  let flatnessCount = 0;
  let subEnergyTotal = 0;
  let midEnergyTotal = 0;
  let harmonicEnergyTotal = 0;
  let totalSpecEnergy = 0;

  // Step through frames (subsample slightly on very long files for speed)
  const stride = Math.max(1, Math.floor(numFrames / 240));
  for (let f = 0; f < numFrames; f += stride) {
    const center = f * HOP_SAMPLES;
    computeNormalizedMagnitude(sig, center, win, re, im, mag, gain);

    let frameE = 0;
    for (let b = 1; b < mag.length; b++) {
      frameE += mag[b] * mag[b];
    }
    frameRms[f] = Math.sqrt(frameE);
    if (frameE < 1e-7) continue;

    // 1. High-frequency spectral flatness (Wiener entropy: geomMean / arithMean)
    let logSum = 0;
    let arithSum = 0;
    const hfCount = hfHi - hfLo + 1;
    for (let b = hfLo; b <= hfHi; b++) {
      const p = mag[b] * mag[b] + 1e-12;
      logSum += Math.log(p);
      arithSum += p;
    }
    const arithMean = arithSum / hfCount;
    const geomMean = Math.exp(logSum / hfCount);
    // Only count frames where high-frequency energy is non-negligible
    if (arithMean > 1e-10) {
      flatnessSum += Math.min(1, geomMean / arithMean);
      flatnessCount++;
    }

    // 2. Sub-bass vs Mid harmonic energy
    for (let b = 2; b <= subHi; b++) subEnergyTotal += mag[b] * mag[b];
    for (let b = midLo; b <= midHi; b++) midEnergyTotal += mag[b] * mag[b];

    // 3. Harmonicity: pitchgram energy vs full spectrum energy
    let pgE = 0;
    const row = f * pitchgram.numPitches;
    for (let p = 0; p < pitchgram.numPitches; p++) {
      const v = pitchgram.magnitudes[row + p];
      pgE += v * v;
    }
    harmonicEnergyTotal += Math.min(frameE, pgE);
    totalSpecEnergy += frameE;
  }

  // 4. Pitchgram onset sharpness & post-onset exponential decay behavior
  const framePitchEnergy = new Float32Array(numFrames);
  const flux = new Float32Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    const row = f * pitchgram.numPitches;
    let sum = 0;
    let posFlux = 0;
    for (let p = 0; p < pitchgram.numPitches; p++) {
      const curr = pitchgram.magnitudes[row + p];
      sum += curr * curr;
      if (f > 0) {
        const diff = curr - pitchgram.magnitudes[(f - 1) * pitchgram.numPitches + p];
        if (diff > 0) posFlux += diff;
      }
    }
    framePitchEnergy[f] = Math.sqrt(sum);
    flux[f] = posFlux;
  }

  let meanFlux = 0;
  let maxFlux = 0;
  for (let f = 0; f < numFrames; f++) {
    meanFlux += flux[f];
    if (flux[f] > maxFlux) maxFlux = flux[f];
  }
  meanFlux /= Math.max(1, numFrames);

  // Sharpness: peak-to-mean flux ratio normalized to 0..1
  const peakToMean = meanFlux > 1e-6 ? maxFlux / meanFlux : 0;
  const onsetSharpness = Math.min(1, Math.max(0, (peakToMean - 2.0) / 10.0));

  // Decay consistency: after strong onset peaks, measure how much energy decays within 180..320ms
  const onsetThresh = Math.max(meanFlux * 2.1, maxFlux * 0.22);
  const lookAheadMin = Math.max(3, Math.round(0.14 / pitchgram.hopSec));
  const lookAheadMax = Math.max(lookAheadMin + 2, Math.round(0.32 / pitchgram.hopSec));

  let decayMeasured = 0;
  let decayTotal = 0;
  let lastOnsetFrame = -999;

  for (let f = 2; f < numFrames - lookAheadMax; f++) {
    if (
      flux[f] > onsetThresh &&
      flux[f] >= flux[f - 1] &&
      flux[f] >= flux[f + 1] &&
      f - lastOnsetFrame >= 4
    ) {
      lastOnsetFrame = f;
      const peakE = Math.max(
        framePitchEnergy[f],
        framePitchEnergy[f + 1],
        framePitchEnergy[Math.min(numFrames - 1, f + 2)]
      );
      if (peakE < 1e-4) continue;

      let tailSum = 0;
      let tailCount = 0;
      for (let k = f + lookAheadMin; k <= f + lookAheadMax; k++) {
        // Stop early if another new note hits
        if (flux[k] > onsetThresh * 1.15) break;
        tailSum += framePitchEnergy[k];
        tailCount++;
      }
      if (tailCount >= 2) {
        const tailMean = tailSum / tailCount;
        // Piano decays smoothly: tailMean / peakE is typically 0.35 .. 0.85
        // Sustained pad/organ stays flat: tailMean / peakE is ~0.95 .. 1.05
        const drop = Math.max(0, Math.min(1, (peakE - tailMean) / peakE));
        decayTotal += drop;
        decayMeasured++;
      }
    }
  }

  const decayRatio = decayMeasured > 0 ? decayTotal / decayMeasured : 0;
  const highFreqFlatness = flatnessCount > 0 ? flatnessSum / flatnessCount : 0;
  const harmonicity = totalSpecEnergy > 1e-8 ? harmonicEnergyTotal / totalSpecEnergy : 0;
  const subBassRatio =
    midEnergyTotal > 1e-8 ? Math.min(2, subEnergyTotal / (midEnergyTotal + subEnergyTotal)) : 0;

  return {
    onsetSharpness,
    decayRatio,
    highFreqFlatness,
    harmonicity,
    subBassRatio,
  };
}

export function classifyAudio(
  audio: MonoAudio,
  pitchgram: Pitchgram
): ClassificationResult {
  const f = extractClassificationFeatures(audio, pitchgram);

  // Calibrated interpretable logistic model:
  // Piano's defining acoustic signature is struck-string decay (decayRatio > 0.2)
  // + crisp attacks + clean harmonicity + low broadband HF noise & low sub-bass.
  // A sustained organ/pad has high harmonicity & low noise, but near-zero post-onset decay!
  const logit =
    -1.65 +
    6.4 * f.decayRatio +
    1.6 * f.onsetSharpness +
    0.85 * f.harmonicity -
    5.8 * f.highFreqFlatness -
    3.2 * f.subBassRatio;

  const pianoScore = sigmoid(logit);
  const mode = pianoScore >= 0.5 ? 'piano' : 'chords';
  const confidence = Math.abs(pianoScore - 0.5) * 2;

  let reason: string;
  if (mode === 'piano') {
    reason = `Solo piano profile (decay ${(f.decayRatio * 100).toFixed(0)}%, harmonicity ${(f.harmonicity * 100).toFixed(0)}%, low broadband noise)`;
  } else if (f.highFreqFlatness > 0.16) {
    reason = `Full-mix/percussive spectrum detected (HF flatness ${(f.highFreqFlatness * 100).toFixed(0)}%) — routing to tonic-relative chords`;
  } else if (f.subBassRatio > 0.25) {
    reason = `Heavy bass/ensemble mix detected (sub-bass ${(f.subBassRatio * 100).toFixed(0)}%) — routing to tonic-relative chords`;
  } else {
    reason = `Sustained non-piano texture detected (decay ${(f.decayRatio * 100).toFixed(0)}%) — routing to tonic-relative chords`;
  }

  return {
    mode,
    confidence,
    pianoScore,
    reason,
    features: f,
  };
}
