import { describe, expect, it } from 'vitest';
import { fftInPlace } from '../src/dsp/fft';
import { computePitchgram, midiToFreq, MIN_MIDI } from '../src/dsp/pitchgram';
import { computeChromagram } from '../src/dsp/chromagram';
import { synthPianoTrack, synthSine } from '../src/audio/synth';

function naiveDft(input: Float32Array): { re: Float32Array; im: Float32Array } {
  const n = input.length;
  const re = new Float32Array(n);
  const im = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    let sumRe = 0;
    let sumIm = 0;
    for (let t = 0; t < n; t++) {
      const angle = (-2 * Math.PI * k * t) / n;
      sumRe += input[t] * Math.cos(angle);
      sumIm += input[t] * Math.sin(angle);
    }
    re[k] = sumRe;
    im[k] = sumIm;
  }
  return { re, im };
}

describe('Step 2 Proof — Core DSP Engine', () => {
  it('Radix-2 FFT matches exact DFT to < 1e-4 and satisfies Parseval theorem', () => {
    const n = 256;
    const signal = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      signal[i] =
        Math.sin((2 * Math.PI * 5 * i) / n) +
        0.5 * Math.cos((2 * Math.PI * 19 * i) / n) -
        0.25 * Math.sin((2 * Math.PI * 63 * i) / n);
    }

    const expected = naiveDft(signal);
    const re = new Float32Array(signal);
    const im = new Float32Array(n);
    fftInPlace(re, im);

    let maxErr = 0;
    let timeEnergy = 0;
    let freqEnergy = 0;
    for (let i = 0; i < n; i++) {
      maxErr = Math.max(maxErr, Math.abs(re[i] - expected.re[i]), Math.abs(im[i] - expected.im[i]));
      timeEnergy += signal[i] * signal[i];
      freqEnergy += (re[i] * re[i] + im[i] * im[i]) / n;
    }

    expect(maxErr).toBeLessThan(1e-4);
    expect(Math.abs(timeEnergy - freqEnergy)).toBeLessThan(1e-4);
  });

  it('Multi-resolution Pitchgram locks onto exact MIDI semitone across 6 octaves (A1 .. C7)', () => {
    const testMidis = [33, 40, 48, 60, 69, 78, 84, 96]; // A1, E2, C3, C4, A4, F#5, C6, C7
    for (const targetMidi of testMidis) {
      const audio = synthSine(midiToFreq(targetMidi), 0.7, 22050, 0.8);
      const pg = computePitchgram(audio);
      const midFrame = Math.floor(pg.numFrames / 2);

      let peakP = 0;
      let peakVal = -1;
      for (let p = 0; p < pg.numPitches; p++) {
        const val = pg.magnitudes[midFrame * pg.numPitches + p];
        if (val > peakVal) {
          peakVal = val;
          peakP = p;
        }
      }

      const detectedMidi = MIN_MIDI + peakP;
      expect(detectedMidi).toBe(targetMidi);
      expect(peakVal).toBeGreaterThan(0.5);
    }
  });

  it('Tuning estimator compensates for a +25 cents sharp recording and still locks exact MIDI pitch', () => {
    const audio = synthPianoTrack([{ midi: 69, startSec: 0.05, durationSec: 0.9 }], 1.1, 22050, 25);
    const pg = computePitchgram(audio);
    expect(pg.tuningCents).toBeGreaterThan(15);
    expect(pg.tuningCents).toBeLessThan(35);

    const frame = Math.floor(pg.numFrames * 0.35);
    const a4Energy = pg.magnitudes[frame * pg.numPitches + (69 - MIN_MIDI)];
    const gSharpEnergy = pg.magnitudes[frame * pg.numPitches + (68 - MIN_MIDI)];
    const aSharpEnergy = pg.magnitudes[frame * pg.numPitches + (70 - MIN_MIDI)];
    expect(a4Energy).toBeGreaterThan(gSharpEnergy * 2);
    expect(a4Energy).toBeGreaterThan(aSharpEnergy * 2);
  });

  it('Chromagram isolates exact pitch class on rich multi-harmonic piano tone (no false 5th overtone takeover)', () => {
    // Play C3 (MIDI 48) with 6 harmonics — 3rd harmonic is G4, must NOT overpower C!
    const audio = synthPianoTrack([{ midi: 48, startSec: 0.05, durationSec: 0.8 }], 1.0, 22050);
    const pg = computePitchgram(audio);
    const cg = computeChromagram(pg);

    const midFrame = Math.floor(cg.numFrames * 0.35);
    let bestPc = 0;
    let bestVal = -1;
    for (let pc = 0; pc < 12; pc++) {
      const v = cg.chroma[midFrame * 12 + pc];
      if (v > bestVal) {
        bestVal = v;
        bestPc = pc;
      }
    }
    expect(bestPc).toBe(0); // C
    expect(cg.chroma[midFrame * 12 + 0]).toBeGreaterThan(cg.chroma[midFrame * 12 + 7] * 1.4);
  });
});
