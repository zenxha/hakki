import { describe, expect, it } from 'vitest';
import {
  PRESETS,
  adjustChordBeatsInMeasure,
  applySpice,
  describeHarmonicRole,
  enforceMeasureBeats,
  formatChordSpec,
  formatChordSymbolForTonic,
  formatProgressionWithBars,
  generateIntermediatePhrase,
  getChordScale,
  getPresetById,
  inferTonic,
  normalizePitchClass,
  packIntoMeasures,
  parseChordToken,
  parseProgression,
  removeChordFromMeasure,
  splitChordInMeasure,
  suggestReharms,
  transposeChords,
  voiceProgression,
  type ChordSpec,
  type PitchClass,
  type VoicingStyle,
} from '@hakki/harmony';

describe('chord & progression parser', () => {
  it('parses complex absolute chord symbols', () => {
    const fsm = parseChordToken('F#m');
    expect(fsm?.mode).toBe('symbol');
    expect(fsm?.chord).toMatchObject({ root: 6, quality: 'min' });

    const bbmaj7s11 = parseChordToken('Bbmaj7#11');
    expect(bbmaj7s11?.chord).toMatchObject({
      root: 10,
      quality: 'maj7',
      tensions: ['#11'],
    });

    const g7alt = parseChordToken('G7alt');
    expect(g7alt?.chord).toMatchObject({
      root: 7,
      quality: '7',
      isAlt: true,
    });

    const dHalfDim = parseChordToken('Dø7');
    expect(dHalfDim?.chord).toMatchObject({ root: 2, quality: 'm7b5' });

    const cOverE = parseChordToken('C/E');
    expect(cOverE?.chord).toMatchObject({ root: 0, quality: 'maj', bass: 4 });
  });

  it('parses Roman numerals, Nashville numbers, and barlines with beat splitting', () => {
    const roman = parseProgression('IV V iii vi', { tonic: 0 });
    expect(roman.errors).toEqual([]);
    expect(roman.inputMode).toBe('roman');
    expect(roman.chords.map((c) => [c.root, c.quality])).toEqual([
      [5, 'maj'],
      [7, 'maj'],
      [4, 'min'],
      [9, 'min'],
    ]);

    const nash = parseProgression('4 5 3m 6m', { tonic: 2 }); // key of D
    expect(nash.errors).toEqual([]);
    expect(nash.inputMode).toBe('nashville');
    expect(nash.chords.map((c) => [c.root, c.quality])).toEqual([
      [7, 'maj'],
      [9, 'maj'],
      [6, 'min'],
      [11, 'min'],
    ]);

    const barred = parseProgression('| Imaj7 vi7 | ii7 V7 |', {
      tonic: 0,
      beatsPerBar: 4,
    });
    expect(barred.errors).toEqual([]);
    expect(barred.chords).toHaveLength(4);
    expect(barred.chords.every((c) => c.beats === 2)).toBe(true);
  });
});

describe('inferTonic & 12-key transposition / enharmonic spelling', () => {
  it('infers tonal center from cadential progressions', () => {
    const inC = parseProgression('Dm7 G7 Cmaj7');
    expect(inC.tonic).toBe(0);

    const inEb = parseProgression('Fm7 Bb7 Ebmaj7');
    expect(inEb.tonic).toBe(3);
    expect(inEb.key.label).toBe('E♭');

    const inG = inferTonic(parseProgression('Am7 D7 Gmaj7').chords);
    expect(inG.tonic).toBe(7);
  });

  it('transposes across all 12 keys and applies key-appropriate enharmonic spelling', () => {
    const base = parseProgression('Dm7 G7 Cmaj7', { tonic: 0 }).chords;
    for (let target = 0; target < 12; target++) {
      const shifted = transposeChords(base, 0, target as PitchClass);
      const romans = shifted.map((c) => formatChordSpec(c, target, 'roman'));
      expect(romans).toEqual(['ii7', 'V7', 'Imaj7']);
    }

    // Flat key Bb (10) spells bII/IV/I with flats
    expect(formatChordSymbolForTonic(10, 'maj7', 10)).toBe('B♭maj7');
    expect(formatChordSymbolForTonic(3, 'maj7', 10)).toBe('E♭maj7');

    // Sharp key E (4) spells with sharps
    expect(formatChordSymbolForTonic(6, 'min7', 4)).toBe('F#m7');

    // Passing diminished spells sharp ascending (#I°7 -> ii7), flat descending (bIII°7 -> ii7)
    expect(formatChordSymbolForTonic(1, 'dim7', 0, 2)).toBe('C#°7');
    expect(formatChordSymbolForTonic(3, 'dim7', 0, 2)).toBe('E♭°7');
  });
});

