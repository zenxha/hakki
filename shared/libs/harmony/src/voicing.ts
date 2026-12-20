/**
 * Two-layer DP/Viterbi Voice-Leading Optimizer (ADR-002).
 *
 * - Upper structure in [52, 79] (E3..G5) with hard Low-Interval Limits.
 * - Independent bass layer in [28, 55] (E1..G3) via 1D Viterbi near F#2 (42),
 *   staying >= 5 semitones below the lowest upper voice.
 * - Styles: 'smooth', 'drop2', 'shell', 'rootless' (Bill Evans Type A & B).
 * - Exact cyclic DP when `loop: true`.
 */

import {
  GUIDE_TONE_INTERVALS,
  QUALITY_INTERVALS,
  TENSION_INTERVALS,
  isDominantQuality,
  isMinorQuality,
  midiToNoteName,
  normalizePitchClass,
  shouldUseFlatsForChord,
} from './spelling';
import type {
  ChordSpec,
  NoteRole,
  PitchClass,
  VoiceLeadingOptions,
  VoicedChord,
  VoicedNote,
  Voicing,
  VoicingStyle,
} from './types';

const UPPER_MIN = 52; // E3
const UPPER_MAX = 79; // G5
const BASS_MIN = 28; // E1
const BASS_MAX = 55; // G3
const MAX_CANDIDATES = 24;

interface UpperCandidate {
  notes: number[];
  rootlessType?: 'A' | 'B';
  unaryCost: number;
}

/**
 * Hard Low-Interval Limits (LIL) from jazz arranging acoustics:
 *   m2 (1) >= C4 (60)
 *   M2 (2) >= G3 (55)
 *   m3/M3 (3,4) >= E3 (52)
 *   P4/TT (5,6) >= D3 (50)
 */
function passesLowIntervalLimits(notes: readonly number[]): boolean {
  for (let i = 0; i < notes.length - 1; i++) {
    const low = notes[i];
    const diff = notes[i + 1] - low;
    if (diff === 1 && low < 60) return false;
    if (diff === 2 && low < 55) return false;
    if ((diff === 3 || diff === 4) && low < 52) return false;
    if ((diff === 5 || diff === 6) && low < 50) return false;
  }
  return true;
}

function getTargetIntervals(chord: ChordSpec, style: VoicingStyle): number[] {
  const core = [...QUALITY_INTERVALS[chord.quality]];
  const extra: number[] = [];

  if (chord.isAlt && isDominantQuality(chord.quality)) {
    extra.push(3, 8); // #9, b13 (or b9=1)
  } else if (chord.tensions && chord.tensions.length > 0) {
    for (const t of chord.tensions) {
      const semi = TENSION_INTERVALS[t];
      if (!core.includes(semi) && !extra.includes(semi)) {
        extra.push(semi);
      }
    }
  }

  if (style === 'shell') {
    const guides = [...GUIDE_TONE_INTERVALS[chord.quality]];
    if (extra.length > 0) {
      return [...guides, extra[0]];
    }
    if (guides.length < 2) {
      // Triads: 3rd + 5th (or root)
      const fifth = core.find((s) => s === 7 || s === 6 || s === 8);
      if (fifth !== undefined) guides.push(fifth);
      else guides.push(0);
    } else if (guides.length === 2 && !guides.includes(0)) {
      // Classic 3-note shell: R + 3 + 7 or 3 + 7 + 5/color
      return [0, ...guides];
    }
    return guides;
  }

  if (style === 'drop2') {
    // Drop-2 requires exactly 4 pitch classes.
    const pool: number[] = [];
    const guides = GUIDE_TONE_INTERVALS[chord.quality];
    for (const g of guides) {
      if (!pool.includes(g)) pool.push(g);
    }
    // Add tensions first (displacing 5th or root), then 5th, then root
    for (const t of extra) {
      if (pool.length < 4 && !pool.includes(t)) pool.push(t);
    }
    const fifth = core.find((s) => s === 7 || s === 6 || s === 8);
    if (pool.length < 4 && fifth !== undefined && !pool.includes(fifth)) {
      pool.push(fifth);
    }
    if (pool.length < 4 && !pool.includes(0)) {
      pool.push(0);
    }
    // If still < 4 (e.g. triad), add remaining core tones or double root
    for (const c of core) {
      if (pool.length < 4 && !pool.includes(c)) pool.push(c);
    }
    return pool.slice(0, 4);
  }

  // 'smooth': 3-4 upper voices (guide tones + essential 5th/root + top tensions)
  const pool: number[] = [];
  for (const g of GUIDE_TONE_INTERVALS[chord.quality]) {
    if (!pool.includes(g)) pool.push(g);
  }
  if (extra.length > 0) {
    // Keep guide tones + tensions (up to 2), omit 5th if crowded, keep root only if space
    for (const t of extra.slice(0, 2)) {
      if (!pool.includes(t)) pool.push(t);
    }
    if (pool.length < 4) {
      const fifth = core.find((s) => s === 7 || s === 6 || s === 8);
      if (fifth !== undefined && !pool.includes(fifth)) pool.push(fifth);
    }
    if (pool.length < 4 && !pool.includes(0)) {
      pool.push(0);
    }
  } else {
    for (const c of core) {
      if (!pool.includes(c)) pool.push(c);
    }
  }
  return pool.slice(0, 4);
}

