/**
 * Polyphonic Piano-to-MIDI Transcriber.
 *
 * Uses per-frame Iterative Harmonic Template Subtraction (Matching Pursuit)
 * to separate true polyphonic fundamentals from overtone ghost notes,
 * followed by hysteresis tracking and re-articulation onset segmentation.
 */

import type { MidiNote, Pitchgram } from '../types';
import { midiToName } from '../dsp/pitchgram';

// Semitone offsets for piano harmonics 1..6: f, 2f, 3f, 4f, 5f, 6f
const HARM_OFFSETS = [0, 12, 19, 24, 28, 31];
// Expected relative harmonic ceiling for scoring (clamped by fundamental amplitude)
const HARM_SCORE_WEIGHTS = [1.0, 0.45, 0.25, 0.14, 0.08, 0.04];
// Subtraction ratios removed from residual when a fundamental is extracted
const HARM_SUBTRACT_RATIOS = [1.0, 0.52, 0.3, 0.18, 0.11, 0.06];

export interface TranscribeOptions {
  maxPolyphony?: number;
  minDurationSec?: number;
  /** Relative threshold vs global peak activation (0..1) */
  relativeThreshold?: number;
}

/**
 * Compute harmonic-cleaned fundamental activation matrix [numFrames * numPitches].
 */
export function extractFundamentalActivations(
  pitchgram: Pitchgram,
  maxPolyphony = 10
): Float32Array {
  const { numFrames, numPitches, magnitudes } = pitchgram;
  const activations = new Float32Array(numFrames * numPitches);
  const residual = new Float32Array(numPitches);

  // Global peak for noise-floor gating
  let globalPeak = 0;
  for (let i = 0; i < magnitudes.length; i++) {
    if (magnitudes[i] > globalPeak) globalPeak = magnitudes[i];
  }
  if (globalPeak < 1e-5) return activations;

  const absFloor = globalPeak * 0.055;

  for (let f = 0; f < numFrames; f++) {
    const row = f * numPitches;
    for (let p = 0; p < numPitches; p++) {
      residual[p] = magnitudes[row + p];
    }

    let frameMax = 0;
    for (let p = 0; p < numPitches; p++) {
      if (residual[p] > frameMax) frameMax = residual[p];
    }
    if (frameMax < absFloor) continue;

    const minFund = Math.max(absFloor, frameMax * 0.1);

    for (let iter = 0; iter < maxPolyphony; iter++) {
      let bestP = -1;
      let bestScore = 0;

      for (let p = 0; p < numPitches; p++) {
        const fund = residual[p];
        if (fund < minFund) continue;

        // Require local pitch peak (±1 semitone) so shoulder bleed never steals a note
        const left = p > 0 ? residual[p - 1] : 0;
        const right = p < numPitches - 1 ? residual[p + 1] : 0;
        if (fund < left * 0.98 || fund < right * 0.98) continue;

        let score = fund;
        for (let h = 1; h < HARM_OFFSETS.length; h++) {
          const hp = p + HARM_OFFSETS[h];
          if (hp >= numPitches) break;
          // Clamp harmonic support by fundamental * expected ratio so a weak sub-harmonic
          // cannot borrow huge energy from a real note an octave above!
          const supported = Math.min(residual[hp], fund * HARM_SCORE_WEIGHTS[h]);
          score += supported * 0.55;
        }

        if (score > bestScore) {
          bestScore = score;
          bestP = p;
        }
      }

      if (bestP < 0 || bestScore < minFund) break;

      const fundAmp = residual[bestP];
      activations[row + bestP] = fundAmp;

      // Subtract fundamental + ±1 shoulder leakage + expected harmonics
      residual[bestP] = 0;
      if (bestP > 0) residual[bestP - 1] = Math.max(0, residual[bestP - 1] - fundAmp * 0.35);
      if (bestP < numPitches - 1) {
        residual[bestP + 1] = Math.max(0, residual[bestP + 1] - fundAmp * 0.35);
      }
      for (let h = 1; h < HARM_OFFSETS.length; h++) {
        const hp = bestP + HARM_OFFSETS[h];
        if (hp >= numPitches) break;
        residual[hp] = Math.max(0, residual[hp] - fundAmp * HARM_SUBTRACT_RATIOS[h]);
      }
    }
  }

  return activations;
}

