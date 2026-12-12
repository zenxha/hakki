/**
 * Tonic Key Estimator + Viterbi/HMM Chord Decoder.
 *
 * Extracts absolute chords from the chromagram + bass pitch-class profile,
 * estimates the musical tonic & mode using Temperley/Krumhansl key profiles
 * combined with functional harmonic cadence analysis, and expresses the progression
 * as Roman numerals relative to the tonic (e.g. IV → V → iii → vi).
 */

import type {
  ChordQuality,
  ChordSegment,
  Chromagram,
  HarmonyResult,
  KeyEstimate,
  KeyMode,
  Pitchgram,
} from '../types';
import {
  formatChordSymbol,
  formatNashville,
  formatRomanNumeral,
  keyLabel,
  prefersFlats,
} from './roman';

// Key profiles calibrated for modern + classical harmony (Aeolian b7 + harmonic 7 balanced in minor)
const MAJOR_PROFILE = [5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0];
const MINOR_PROFILE = [5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 3.6, 2.6];

const QUALITIES: ChordQuality[] = ['maj', 'min', '7', 'maj7', 'min7', 'dim'];

interface ChordTemplate {
  id: number;
  root: number;
  quality: ChordQuality;
  intervals: number[];
  /** L2-normalized 12-bin template vector */
  vec: Float32Array;
  /** Optional 7th interval (semitones above root) for 4-note chords */
  seventhInterval: number | null;
}

function buildTemplates(): ChordTemplate[] {
  const specs: Array<{ quality: ChordQuality; intervals: number[]; weights: number[]; seventh: number | null }> = [
    { quality: 'maj', intervals: [0, 4, 7], weights: [1.0, 0.92, 0.95], seventh: null },
    { quality: 'min', intervals: [0, 3, 7], weights: [1.0, 0.92, 0.95], seventh: null },
    { quality: '7', intervals: [0, 4, 7, 10], weights: [1.0, 0.88, 0.85, 0.86], seventh: 10 },
    { quality: 'maj7', intervals: [0, 4, 7, 11], weights: [1.0, 0.88, 0.85, 0.86], seventh: 11 },
    { quality: 'min7', intervals: [0, 3, 7, 10], weights: [1.0, 0.88, 0.85, 0.86], seventh: 10 },
    { quality: 'dim', intervals: [0, 3, 6], weights: [1.0, 0.9, 0.92], seventh: null },
  ];

  const list: ChordTemplate[] = [];
  let id = 0;
  for (let root = 0; root < 12; root++) {
    for (const s of specs) {
      const vec = new Float32Array(12);
      for (let i = 0; i < s.intervals.length; i++) {
        vec[(root + s.intervals[i]) % 12] = s.weights[i];
      }
      let norm = 0;
      for (let i = 0; i < 12; i++) norm += vec[i] * vec[i];
      norm = Math.sqrt(norm) || 1;
      for (let i = 0; i < 12; i++) vec[i] /= norm;

      list.push({
        id: id++,
        root,
        quality: s.quality,
        intervals: s.intervals,
        vec,
        seventhInterval: s.seventh,
      });
    }
  }
  return list;
}

const TEMPLATES = buildTemplates();

/**
 * Extract normalized 12-bin bass pitch-class profile (MIDI 28 E1 .. MIDI 55 G3)
 * to help disambiguate chord inversions and relative chords (e.g. Am7 vs C, Fmaj7 vs Am).
 */