/**
 * Generates Bill Evans Type A (3-5/13-7-9) and Type B (7-9-3-5/13) rootless templates.
 */
function getRootlessTemplates(chord: ChordSpec): Array<{ intervals: number[]; type: 'A' | 'B' }> {
  const tensions = chord.tensions ?? [];
  const has = (t: string) => tensions.includes(t as never);

  let third = 4;
  let fifthOrColor = 7;
  let seventh = 11;
  let ninth = 2;

  if (chord.quality === '7' || chord.quality === 'aug7') {
    third = 4;
    seventh = 10;
    if (chord.isAlt) {
      fifthOrColor = 8; // b13
      ninth = has('b9') ? 1 : 3; // #9 or b9
    } else {
      fifthOrColor = has('b13') ? 8 : 9; // 13 (or b13)
      ninth = has('b9') ? 1 : has('#9') ? 3 : 2; // 9
    }
  } else if (chord.quality === '7sus4' || chord.quality === 'sus4') {
    third = 5;
    fifthOrColor = 9; // 13
    seventh = 10;
    ninth = 2;
  } else if (chord.quality === 'min7' || chord.quality === 'min') {
    third = 3;
    fifthOrColor = has('11') ? 5 : 7;
    seventh = 10;
    ninth = 2;
  } else if (chord.quality === 'minMaj7') {
    third = 3;
    fifthOrColor = 7;
    seventh = 11;
    ninth = 2;
  } else if (chord.quality === 'min6') {
    third = 3;
    fifthOrColor = 7;
    seventh = 9;
    ninth = 2;
  } else if (chord.quality === 'm7b5') {
    third = 3;
    fifthOrColor = 6;
    seventh = 10;
    ninth = has('9') ? 2 : 5; // 11 or 9
  } else if (chord.quality === 'dim7' || chord.quality === 'dim') {
    third = 3;
    fifthOrColor = 6;
    seventh = 9;
    ninth = 0; // root completes symmetric dim7
  } else if (chord.quality === '6') {
    third = 4;
    fifthOrColor = 7;
    seventh = 9;
    ninth = 2;
  } else if (chord.quality === 'aug') {
    third = 4;
    fifthOrColor = 8;
    seventh = 11;
    ninth = 2;
  } else {
    // maj7, maj, sus2
    third = chord.quality === 'sus2' ? 2 : 4;
    fifthOrColor = has('#11') ? 6 : 7;
    seventh = chord.quality === 'maj' ? 9 : 11;
    ninth = 2;
  }

  // Deduplicate while preserving Type A / Type B bottom-to-top order
  const dedup = (arr: number[]) => arr.filter((v, idx) => arr.indexOf(v) === idx);
  const typeA = dedup([third, fifthOrColor, seventh, ninth]);
  const typeB = dedup([seventh, ninth, third, fifthOrColor]);
  return [
    { intervals: typeA, type: 'A' },
    { intervals: typeB, type: 'B' },
  ];
}

