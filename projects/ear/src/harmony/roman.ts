/**
 * Unified Tonic-Relative Harmony Engine (no major/minor mode split).
 *
 * Every chord's Roman numeral & Nashville number is expressed strictly relative to
 * a single Tonal Center (pitch class 0..11), using universal chromatic degree notation:
 *   0: I/i   1: ♭II   2: ii/II   3: ♭III   4: iii/III   5: IV/iv
 *   6: ♯iv°  7: V/v   8: ♭VI     9: vi/VI  10: ♭VII     11: vii°/VII
 *
 * Supports two distinct musical operations on the Harmonic Compass:
 *   - transposeHarmony(harmony, newTonic): keeps Roman numerals (e.g. ii7 → V7 → Imaj7) fixed
 *     and transposes all chord roots/symbols to the new tonal center (Fm7 B♭7 E♭maj7 -> Dm7 G7 Cmaj7).
 *   - recenterHarmony(harmony, newTonic): keeps the original recording's chords fixed
 *     and re-indexes Roman numerals relative to a different tonal center (1).
 */

import type { ChordQuality, ChordSegment, HarmonyResult } from '../types';

export const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export const FLAT_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'] as const;

// Tonal centers conventionally spelled with flats (F, Bb, Eb, Ab, Db, Gb)
const FLAT_TONICS = new Set([5, 10, 3, 8, 1, 6]);

export function prefersFlats(tonic: number): boolean {
  const pc = ((tonic % 12) + 12) % 12;
  return FLAT_TONICS.has(pc);
}

export function pitchClassName(pc: number, useFlats = false): string {
  const idx = ((pc % 12) + 12) % 12;
  return useFlats ? FLAT_NAMES[idx] : SHARP_NAMES[idx];
}

export function tonicLabel(tonic: number): string {
  return pitchClassName(tonic, prefersFlats(tonic));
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

/**
 * Single universal chromatic degree ruler measured in semitones above the tonal center (1).
 * Uppercase vs lowercase is determined purely by the chord's quality (maj/7/maj7 vs min/min7/dim).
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

export function formatRomanNumeral(
  root: number,
  quality: ChordQuality,
  tonic: number
): string {
  const rel = ((root - tonic) % 12 + 12) % 12;
  const spec = CHROMATIC_DEGREES[rel];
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
  tonic: number
): string {
  const rel = ((root - tonic) % 12 + 12) % 12;
  const spec = CHROMATIC_DEGREES[rel];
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

export function formatChordSymbolForTonic(
  root: number,
  quality: ChordQuality,
  tonic: number
): string {
  const rel = ((root - tonic) % 12 + 12) % 12;
  const acc = CHROMATIC_DEGREES[rel].accidental;
  // Flat scale degrees (bII, bIII, bVI, bVII) always spell as flats (e.g. bVI in D is Bb, never A#!)
  const useFlats = acc === '♭' ? true : acc === '♯' ? false : prefersFlats(tonic);
  return formatChordSymbol(root, quality, useFlats);
}

/**
 * TRANSPOSE: Keep the Roman numeral progression (e.g. ii7 → V7 → Imaj7) fixed as the base,
 * and rotate every chord's root & symbol to the new tonal center!
 * Example: E♭ (Fm7 → B♭7 → E♭maj7) transposed to C -> (Dm7 → G7 → Cmaj7), still ii7 → V7 → Imaj7.
 */
export function transposeHarmony(harmony: HarmonyResult, newTonic: number): HarmonyResult {
  const normTonic = ((newTonic % 12) + 12) % 12;
  const delta = ((normTonic - harmony.key.tonic) % 12 + 12) % 12;

  const chords: ChordSegment[] = harmony.chords.map((c) => {
    const shiftedRoot = (c.root + delta) % 12;
    return {
      ...c,
      root: shiftedRoot,
      symbol: formatChordSymbolForTonic(shiftedRoot, c.quality, normTonic),
      roman: formatRomanNumeral(shiftedRoot, c.quality, normTonic),
      nashville: formatNashville(shiftedRoot, c.quality, normTonic),
    };
  });

  return {
    key: {
      ...harmony.key,
      tonic: normTonic,
      label: tonicLabel(normTonic),
    },
    chords,
    progression: chords.map((c) => c.roman).join(' → '),
  };
}

/**
 * RE-CENTER: Keep the recording's absolute chords fixed (e.g. F → G → Em → Am),
 * and change which pitch class is treated as tonal center `1` (e.g. C: IV V iii vi -> A: ♭VI ♭VII v i).
 */
export function recenterHarmony(harmony: HarmonyResult, newTonic: number): HarmonyResult {
  const normTonic = ((newTonic % 12) + 12) % 12;

  const chords: ChordSegment[] = harmony.chords.map((c) => ({
    ...c,
    symbol: formatChordSymbolForTonic(c.root, c.quality, normTonic),
    roman: formatRomanNumeral(c.root, c.quality, normTonic),
    nashville: formatNashville(c.root, c.quality, normTonic),
  }));

  return {
    key: {
      ...harmony.key,
      tonic: normTonic,
      label: tonicLabel(normTonic),
    },
    chords,
    progression: chords.map((c) => c.roman).join(' → '),
  };
}