function computeBassChroma(pitchgram: Pitchgram): Float32Array {
  const { numFrames, numPitches, minMidi, magnitudes } = pitchgram;
  const bass = new Float32Array(numFrames * 12);
  const lo = Math.max(0, 28 - minMidi);
  const hi = Math.min(numPitches - 1, 55 - minMidi);

  for (let f = 0; f < numFrames; f++) {
    const rowIn = f * numPitches;
    const rowOut = f * 12;
    let maxV = 0;
    for (let p = lo; p <= hi; p++) {
      if (magnitudes[rowIn + p] > maxV) maxV = magnitudes[rowIn + p];
    }
    if (maxV < 1e-4) continue;
    for (let p = lo; p <= hi; p++) {
      const v = magnitudes[rowIn + p];
      if (v > maxV * 0.25) {
        const pc = ((minMidi + p) % 12 + 12) % 12;
        // Emphasize lowest audible fundamental strongly
        const lowBias = 1 + (hi - p) / (hi - lo + 1);
        bass[rowOut + pc] += v * lowBias;
      }
    }
    let norm = 0;
    for (let pc = 0; pc < 12; pc++) norm += bass[rowOut + pc] * bass[rowOut + pc];
    if (norm > 1e-12) {
      const inv = 1 / Math.sqrt(norm);
      for (let pc = 0; pc < 12; pc++) bass[rowOut + pc] *= inv;
    }
  }
  return bass;
}

function smoothChroma(chroma: Float32Array, numFrames: number, radius: number): Float32Array {
  const out = new Float32Array(chroma.length);
  for (let f = 0; f < numFrames; f++) {
    const lo = Math.max(0, f - radius);
    const hi = Math.min(numFrames - 1, f + radius);
    const rowOut = f * 12;
    for (let k = lo; k <= hi; k++) {
      const rowIn = k * 12;
      for (let pc = 0; pc < 12; pc++) {
        out[rowOut + pc] += chroma[rowIn + pc];
      }
    }
    let norm = 0;
    for (let pc = 0; pc < 12; pc++) norm += out[rowOut + pc] * out[rowOut + pc];
    if (norm > 1e-12) {
      const inv = 1 / Math.sqrt(norm);
      for (let pc = 0; pc < 12; pc++) out[rowOut + pc] *= inv;
    }
  }
  return out;
}

function pearsonCorrelation(a: Float32Array | number[], b: number[], shift: number): number {
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < 12; i++) {
    meanA += a[(i + shift) % 12];
    meanB += b[i];
  }
  meanA /= 12;
  meanB /= 12;

  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < 12; i++) {
    const da = a[(i + shift) % 12] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  return den > 1e-12 ? num / den : 0;
}

interface RawChordSegment {
  root: number;
  quality: ChordQuality;
  startSec: number;
  endSec: number;
  confidence: number;
}

/**
 * Decode chord sequence with Viterbi HMM smoothing over all 72 chord templates.
 */