export function transcribePiano(
  pitchgram: Pitchgram,
  options: TranscribeOptions = {}
): MidiNote[] {
  const maxPolyphony = options.maxPolyphony ?? 10;
  const minDurationSec = options.minDurationSec ?? 0.055;
  const relativeThreshold = options.relativeThreshold ?? 0.16;

  const { numFrames, numPitches, minMidi, times, hopSec } = pitchgram;
  const act = extractFundamentalActivations(pitchgram, maxPolyphony);

  // Light 3-frame median/bridge smoothing per pitch to remove 1-frame dropouts
  const smooth = new Float32Array(act.length);
  for (let p = 0; p < numPitches; p++) {
    for (let f = 0; f < numFrames; f++) {
      const c = act[f * numPitches + p];
      const prev = f > 0 ? act[(f - 1) * numPitches + p] : 0;
      const next = f < numFrames - 1 ? act[(f + 1) * numPitches + p] : 0;
      if (c === 0 && prev > 0 && next > 0) {
        smooth[f * numPitches + p] = Math.min(prev, next) * 0.85;
      } else {
        smooth[f * numPitches + p] = c;
      }
    }
  }

  let peakAct = 0;
  for (let i = 0; i < smooth.length; i++) {
    if (smooth[i] > peakAct) peakAct = smooth[i];
  }
  if (peakAct < 1e-5) return [];

  const onsetThresh = peakAct * relativeThreshold;
  const sustainThresh = onsetThresh * 0.32;
  const minFrames = Math.max(2, Math.round(minDurationSec / hopSec));

  const notes: MidiNote[] = [];

  for (let p = 0; p < numPitches; p++) {
    let active = false;
    let startFrame = 0;
    let notePeak = 0;
    let peakFrame = 0;
    let localMinSincePeak = Infinity;
    let troughFrame = 0;
    let framesSinceStart = 0;

    /**
     * Window-agnostic onset refinement:
     * For a symmetric Hann window of ANY length (bass 743ms, mid 185ms, treble 93ms),
     * the convolution of a step attack peaks in first derivative (dA/dt) right at the true onset!
     */
    const refineOnsetFrame = (rawStart: number, rawPeak: number): number => {
      const lo = Math.max(1, rawStart);
      const hi = Math.min(numFrames - 1, Math.max(lo, rawPeak));
      let bestF = rawStart;
      let bestSlope = -Infinity;
      for (let k = lo; k <= hi; k++) {
        const slope = smooth[k * numPitches + p] - smooth[(k - 1) * numPitches + p];
        if (slope > bestSlope) {
          bestSlope = slope;
          bestF = k;
        }
      }
      return bestF;
    };

    const flush = (endFrame: number) => {
      const refinedStart = refineOnsetFrame(startFrame, peakFrame);
      const durFrames = endFrame - refinedStart;
      if (durFrames >= minFrames && notePeak >= onsetThresh) {
        const startSec = times[refinedStart];
        const endSec =
          endFrame < numFrames ? times[endFrame] : times[numFrames - 1] + hopSec;
        const durationSec = Math.max(minDurationSec, endSec - startSec);
        const normVel = Math.min(1, notePeak / peakAct);
        const velocity = Math.max(28, Math.min(127, Math.round(32 + normVel * 92)));
        const midi = minMidi + p;
        notes.push({
          midi,
          name: midiToName(midi),
          startSec,
          durationSec,
          velocity,
        });
      }
    };

    for (let f = 0; f < numFrames; f++) {
      const v = smooth[f * numPitches + p];
      const prev = f > 0 ? smooth[(f - 1) * numPitches + p] : 0;

      if (!active) {
        if (v >= onsetThresh) {
          active = true;
          startFrame = f;
          notePeak = v;
          peakFrame = f;
          localMinSincePeak = v;
          troughFrame = f;
          framesSinceStart = 0;
        }
      } else {
        framesSinceStart++;
        if (v < sustainThresh) {
          flush(f);
          active = false;
          continue;
        }

        // Detect re-articulated repeated note:
        // After reaching a peak and decaying to <= 72% of peak, a sustained rise
        // back above onsetThresh (>= 1.45x the trough) indicates a fresh hammer strike.
        if (
          framesSinceStart >= 4 &&
          localMinSincePeak < notePeak * 0.72 &&
          v >= onsetThresh &&
          v > prev &&
          v >= localMinSincePeak * 1.45
        ) {
          flush(Math.max(startFrame + minFrames, troughFrame));
          startFrame = troughFrame;
          notePeak = v;
          peakFrame = f;
          localMinSincePeak = v;
          troughFrame = f;
          framesSinceStart = 0;
          continue;
        }

        if (v > notePeak) {
          notePeak = v;
          peakFrame = f;
          localMinSincePeak = v;
          troughFrame = f;
        } else if (v < localMinSincePeak) {
          localMinSincePeak = v;
          troughFrame = f;
        }
      }
    }

    if (active) {
      flush(numFrames);
    }
  }

  notes.sort((a, b) => a.startSec - b.startSec || a.midi - b.midi);
  return notes;
}