describe('DP voice-leading optimizer', () => {
  function totalUpperL1(voiced: ReturnType<typeof voiceProgression>, loop: boolean): number {
    let total = 0;
    const n = voiced.length;
    const limit = loop ? n : n - 1;
    for (let i = 0; i < limit; i++) {
      const a = voiced[i].voicing.upper;
      const b = voiced[(i + 1) % n].voicing.upper;
      const len = Math.min(a.length, b.length);
      for (let k = 0; k < len; k++) {
        total += Math.abs(b[k] - a[k]);
      }
    }
    return total;
  }

  it('produces much smoother voice movement than naive root-position stacks', () => {
    const prog = parseProgression('Cmaj7 Fmaj7 Bm7b5 Em7 Am7 Dm7 G7 Cmaj7', { tonic: 0 }).chords;
    const voiced = voiceProgression(prog, { style: 'smooth', tonic: 0, loop: true });
    const dpMovement = totalUpperL1(voiced, true);

    // Naive root-position close stack near C4 (60)
    const naiveUppers = prog.map((c) => {
      const root = 60 + c.root;
      const intervals = c.quality === 'maj7' ? [0, 4, 7, 11] : c.quality === 'm7b5' ? [0, 3, 6, 10] : c.quality === '7' ? [0, 4, 7, 10] : [0, 3, 7, 10];
      return intervals.map((s) => root + s);
    });
    let naiveMovement = 0;
    for (let i = 0; i < naiveUppers.length; i++) {
      const a = naiveUppers[i];
      const b = naiveUppers[(i + 1) % naiveUppers.length];
      for (let k = 0; k < 4; k++) naiveMovement += Math.abs(b[k] - a[k]);
    }

    expect(dpMovement).toBeLessThan(naiveMovement * 0.45);
  });

  it('maintains Low-Interval Limits, bass separation, and loop wrap-around smoothness across all 4 styles', () => {
    const styles: VoicingStyle[] = ['smooth', 'drop2', 'shell', 'rootless'];
    const prog = parseProgression('Dm9 G13 Cmaj9 A7alt', { tonic: 0 }).chords;

    for (const style of styles) {
      const voiced = voiceProgression(prog, { style, tonic: 0, loop: true });
      expect(voiced).toHaveLength(prog.length);

      for (const vc of voiced) {
        const { bass, upper } = vc.voicing;
        expect(bass).toBeGreaterThanOrEqual(28);
        expect(bass).toBeLessThanOrEqual(55);
        expect(upper.length).toBeGreaterThanOrEqual(2);
        // Bass stays >= 5 semitones below lowest upper voice
        expect(upper[0] - bass).toBeGreaterThanOrEqual(5);

        // Hard Low-Interval Limits on upper voices
        for (let i = 0; i < upper.length - 1; i++) {
          const low = upper[i];
          const diff = upper[i + 1] - low;
          if (diff === 1) expect(low).toBeGreaterThanOrEqual(60);
          if (diff === 2) expect(low).toBeGreaterThanOrEqual(55);
          if (diff === 3 || diff === 4) expect(low).toBeGreaterThanOrEqual(52);
          if (diff === 5 || diff === 6) expect(low).toBeGreaterThanOrEqual(50);
        }

        if (style === 'rootless') {
          expect(vc.voicing.rootlessType === 'A' || vc.voicing.rootlessType === 'B').toBe(true);
          // Rootless omits the root pitch class from upper structure (except dim7)
          const upperPcs = upper.map((m) => normalizePitchClass(m));
          expect(upperPcs).not.toContain(vc.chord.root);
        }
      }

      // Loop wrap-around C_{N-1} -> C_0 should stay compact
      const last = voiced[voiced.length - 1].voicing.upper;
      const first = voiced[0].voicing.upper;
      const wrapCentroidJump = Math.abs(
        last.reduce((s, n) => s + n, 0) / last.length -
          first.reduce((s, n) => s + n, 0) / first.length,
      );
      expect(wrapCentroidJump).toBeLessThan(6);
    }
  });
});

