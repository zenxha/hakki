import { describe, expect, it } from 'vitest';
import {
  SALAMANDER_ANCHORS,
  compileProgression,
  pickAnchor,
  type CompingFeel,
  type VoicingEvent,
} from '@hakki/piano';
import { encodeMidiFile } from '../src/midi';

const SAMPLE_EVENTS: VoicingEvent[] = [
  { bass: 41, upper: [57, 60, 64, 67], beats: 4 },
  { bass: 43, upper: [59, 62, 65, 69], beats: 4 },
  { bass: 40, upper: [55, 59, 62, 67], beats: 4 },
  { bass: 45, upper: [55, 60, 64, 67], beats: 4 },
];

describe('compileProgression', () => {
  const feels: CompingFeel[] = ['block', 'jazz', 'ballad'];

  it('is 100% deterministic across all comping feels', () => {
    for (const feel of feels) {
      const a = compileProgression(SAMPLE_EVENTS, { bpm: 96, feel });
      const b = compileProgression(SAMPLE_EVENTS, { bpm: 96, feel });
      expect(a).toEqual(b);
    }
  });

  it('produces monotonic note timings and exact loop duration', () => {
    const bpm = 120; // 0.5 sec/beat -> 16 beats = 8.0 sec
    for (const feel of feels) {
      const compiled = compileProgression(SAMPLE_EVENTS, { bpm, feel });
      expect(compiled.totalDurationSec).toBeCloseTo(8.0, 6);
      expect(compiled.chordTimings).toHaveLength(4);
      expect(compiled.notes.length).toBeGreaterThan(SAMPLE_EVENTS.length * 4);

      for (let i = 1; i < compiled.notes.length; i++) {
        expect(compiled.notes[i].startSec).toBeGreaterThanOrEqual(
          compiled.notes[i - 1].startSec,
        );
      }

      for (const n of compiled.notes) {
        expect(n.startSec).toBeGreaterThanOrEqual(0);
        expect(n.durationSec).toBeGreaterThan(0);
        expect(n.velocity).toBeGreaterThan(0);
        expect(n.velocity).toBeLessThanOrEqual(1);
      }
    }
  });

  it('applies swing ratio in jazz feel', () => {
    const straight = compileProgression(SAMPLE_EVENTS, {
      bpm: 120,
      feel: 'jazz',
      swing: 0.5,
      humanize: false,
    });
    const swung = compileProgression(SAMPLE_EVENTS, {
      bpm: 120,
      feel: 'jazz',
      swing: 0.68,
      humanize: false,
    });

    // Bar 0 Charleston offbeat ("and" of beat 2) shifts later with higher swing
    const bar0StraightUpper = straight.notes.filter(
      (n) => n.chordIndex === 0 && n.role !== 'bass' && n.startSec > 0.5,
    );
    const bar0SwungUpper = swung.notes.filter(
      (n) => n.chordIndex === 0 && n.role !== 'bass' && n.startSec > 0.5,
    );

    expect(bar0StraightUpper.length).toBeGreaterThan(0);
    expect(bar0SwungUpper.length).toBeGreaterThan(0);
    expect(bar0SwungUpper[0].startSec).toBeGreaterThan(bar0StraightUpper[0].startSec);
  });

  it('schedules phraseNotes with role "phrase" and applies swing in jazz feel', () => {
    const eventsWithPhrase: VoicingEvent[] = [
      {
        bass: 41,
        upper: [57, 60, 64, 67],
        beats: 4,
        phraseNotes: [
          { midi: 69, beatOffset: 3.0, durationBeats: 0.45, velocityScale: 0.68 },
          { midi: 71, beatOffset: 3.5, durationBeats: 0.45, velocityScale: 0.72 },
        ],
      },
      {
        bass: 43,
        upper: [59, 62, 65, 72],
        beats: 4,
      },
    ];

    const straight = compileProgression(eventsWithPhrase, {
      bpm: 120,
      feel: 'jazz',
      swing: 0.5,
      humanize: false,
    });
    const swung = compileProgression(eventsWithPhrase, {
      bpm: 120,
      feel: 'jazz',
      swing: 0.68,
      humanize: false,
    });

    const straightPhrase = straight.notes.filter((n) => n.role === 'phrase');
    const swungPhrase = swung.notes.filter((n) => n.role === 'phrase');

    expect(straightPhrase).toHaveLength(2);
    expect(swungPhrase).toHaveLength(2);

    // Beat 3.0 on-beat stays aligned; beat 3.5 off-beat shifts later with swing
    expect(swungPhrase[0].startSec).toBeCloseTo(straightPhrase[0].startSec, 5);
    expect(swungPhrase[1].startSec).toBeGreaterThan(straightPhrase[1].startSec);
    expect(swungPhrase[1].startSec).toBeCloseTo(3.68 * 0.5, 4);
  });
});

describe('pickAnchor', () => {
  const loaded = SALAMANDER_ANCHORS.map((a) => a.midi);

  it('matches exact anchors with zero offset', () => {
    const match = pickAnchor(60, loaded);
    expect(match).toEqual({ anchorMidi: 60, semitoneOffset: 0 });
  });

  it('stays within ±3 semitone bounds and returns null outside', () => {
    for (let midi = 33; midi <= 84; midi++) {
      const match = pickAnchor(midi, loaded);
      expect(match).not.toBeNull();
      expect(Math.abs(match!.semitoneOffset)).toBeLessThanOrEqual(3);
    }

    expect(pickAnchor(20, loaded)).toBeNull();
    expect(pickAnchor(100, loaded)).toBeNull();
  });

  it('prefers pitching down from the higher anchor on exact distance ties', () => {
    const match = pickAnchor(62, [60, 64]);
    expect(match).toEqual({ anchorMidi: 64, semitoneOffset: -2 });
  });
});

describe('encodeMidiFile', () => {
  it('writes a valid SMF Format 0 header and track chunk', () => {
    const compiled = compileProgression(SAMPLE_EVENTS, { bpm: 96, feel: 'block' });
    const bytes = encodeMidiFile(compiled.notes, 96, 'Royal Road');
    const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    const trackMagic = String.fromCharCode(bytes[14], bytes[15], bytes[16], bytes[17]);
    expect(magic).toBe('MThd');
    expect(trackMagic).toBe('MTrk');
    expect(bytes.length).toBeGreaterThan(40);
  });
});