function decodeChordsViterbi(
  chromagram: Chromagram,
  bassChroma: Float32Array
): RawChordSegment[] {
  const { numFrames, times, hopSec } = chromagram;
  if (numFrames === 0) return [];

  // Smooth over ~140ms to reject percussive drum hits while preserving chord boundaries
  const radius = Math.max(1, Math.round(0.07 / hopSec));
  const smooth = smoothChroma(chromagram.chroma, numFrames, radius);
  const smoothBass = smoothChroma(bassChroma, numFrames, radius);

  const numStates = TEMPLATES.length; // 72
  const stayBonus = 0.95; // Viterbi hysteresis preventing sub-250ms chord jitter

  // Track active (non-silent) frames
  const activeMask = new Uint8Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    let sum = 0;
    for (let pc = 0; pc < 12; pc++) sum += smooth[f * 12 + pc];
    if (sum > 0.25) activeMask[f] = 1;
  }

  const dpPrev = new Float32Array(numStates);
  const dpCurr = new Float32Array(numStates);
  const backptr = new Uint8Array(numFrames * numStates);
  const frameEmissions = new Float32Array(numFrames * numStates);

  for (let f = 0; f < numFrames; f++) {
    const cRow = f * 12;
    const eRow = f * numStates;

    // Best previous state for non-stay transitions
    let bestPrevIdx = 0;
    let bestPrevVal = -Infinity;
    if (f > 0) {
      for (let s = 0; s < numStates; s++) {
        if (dpPrev[s] > bestPrevVal) {
          bestPrevVal = dpPrev[s];
          bestPrevIdx = s;
        }
      }
    }

    for (let s = 0; s < numStates; s++) {
      const tpl = TEMPLATES[s];
      let emission = 0;

      if (activeMask[f]) {
        // Cosine similarity between L2-normalized chroma and L2-normalized chord template
        let dot = 0;
        for (let pc = 0; pc < 12; pc++) {
          dot += smooth[cRow + pc] * tpl.vec[pc];
        }

        // Bass root alignment bonus (strong musical cue for root identity!)
        const bassRoot = smoothBass[cRow + tpl.root];
        const bassBonus = bassRoot * 0.22;

        // Parsimony rule for 4-note 7th chords: require audible 7th pitch class
        // so clean triads (F, G, Em, Am) stay triads while real Fm7/Bb7/Ebmaj7 win cleanly!
        let complexityPenalty = 0;
        if (tpl.seventhInterval !== null) {
          const seventhPc = (tpl.root + tpl.seventhInterval) % 12;
          const seventhEnergy = smooth[cRow + seventhPc];
          complexityPenalty = seventhEnergy < 0.28 ? 0.16 : 0.012;
        } else if (tpl.quality === 'dim') {
          complexityPenalty = 0.04;
        }

        emission = dot + bassBonus - complexityPenalty;
      }

      frameEmissions[eRow + s] = emission;

      if (f === 0) {
        dpCurr[s] = emission;
        backptr[s] = s;
      } else {
        const stayScore = dpPrev[s] + stayBonus;
        const switchScore = bestPrevVal;
        if (stayScore >= switchScore) {
          dpCurr[s] = stayScore + emission;
          backptr[f * numStates + s] = s;
        } else {
          dpCurr[s] = switchScore + emission;
          backptr[f * numStates + s] = bestPrevIdx;
        }
      }
    }

    dpPrev.set(dpCurr);
  }

  // Backtrack best path
  const path = new Uint8Array(numFrames);
  let bestEnd = 0;
  let bestEndScore = -Infinity;
  for (let s = 0; s < numStates; s++) {
    if (dpPrev[s] > bestEndScore) {
      bestEndScore = dpPrev[s];
      bestEnd = s;
    }
  }
  path[numFrames - 1] = bestEnd;
  for (let f = numFrames - 2; f >= 0; f--) {
    path[f] = backptr[(f + 1) * numStates + path[f + 1]];
  }

  // Collapse contiguous active runs into chord segments
  const rawSegments: RawChordSegment[] = [];
  let segStart = -1;
  let segState = -1;
  let confSum = 0;
  let confCount = 0;

  const pushSeg = (endFrame: number) => {
    if (segStart < 0 || segState < 0) return;
    const startSec = times[segStart];
    const endSec = endFrame < numFrames ? times[endFrame] : times[numFrames - 1] + hopSec;
    if (endSec - startSec < 0.22) return; // filter tiny transition artifacts
    const tpl = TEMPLATES[segState];
    rawSegments.push({
      root: tpl.root,
      quality: tpl.quality,
      startSec,
      endSec,
      confidence: Math.max(0, Math.min(1, confCount > 0 ? confSum / confCount : 0)),
    });
  };

  for (let f = 0; f < numFrames; f++) {
    if (!activeMask[f]) {
      if (segStart >= 0) {
        pushSeg(f);
        segStart = -1;
        segState = -1;
        confSum = 0;
        confCount = 0;
      }
      continue;
    }
    const st = path[f];
    if (segStart < 0) {
      segStart = f;
      segState = st;
      confSum = frameEmissions[f * numStates + st];
      confCount = 1;
    } else if (st === segState) {
      confSum += frameEmissions[f * numStates + st];
      confCount++;
    } else {
      pushSeg(f);
      segStart = f;
      segState = st;
      confSum = frameEmissions[f * numStates + st];
      confCount = 1;
    }
  }
  if (segStart >= 0) pushSeg(numFrames);

  // Merge adjacent identical chords (in case a brief micro-glitch was filtered out between them)
  const merged: RawChordSegment[] = [];
  for (const seg of rawSegments) {
    const prev = merged[merged.length - 1];
    if (prev && prev.root === seg.root && prev.quality === seg.quality && seg.startSec - prev.endSec < 0.35) {
      const totalDur = (prev.endSec - prev.startSec) + (seg.endSec - seg.startSec);
      prev.confidence =
        (prev.confidence * (prev.endSec - prev.startSec) +
          seg.confidence * (seg.endSec - seg.startSec)) /
        Math.max(1e-6, totalDur);
      prev.endSec = seg.endSec;
    } else {
      merged.push({ ...seg });
    }
  }

  return merged;
}