describe('contextual reharmonization rules & spice levels', () => {
  it('triggers dom-to-minor-alt for III7 -> vi', () => {
    const chords = parseProgression('Fmaj7 E7 Am7', { tonic: 0 }).chords;
    const sugs = suggestReharms(chords, 1, 0, true);
    expect(sugs.some((s) => s.rule === 'dom-to-minor-alt')).toBe(true);
    const alt = sugs.find((s) => s.id === 'dom-to-minor-alt:alt');
    expect(alt?.replacement[0].isAlt).toBe(true);
  });

  it('triggers passing-dim for III -> VI (maj/dom)', () => {
    const chords = parseProgression('E7 A7 D7 G7', { tonic: 0 }).chords;
    const sugs = suggestReharms(chords, 0, 0, true);
    const passing = sugs.find((s) => s.rule === 'passing-dim');
    expect(passing).toBeDefined();
    expect(passing?.replacement).toHaveLength(2);
    expect(passing?.replacement[1]).toMatchObject({ root: 6, quality: 'dim7' });
  });

  it('triggers tritone-sub and backdoor-bVII on V7 -> I', () => {
    const chords = parseProgression('Dm7 G7 Cmaj7', { tonic: 0 }).chords;
    const sugs = suggestReharms(chords, 1, 0, true);
    const tritone = sugs.find((s) => s.rule === 'tritone-sub' && s.id.includes('dom-sub'));
    expect(tritone?.replacement[0].root).toBe(1); // Db7

    const backdoor = sugs.find((s) => s.rule === 'backdoor-bVII');
    expect(backdoor?.replacement[0].root).toBe(10); // Bb9#11
  });

  it('transforms progressions cleanly across Spice 0..3', () => {
    const base: ChordSpec[] = parseProgression('Dm7 G7 Cmaj7 Fmaj7', { tonic: 0 }).chords;

    const s0 = applySpice(base, 0, 0, true);
    expect(s0.map((c) => c.quality)).toEqual(['min', 'maj', 'maj', 'maj']);

    const s1 = applySpice(base, 0, 1, true);
    expect(s1.map((c) => c.quality)).toEqual(['min7', '7', 'maj7', 'maj7']);

    const s2 = applySpice(base, 0, 2, true);
    expect(s2[3].tensions).toContain('#11'); // Lydian #11 on IV

    const s3 = applySpice(base, 0, 3, true);
    expect(s3[1].root).toBe(1); // ii -> bII9#11 -> I tritone sub
    expect(describeHarmonicRole(s3[1], 0)).toBe('tritone sub');
  });
});