/** Realizes a bottom-to-top pitch-class stack starting at `startMidi`. */
function realizeStack(root: PitchClass, orderedIntervals: readonly number[], startMidi: number): number[] {
  const res: number[] = [];
  let cursor = startMidi;
  for (let i = 0; i < orderedIntervals.length; i++) {
    const targetPc = normalizePitchClass(root + orderedIntervals[i]);
    if (i === 0) {
      const diff = normalizePitchClass(targetPc - cursor);
      cursor += diff;
    } else {
      let diff: number = normalizePitchClass(targetPc - cursor);
      if (diff === 0) diff = 12;
      cursor += diff;
    }
    res.push(cursor);
  }
  return res;
}

/**
 * Unary cost phi(u) per ADR-002:
 * - Quadratic centroid gravity: 0.04 * (mean(u) - centerMidi)^2
 * - Spread excess penalty
 * - Non-dominant minor-9th clash penalty
 */
function computeUnaryCost(
  notes: readonly number[],
  chord: ChordSpec,
  style: VoicingStyle,
  centerMidi: number,
): number {
  const mean = notes.reduce((s, n) => s + n, 0) / notes.length;
  let cost = 0.04 * (mean - centerMidi) * (mean - centerMidi);

  const span = notes[notes.length - 1] - notes[0];
  const idealMaxSpan = style === 'drop2' ? 17 : style === 'rootless' ? 14 : 15;
  if (span > idealMaxSpan) {
    cost += 0.35 * (span - idealMaxSpan);
  }

  // Non-dominant minor-9th clash penalty (13 semitones between any two upper voices)
  if (!isDominantQuality(chord.quality)) {
    for (let i = 0; i < notes.length; i++) {
      for (let j = i + 1; j < notes.length; j++) {
        if (notes[j] - notes[i] === 13) {
          cost += 4.0;
        }
      }
    }
  }

  return cost;
}

function generateUpperCandidates(
  chord: ChordSpec,
  style: VoicingStyle,
  centerMidi: number,
): UpperCandidate[] {
  const rawList: Array<{ notes: number[]; rootlessType?: 'A' | 'B' }> = [];

  if (style === 'rootless') {
    const templates = getRootlessTemplates(chord);
    for (const tpl of templates) {
      for (let baseOct = 48; baseOct <= 68; baseOct += 12) {
        const stack = realizeStack(chord.root, tpl.intervals, baseOct);
        if (stack[0] >= UPPER_MIN && stack[stack.length - 1] <= UPPER_MAX) {
          rawList.push({ notes: stack, rootlessType: tpl.type });
        }
      }
    }
  } else {
    const intervals = getTargetIntervals(chord, style);
    const n = intervals.length;

    // Generate every cyclic inversion of the pitch-class set across the upper register
    for (let inv = 0; inv < n; inv++) {
      const rotated: number[] = [];
      for (let k = 0; k < n; k++) {
        rotated.push(intervals[(inv + k) % n]);
      }

      for (let start = UPPER_MIN - 4; start <= 69; start += 12) {
        const close = realizeStack(chord.root, rotated, start);

        if (style === 'drop2') {
          // Ensure 4 voices (double bottom note an octave up for triads)
          const four = close.length === 4 ? close : [...close, close[0] + 12];
          // Drop the 2nd-highest voice (index 2) down an octave
          const dropped = [four[2] - 12, four[0], four[1], four[3]].sort((a, b) => a - b);
          if (dropped[0] >= UPPER_MIN && dropped[dropped.length - 1] <= UPPER_MAX) {
            rawList.push({ notes: dropped });
          }
        } else {
          if (close[0] >= UPPER_MIN && close[close.length - 1] <= UPPER_MAX) {
            rawList.push({ notes: close });
          }
          // For 'smooth', also allow semi-open voicing (top voice up or 2nd voice dropped)
          if (style === 'smooth' && close.length >= 3) {
            const semiOpen = [...close];
            semiOpen[0] = semiOpen[0] + 12;
            semiOpen.sort((a, b) => a - b);
            if (semiOpen[0] >= UPPER_MIN && semiOpen[semiOpen.length - 1] <= UPPER_MAX) {
              rawList.push({ notes: semiOpen });
            }
          }
        }
      }
    }
  }

  // Deduplicate and apply hard Low-Interval Limits
  const byKey = new Map<string, UpperCandidate>();
  const addCandidate = (notes: number[], rootlessType?: 'A' | 'B') => {
    const key = notes.join(',');
    if (byKey.has(key)) return;
    byKey.set(key, {
      notes,
      rootlessType,
      unaryCost: computeUnaryCost(notes, chord, style, centerMidi),
    });
  };

  for (const item of rawList) {
    if (passesLowIntervalLimits(item.notes)) {
      addCandidate(item.notes, item.rootlessType);
    }
  }

  // Fallback if strict LIL filtered everything (e.g. extreme register or dense cluster)
  if (byKey.size === 0) {
    for (const item of rawList) {
      addCandidate(item.notes, item.rootlessType);
    }
  }
  if (byKey.size === 0) {
    const fallback = realizeStack(chord.root, QUALITY_INTERVALS[chord.quality], 60);
    addCandidate(fallback);
  }

  return Array.from(byKey.values())
    .sort((a, b) => a.unaryCost - b.unaryCost)
    .slice(0, MAX_CANDIDATES);
}