/**
 * Functional diatonic score of a decoded chord sequence under a candidate (tonic, mode).
 * Resolves relative major/minor ambiguity cleanly (e.g. F-G-Em-Am -> C major IV-V-iii-vi!).
 */
function scoreProgressionInKey(
  chords: RawChordSegment[],
  tonic: number,
  mode: KeyMode
): number {
  if (chords.length === 0) return 0;

  // Diatonic functional table: [semitoneOffset, isMinorQuality] -> weight
  const majorDiatonic: Record<string, number> = {
    '0:M': 1.25, // I
    '2:m': 0.9,  // ii
    '4:m': 0.85, // iii
    '5:M': 1.05, // IV
    '7:M': 1.1,  // V / V7
    '9:m': 0.95, // vi
    '11:d': 0.7, // vii°
  };
  const minorDiatonic: Record<string, number> = {
    '0:m': 1.2,  // i
    '2:d': 0.75, // ii°
    '3:M': 0.95, // bIII
    '5:m': 1.0,  // iv
    '7:m': 0.75, // v
    '7:M': 1.15, // V (harmonic minor dominant!)
    '8:M': 0.95, // bVI
    '10:M': 0.9, // bVII
  };

  const table = mode === 'major' ? majorDiatonic : minorDiatonic;
  let score = 0;

  const rels = chords.map((c) => ({
    rel: ((c.root - tonic) % 12 + 12) % 12,
    cls:
      c.quality === 'dim'
        ? 'd'
        : c.quality === 'min' || c.quality === 'min7'
          ? 'm'
          : 'M',
    quality: c.quality,
  }));

  for (const r of rels) {
    const key = `${r.rel}:${r.cls}`;
    score += table[key] ?? -0.55;
  }

  // Cadence & functional pattern bonuses
  for (let i = 0; i < rels.length - 1; i++) {
    const a = rels[i];
    const b = rels[i + 1];

    if (mode === 'major') {
      // V -> I or V7 -> I authentic cadence
      if (a.rel === 7 && a.cls === 'M' && b.rel === 0 && b.cls === 'M') score += 0.95;
      // ii -> V (classic jazz/pop predominant-dominant)
      if (a.rel === 2 && a.cls === 'm' && b.rel === 7 && b.cls === 'M') score += 0.65;
      // IV -> V (two major triads a whole step apart — signature major-key move!)
      if (a.rel === 5 && a.cls === 'M' && b.rel === 7 && b.cls === 'M') score += 0.55;
      // V -> vi deceptive resolution
      if (a.rel === 7 && a.cls === 'M' && b.rel === 9 && b.cls === 'm') score += 0.4;
      // IV -> V -> iii -> vi (Royal Road / Ōdō Shinkō!)
      if (
        i + 3 < rels.length &&
        a.rel === 5 && a.cls === 'M' &&
        b.rel === 7 && b.cls === 'M' &&
        rels[i + 2].rel === 4 && rels[i + 2].cls === 'm' &&
        rels[i + 3].rel === 9 && rels[i + 3].cls === 'm'
      ) {
        score += 1.2;
      }
    } else {
      // V -> i harmonic minor authentic cadence
      if (a.rel === 7 && a.cls === 'M' && b.rel === 0 && b.cls === 'm') score += 1.05;
      // bVI -> bVII -> i (Aeolian cadence)
      if (a.rel === 8 && a.cls === 'M' && b.rel === 10 && b.cls === 'M') score += 0.45;
      if (a.rel === 10 && a.cls === 'M' && b.rel === 0 && b.cls === 'm') score += 0.55;
      // i -> bVI (signature modern minor opening)
      if (a.rel === 0 && a.cls === 'm' && b.rel === 8 && b.cls === 'M') score += 0.65;
      // bVI -> bIII -> bVII (iconic Aeolian minor axis: i - bVI - bIII - bVII)
      if (
        i + 3 < rels.length &&
        a.rel === 0 && a.cls === 'm' &&
        b.rel === 8 && b.cls === 'M' &&
        rels[i + 2].rel === 3 && rels[i + 2].cls === 'M' &&
        rels[i + 3].rel === 10 && rels[i + 3].cls === 'M'
      ) {
        score += 1.1;
      }
    }
  }

  // First & last chord tonic resolution gravity
  const first = rels[0];
  const last = rels[rels.length - 1];
  if (mode === 'major') {
    if (first.rel === 0 && first.cls === 'M') score += 0.55;
    if (last.rel === 0 && last.cls === 'M') score += 0.65;
  } else {
    if (first.rel === 0 && first.cls === 'm') score += 0.65;
    if (last.rel === 0 && last.cls === 'm') score += 0.55;
  }

  return score / chords.length;
}