describe('curated presets', () => {
  it('provides 12 valid presets that voice-lead cleanly', () => {
    expect(PRESETS).toHaveLength(12);
    for (const preset of PRESETS) {
      expect(preset.chords.length).toBeGreaterThanOrEqual(4);
      const voiced = voiceProgression(preset.chords, {
        style: preset.defaultStyle,
        tonic: preset.defaultTonic,
        loop: true,
      });
      expect(voiced).toHaveLength(preset.chords.length);
    }
  });

  it('enforces the strict Ionian reference invariant (no minor-mode i tonic)', () => {
    // Colloquial "minor ii-V-i" in Cm must infer Ionian I = Eb (viiø7 -> III7 -> vi7)
    const minorCadence = parseProgression('Dø7 G7 Cm7');
    expect(minorCadence.tonic).toBe(3); // Eb
    expect(
      minorCadence.chords.map((c) => formatChordSpec(c, minorCadence.tonic, 'roman')),
    ).toEqual(['viiø7', 'III7', 'vi7']);

    // Am F C G must infer Ionian I = C (vi -> IV -> I -> V), never A minor i
    const popMinor = parseProgression('Am F C G');
    expect(popMinor.tonic).toBe(0); // C
    expect(
      popMinor.chords.map((c) => formatChordSpec(c, popMinor.tonic, 'roman')),
    ).toEqual(['vi', 'IV', 'I', 'V']);

    // Every built-in preset must be authored relative to Ionian I (never minor i on degree 0)
    for (const preset of PRESETS) {
      for (const chord of preset.chords) {
        if (chord.root === preset.defaultTonic) {
          expect(chord.quality).not.toBe('min');
          expect(chord.quality).not.toBe('min7');
          expect(chord.quality).not.toBe('min6');
        }
      }
    }
  });
});