function getGuidePitchClasses(chord: ChordSpec): Set<PitchClass> {
  const set = new Set<PitchClass>();
  for (const semi of GUIDE_TONE_INTERVALS[chord.quality]) {
    set.add(normalizePitchClass(chord.root + semi));
  }
  return set;
}

/**
 * Transition cost psi(u, v) per ADR-002:
 * - Voice-movement L1 distance (w = 1.0)
 * - Common-tone retention bonus (-1.2 per held MIDI pitch)
 * - Guide-tone half-step resolution bonus (-1.8) and whole-step bonus (-0.7)
 * - Voice-overlap / crossing penalty (+2.5)
 * - Soprano leap restraint above a major 3rd (+0.4 per excess semitone)
 */
function computeTransitionCost(
  u: readonly number[],
  v: readonly number[],
  prevChord: ChordSpec,
  currChord: ChordSpec,
): number {
  let l1 = 0;
  const lenU = u.length;
  const lenV = v.length;

  if (lenU === lenV) {
    for (let i = 0; i < lenU; i++) {
      l1 += Math.abs(v[i] - u[i]);
    }
  } else {
    // Match each voice in the larger set to its nearest voice in the smaller set
    const longer = lenU > lenV ? u : v;
    const shorter = lenU > lenV ? v : u;
    for (let i = 0; i < longer.length; i++) {
      let best = Infinity;
      for (let j = 0; j < shorter.length; j++) {
        const d = Math.abs(longer[i] - shorter[j]);
        if (d < best) best = d;
      }
      l1 += best;
    }
  }

  // Common-tone retention bonus (-1.2 per held MIDI pitch)
  const uSet = new Set(u);
  let commonBonus = 0;
  for (const pitch of v) {
    if (uSet.has(pitch)) commonBonus -= 1.2;
  }

  // Guide-tone half-step (-1.8) & whole-step (-0.7) resolution bonus
  const prevGuides = getGuidePitchClasses(prevChord);
  const currGuides = getGuidePitchClasses(currChord);
  let guideBonus = 0;
  for (const pu of u) {
    if (!prevGuides.has(normalizePitchClass(pu))) continue;
    let bestStep = Infinity;
    for (const pv of v) {
      if (!currGuides.has(normalizePitchClass(pv))) continue;
      const d = Math.abs(pv - pu);
      if (d > 0 && d < bestStep) bestStep = d;
    }
    if (bestStep === 1) guideBonus -= 1.8;
    else if (bestStep === 2) guideBonus -= 0.7;
  }

  // Voice-overlap / crossing penalty (+2.5)
  let crossingPenalty = 0;
  if (v[0] > u[lenU - 1] || u[0] > v[lenV - 1]) {
    crossingPenalty += 2.5;
  } else if (lenU === lenV) {
    for (let i = 0; i < lenU; i++) {
      if (i > 0 && v[i] < u[i - 1]) crossingPenalty += 2.5;
      if (i < lenU - 1 && v[i] > u[i + 1]) crossingPenalty += 2.5;
    }
  }

  // Soprano leap restraint above a major 3rd (+0.4 per excess semitone)
  const sopranoJump = Math.abs(v[lenV - 1] - u[lenU - 1]);
  const sopranoPenalty = sopranoJump > 4 ? 0.4 * (sopranoJump - 4) : 0;

  return l1 + commonBonus + guideBonus + crossingPenalty + sopranoPenalty;
}

