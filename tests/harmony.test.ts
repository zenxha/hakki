import { describe, expect, it } from 'vitest';
import { computePitchgram } from '../src/dsp/pitchgram';
import { computeChromagram } from '../src/dsp/chromagram';
import { extractHarmony } from '../src/harmony/chords';
import { rekeyHarmony } from '../src/harmony/roman';
import { synthFullMix } from '../src/audio/synth';

describe('Step 5 Proof — Tonic Key Estimation & Roman Numeral Chord Extraction', () => {
  it('extracts exact Royal Road progression (IV → V → iii → vi) in C major from full-band mix', () => {
    // F -> G -> Em -> Am with bass + kick/snare/hi-hat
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

    expect(harmony.key.label).toBe('C major');
    expect(harmony.chords.map((c) => c.roman)).toEqual(['IV', 'V', 'iii', 'vi']);
    expect(harmony.chords.map((c) => c.symbol)).toEqual(['F', 'G', 'Em', 'Am']);
    expect(harmony.chords.map((c) => c.nashville)).toEqual(['4', '5', '3m', '6m']);
  });

  it('extracts exact pop progression (I → V → vi → IV) in G major', () => {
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

    expect(harmony.key.label).toBe('G major');
    expect(harmony.chords.map((c) => c.roman)).toEqual(['I', 'V', 'vi', 'IV']);
  });

  it('extracts jazz 7th chords (ii7 → V7 → Imaj7) in E♭ major with flat spellings', () => {
    const audio = synthFullMix(
      [
        // Fm7: F Ab C Eb
        { notes: [53, 56, 60, 63], bassMidi: 41, startSec: 0.0, durationSec: 1.4 },
        // Bb7: Bb D F Ab
        { notes: [58, 62, 65, 68], bassMidi: 46, startSec: 1.4, durationSec: 1.4 },
        // Ebmaj7: Eb G Bb D
        { notes: [51, 55, 58, 62], bassMidi: 39, startSec: 2.8, durationSec: 1.6 },
      ],
      4.5,
      22050,
      95
    );

    const pg = computePitchgram(audio);
    const cg = computeChromagram(pg);
    const harmony = extractHarmony(pg, cg);

    expect(harmony.key.label).toBe('E♭ major');
    expect(harmony.chords.map((c) => c.roman)).toEqual(['ii7', 'V7', 'Imaj7']);
    expect(harmony.chords.map((c) => c.symbol)).toEqual(['Fm7', 'B♭7', 'E♭maj7']);
  });

  it('extracts minor progression (i → ♭VI → ♭III → ♭VII) in A minor', () => {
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

    expect(harmony.key.label).toBe('A minor');
    expect(harmony.chords.map((c) => c.roman)).toEqual(['i', '♭VI', '♭III', '♭VII']);
  });

  it('is 100% transposition-invariant: shifting IV-V-iii-vi up +5 semitones (to F major) yields identical Roman numerals', () => {
    const shift = 5; // C major -> F major (Bb -> C -> Am -> Dm)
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

    expect(harmony.key.label).toBe('F major');
    expect(harmony.chords.map((c) => c.roman)).toEqual(['IV', 'V', 'iii', 'vi']);
    expect(harmony.chords.map((c) => c.symbol)).toEqual(['B♭', 'C', 'Am', 'Dm']);

    // And instant manual re-keying to relative minor (D minor) re-expresses cleanly:
    const asMinor = rekeyHarmony(harmony, 2, 'minor');
    expect(asMinor.key.label).toBe('D minor');
    expect(asMinor.chords.map((c) => c.roman)).toEqual(['♭VI', '♭VII', 'v', 'i']);
  });
});
