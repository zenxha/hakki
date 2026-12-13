/**
 * @hakki/harmony — Zero-dependency TypeScript music theory, voice-leading,
 * and reharmonization engine shared across `projects/ear` and `projects/felt`.
 *
 * ============================================================================
 * CORE INVARIANT — STRICT IONIAN REFERENCE CENTER
 * ============================================================================
 * Every chord, scale degree, Roman numeral, Nashville number, and preset in
 * HAKKI is defined strictly with respect to the **Ionian major center `I`**
 * (0: I, 2: ii, 4: iii, 5: IV, 7: V, 9: vi, 11: vii°).
 *
 * We NEVER switch the reference mode (e.g. defining `i` as a minor tonic),
 * because allowing arbitrary reference modes makes every Roman numeral (like
 * `ii`) ambiguous across 7 different modes. Modal and minor-key progressions
 * are always expressed relative to their relative Ionian `I`:
 *   - Colloquial "minor ii–V–i" in Cm  ->  `viiø7 → III7alt → vi`  (I = E♭)
 *   - Colloquial "i–♭VI–♭III–♭VII" Am  ->  `vi → IV → I → V`       (I = C)
 * ============================================================================
 */

export const IONIAN_REFERENCE_INVARIANT =
  'All Roman numerals, scale degrees, and key inference in @hakki/harmony are defined strictly relative to the Ionian major center I (never a minor-mode i).';

export * from './src/types';
export * from './src/spelling';
export * from './src/parser';
export * from './src/voicing';
export * from './src/reharm';
export * from './src/presets';
export * from './src/measures';
export * from './src/phrasing';
