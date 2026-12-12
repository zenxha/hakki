import { describe, expect, it } from 'vitest';
import { computePitchgram } from '../src/dsp/pitchgram';
import { transcribePiano } from '../src/piano/transcribe';
import { decodeMidi, encodeMidi } from '../src/piano/midi';
import { synthPianoTrack, type SynthNoteEvent } from '../src/audio/synth';
import type { MidiNote } from '../src/types';

/**
 * Standard MIREX-style note-level Precision / Recall / F1 evaluator:
 * A predicted note matches a ground-truth note if MIDI pitch is exact
 * and onset is within `onsetTolSec` (default 55ms).
 */
function evaluateNoteF1(
  truth: SynthNoteEvent[],
  predicted: MidiNote[],
  onsetTolSec = 0.055
): { precision: number; recall: number; f1: number; matched: number } {
  const usedPred = new Set<number>();
  let matched = 0;

  for (const gt of truth) {
    let bestIdx = -1;
    let bestErr = Infinity;
    for (let i = 0; i < predicted.length; i++) {
      if (usedPred.has(i)) continue;
      const pr = predicted[i];
      if (pr.midi !== gt.midi) continue;
      const err = Math.abs(pr.startSec - gt.startSec);
      if (err <= onsetTolSec && err < bestErr) {
        bestErr = err;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      usedPred.add(bestIdx);
      matched++;
    }
  }

  const precision = predicted.length > 0 ? matched / predicted.length : 0;
  const recall = truth.length > 0 ? matched / truth.length : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return { precision, recall, f1, matched };
}

describe('Step 4 Proof — Polyphonic Piano-to-MIDI Transcriber & SMF Encoder', () => {
  it('transcribes a monophonic C-major piano scale with F1 = 1.00 (zero harmonic ghosts)', () => {
    const truth: SynthNoteEvent[] = [60, 62, 64, 65, 67, 69, 71, 72].map((midi, i) => ({
      midi,
      startSec: 0.12 + i * 0.42,
      durationSec: 0.34,
    }));
    const audio = synthPianoTrack(truth, 3.9);
    const pg = computePitchgram(audio);
    const notes = transcribePiano(pg);
    const score = evaluateNoteF1(truth, notes);
    expect(score.f1, `got notes: ${JSON.stringify(notes.map((n) => [n.midi, +n.startSec.toFixed(3)]))}`).toBe(1);
    expect(notes.length).toBe(truth.length);
  });

  it('segments repeated re-articulated notes (E4, E4, E4) into 3 distinct MIDI notes', () => {
    const truth: SynthNoteEvent[] = [
      { midi: 64, startSec: 0.15, durationSec: 0.38 },
      { midi: 64, startSec: 0.62, durationSec: 0.38 },
      { midi: 64, startSec: 1.09, durationSec: 0.45 },
    ];
    const audio = synthPianoTrack(truth, 1.8);
    const pg = computePitchgram(audio);
    const notes = transcribePiano(pg);
    const score = evaluateNoteF1(truth, notes);
    expect(score.f1, `got notes: ${JSON.stringify(notes.map((n) => [n.midi, +n.startSec.toFixed(3)]))}`).toBe(1);
    expect(notes.map((n) => n.midi)).toEqual([64, 64, 64]);
  });

  it('transcribes simultaneous polyphonic 3-note and 4-note chords with F1 >= 0.95', () => {
    const truth: SynthNoteEvent[] = [
      // C major triad (C4 E4 G4)
      { midi: 60, startSec: 0.15, durationSec: 0.7 },
      { midi: 64, startSec: 0.15, durationSec: 0.7 },
      { midi: 67, startSec: 0.15, durationSec: 0.7 },
      // Fmaj7 chord (F3 A3 C4 E4)
      { midi: 53, startSec: 1.05, durationSec: 0.8 },
      { midi: 57, startSec: 1.05, durationSec: 0.8 },
      { midi: 60, startSec: 1.05, durationSec: 0.8 },
      { midi: 64, startSec: 1.05, durationSec: 0.8 },
    ];
    const audio = synthPianoTrack(truth, 2.2);
    const pg = computePitchgram(audio);
    const notes = transcribePiano(pg);
    const score = evaluateNoteF1(truth, notes);

    expect(score.f1).toBeGreaterThanOrEqual(0.95);
  });

  it('transcribes a 2-hand piano piece (bass + melody) with F1 >= 0.90 and round-trips .mid binary', () => {
    const truth: SynthNoteEvent[] = [
      // Left-hand bass notes
      { midi: 41, startSec: 0.15, durationSec: 0.95 }, // F2
      { midi: 43, startSec: 1.2, durationSec: 0.95 },  // G2
      { midi: 40, startSec: 2.25, durationSec: 0.95 }, // E2
      { midi: 45, startSec: 3.3, durationSec: 0.95 },  // A2
      // Right-hand melody
      { midi: 65, startSec: 0.15, durationSec: 0.45 }, // F4
      { midi: 69, startSec: 0.65, durationSec: 0.45 }, // A4
      { midi: 67, startSec: 1.2, durationSec: 0.45 },  // G4
      { midi: 71, startSec: 1.7, durationSec: 0.45 },  // B4
      { midi: 64, startSec: 2.25, durationSec: 0.45 }, // E4
      { midi: 67, startSec: 2.75, durationSec: 0.45 }, // G4
      { midi: 69, startSec: 3.3, durationSec: 0.85 },  // A4
    ];
    const audio = synthPianoTrack(truth, 4.5);
    const pg = computePitchgram(audio);
    const notes = transcribePiano(pg);
    const score = evaluateNoteF1(truth, notes, 0.065);
    expect(
      score.f1,
      `got ${notes.length} notes: ${JSON.stringify(notes.map((n) => [n.midi, +n.startSec.toFixed(3)]))}`
    ).toBeGreaterThanOrEqual(0.9);

    // Binary Standard MIDI File round-trip proof
    const midBytes = encodeMidi(notes, { bpm: 120, trackName: 'Proof Track' });
    expect(midBytes[0]).toBe(0x4d); // 'M'
    expect(midBytes[1]).toBe(0x54); // 'T'
    expect(midBytes[2]).toBe(0x68); // 'h'
    expect(midBytes[3]).toBe(0x64); // 'd'

    const decoded = decodeMidi(midBytes);
    expect(Math.round(decoded.bpm)).toBe(120);
    expect(decoded.notes.length).toBe(notes.length);
    for (let i = 0; i < notes.length; i++) {
      expect(decoded.notes[i].midi).toBe(notes[i].midi);
      expect(decoded.notes[i].velocity).toBe(notes[i].velocity);
      expect(Math.abs(decoded.notes[i].startSec - notes[i].startSec)).toBeLessThan(0.005);
      expect(Math.abs(decoded.notes[i].durationSec - notes[i].durationSec)).toBeLessThan(0.005);
    }
  });
});
