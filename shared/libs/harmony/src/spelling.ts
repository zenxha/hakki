/**
 * Enharmonic 12-key spelling, chord pitch-class tables, Roman/Nashville/Symbol
 * formatters, and transpose/recenter transforms.
 *
 * Fully compatible with `projects/ear/src/harmony/roman.ts`.
 */

import type { ChordQuality, ChordSpec, PitchClass, Tension } from './types';

export const SHARP_NAMES = [
  'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B',
] as const;

export const FLAT_NAMES = [
  'C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B',
] as const;

/** Tonal centers conventionally spelled with flats (F, Bb, Eb, Ab, Db, Gb). */
const FLAT_TONICS = new Set<number>([5, 10, 3, 8, 1, 6]);

export function normalizePitchClass(pc: number): PitchClass {
  return (((Math.round(pc) % 12) + 12) % 12) as PitchClass;
}

export function prefersFlats(tonic: number): boolean {
  return FLAT_TONICS.has(normalizePitchClass(tonic));
}

export function pitchClassName(pc: number, useFlats = false): string {
  const idx = normalizePitchClass(pc);
  return useFlats ? FLAT_NAMES[idx] : SHARP_NAMES[idx];
}

export function tonicLabel(tonic: number): string {
  return pitchClassName(tonic, prefersFlats(tonic));
}

export function midiToNoteName(midi: number, useFlats = false): string {
  const rounded = Math.round(midi);
  const pc = normalizePitchClass(rounded);
  const octave = Math.floor(rounded / 12) - 1;
  return `${pitchClassName(pc, useFlats)}${octave}`;
}

/** Semitone intervals above root for every supported ChordQuality. */
export const QUALITY_INTERVALS: Record<ChordQuality, readonly number[]> = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  '7': [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  dim: [0, 3, 6],
  dim7: [0, 3, 6, 9],
  m7b5: [0, 3, 6, 10],
  minMaj7: [0, 3, 7, 11],
  aug: [0, 4, 8],
  aug7: [0, 4, 8, 10],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  '7sus4': [0, 5, 7, 10],
  '6': [0, 4, 7, 9],
  min6: [0, 3, 7, 9],
};

/** Guide-tone semitone intervals (3rd/4th and 7th/6th) defining harmonic gravity. */
export const GUIDE_TONE_INTERVALS: Record<ChordQuality, readonly number[]> = {
  maj: [4],
  min: [3],
  '7': [4, 10],
  maj7: [4, 11],
  min7: [3, 10],
  dim: [3, 6],
  dim7: [3, 9],
  m7b5: [3, 10],
  minMaj7: [3, 11],
  aug: [4, 8],
  aug7: [4, 10],
  sus2: [2, 7],
  sus4: [5, 7],
  '7sus4': [5, 10],
  '6': [4, 9],
  min6: [3, 9],
};

/** Semitone intervals above root for upper-structure tensions. */
export const TENSION_INTERVALS: Record<Tension, number> = {
  b9: 1,
  '9': 2,
  '#9': 3,
  '11': 5,
  '#11': 6,
  b13: 8,
  '13': 9,
};

/** Returns all unique pitch classes present in a ChordSpec (root, quality, tensions, bass). */
export function getChordPitchClasses(chord: ChordSpec): PitchClass[] {
  const seen = new Set<PitchClass>();
  const add = (semi: number) => {
    seen.add(normalizePitchClass(chord.root + semi));
  };

  for (const semi of QUALITY_INTERVALS[chord.quality]) {
    add(semi);
  }
  if (chord.isAlt) {
    // Altered dominant: b9, #9, #11, b13 (replacing natural 5th in color)
    add(1);
    add(3);
    add(6);
    add(8);
  }
  if (chord.tensions) {
    for (const t of chord.tensions) {
      add(TENSION_INTERVALS[t]);
    }
  }
  if (chord.bass !== undefined) {
    seen.add(normalizePitchClass(chord.bass));
  }
  return Array.from(seen);
}

export function isMinorQuality(quality: ChordQuality): boolean {
  return (
    quality === 'min' ||
    quality === 'min7' ||
    quality === 'dim' ||
    quality === 'dim7' ||
    quality === 'm7b5' ||
    quality === 'minMaj7' ||
    quality === 'min6'
  );
}

export function isDominantQuality(quality: ChordQuality): boolean {
  return quality === '7' || quality === 'aug7' || quality === '7sus4';
}

interface DegreeSpec {
  accidental: string;
  upper: string;
  lower: string;
  num: string;
}

