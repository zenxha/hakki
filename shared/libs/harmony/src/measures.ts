/**
 * First-class Measure System & Strict Beat-Budget Enforcement.
 *
 * Guarantees that every measure sums cleanly to the active time signature
 * (e.g. 4 beats in 4/4, 3 beats in 3/4) and supports lossless rebalancing when
 * adjusting chord durations or round-tripping barline notation.
 */

import { formatChordSpec } from './spelling';
import type { ChordSpec, PitchClass } from './types';

export type TimeSignature = '4/4' | '3/4';

export interface MeasureSlot {
  /** Zero-based measure index. */
  measureIndex: number;
  /** Zero-based beat offset within this measure (0 .. beatsPerBar). */
  startBeat: number;
  /** Duration of this chord in beats. */
  beats: number;
  /** Flat chord index across the full progression. */
  chordIndex: number;
  /** Chord specification. */
  chord: ChordSpec;
}

export interface Measure {
  /** Zero-based measure index. */
  index: number;
  /** Time signature beat budget for this measure. */
  beatsPerBar: number;
  /** Ordered chord slots inside this measure. */
  slots: MeasureSlot[];
  /** Sum of slot beats in this measure. */
  totalBeats: number;
  /** True when totalBeats matches beatsPerBar exactly. */
  isComplete: boolean;
}

export interface EnforcedMeasuresResult {
  chords: ChordSpec[];
  measures: Measure[];
  adjusted: boolean;
}

export function timeSignatureToBeats(sig: TimeSignature): number {
  return sig === '3/4' ? 3 : 4;
}

export function beatsToTimeSignature(beatsPerBar: number): TimeSignature {
  return beatsPerBar === 3 ? '3/4' : '4/4';
}

function snapHalfBeat(value: number): number {
  return Math.max(0.5, Math.round(value * 2) / 2);
}

/**
 * Packs a flat chord sequence into measures of `beatsPerBar` beats without
 * mutating individual chord durations.
 */
export function packIntoMeasures(
  chords: readonly ChordSpec[],
  beatsPerBar = 4
): Measure[] {
  const bpb = Math.max(2, Math.round(beatsPerBar));
  const measures: Measure[] = [];
  if (chords.length === 0) return measures;

  let currentSlots: MeasureSlot[] = [];
  let cursor = 0;

  const flush = (): void => {
    if (currentSlots.length === 0) return;
    const totalBeats = Math.round(cursor * 100) / 100;
    measures.push({
      index: measures.length,
      beatsPerBar: bpb,
      slots: currentSlots,
      totalBeats,
      isComplete: Math.abs(totalBeats - bpb) < 1e-4,
    });
    currentSlots = [];
    cursor = 0;
  };

  for (let i = 0; i < chords.length; i++) {
    const chord = chords[i];
    const dur = Math.max(0.5, chord.beats ?? bpb);

    if (currentSlots.length > 0 && cursor + dur > bpb + 1e-4) {
      flush();
    }

    currentSlots.push({
      measureIndex: measures.length,
      startBeat: Math.round(cursor * 100) / 100,
      beats: dur,
      chordIndex: i,
      chord,
    });
    cursor += dur;

    if (cursor >= bpb - 1e-4) {
      flush();
    }
  }

  flush();
  return measures;
}

/**
 * Rebalances a measure's chord beat durations so their sum equals `beatsPerBar`
 * exactly, keeping every chord >= 1 beat when possible (or >= 0.5 for >bpb chords).
 */