/**
 * Exact DP/Viterbi solver for the upper-structure sequence (linear or cyclic loop).
 */
function solveUpperDP(
  chords: readonly ChordSpec[],
  candidates: readonly UpperCandidate[][],
  loop: boolean,
): { indices: number[]; transitionCosts: number[] } {
  const n = chords.length;
  if (n === 0) return { indices: [], transitionCosts: [] };
  if (n === 1) return { indices: [0], transitionCosts: [0] };

  const runLinearFrom = (fixedStartIdx: number | null) => {
    const dp: number[][] = Array.from({ length: n }, (_, i) =>
      new Array<number>(candidates[i].length).fill(Infinity),
    );
    const parent: number[][] = Array.from({ length: n }, (_, i) =>
      new Array<number>(candidates[i].length).fill(-1),
    );

    if (fixedStartIdx !== null) {
      dp[0][fixedStartIdx] = candidates[0][fixedStartIdx].unaryCost;
    } else {
      for (let j = 0; j < candidates[0].length; j++) {
        dp[0][j] = candidates[0][j].unaryCost;
      }
    }

    for (let i = 1; i < n; i++) {
      const prevCands = candidates[i - 1];
      const currCands = candidates[i];
      for (let currIdx = 0; currIdx < currCands.length; currIdx++) {
        let bestCost = Infinity;
        let bestPrev = 0;
        const currNotes = currCands[currIdx].notes;
        const currUnary = currCands[currIdx].unaryCost;

        for (let prevIdx = 0; prevIdx < prevCands.length; prevIdx++) {
          if (dp[i - 1][prevIdx] === Infinity) continue;
          const trans = computeTransitionCost(
            prevCands[prevIdx].notes,
            currNotes,
            chords[i - 1],
            chords[i],
          );
          const total = dp[i - 1][prevIdx] + trans + currUnary;
          if (total < bestCost) {
            bestCost = total;
            bestPrev = prevIdx;
          }
        }
        dp[i][currIdx] = bestCost;
        parent[i][currIdx] = bestPrev;
      }
    }

    return { dp, parent };
  };

  let bestTotal = Infinity;
  let bestPath = new Array<number>(n).fill(0);

  if (!loop) {
    const { dp, parent } = runLinearFrom(null);
    let lastBest = 0;
    for (let j = 0; j < dp[n - 1].length; j++) {
      if (dp[n - 1][j] < bestTotal) {
        bestTotal = dp[n - 1][j];
        lastBest = j;
      }
    }
    bestPath[n - 1] = lastBest;
    for (let i = n - 1; i > 0; i--) {
      bestPath[i - 1] = parent[i][bestPath[i]];
    }
  } else {
    // Exact cyclic DP: fix start candidate s0 and add wrap-around transition C_{N-1} -> C_0
    for (let s0 = 0; s0 < candidates[0].length; s0++) {
      const { dp, parent } = runLinearFrom(s0);
      const startNotes = candidates[0][s0].notes;
      let bestLast = 0;
      let bestCycleCost = Infinity;

      for (let lastIdx = 0; lastIdx < candidates[n - 1].length; lastIdx++) {
        if (dp[n - 1][lastIdx] === Infinity) continue;
        const wrap = computeTransitionCost(
          candidates[n - 1][lastIdx].notes,
          startNotes,
          chords[n - 1],
          chords[0],
        );
        const total = dp[n - 1][lastIdx] + wrap;
        if (total < bestCycleCost) {
          bestCycleCost = total;
          bestLast = lastIdx;
        }
      }

      if (bestCycleCost < bestTotal) {
        bestTotal = bestCycleCost;
        const path = new Array<number>(n).fill(0);
        path[n - 1] = bestLast;
        for (let i = n - 1; i > 0; i--) {
          path[i - 1] = parent[i][path[i]];
        }
        bestPath = path;
      }
    }
  }

  // Compute raw L1 transition distances for reporting/telemetry
  const transitionCosts = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    if (i === 0 && !loop) {
      transitionCosts[0] = 0;
      continue;
    }
    const prevIdx = (i - 1 + n) % n;
    const u = candidates[prevIdx][bestPath[prevIdx]].notes;
    const v = candidates[i][bestPath[i]].notes;
    transitionCosts[i] = Number(
      Math.max(0, computeTransitionCost(u, v, chords[prevIdx], chords[i])).toFixed(2),
    );
  }

  return { indices: bestPath, transitionCosts };
}