/**
 * Single universal chromatic degree ruler measured in semitones above the tonal center (1).
 * Uppercase vs lowercase is determined purely by chord quality.
 */
const CHROMATIC_DEGREES: Record<number, DegreeSpec> = {
  0: { accidental: '', upper: 'I', lower: 'i', num: '1' },
  1: { accidental: '♭', upper: 'II', lower: 'ii', num: '♭2' },
  2: { accidental: '', upper: 'II', lower: 'ii', num: '2' },
  3: { accidental: '♭', upper: 'III', lower: 'iii', num: '♭3' },
  4: { accidental: '', upper: 'III', lower: 'iii', num: '3' },
  5: { accidental: '', upper: 'IV', lower: 'iv', num: '4' },
  6: { accidental: '♯', upper: 'IV', lower: 'iv', num: '♯4' },
  7: { accidental: '', upper: 'V', lower: 'v', num: '5' },
  8: { accidental: '♭', upper: 'VI', lower: 'vi', num: '♭6' },
  9: { accidental: '', upper: 'VI', lower: 'vi', num: '6' },
  10: { accidental: '♭', upper: 'VII', lower: 'vii', num: '♭7' },
  11: { accidental: '', upper: 'VII', lower: 'vii', num: '7' },
};

function prettyTension(t: Tension): string {
  return t.replace('b', '♭').replace('#', '♯');
}

function formatQualityAndTensions(
  quality: ChordQuality,
  tensions?: readonly Tension[],
  isAlt?: boolean,
  mode: 'symbol' | 'roman' | 'nashville' = 'symbol',
): string {
  const tList = tensions ? [...tensions] : [];
  const has = (t: Tension) => tList.includes(t);

  if (isAlt && (quality === '7' || quality === 'aug7')) {
    return '7alt';
  }

  // Handle clean idiomatic shorthand for common extension stacks
  if (quality === '7') {
    if (tList.length === 0) return '7';
    const rem = tList.filter((t) => t !== '9' && t !== '13');
    if (has('13') && rem.length === 0) return '13';
    if (has('9') && !has('13') && rem.length === 0) return '9';
    if (has('9') && rem.length === 1 && rem[0] === '#11') return '9♯11';
    if (has('13') && rem.length === 1 && rem[0] === 'b9') return '13♭9';
    if (tList.length === 1 && (tList[0] === 'b9' || tList[0] === '#9' || tList[0] === '#11' || tList[0] === 'b13')) {
      return `7${prettyTension(tList[0])}`;
    }
    return `7(${tList.map(prettyTension).join(',')})`;
  }

  if (quality === 'maj7') {
    if (tList.length === 0) return 'maj7';
    if (tList.length === 1 && has('9')) return 'maj9';
    if (tList.length === 1 && has('#11')) return 'maj7♯11';
    if (tList.length === 2 && has('9') && has('#11')) return 'maj9♯11';
    if (tList.length === 2 && has('9') && has('13')) return 'maj13';
    return `maj7(${tList.map(prettyTension).join(',')})`;
  }

  if (quality === 'min7') {
    const prefix = mode === 'roman' ? '' : 'm';
    if (tList.length === 0) return `${prefix}7`;
    if (tList.length === 1 && has('9')) return `${prefix}9`;
    if (tList.length === 1 && has('11')) return `${prefix}11`;
    if (tList.length === 2 && has('9') && has('11')) return `${prefix}11`;
    if (tList.length === 2 && has('9') && has('13')) return `${prefix}13`;
    return `${prefix}7(${tList.map(prettyTension).join(',')})`;
  }

  if (quality === '7sus4') {
    if (tList.length === 0) return '7sus4';
    if (has('13')) return '13sus4';
    if (has('9')) return '9sus4';
    return `7sus4(${tList.map(prettyTension).join(',')})`;
  }

  if (quality === '6') {
    if (has('9') && tList.length === 1) return '6/9';
    return tList.length > 0 ? `6(${tList.map(prettyTension).join(',')})` : '6';
  }

  if (quality === 'min6') {
    const prefix = mode === 'roman' ? '' : 'm';
    if (has('9') && tList.length === 1) return `${prefix}6/9`;
    return tList.length > 0 ? `${prefix}6(${tList.map(prettyTension).join(',')})` : `${prefix}6`;
  }

  let base: string;
  switch (quality) {
    case 'maj':
      base = '';
      break;
    case 'min':
      base = mode === 'roman' ? '' : 'm';
      break;
    case 'dim':
      base = '°';
      break;
    case 'dim7':
      base = '°7';
      break;
    case 'm7b5':
      base = 'ø7';
      break;
    case 'minMaj7':
      base = mode === 'roman' ? '(maj7)' : 'm(maj7)';
      break;
    case 'aug':
      base = '+';
      break;
    case 'aug7':
      base = '+7';
      break;
    case 'sus2':
      base = 'sus2';
      break;
    case 'sus4':
      base = 'sus4';
      break;
  }

  if (tList.length === 0) return base;
  if (quality === 'maj' && tList.length === 1 && has('9')) return 'add9';
  if (quality === 'min' && tList.length === 1 && has('9')) return `${base}add9`;
  return `${base}(${tList.map(prettyTension).join(',')})`;
}