export function estimateKey(
  chromagram: Chromagram,
  chords: RawChordSegment[]
): KeyEstimate {
  const meanChroma = new Float32Array(12);
  let activeCount = 0;

  for (let f = 0; f < chromagram.numFrames; f++) {
    let rowSum = 0;
    for (let pc = 0; pc < 12; pc++) rowSum += chromagram.chroma[f * 12 + pc];
    if (rowSum < 0.25) continue;
    activeCount++;
    for (let pc = 0; pc < 12; pc++) {
      meanChroma[pc] += chromagram.chroma[f * 12 + pc];
    }
  }

  if (activeCount > 0) {
    for (let pc = 0; pc < 12; pc++) meanChroma[pc] /= activeCount;
  }

  const candidates: Array<{ tonic: number; mode: KeyMode; label: string; score: number }> = [];

  for (let tonic = 0; tonic < 12; tonic++) {
    for (const mode of ['major', 'minor'] as const) {
      const profile = mode === 'major' ? MAJOR_PROFILE : MINOR_PROFILE;
      const corr = pearsonCorrelation(meanChroma, profile, tonic);
      const funcScore = scoreProgressionInKey(chords, tonic, mode);
      // Blend global pitch-class correlation with functional chord-progression evidence
      const combined = corr * 0.55 + funcScore * 0.45;
      candidates.push({
        tonic,
        mode,
        label: keyLabel(tonic, mode),
        score: combined,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0] ?? { tonic: 0, mode: 'major' as KeyMode, label: 'C major', score: 0 };
  const runnerUp = candidates[1] ?? { score: 0 };
  const margin = Math.max(0, top.score - runnerUp.score);
  const confidence = Math.max(0.1, Math.min(1, 0.45 + top.score * 0.35 + margin * 0.8));

  return {
    tonic: top.tonic,
    mode: top.mode,
    label: top.label,
    confidence,
    candidates: candidates.slice(0, 6),
  };
}

export function extractHarmony(
  pitchgram: Pitchgram,
  chromagram: Chromagram
): HarmonyResult {
  const bassChroma = computeBassChroma(pitchgram);
  const rawChords = decodeChordsViterbi(chromagram, bassChroma);
  const key = estimateKey(chromagram, rawChords);
  const useFlats = prefersFlats(key.tonic, key.mode);

  const chords: ChordSegment[] = rawChords.map((c) => ({
    root: c.root,
    quality: c.quality,
    symbol: formatChordSymbol(c.root, c.quality, useFlats),
    roman: formatRomanNumeral(c.root, c.quality, key.tonic, key.mode),
    nashville: formatNashville(c.root, c.quality, key.tonic, key.mode),
    startSec: c.startSec,
    endSec: c.endSec,
    confidence: c.confidence,
  }));

  return {
    key,
    chords,
    progression: chords.map((c) => c.roman).join(' → '),
  };
}

export { QUALITIES };
