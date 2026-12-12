/**
 * 12-Bin Pitch Class Profile (Chromagram) extracted from the 88-key Pitchgram.
 * Uses logarithmic compression + gentle harmonic weighting + L2 normalization
 * for robust chord & tonic estimation across diverse instruments and mixes.
 */

import type { Chromagram, Pitchgram } from '../types';

export function computeChromagram(pitchgram: Pitchgram): Chromagram {
  const { numFrames, numPitches, minMidi, magnitudes, times, hopSec } = pitchgram;
  const chroma = new Float32Array(numFrames * 12);

  // Focus on MIDI 36 (C2, 65.4Hz) .. MIDI 95 (B6, 1975.5Hz) — harmonic sweet spot
  const minP = Math.max(0, 36 - minMidi);
  const maxP = Math.min(numPitches - 1, 95 - minMidi);

  // Mid-register weighting (emphasizes C3..B5 fundamentals, gently tapers extreme lows/highs)
  const pitchWeights = new Float32Array(numPitches);
  for (let p = minP; p <= maxP; p++) {
    const midi = minMidi + p;
    const distFromCenter = (midi - 60) / 24;
    pitchWeights[p] = 0.55 + 0.45 * Math.exp(-0.5 * distFromCenter * distFromCenter);
  }

  const gamma = 40; // log compression sensitivity

  for (let f = 0; f < numFrames; f++) {
    const rowIn = f * numPitches;
    const rowOut = f * 12;

    // Frame peak for relative noise floor gating
    let frameMax = 0;
    for (let p = minP; p <= maxP; p++) {
      const m = magnitudes[rowIn + p];
      if (m > frameMax) frameMax = m;
    }
    if (frameMax < 1e-4) continue;

    // Slight harmonic suppression: if a pitch has strong energy an octave below,
    // downweight its redundant overtone contribution slightly while preserving true chord voicings.
    const floor = frameMax * 0.04;
    for (let p = minP; p <= maxP; p++) {
      const mag = magnitudes[rowIn + p];
      if (mag < floor) continue;

      const pc = ((minMidi + p) % 12 + 12) % 12;
      let suppressed = mag;

      // Partial suppression of 3rd harmonic (+19 semitones, fifth above octave)
      // when fundamental is strong, preventing single roots from faking V chords!
      if (p >= 19) {
        const fund = magnitudes[rowIn + p - 19];
        if (fund > mag * 0.85) {
          suppressed = Math.max(0, mag - fund * 0.22);
        }
      }

      const compressed = Math.log1p(gamma * suppressed) * pitchWeights[p];
      chroma[rowOut + pc] += compressed;
    }

    // L2 normalize non-silent chroma frame
    let normSq = 0;
    for (let pc = 0; pc < 12; pc++) {
      const v = chroma[rowOut + pc];
      normSq += v * v;
    }
    if (normSq > 1e-12) {
      const invNorm = 1 / Math.sqrt(normSq);
      for (let pc = 0; pc < 12; pc++) {
        chroma[rowOut + pc] *= invNorm;
      }
    }
  }

  return {
    times,
    chroma,
    numFrames,
    hopSec,
  };
}