describe('measure system & strict beat enforcement', () => {
  it('packs chords into measures and reports completeness', () => {
    const chords = parseProgression('| Imaj7 vi7 | ii7 V7 |', {
      tonic: 0,
      beatsPerBar: 4,
    }).chords;
    const measures = packIntoMeasures(chords, 4);
    expect(measures).toHaveLength(2);
    expect(measures.every((m) => m.isComplete && m.totalBeats === 4)).toBe(true);
    expect(measures[0].slots.map((s) => s.startBeat)).toEqual([0, 2]);
  });

  it('enforces every bar strictly sums to 4 in 4/4 and 3 in 3/4, and all 12 presets have complete bars', () => {
    const uneven: ChordSpec[] = [
      { root: 5, quality: 'maj7', beats: 2 },
      { root: 7, quality: '7', beats: 1 },
      { root: 0, quality: 'maj7', beats: 5 },
    ];

    const res4 = enforceMeasureBeats(uneven, 4);
    expect(res4.adjusted).toBe(true);
    expect(res4.measures.length).toBeGreaterThanOrEqual(2);
    for (const m of res4.measures) {
      expect(m.isComplete).toBe(true);
      expect(m.totalBeats).toBe(4);
    }

    const res3 = enforceMeasureBeats(uneven, 3);
    expect(res3.measures.length).toBeGreaterThanOrEqual(2);
    for (const m of res3.measures) {
      expect(m.isComplete).toBe(true);
      expect(m.totalBeats).toBe(3);
    }

    for (const preset of PRESETS) {
      const bpb = preset.beatsPerBar ?? 4;
      const packed = packIntoMeasures(preset.chords, bpb);
      expect(packed.length).toBeGreaterThan(0);
      for (const m of packed) {
        expect(m.isComplete).toBe(true);
        expect(m.totalBeats).toBe(bpb);
      }
    }
  });

  it('adjustChordBeatsInMeasure rebalances 2+2 -> 3+1 while preserving bar sum = 4', () => {
    const chords = parseProgression('| IVmaj7 III7 | vi7 v7 |', {
      tonic: 0,
      beatsPerBar: 4,
    }).chords;

    const rebalanced = adjustChordBeatsInMeasure(chords, 0, 1, 4);
    expect(rebalanced[0].beats).toBe(3);
    expect(rebalanced[1].beats).toBe(1);
    expect(rebalanced[2].beats).toBe(2);
    expect(rebalanced[3].beats).toBe(2);

    const measures = packIntoMeasures(rebalanced, 4);
    expect(measures.every((m) => m.isComplete && m.totalBeats === 4)).toBe(true);

    // Clamps at minimum 1 beat without violating measure sum
    const clamped = adjustChordBeatsInMeasure(rebalanced, 0, 2, 4);
    expect(clamped[0].beats).toBe(3);
    expect(clamped[1].beats).toBe(1);
  });

  it('formatProgressionWithBars round-trips barlines and unequal beat suffixes cleanly', () => {
    const chords = parseProgression('| IVmaj7 III7 | vi7 v7 |', {
      tonic: 0,
      beatsPerBar: 4,
    }).chords;
    const skewed = adjustChordBeatsInMeasure(chords, 0, 1, 4);

    const formatted = formatProgressionWithBars(skewed, 0, 'roman', 4);
    expect(formatted).toContain('|');
    expect(formatted).toContain(':3');
    expect(formatted).toContain(':1');

    const reparsed = parseProgression(formatted, { tonic: 0, beatsPerBar: 4 });
    expect(reparsed.errors).toEqual([]);
    expect(reparsed.chords.map((c) => c.beats)).toEqual([3, 1, 2, 2]);
  });

  it('gives Just the Two of Us exact 4-bar beat pattern ([2,2], [2,1,1], [2,2], [4])', () => {
    const preset = getPresetById('just-the-two-of-us');
    expect(preset).toBeDefined();
    const measures = packIntoMeasures(preset!.chords, preset!.beatsPerBar);
    expect(measures).toHaveLength(4);
    expect(measures.map((m) => m.slots.map((s) => s.beats))).toEqual([
      [2, 2],
      [2, 1, 1],
      [2, 2],
      [4],
    ]);
    expect(measures.every((m) => m.isComplete && m.totalBeats === 4)).toBe(true);

    // Verify Bar 2 Roman numerals are vi7, v7, I7
    const bar2Romans = measures[1].slots.map((s) =>
      formatChordSpec(s.chord, preset!.defaultTonic, 'roman'),
    );
    expect(bar2Romans).toEqual(['vi7', 'v7', 'I7']);
  });

  it('defaults 3-chord 4/4 bars like | vi7 v7 I7 | to [2, 1, 1]', () => {
    const parsed = parseProgression('| vi7 v7 I7 |', { tonic: 0, beatsPerBar: 4 });
    expect(parsed.errors).toEqual([]);
    expect(parsed.chords.map((c) => c.beats)).toEqual([2, 1, 1]);
  });

  it('splitChordInMeasure splits 4 -> 2+2 and 2 -> 1+1 while preserving strict bar sums', () => {
    const chords = parseProgression('| Imaj7 | V7 |', { tonic: 0, beatsPerBar: 4 }).chords;

    const split4 = splitChordInMeasure(chords, 0, 4);
    expect(split4).toHaveLength(3);
    expect(split4.map((c) => c.beats)).toEqual([2, 2, 4]);
    const mSplit4 = packIntoMeasures(split4, 4);
    expect(mSplit4).toHaveLength(2);
    expect(mSplit4.every((m) => m.isComplete && m.totalBeats === 4)).toBe(true);

    const split2 = splitChordInMeasure(split4, 1, 4);
    expect(split2).toHaveLength(4);
    expect(split2.map((c) => c.beats)).toEqual([2, 1, 1, 4]);
    const mSplit2 = packIntoMeasures(split2, 4);
    expect(mSplit2).toHaveLength(2);
    expect(mSplit2.every((m) => m.isComplete && m.totalBeats === 4)).toBe(true);

    // 1-beat chord cannot be split further
    const unchanged = splitChordInMeasure(split2, 2, 4);
    expect(unchanged.map((c) => c.beats)).toEqual([2, 1, 1, 4]);
  });

  it('removeChordFromMeasure merges beats into sibling or removes sole-chord bar cleanly', () => {
    const chords = parseProgression('| IVmaj7 III7 | vi7:2 v7:1 I7:1 |', {
      tonic: 0,
      beatsPerBar: 4,
    }).chords;

    // Removing a chord in a multi-chord bar merges its beats into its sibling
    const afterRemoveMiddle = removeChordFromMeasure(chords, 3, 4); // remove v7:1
    expect(afterRemoveMiddle).toHaveLength(4);
    expect(afterRemoveMiddle.map((c) => c.beats)).toEqual([2, 2, 3, 1]);
    const m1 = packIntoMeasures(afterRemoveMiddle, 4);
    expect(m1).toHaveLength(2);
    expect(m1.every((m) => m.isComplete && m.totalBeats === 4)).toBe(true);

    // Removing the sole chord of a bar removes that bar cleanly
    const twoBars = parseProgression('| Imaj7 | V7 |', { tonic: 0, beatsPerBar: 4 }).chords;
    const oneBar = removeChordFromMeasure(twoBars, 1, 4);
    expect(oneBar).toHaveLength(1);
    expect(oneBar[0].beats).toBe(4);
    const m2 = packIntoMeasures(oneBar, 4);
    expect(m2).toHaveLength(1);
    expect(m2[0].isComplete && m2[0].totalBeats === 4).toBe(true);

    // Removing the last remaining chord is a no-op
    const stillOne = removeChordFromMeasure(oneBar, 0, 4);
    expect(stillOne).toHaveLength(1);
  });
});