/**
 * Formats an absolute chord symbol.
 * Backward-compatible with `ear`'s 3-argument signature:
 *   `formatChordSymbol(root, quality, useFlats)`
 */
export function formatChordSymbol(
  root: number,
  quality: ChordQuality,
  useFlats = false,
  tensions?: readonly Tension[],
  isAlt?: boolean,
  bass?: number,
): string {
  const normRoot = normalizePitchClass(root);
  const name = pitchClassName(normRoot, useFlats);
  const suffix = formatQualityAndTensions(quality, tensions, isAlt, 'symbol');
  const slash =
    bass !== undefined && normalizePitchClass(bass) !== normRoot
      ? `/${pitchClassName(bass, useFlats)}`
      : '';
  return `${name}${suffix}${slash}`;
}

/**
 * Determines whether a chord root should be spelled with flats relative to `tonic`
 * (and optional `nextRoot` for chromatic passing diminished chords).
 */
export function shouldUseFlatsForChord(
  root: number,
  quality: ChordQuality,
  tonic: number,
  nextRoot?: number,
): boolean {
  const normRoot = normalizePitchClass(root);
  const normTonic = normalizePitchClass(tonic);

  // Passing diminished chords spell sharp when ascending by half-step, flat when descending
  if ((quality === 'dim7' || quality === 'dim') && nextRoot !== undefined) {
    const stepToNext = normalizePitchClass(nextRoot - normRoot);
    if (stepToNext === 1) return false;
    if (stepToNext === 11) return true;
  }

  const rel = normalizePitchClass(normRoot - normTonic);
  const acc = CHROMATIC_DEGREES[rel].accidental;
  if (acc === '♭') return true;
  if (acc === '♯') return false;
  return prefersFlats(normTonic);
}

/**
 * Formats an absolute chord symbol using smart key-relative enharmonic spelling.
 * Backward-compatible with `ear`'s 3-argument signature.
 */
export function formatChordSymbolForTonic(
  root: number,
  quality: ChordQuality,
  tonic: number,
  nextRoot?: number,
  tensions?: readonly Tension[],
  isAlt?: boolean,
  bass?: number,
): string {
  const useFlats = shouldUseFlatsForChord(root, quality, tonic, nextRoot);
  return formatChordSymbol(root, quality, useFlats, tensions, isAlt, bass);
}

export function formatRomanNumeral(
  root: number,
  quality: ChordQuality,
  tonic: number,
  tensions?: readonly Tension[],
  isAlt?: boolean,
  bass?: number,
): string {
  const normRoot = normalizePitchClass(root);
  const normTonic = normalizePitchClass(tonic);
  const rel = normalizePitchClass(normRoot - normTonic);
  const spec = CHROMATIC_DEGREES[rel];
  const base = `${spec.accidental}${isMinorQuality(quality) ? spec.lower : spec.upper}`;
  const suffix = formatQualityAndTensions(quality, tensions, isAlt, 'roman');

  let slash = '';
  if (bass !== undefined && normalizePitchClass(bass) !== normRoot) {
    const bassRel = normalizePitchClass(bass - normTonic);
    const bassSpec = CHROMATIC_DEGREES[bassRel];
    slash = `/${bassSpec.num}`;
  }
  return `${base}${suffix}${slash}`;
}

export function formatNashville(
  root: number,
  quality: ChordQuality,
  tonic: number,
  tensions?: readonly Tension[],
  isAlt?: boolean,
  bass?: number,
): string {
  const normRoot = normalizePitchClass(root);
  const normTonic = normalizePitchClass(tonic);
  const rel = normalizePitchClass(normRoot - normTonic);
  const spec = CHROMATIC_DEGREES[rel];
  const suffix = formatQualityAndTensions(quality, tensions, isAlt, 'nashville');

  let slash = '';
  if (bass !== undefined && normalizePitchClass(bass) !== normRoot) {
    const bassRel = normalizePitchClass(bass - normTonic);
    slash = `/${CHROMATIC_DEGREES[bassRel].num}`;
  }
  return `${spec.num}${suffix}${slash}`;
}

