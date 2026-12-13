/**
 * Chord-Scale & Intermediate Melodic Phrasing Engine.
 *
 * Generates idiomatic scalewise passing tones and chromatic/diatonic approach
 * notes "in between" consecutive chords on intermediate beats and off-beats,
 * connecting each chord's top voice smoothly into the next chord's target note.
 */

import { normalizePitchClass } from './spelling';
import type { ChordSpec, PitchClass, VoicedChord } from './types';

export type PhrasingLevel = 'off' | 'subtle' | 'melodic';

export interface PhraseNote {
  /** MIDI pitch (typically C4..C6). */
  midi: number;
  /** Beat offset relative to the start of the current chord (e.g. 2.5, 3.0, 3.5). */
  beatOffset: number;
  /** Duration in beats. */
  durationBeats: number;
  /** Velocity multiplier relative to base comping velocity (0.55..0.78). */
  velocityScale: number;
  /** Whether this is a scalewise passing tone or a final approach note into the next downbeat. */
  kind: 'scale' | 'approach';
}

export interface ChordScale {
  name: string;
  pitchClasses: PitchClass[];
}

const SCALES: Record<string, readonly number[]> = {
  ionian: [0, 2, 4, 5, 7, 9, 11],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  lydianDominant: [0, 2, 4, 6, 7, 9, 10],
  altered: [0, 1, 3, 4, 6, 8, 10],
  phrygianDominant: [0, 1, 4, 5, 7, 8, 10],
  locrianNat2: [0, 2, 3, 5, 6, 8, 10],
  wholeHalfDim: [0, 2, 3, 5, 6, 8, 9, 11],
  wholeTone: [0, 2, 4, 6, 8, 10],
};

function isMinorQuality(c: ChordSpec): boolean {
  return (
    c.quality === 'min' ||
    c.quality === 'min7' ||
    c.quality === 'min6' ||
    c.quality === 'minMaj7' ||
    c.quality === 'm7b5'
  );
}

/**
 * Selects the most idiomatic chord-scale for `chord` given the tonal center
 * and optional following chord.
 */
export function getChordScale(
  chord: ChordSpec,
  tonic: PitchClass,
  next?: ChordSpec
): ChordScale {
  const rel = normalizePitchClass(chord.root - tonic);
  const tensions = chord.tensions ?? [];
  const hasSharp11 = tensions.includes('#11');
  const hasAltTension =
    chord.isAlt ||
    tensions.includes('b9') ||
    tensions.includes('#9') ||
    tensions.includes('b13');
  const resolvesDown5thToMinor =
    next !== undefined &&
    normalizePitchClass(chord.root - next.root) === 7 &&
    isMinorQuality(next);

  let scaleKey = 'ionian';
  let name = 'Ionian';

  if (chord.quality === '7' || chord.quality === '7sus4') {
    if (chord.isAlt) {
      scaleKey = 'altered';
      name = 'Altered';
    } else if (hasAltTension || resolvesDown5thToMinor) {
      scaleKey = 'phrygianDominant';
      name = 'Phrygian Dominant';
    } else if (hasSharp11 || rel === 1 || rel === 10) {
      scaleKey = 'lydianDominant';
      name = 'Lydian Dominant';
    } else {
      scaleKey = 'mixolydian';
      name = 'Mixolydian';
    }
  } else if (chord.quality === 'm7b5') {
    scaleKey = 'locrianNat2';
    name = 'Locrian ♮2';
  } else if (chord.quality === 'dim' || chord.quality === 'dim7') {
    scaleKey = 'wholeHalfDim';
    name = 'Whole-Half Diminished';
  } else if (chord.quality === 'aug') {
    scaleKey = 'wholeTone';
    name = 'Whole Tone';
  } else if (chord.quality === 'minMaj7') {
    scaleKey = 'melodicMinor';
    name = 'Melodic Minor';
  } else if (isMinorQuality(chord)) {
    if (rel === 4) {
      scaleKey = 'phrygian';
      name = 'Phrygian';
    } else if (rel === 9 || rel === 0) {
      scaleKey = 'aeolian';
      name = 'Aeolian';
    } else {
      scaleKey = 'dorian';
      name = 'Dorian';
    }
  } else {
    // Major / maj7 / maj6 / sus2 / sus4
    if (hasSharp11 || rel === 5 || rel === 1 || rel === 8) {
      scaleKey = 'lydian';
      name = 'Lydian';
    } else {
      scaleKey = 'ionian';
      name = 'Ionian';
    }
  }

  const intervals = SCALES[scaleKey];
  const pitchClasses = intervals.map((iv) => normalizePitchClass(chord.root + iv));
  return { name, pitchClasses };
}

/** Builds a sorted array of MIDI notes belonging to `scalePcs` inside `[lo, hi]`. */
function buildScaleLadder(
  scalePcs: readonly PitchClass[],
  lo: number,
  hi: number
): number[] {
  const pcSet = new Set<number>(scalePcs);
  const ladder: number[] = [];
  for (let m = lo; m <= hi; m++) {
    if (pcSet.has(((m % 12) + 12) % 12)) {
      ladder.push(m);
    }
  }
  return ladder;
}

