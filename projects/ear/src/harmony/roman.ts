/**
 * Unified Tonic-Relative Harmony Engine — delegates to `@hakki/harmony`
 * while preserving 100% backwards compatibility with all `projects/ear`
 * imports and tests.
 */

export {
  SHARP_NAMES,
  FLAT_NAMES,
  prefersFlats,
  pitchClassName,
  tonicLabel,
  formatChordSymbol,
  formatRomanNumeral,
  formatNashville,
  formatChordSymbolForTonic,
  transposeHarmony,
  recenterHarmony,
} from '@hakki/harmony';
