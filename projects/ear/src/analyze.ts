/**
 * Unified HAKKI Analysis Pipeline + Built-in Demo Generators.
 */

import type { AnalysisResult, ModeSelection, MonoAudio } from './types';
import { computePitchgram } from './dsp/pitchgram';
import { computeChromagram } from './dsp/chromagram';
import { classifyAudio } from './classifier/detect';
import { transcribePiano } from './piano/transcribe';
import { extractHarmony } from './harmony/chords';
import { synthFullMix, synthPianoTrack } from './audio/synth';

export function analyzeAudio(
  audio: MonoAudio,
  selection: ModeSelection = 'auto'
): AnalysisResult {
  const durationSec = audio.samples.length / Math.max(1, audio.sampleRate);
  const pitchgram = computePitchgram(audio);
  const chromagram = computeChromagram(pitchgram);
  const classification = classifyAudio(audio, pitchgram);
  const activeMode = selection === 'auto' ? classification.mode : selection;

  // Compute both outputs cleanly (~120ms total) so toggling modes in the UI is instant
  const notes = transcribePiano(pitchgram);
  const harmony = extractHarmony(pitchgram, chromagram);

  return {
    durationSec,
    sampleRate: audio.sampleRate,
    classification,
    activeMode,
    pitchgram,
    chromagram,
    notes,
    harmony,
  };
}

export interface DemoTrack {
  id: 'piano-etude' | 'royal-road' | 'jazz-eb';
  title: string;
  subtitle: string;
  generate: () => MonoAudio;
}

export const DEMO_TRACKS: DemoTrack[] = [
  {
    id: 'piano-etude',
    title: 'Solo Piano Etude',
    subtitle: '2-hand polyphonic piano → auto MIDI',
    generate: () =>
      synthPianoTrack(
        [
          // Bar 1 (F): bass + broken arpeggio melody
          { midi: 41, startSec: 0.15, durationSec: 1.05, velocity: 0.85 },
          { midi: 60, startSec: 0.15, durationSec: 0.42, velocity: 0.8 },
          { midi: 65, startSec: 0.48, durationSec: 0.42, velocity: 0.85 },
          { midi: 69, startSec: 0.82, durationSec: 0.45, velocity: 0.9 },
          // Bar 2 (G)
          { midi: 43, startSec: 1.35, durationSec: 1.05, velocity: 0.85 },
          { midi: 62, startSec: 1.35, durationSec: 0.42, velocity: 0.8 },
          { midi: 67, startSec: 1.68, durationSec: 0.42, velocity: 0.85 },
          { midi: 71, startSec: 2.02, durationSec: 0.45, velocity: 0.9 },
          // Bar 3 (Em)
          { midi: 40, startSec: 2.55, durationSec: 1.05, velocity: 0.85 },
          { midi: 64, startSec: 2.55, durationSec: 0.42, velocity: 0.82 },
          { midi: 67, startSec: 2.88, durationSec: 0.42, velocity: 0.85 },
          { midi: 71, startSec: 3.22, durationSec: 0.45, velocity: 0.88 },
          // Bar 4 (Am -> C resolution chord)
          { midi: 45, startSec: 3.75, durationSec: 1.15, velocity: 0.88 },
          { midi: 60, startSec: 3.75, durationSec: 1.05, velocity: 0.82 },
          { midi: 64, startSec: 3.75, durationSec: 1.05, velocity: 0.84 },
          { midi: 69, startSec: 3.75, durationSec: 1.05, velocity: 0.92 },
        ],
        5.2,
        22050
      ),
  },
  {
    id: 'royal-road',
    title: 'Royal Road Mix (IV V iii vi)',
    subtitle: 'Full band in C major → Roman numerals',
    generate: () =>
      synthFullMix(
        [
          { notes: [53, 57, 60, 65], bassMidi: 41, startSec: 0.0, durationSec: 1.25 },
          { notes: [55, 59, 62, 67], bassMidi: 43, startSec: 1.25, durationSec: 1.25 },
          { notes: [52, 55, 59, 64], bassMidi: 40, startSec: 2.5, durationSec: 1.25 },
          { notes: [57, 60, 64, 69], bassMidi: 45, startSec: 3.75, durationSec: 1.35 },
        ],
        5.2,
        22050,
        100
      ),
  },
  {
    id: 'jazz-eb',
    title: 'Velvet ii–V–I in E♭',
    subtitle: 'Full band 7th chords → ii7 V7 Imaj7',
    generate: () =>
      synthFullMix(
        [
          { notes: [53, 56, 60, 63], bassMidi: 41, startSec: 0.0, durationSec: 1.5 },
          { notes: [58, 62, 65, 68], bassMidi: 46, startSec: 1.5, durationSec: 1.5 },
          { notes: [51, 55, 58, 62], bassMidi: 39, startSec: 3.0, durationSec: 1.8 },
        ],
        4.9,
        22050,
        92
      ),
  },
];