/** Finds the index in `ladder` closest to `midi`. */
function nearestLadderIndex(ladder: readonly number[], midi: number): number {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < ladder.length; i++) {
    const d = Math.abs(ladder[i] - midi);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Generates deterministic, musical scalewise passing and approach phrasing notes
 * occurring "in between" `curr` and `next` on intermediate beats/off-beats.
 */
export function generateIntermediatePhrase(
  curr: VoicedChord,
  next: VoicedChord,
  tonic: PitchClass,
  level: PhrasingLevel
): PhraseNote[] {
  if (level === 'off') return [];

  const beats = curr.chord.beats ?? 4;
  if (beats < 1.5) return [];

  const upperCurr = curr.voicing.upper;
  const upperNext = next.voicing.upper;
  if (upperCurr.length === 0 || upperNext.length === 0) return [];

  const startMidi = upperCurr[upperCurr.length - 1];
  const targetMidi = upperNext[upperNext.length - 1];
  const scale = getChordScale(curr.chord, tonic, next.chord);

  const minMidi = Math.max(58, Math.min(startMidi, targetMidi) - 5);
  const maxMidi = Math.min(84, Math.max(startMidi, targetMidi) + 5);
  const ladder = buildScaleLadder(scale.pitchClasses, minMidi, maxMidi);
  if (ladder.length < 3) return [];

  // Choose rhythmic placement slots (beat offsets relative to chord start)
  let offsets: number[];
  if (level === 'subtle') {
    if (beats >= 3) {
      offsets = [beats - 1.0, beats - 0.5];
    } else {
      offsets = [beats - 0.5];
    }
  } else {
    // 'melodic'
    if (beats >= 4) {
      offsets = [2.5, 3.0, 3.5];
    } else if (beats >= 3) {
      offsets = [1.5, 2.0, 2.5];
    } else {
      offsets = [1.0, 1.5];
    }
  }

  const isDominant =
    curr.chord.quality === '7' ||
    curr.chord.quality === 'dim7' ||
    curr.chord.quality === 'dim';

  // Determine the final approach pitch landing into `targetMidi` on the next downbeat
  const startIdx = nearestLadderIndex(ladder, startMidi);
  const targetIdx = nearestLadderIndex(ladder, targetMidi);

  let approachMidi: number;
  if (targetMidi === startMidi) {
    // Common top tone: step up or down one scale degree and resolve back
    const neighborIdx =
      targetIdx + 1 < ladder.length ? targetIdx + 1 : Math.max(0, targetIdx - 1);
    approachMidi = ladder[neighborIdx];
  } else {
    const dir = targetMidi > startMidi ? 1 : -1;
    // On dominants, favor a tight chromatic half-step approach into the target
    const chromaticCandidate = targetMidi - dir;
    if (isDominant && Math.abs(targetMidi - startMidi) >= 2 && chromaticCandidate >= 58 && chromaticCandidate <= 84) {
      approachMidi = chromaticCandidate;
    } else {
      const stepIdx = Math.max(
        0,
        Math.min(ladder.length - 1, targetIdx - dir)
      );
      approachMidi =
        ladder[stepIdx] === targetMidi
          ? targetMidi - dir
          : ladder[stepIdx];
    }
  }

  const n = offsets.length;
  const pitches: number[] = [];

  if (n === 1) {
    pitches.push(approachMidi);
  } else {
    // Walk smoothly along the scale ladder from `startIdx` toward the approach note
    const approachIdx = nearestLadderIndex(ladder, approachMidi);
    for (let i = 0; i < n - 1; i++) {
      const frac = (i + 1) / n;
      let idx: number;
      if (startIdx === approachIdx) {
        // Gentle melodic turn (step up then back toward approach)
        const turnOffset = i % 2 === 0 ? 1 : 2;
        idx = Math.min(ladder.length - 1, startIdx + turnOffset);
      } else {
        idx = Math.round(startIdx + (approachIdx - startIdx) * frac);
      }
      let midi = ladder[Math.max(0, Math.min(ladder.length - 1, idx))];
      // Avoid repeating the exact previous phrase pitch
      if (pitches.length > 0 && midi === pitches[pitches.length - 1]) {
        const nudge = approachMidi >= midi ? 1 : -1;
        const altIdx = Math.max(0, Math.min(ladder.length - 1, idx + nudge));
        midi = ladder[altIdx];
      }
      // Avoid duplicating `startMidi` on the first passing step when a neighbor exists
      if (i === 0 && midi === startMidi) {
        const dir = approachMidi >= startMidi ? 1 : -1;
        const altIdx = Math.max(0, Math.min(ladder.length - 1, startIdx + dir));
        midi = ladder[altIdx];
      }
      pitches.push(midi);
    }
    pitches.push(approachMidi);
  }

  const notes: PhraseNote[] = [];
  for (let i = 0; i < n; i++) {
    const beatOffset = offsets[i];
    const nextBoundary = i + 1 < n ? offsets[i + 1] : beats;
    const durationBeats = Math.max(0.32, (nextBoundary - beatOffset) * 0.92);
    const isLast = i === n - 1;
    notes.push({
      midi: pitches[i],
      beatOffset,
      durationBeats,
      velocityScale: isLast ? 0.72 : 0.62 + (i / Math.max(1, n)) * 0.08,
      kind: isLast ? 'approach' : 'scale',
    });
  }

  return notes;
}