/**
 * 1D Viterbi bass optimizer in [28, 55] (E1..G3) near `bassCenterMidi` (default 42 = F#2),
 * maintaining >= 5 semitones below each chord's lowest upper voice.
 */
function solveBassDP(
  chords: readonly ChordSpec[],
  uppers: readonly number[][],
  bassCenterMidi: number,
  loop: boolean,
): number[] {
  const n = chords.length;
  if (n === 0) return [];

  const bassCands: number[][] = chords.map((chord, i) => {
    const bassPc = chord.bass !== undefined ? chord.bass : chord.root;
    const maxAllowed = Math.min(BASS_MAX, uppers[i][0] - 5);
    const list: number[] = [];
    for (let m = BASS_MIN; m <= maxAllowed; m++) {
      if (normalizePitchClass(m) === bassPc) {
        list.push(m);
      }
    }
    if (list.length === 0) {
      // Fallback: nearest pitch matching bassPc in [BASS_MIN, BASS_MAX]
      for (let m = BASS_MIN; m <= BASS_MAX; m++) {
        if (normalizePitchClass(m) === bassPc) list.push(m);
      }
    }
    return list;
  });

  const unary = (b: number) => 0.06 * (b - bassCenterMidi) * (b - bassCenterMidi);
  const trans = (bPrev: number, bCurr: number) => {
    const diff = Math.abs(bCurr - bPrev);
    if (diff === 0) return 0;
    if (diff <= 2) return 0.5 * diff; // stepwise motion
    if (diff === 5 || diff === 7) return 2.0; // idiomatic 4th/5th bass motion
    return 0.9 * diff + (diff > 7 ? 0.4 * (diff - 7) : 0);
  };

  if (n === 1) {
    return [bassCands[0].reduce((a, b) => (unary(a) <= unary(b) ? a : b))];
  }

  const runLinear = (fixedStart: number | null) => {
    const dp: number[][] = bassCands.map((c) => new Array<number>(c.length).fill(Infinity));
    const parent: number[][] = bassCands.map((c) => new Array<number>(c.length).fill(-1));

    if (fixedStart !== null) {
      dp[0][fixedStart] = unary(bassCands[0][fixedStart]);
    } else {
      for (let j = 0; j < bassCands[0].length; j++) {
        dp[0][j] = unary(bassCands[0][j]);
      }
    }

    for (let i = 1; i < n; i++) {
      for (let curr = 0; curr < bassCands[i].length; curr++) {
        let best = Infinity;
        let bestP = 0;
        const bCurr = bassCands[i][curr];
        const uCost = unary(bCurr);
        for (let prev = 0; prev < bassCands[i - 1].length; prev++) {
          if (dp[i - 1][prev] === Infinity) continue;
          const total = dp[i - 1][prev] + trans(bassCands[i - 1][prev], bCurr) + uCost;
          if (total < best) {
            best = total;
            bestP = prev;
          }
        }
        dp[i][curr] = best;
        parent[i][curr] = bestP;
      }
    }
    return { dp, parent };
  };

  let bestTotal = Infinity;
  let bestNotes = new Array<number>(n).fill(42);

  if (!loop) {
    const { dp, parent } = runLinear(null);
    let lastBest = 0;
    for (let j = 0; j < dp[n - 1].length; j++) {
      if (dp[n - 1][j] < bestTotal) {
        bestTotal = dp[n - 1][j];
        lastBest = j;
      }
    }
    const idxPath = new Array<number>(n).fill(0);
    idxPath[n - 1] = lastBest;
    for (let i = n - 1; i > 0; i--) idxPath[i - 1] = parent[i][idxPath[i]];
    bestNotes = idxPath.map((idx, i) => bassCands[i][idx]);
  } else {
    for (let s0 = 0; s0 < bassCands[0].length; s0++) {
      const { dp, parent } = runLinear(s0);
      const bStart = bassCands[0][s0];
      let bestLast = 0;
      let bestCycle = Infinity;
      for (let last = 0; last < bassCands[n - 1].length; last++) {
        if (dp[n - 1][last] === Infinity) continue;
        const total = dp[n - 1][last] + trans(bassCands[n - 1][last], bStart);
        if (total < bestCycle) {
          bestCycle = total;
          bestLast = last;
        }
      }
      if (bestCycle < bestTotal) {
        bestTotal = bestCycle;
        const idxPath = new Array<number>(n).fill(0);
        idxPath[n - 1] = bestLast;
        for (let i = n - 1; i > 0; i--) idxPath[i - 1] = parent[i][idxPath[i]];
        bestNotes = idxPath.map((idx, i) => bassCands[i][idx]);
      }
    }
  }

  return bestNotes;
}