describe('chord-scales & intermediate scalewise phrasing', () => {
  it('selects idiomatic chord-scales for dominant, altered, minor, and major chords', () => {
    const [iv, iii7, vi7] = parseProgression('Fmaj7 E7 Am7', { tonic: 0 }).chords;
    expect(getChordScale(iv, 0, iii7).name).toBe('Lydian');
    expect(getChordScale(iii7, 0, vi7).name).toBe('Phrygian Dominant');
    expect(getChordScale(vi7, 0).name).toBe('Aeolian');

    const [g7alt] = parseProgression('G7alt', { tonic: 0 }).chords;
    expect(getChordScale(g7alt, 0).name).toBe('Altered');
  });

  it('generates empty phrases for off and monotonic in-bar phrases for subtle and melodic', () => {
    const chords = parseProgression('| Fmaj7 | E7 | Am7 | Dm7 |', {
      tonic: 0,
      beatsPerBar: 4,
    }).chords;
    const voiced = voiceProgression(chords, { style: 'smooth', tonic: 0, loop: true });

    expect(generateIntermediatePhrase(voiced[0], voiced[1], 0, 'off')).toEqual([]);

    for (const level of ['subtle', 'melodic'] as const) {
      for (let i = 0; i < voiced.length; i++) {
        const curr = voiced[i];
        const next = voiced[(i + 1) % voiced.length];
        const beats = curr.chord.beats ?? 4;
        const notes = generateIntermediatePhrase(curr, next, 0, level);
        expect(notes.length).toBeGreaterThanOrEqual(level === 'melodic' ? 2 : 1);

        const scalePcs = new Set<number>(
          getChordScale(curr.chord, 0, next.chord).pitchClasses,
        );

        for (let k = 0; k < notes.length; k++) {
          const pn = notes[k];
          expect(pn.beatOffset).toBeGreaterThan(0);
          expect(pn.beatOffset).toBeLessThan(beats);
          if (k > 0) {
            expect(pn.beatOffset).toBeGreaterThan(notes[k - 1].beatOffset);
          }
          expect(pn.midi).toBeGreaterThanOrEqual(58);
          expect(pn.midi).toBeLessThanOrEqual(84);
          if (pn.kind === 'scale') {
            expect(scalePcs.has(normalizePitchClass(pn.midi))).toBe(true);
          }
        }
        expect(notes[notes.length - 1].kind).toBe('approach');
      }
    }
  });
});
