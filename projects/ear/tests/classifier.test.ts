import { describe, expect, it } from 'vitest';
import { computePitchgram } from '../src/dsp/pitchgram';
import { classifyAudio } from '../src/classifier/detect';
import { synthFullMix, synthPianoTrack } from '../src/audio/synth';

describe('Step 3 Proof — Solo Piano vs Full-Mix Classifier', () => {
  it('classifies solo piano melody as piano', () => {
    const notes = [60, 62, 64, 65, 67, 69, 71, 72].map((midi, idx) => ({
      midi,
      startSec: 0.1 + idx * 0.4,
      durationSec: 0.35,
    }));
    const audio = synthPianoTrack(notes, 3.8);
    const pg = computePitchgram(audio);
    const res = classifyAudio(audio, pg);

    expect(res.mode).toBe('piano');
    expect(res.pianoScore).toBeGreaterThan(0.6);
  });

  it('classifies polyphonic solo piano chord progression as piano', () => {
    const chords = [
      [53, 57, 60, 65], // F
      [55, 59, 62, 67], // G
      [52, 55, 59, 64], // Em
      [57, 60, 64, 69], // Am
    ];
    const events = chords.flatMap((chord, idx) =>
      chord.map((midi) => ({
        midi,
        startSec: 0.1 + idx * 0.85,
        durationSec: 0.78,
      }))
    );
    const audio = synthPianoTrack(events, 3.8);
    const pg = computePitchgram(audio);
    const res = classifyAudio(audio, pg);

    expect(res.mode).toBe('piano');
    expect(res.pianoScore).toBeGreaterThan(0.55);
  });

  it('classifies full-band mix (pad + bass + kick/snare/hi-hat) as chords', () => {
    const audio = synthFullMix(
      [
        { notes: [53, 57, 60], bassMidi: 41, startSec: 0.0, durationSec: 1.1 },
        { notes: [55, 59, 62], bassMidi: 43, startSec: 1.1, durationSec: 1.1 },
        { notes: [52, 55, 59], bassMidi: 40, startSec: 2.2, durationSec: 1.1 },
        { notes: [57, 60, 64], bassMidi: 45, startSec: 3.3, durationSec: 1.1 },
      ],
      4.5,
      22050,
      110
    );
    const pg = computePitchgram(audio);
    const res = classifyAudio(audio, pg);

    expect(res.mode).toBe('chords');
    expect(res.pianoScore).toBeLessThan(0.45);
  });

  it('classifies sustained drumless synth pad + bass as chords (non-piano)', () => {
    // Pure sustained harmonic chords without percussive mallet decay
    const sampleRate = 22050;
    const durationSec = 4.0;
    const samples = new Float32Array(Math.floor(sampleRate * durationSec));
    const chordSeq = [
      [48, 55, 60, 64, 67], // C
      [43, 50, 55, 59, 62], // G
      [45, 52, 57, 60, 64], // Am
      [41, 48, 53, 57, 60], // F
    ];
    for (let c = 0; c < chordSeq.length; c++) {
      const start = Math.floor(c * 1.0 * sampleRate);
      const end = Math.floor((c + 1.0) * sampleRate);
      for (let i = start; i < end; i++) {
        const t = i / sampleRate;
        const localT = (i - start) / sampleRate;
        const fade = Math.min(1, localT / 0.12) * Math.min(1, (1.0 - localT) / 0.08);
        let sum = 0;
        for (const m of chordSeq[c]) {
          const f = 440 * Math.pow(2, (m - 69) / 12);
          sum += Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t);
        }
        samples[i] = (sum / chordSeq[c].length) * 0.7 * fade;
      }
    }

    const audio = { samples, sampleRate };
    const pg = computePitchgram(audio);
    const res = classifyAudio(audio, pg);

    expect(res.mode).toBe('chords');
    expect(res.pianoScore).toBeLessThan(0.5);
  });
});