function balanceBarBeats(rawBeats: readonly number[], beatsPerBar: number): number[] {
  const n = rawBeats.length;
  if (n === 0) return [];
  if (n === 1) return [beatsPerBar];

  const minBeat = n <= beatsPerBar ? 1 : 0.5;
  const snapped = rawBeats.map((b) => Math.max(minBeat, snapHalfBeat(b)));
  let sum = snapped.reduce((acc, b) => acc + b, 0);

  if (Math.abs(sum - beatsPerBar) < 1e-4) {
    return snapped;
  }

  // If sum < beatsPerBar, pad the final chord in the measure so downbeats stay crisp.
  if (sum < beatsPerBar) {
    const out = [...snapped];
    out[out.length - 1] = Math.round((out[out.length - 1] + (beatsPerBar - sum)) * 2) / 2;
    return out;
  }

  // If sum > beatsPerBar, trim from the longest chords down to minBeat.
  const out = [...snapped];
  const step = minBeat === 1 ? 1 : 0.5;
  let guard = 64;
  while (sum > beatsPerBar + 1e-4 && guard-- > 0) {
    // Pick the rightmost chord with the largest duration > minBeat.
    let bestIdx = -1;
    let bestVal = minBeat;
    for (let i = out.length - 1; i >= 0; i--) {
      if (out[i] > bestVal + 1e-4) {
        bestVal = out[i];
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    const reduce = Math.min(step, out[bestIdx] - minBeat, sum - beatsPerBar);
    out[bestIdx] = Math.round((out[bestIdx] - reduce) * 2) / 2;
    sum = out.reduce((acc, b) => acc + b, 0);
  }

  return out;
}

/**
 * Enforces strict measure beat budgets across a chord progression so every
 * measure sums to exactly `beatsPerBar` beats.
 */
export function enforceMeasureBeats(
  chords: readonly ChordSpec[],
  beatsPerBar = 4
): EnforcedMeasuresResult {
  const bpb = Math.max(2, Math.round(beatsPerBar));
  if (chords.length === 0) {
    return { chords: [], measures: [], adjusted: false };
  }

  // Pack chords using their intended beat durations (clamped to bpb), then balance each bar.
  const clamped = chords.map((c) => ({
    ...c,
    beats: Math.min(bpb, Math.max(0.5, c.beats ?? bpb)),
  }));

  const rawMeasures = packIntoMeasures(clamped, bpb);
  const normalizedChords: ChordSpec[] = [];
  let adjusted = false;

  for (const m of rawMeasures) {
    const rawBeats = m.slots.map((s) => s.beats);
    const balanced = balanceBarBeats(rawBeats, bpb);
    for (let i = 0; i < m.slots.length; i++) {
      const orig = chords[m.slots[i].chordIndex];
      const nextBeats = balanced[i];
      if (Math.abs((orig.beats ?? bpb) - nextBeats) > 1e-4) {
        adjusted = true;
      }
      normalizedChords.push({
        ...orig,
        beats: nextBeats,
      });
    }
  }

  return {
    chords: normalizedChords,
    measures: packIntoMeasures(normalizedChords, bpb),
    adjusted,
  };
}

/**
 * Adjusts a chord's beat count inside its measure by `deltaBeats` (e.g. +1 or -1)
 * while automatically rebalancing an adjacent sibling chord in the same measure
 * so the measure strictly maintains `beatsPerBar` total beats.
 */
export function adjustChordBeatsInMeasure(
  chords: readonly ChordSpec[],
  chordIndex: number,
  deltaBeats: number,
  beatsPerBar = 4
): ChordSpec[] {
  const bpb = Math.max(2, Math.round(beatsPerBar));
  if (chordIndex < 0 || chordIndex >= chords.length || deltaBeats === 0) {
    return chords.map((c) => ({ ...c }));
  }

  const enforced = enforceMeasureBeats(chords, bpb);
  const measure = enforced.measures.find((m) =>
    m.slots.some((s) => s.chordIndex === chordIndex)
  );
  if (!measure || measure.slots.length < 2) {
    return enforced.chords;
  }

  const localIdx = measure.slots.findIndex((s) => s.chordIndex === chordIndex);
  const siblingLocalIdx =
    localIdx + 1 < measure.slots.length ? localIdx + 1 : localIdx - 1;

  const targetSlot = measure.slots[localIdx];
  const siblingSlot = measure.slots[siblingLocalIdx];
  const minBeat = measure.slots.length <= bpb ? 1 : 0.5;

  const maxIncrease = Math.max(0, siblingSlot.beats - minBeat);
  const maxDecrease = Math.max(0, targetSlot.beats - minBeat);
  const clampedDelta =
    deltaBeats > 0
      ? Math.min(deltaBeats, maxIncrease)
      : -Math.min(-deltaBeats, maxDecrease);

  if (Math.abs(clampedDelta) < 1e-4) {
    return enforced.chords;
  }

  const next = enforced.chords.map((c) => ({ ...c }));
  next[targetSlot.chordIndex].beats =
    Math.round((targetSlot.beats + clampedDelta) * 2) / 2;
  next[siblingSlot.chordIndex].beats =
    Math.round((siblingSlot.beats - clampedDelta) * 2) / 2;

  return next;
}

/**
 * Splits a chord inside its measure into two consecutive chords whose beats sum
 * strictly to the original chord's beats (e.g. 4 -> 2+2, 3 -> 2+1, 2 -> 1+1).
 * Requires chord.beats >= 2; otherwise returns chords unchanged.
 */
export function splitChordInMeasure(
  chords: readonly ChordSpec[],
  chordIndex: number,
  beatsPerBar = 4
): ChordSpec[] {
  const bpb = Math.max(2, Math.round(beatsPerBar));
  if (chordIndex < 0 || chordIndex >= chords.length) {
    return chords.map((c) => ({ ...c }));
  }

  const enforced = enforceMeasureBeats(chords, bpb);
  const target = enforced.chords[chordIndex];
  const origBeats = target.beats ?? bpb;
  if (origBeats < 2) {
    return enforced.chords;
  }

  const firstBeats = Math.ceil(origBeats / 2);
  const secondBeats = Math.floor(origBeats / 2);

  const next = enforced.chords.map((c) => ({ ...c }));
  next.splice(
    chordIndex,
    1,
    { ...target, beats: firstBeats },
    { ...target, beats: secondBeats }
  );

  return next;
}

/**
 * Removes a chord from the progression while preserving strict measure sums:
 * - If the chord shares a measure with siblings, its beats merge into an adjacent sibling.
 * - If it is the sole chord in its measure, the entire measure is removed (as long as >= 1 chord remains).
 */
export function removeChordFromMeasure(
  chords: readonly ChordSpec[],
  chordIndex: number,
  beatsPerBar = 4
): ChordSpec[] {
  const bpb = Math.max(2, Math.round(beatsPerBar));
  if (chords.length <= 1 || chordIndex < 0 || chordIndex >= chords.length) {
    return chords.map((c) => ({ ...c }));
  }

  const enforced = enforceMeasureBeats(chords, bpb);
  const measure = enforced.measures.find((m) =>
    m.slots.some((s) => s.chordIndex === chordIndex)
  );
  if (!measure) {
    return enforced.chords;
  }

  const next = enforced.chords.map((c) => ({ ...c }));
  if (measure.slots.length >= 2) {
    const localIdx = measure.slots.findIndex((s) => s.chordIndex === chordIndex);
    const absorbSlot =
      localIdx > 0 ? measure.slots[localIdx - 1] : measure.slots[localIdx + 1];
    const removedBeats = measure.slots[localIdx].beats;
    next[absorbSlot.chordIndex].beats =
      Math.round(((next[absorbSlot.chordIndex].beats ?? 1) + removedBeats) * 2) / 2;
  }
  next.splice(chordIndex, 1);

  return next;
}

/**
 * Formats a progression with explicit `|` barlines (and `:N` beat suffixes
 * whenever a multi-chord measure has unequal beat durations) for lossless
 * round-trip editing.
 */
export function formatProgressionWithBars(
  chords: readonly ChordSpec[],
  tonic: PitchClass,
  style: 'roman' | 'symbol' | 'nashville',
  beatsPerBar = 4
): string {
  const { measures } = enforceMeasureBeats(chords, beatsPerBar);
  if (measures.length === 0) return '';

  const barStrings = measures.map((m) => {
    const equalBeats = m.beatsPerBar / m.slots.length;
    const needsExplicitBeats = m.slots.some(
      (s) => Math.abs(s.beats - equalBeats) > 1e-4
    );
    return m.slots
      .map((slot) => {
        const nextChord = chords[(slot.chordIndex + 1) % chords.length];
        const label = formatChordSpec(slot.chord, tonic, style, nextChord?.root);
        return needsExplicitBeats ? `${label}:${slot.beats}` : label;
      })
      .join(' ');
  });

  return `| ${barStrings.join(' | ')} |`;
}