function intervalToDegreeLabel(semi: number, chord: ChordSpec): string {
  const q = chord.quality;
  switch (semi) {
    case 0:
      return 'R';
    case 1:
      return '♭9';
    case 2:
      return q === 'sus2' ? '2' : '9';
    case 3:
      return isDominantQuality(q) ? '♯9' : '♭3';
    case 4:
      return '3';
    case 5:
      return q === 'sus4' || q === '7sus4' ? '4' : '11';
    case 6:
      return q === 'dim' || q === 'dim7' || q === 'm7b5' ? '♭5' : '♯11';
    case 7:
      return '5';
    case 8:
      return q === 'aug' || q === 'aug7' ? '♯5' : '♭13';
    case 9:
      return q === '6' || q === 'min6' ? '6' : q === 'dim7' ? '♭♭7' : '13';
    case 10:
      return '♭7';
    case 11:
      return '7';
    default:
      return String(semi);
  }
}

function classifyNoteRole(midi: number, chord: ChordSpec, isBass: boolean): NoteRole {
  if (isBass) return 'bass';
  const semi = normalizePitchClass(midi - chord.root);
  const core = QUALITY_INTERVALS[chord.quality];
  if (core.includes(semi)) return 'core';
  // For minor chords where 9/11/13 are added, or dominant alterations, mark as 'ext'
  if (isMinorQuality(chord.quality) && semi === 3) return 'core';
  return 'ext';
}

/**
 * Optimally voices a chord progression using two-layer DP/Viterbi voice leading.
 */
export function voiceProgression(
  chords: readonly ChordSpec[],
  options?: Partial<VoiceLeadingOptions>,
): VoicedChord[] {
  if (chords.length === 0) return [];

  const opts: VoiceLeadingOptions = {
    style: options?.style ?? 'smooth',
    tonic: options?.tonic ?? 0,
    loop: options?.loop ?? true,
    centerMidi: options?.centerMidi ?? 64,
    bassCenterMidi: options?.bassCenterMidi ?? 42,
  };

  const upperCandidates = chords.map((chord) =>
    generateUpperCandidates(chord, opts.style, opts.centerMidi),
  );

  const { indices, transitionCosts } = solveUpperDP(chords, upperCandidates, opts.loop);
  const chosenUppers = indices.map((idx, i) => upperCandidates[i][idx]);
  const bassNotes = solveBassDP(
    chords,
    chosenUppers.map((c) => c.notes),
    opts.bassCenterMidi,
    opts.loop,
  );

  return chords.map((chord, i) => {
    const nextRoot = chords[(i + 1) % chords.length]?.root;
    const useFlats = shouldUseFlatsForChord(chord.root, chord.quality, opts.tonic, nextRoot);
    const bass = bassNotes[i];
    const upper = chosenUppers[i].notes;
    const midi = [bass, ...upper].sort((a, b) => a - b);

    const voicing: Voicing = {
      bass,
      upper,
      midi,
      style: opts.style,
      rootlessType: chosenUppers[i].rootlessType,
    };

    const notes: VoicedNote[] = [
      {
        midi: bass,
        role: 'bass',
        degree: intervalToDegreeLabel(normalizePitchClass(bass - chord.root), chord),
        name: midiToNoteName(bass, useFlats),
      },
      ...upper.map((m) => {
        const semi = normalizePitchClass(m - chord.root);
        return {
          midi: m,
          role: classifyNoteRole(m, chord, false),
          degree: intervalToDegreeLabel(semi, chord),
          name: midiToNoteName(m, useFlats),
        };
      }),
    ];

    return {
      chord,
      voicing,
      notes,
      transitionDistance: transitionCosts[i],
    };
  });
}