/** Unified formatter for a `ChordSpec` in Roman, Symbol, or Nashville display style. */
export function formatChordSpec(
  chord: ChordSpec,
  tonic: number,
  style: 'roman' | 'symbol' | 'nashville',
  nextRoot?: number,
): string {
  switch (style) {
    case 'roman':
      return formatRomanNumeral(
        chord.root,
        chord.quality,
        tonic,
        chord.tensions,
        chord.isAlt,
        chord.bass,
      );
    case 'nashville':
      return formatNashville(
        chord.root,
        chord.quality,
        tonic,
        chord.tensions,
        chord.isAlt,
        chord.bass,
      );
    case 'symbol':
      return formatChordSymbolForTonic(
        chord.root,
        chord.quality,
        tonic,
        nextRoot,
        chord.tensions,
        chord.isAlt,
        chord.bass,
      );
  }
}

/**
 * TRANSPOSE: Keeps Roman numerals fixed and shifts all chord roots & slash basses
 * from `fromTonic` to `toTonic`.
 */
export function transposeChords(
  chords: readonly ChordSpec[],
  fromTonic: PitchClass,
  toTonic: PitchClass,
): ChordSpec[] {
  const delta = normalizePitchClass(toTonic - fromTonic);
  return chords.map((c) => ({
    ...c,
    root: normalizePitchClass(c.root + delta),
    bass: c.bass !== undefined ? normalizePitchClass(c.bass + delta) : undefined,
    tensions: c.tensions ? [...c.tensions] : undefined,
  }));
}

/**
 * RE-CENTER: Keeps absolute chords fixed and re-indexes relative to `newTonic`.
 */
export function recenterChords(
  chords: readonly ChordSpec[],
  newTonic: PitchClass,
): { tonic: PitchClass; label: string; chords: ChordSpec[] } {
  const norm = normalizePitchClass(newTonic);
  return {
    tonic: norm,
    label: tonicLabel(norm),
    chords: chords.map((c) => ({
      ...c,
      tensions: c.tensions ? [...c.tensions] : undefined,
    })),
  };
}

/** Structural interface matching `projects/ear`'s HarmonyResult for zero-friction re-export. */
export interface HarmonySegmentLike {
  root: number;
  quality: ChordQuality;
  symbol: string;
  roman: string;
  nashville: string;
}

export interface HarmonyResultLike<TSegment extends HarmonySegmentLike = HarmonySegmentLike> {
  key: {
    tonic: number;
    label: string;
    confidence: number;
    candidates: Array<{ tonic: number; label: string; score: number }>;
  };
  chords: TSegment[];
  progression: string;
}

export function transposeHarmony<T extends HarmonyResultLike>(
  harmony: T,
  newTonic: number,
): T {
  const normTonic = normalizePitchClass(newTonic);
  const delta = normalizePitchClass(normTonic - harmony.key.tonic);

  const chords = harmony.chords.map((c) => {
    const shiftedRoot = normalizePitchClass(c.root + delta);
    return {
      ...c,
      root: shiftedRoot,
      symbol: formatChordSymbolForTonic(shiftedRoot, c.quality, normTonic),
      roman: formatRomanNumeral(shiftedRoot, c.quality, normTonic),
      nashville: formatNashville(shiftedRoot, c.quality, normTonic),
    };
  });

  return {
    ...harmony,
    key: {
      ...harmony.key,
      tonic: normTonic,
      label: tonicLabel(normTonic),
    },
    chords,
    progression: chords.map((c) => c.roman).join(' → '),
  };
}

export function recenterHarmony<T extends HarmonyResultLike>(
  harmony: T,
  newTonic: number,
): T {
  const normTonic = normalizePitchClass(newTonic);

  const chords = harmony.chords.map((c) => ({
    ...c,
    symbol: formatChordSymbolForTonic(c.root, c.quality, normTonic),
    roman: formatRomanNumeral(c.root, c.quality, normTonic),
    nashville: formatNashville(c.root, c.quality, normTonic),
  }));

  return {
    ...harmony,
    key: {
      ...harmony.key,
      tonic: normTonic,
      label: tonicLabel(normTonic),
    },
    chords,
    progression: chords.map((c) => c.roman).join(' → '),
  };
}
