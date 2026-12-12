import { describe, expect, it } from 'vitest';
import { computePitchgram } from '../src/dsp/pitchgram';
import { computeChromagram } from '../src/dsp/chromagram';
import { extractHarmony } from '../src/harmony/chords';
import { recenterHarmony, transposeHarmony } from '../src/harmony/roman';
import { synthFullMix } from '../src/audio/synth';

describe('Step 5 Proof — Unified Tonic Center, Transposition & Roman Numeral Extraction', () => {
  it('extracts Royal Road (IV → V → iii → vi) around tonal center C', () => {
    const audio = synthFullMix(
      [
        { notes: [53, 57, 60, 65], bassMidi: 41, startSec: 0.0, durationSec: 1.2 }, // F  (IV)
        { notes: [55, 59, 62, 67], bassMidi: 43, startSec: 1.2, durationSec: 1.2 }, // G  (V)
        { notes: [52, 55, 59, 64], bassMidi: 40, startSec: 2.4, durationSec: 1.2 }, // Em (iii)
        { notes: [57, 60, 64, 69], bassMidi: 45, startSec: 3.6, durationSec: 1.2 }, // Am (vi)
      ],
      4.9,
      22050,
      100
    );

    const pg = computePitchgram(audio);
    const cg = computeChromagram(pg);
    const harmony = extractHarmony(pg, cg);

    expect(harmony.key.label).toBe('C');
    expect(harmony.chords.map((c) => c.roman)).toEqual(['IV', 'V', 'iii', 'vi']);
    expect(harmony.chords.map((c) => c.symbol)).toEqual(['F', 'G', 'Em', 'Am']);
    expect(harmony.chords.map((c) => c.nashville)).toEqual(['4', '5', '3m', '6m']);
  });

  it('extracts pop progression (I → V → vi → IV) around tonal center G', () => {
    const audio = synthFullMix(
      [
        { notes: [55, 59, 62, 67], bassMidi: 43, startSec: 0.0, durationSec: 1.1 }, // G  (I)
        { notes: [50, 54, 57, 62], bassMidi: 38, startSec: 1.1, durationSec: 1.1 }, // D  (V)
        { notes: [52, 55, 59, 64], bassMidi: 40, startSec: 2.2, durationSec: 1.1 }, // Em (vi)
        { notes: [48, 52, 55, 60], bassMidi: 36, startSec: 3.3, durationSec: 1.1 }, // C  (IV)
      ],
      4.5,
      22050,
      110
    );

    const pg = computePitchgram(audio);
    const cg = computeChromagram(pg);
    const harmony = extractHarmony(pg, cg);

    expect(harmony.key.label).toBe('G');
    expect(harmony.chords.map((c) => c.roman)).toEqual(['I', 'V', 'vi', 'IV']);
  });

  it('extracts ii7 → V7 → Imaj7 around E♭ and transposes cleanly to C (Dm7 G7 Cmaj7) and G (Am7 D7 Gmaj7)', () => {
    const audio = synthFullMix(
      [
        { notes: [53, 56, 60, 63], bassMidi: 41, startSec: 0.0, durationSec: 1.4 }, // Fm7
        { notes: [58, 62, 65, 68], bassMidi: 46, startSec: 1.4, durationSec: 1.4 }, // Bb7
        { notes: [51, 55, 58, 62], bassMidi: 39, startSec: 2.8, durationSec: 1.6 }, // Ebmaj7
      ],
      4.5,
      22050,
      95
    );

    const pg = computePitchgram(audio);
    const cg = computeChromagram(pg);
    const harmony = extractHarmony(pg, cg);

    expect(harmony.key.label).toBe('E♭');
    expect(harmony.chords.map((c) => c.roman)).toEqual(['ii7', 'V7', 'Imaj7']);
    expect(harmony.chords.map((c) => c.symbol)).toEqual(['Fm7', 'B♭7', 'E♭maj7']);

    // Moving tonal center to C keeps ii7 → V7 → Imaj7 fixed and transposes chords to Dm7 → G7 → Cmaj7!
    const inC = transposeHarmony(harmony, 0);
    expect(inC.key.label).toBe('C');
    expect(inC.chords.map((c) => c.roman)).toEqual(['ii7', 'V7', 'Imaj7']);
    expect(inC.chords.map((c) => c.symbol)).toEqual(['Dm7', 'G7', 'Cmaj7']);

    // Moving tonal center to G transposes to Am7 → D7 → Gmaj7!
    const inG = transposeHarmony(harmony, 7);
    expect(inG.key.label).toBe('G');
    expect(inG.chords.map((c) => c.roman)).toEqual(['ii7', 'V7', 'Imaj7']);
    expect(inG.chords.map((c) => c.symbol)).toEqual(['Am7', 'D7', 'Gmaj7']);
  });

  it('extracts i → ♭VI → ♭III → ♭VII around tonal center A without needing a minor-mode flag', () => {
    const audio = synthFullMix(
      [
        { notes: [57, 60, 64, 69], bassMidi: 45, startSec: 0.0, durationSec: 1.1 }, // Am (i)
        { notes: [53, 57, 60, 65], bassMidi: 41, startSec: 1.1, durationSec: 1.1 }, // F  (bVI)
        { notes: [48, 52, 55, 60], bassMidi: 36, startSec: 2.2, durationSec: 1.1 }, // C  (bIII)
        { notes: [55, 59, 62, 67], bassMidi: 43, startSec: 3.3, durationSec: 1.1 }, // G  (bVII)
      ],
      4.5,
      22050,
      105
    );

    const pg = computePitchgram(audio);
    const cg = computeChromagram(pg);
    const harmony = extractHarmony(pg, cg);

    expect(harmony.key.label).toBe('A');
    expect(harmony.chords.map((c) => c.roman)).toEqual(['i', '♭VI', '♭III', '♭VII']);
  });

  it('is transposition-invariant and supports re-centering 1 on any arbitrary pitch', () => {
    const shift = 5; // C -> F (Bb -> C -> Am -> Dm)
    const audio = synthFullMix(
      [
        { notes: [53 + shift, 57 + shift, 60 + shift], bassMidi: 41 + shift, startSec: 0.0, durationSec: 1.2 },
        { notes: [55 + shift, 59 + shift, 62 + shift], bassMidi: 43 + shift, startSec: 1.2, durationSec: 1.2 },
        { notes: [52 + shift, 55 + shift, 59 + shift], bassMidi: 40 + shift, startSec: 2.4, durationSec: 1.2 },
        { notes: [57 + shift, 60 + shift, 64 + shift], bassMidi: 45 + shift, startSec: 3.6, durationSec: 1.2 },
      ],
      4.9,
      22050,
      100
    );

    const pg = computePitchgram(audio);
    const cg = computeChromagram(pg);
    const harmony = extractHarmony(pg, cg);

    expect(harmony.key.label).toBe('F');
    expect(harmony.chords.map((c) => c.roman)).toEqual(['IV', 'V', 'iii', 'vi']);
    expect(harmony.chords.map((c) => c.symbol)).toEqual(['B♭', 'C', 'Am', 'Dm']);

    // Re-centering 1 onto D keeps the original chords fixed and re-indexes relative to D:
    const recenteredD = recenterHarmony(harmony, 2);
    expect(recenteredD.key.label).toBe('D');
    expect(recenteredD.chords.map((c) => c.symbol)).toEqual(['B♭', 'C', 'Am', 'Dm']);
    expect(recenteredD.chords.map((c) => c.roman)).toEqual(['♭VI', '♭VII', 'v', 'i']);
  });
});
