/**
 * Music theory pitch-class spelling, chord symbol formatting,
 * tonic-relative Roman numeral conversion (e.g. IV, V, iii, vi, V7, Imaj7),
 * and Nashville Number System formatting.
 */

import type { ChordQuality, ChordSegment, HarmonyResult, KeyMode } from '../types';

export const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export const FLAT_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'] as const;

// Keys that conventionally prefer flats (F, Bb, Eb, Ab, Db, Gb major; D, G, C, F, Bb, Eb minor)
const FLAT_MAJOR_TONICS = new Set([5, 10, 3, 8, 1, 6]);
const FLAT_MINOR_TONICS = new Set([2, 7, 0, 5, 10, 3]);

export function prefersFlats(tonic: number, mode: KeyMode): boolean {
  const pc = ((tonic % 12) + 12) % 12;
  return mode === 'major' ? FLAT_MAJOR_TONICS.has(pc) : FLAT_MINOR_TONICS.has(pc);
}

export function pitchClassName(pc: number, useFlats = false): string {
  const idx = ((pc % 12) + 12) % 12;
  return useFlats ? FLAT_NAMES[idx] : SHARP_NAMES[idx];
}

export function keyLabel(tonic: number, mode: KeyMode): string {
  return `${pitchClassName(tonic, prefersFlats(tonic, mode))} ${mode}`;
}

export function formatChordSymbol(root: number, quality: ChordQuality, useFlats = false): string {
  const name = pitchClassName(root, useFlats);
  switch (quality) {
    case 'maj':
      return name;
    case 'min':
      return `${name}m`;
    case '7':
      return `${name}7`;
    case 'maj7':
      return `${name}maj7`;
    case 'min7':
      return `${name}m7`;
    case 'dim':
      return `${name}°`;
  }
}

interface DegreeSpec {
  accidental: string;
  upper: string;
  lower: string;
  num: string;
}

const MAJOR_DEGREES: Record<number, DegreeSpec> = {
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

const MINOR_DEGREES: Record<number, DegreeSpec> = {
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

export function formatRomanNumeral(
  root: number,
  quality: ChordQuality,
  tonic: number,
  mode: KeyMode
): string {
  const rel = ((root - tonic) % 12 + 12) % 12;
  const spec = mode === 'major' ? MAJOR_DEGREES[rel] : MINOR_DEGREES[rel];
  const isMinor = quality === 'min' || quality === 'min7' || quality === 'dim';
  const base = `${spec.accidental}${isMinor ? spec.lower : spec.upper}`;

  switch (quality) {
    case 'maj':
    case 'min':
      return base;
    case '7':
      return `${base}7`;
    case 'maj7':
      return `${base}maj7`;
    case 'min7':
      return `${base}7`;
    case 'dim':
      return `${base}°`;
  }
}

export function formatNashville(
  root: number,
  quality: ChordQuality,
  tonic: number,
  mode: KeyMode
): string {
  const rel = ((root - tonic) % 12 + 12) % 12;
  const spec = mode === 'major' ? MAJOR_DEGREES[rel] : MINOR_DEGREES[rel];
  switch (quality) {
    case 'maj':
      return spec.num;
    case 'min':
      return `${spec.num}m`;
    case '7':
      return `${spec.num}7`;
    case 'maj7':
      return `${spec.num}maj7`;
    case 'min7':
      return `${spec.num}m7`;
    case 'dim':
      return `${spec.num}°`;
  }
}

/**
 * Re-express an existing HarmonyResult relative to a user-selected tonic & mode
 * (instant zero-latency update when clicking any key on the Circle of Fifths!).
 */
export function rekeyHarmony(
  harmony: HarmonyResult,
  tonic: number,
  mode: KeyMode
): HarmonyResult {
  const normTonic = ((tonic % 12) + 12) % 12;
  const flats = prefersFlats(normTonic, mode);
  const chords: ChordSegment[] = harmony.chords.map((c) => ({
    ...c,
    symbol: formatChordSymbol(c.root, c.quality, flats),
    roman: formatRomanNumeral(c.root, c.quality, normTonic, mode),
    nashville: formatNashville(c.root, c.quality, normTonic, mode),
  }));

  const label = keyLabel(normTonic, mode);
  return {
    key: {
      ...harmony.key,
      tonic: normTonic,
      mode,
      label,
    },
    chords,
    progression: chords.map((c) => c.roman).join(' → '),
  };
}
