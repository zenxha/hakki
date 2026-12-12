/**
 * Core data contracts for HAKKI audio-to-MIDI and tonic-relative harmony analysis.
 * Designed so DSP heuristics, WASM kernels, and custom-trained ONNX/WebGPU ML models
 * can all implement the exact same pluggable interfaces.
 */

export interface MonoAudio {
  samples: Float32Array;
  sampleRate: number;
}

export type AnalysisMode = 'piano' | 'chords';
export type ModeSelection = 'auto' | AnalysisMode;
export type KeyMode = 'major' | 'minor';

export interface Pitchgram {
  /** Time in seconds for each frame center */
  times: Float32Array;
  /** Frame-major magnitudes [frame * numPitches + pitchOffset] for MIDI 21..108 (88 keys) */
  magnitudes: Float32Array;
  /** Number of time frames */
  numFrames: number;
  /** Always 88 (MIDI 21 A0 .. MIDI 108 C8) */
  numPitches: number;
  /** Lowest MIDI note index (21) */
  minMidi: number;
  /** Hop duration in seconds */
  hopSec: number;
  /** Estimated tuning offset in cents relative to A4=440Hz */
  tuningCents: number;
}

export interface Chromagram {
  times: Float32Array;
  /** Frame-major 12-bin pitch-class energy [frame * 12 + pc], C=0 .. B=11 */
  chroma: Float32Array;
  numFrames: number;
  hopSec: number;
}

export interface ClassificationFeatures {
  /** Fraction of frames with crisp mallet-like spectral flux onsets */
  onsetSharpness: number;
  /** Mean exponential-decay consistency after onsets (piano decays; pads/mixes sustain) */
  decayRatio: number;
  /** Mean high-frequency spectral flatness (hi-hats/drums/broadband mix raise this) */
  highFreqFlatness: number;
  /** Harmonic-to-residual energy ratio (solo piano is cleanly harmonic) */
  harmonicity: number;
  /** Low-end bass-to-mid ratio (full-mix kick/sub-bass adds heavy <110Hz energy) */
  subBassRatio: number;
}

export interface ClassificationResult {
  mode: AnalysisMode;
  /** 0..1 confidence in the predicted mode */
  confidence: number;
  /** 0..1 raw piano likelihood score */
  pianoScore: number;
  reason: string;
  features: ClassificationFeatures;
}

export interface MidiNote {
  /** MIDI pitch number 21..108 */
  midi: number;
  /** Note name e.g. "C4", "F#5" */
  name: string;
  /** Start time in seconds */
  startSec: number;
  /** Duration in seconds */
  durationSec: number;
  /** Velocity 1..127 */
  velocity: number;
}

export type ChordQuality = 'maj' | 'min' | '7' | 'maj7' | 'min7' | 'dim';

export interface KeyEstimate {
  /** Pitch class 0..11 (C=0 .. B=11) */
  tonic: number;
  mode: KeyMode;
  /** e.g. "C major" or "A minor" */
  label: string;
  /** Correlation / fit confidence 0..1 */
  confidence: number;
  /** Runner-up relative/parallel key candidates */
  candidates: Array<{ tonic: number; mode: KeyMode; label: string; score: number }>;
}

export interface ChordSegment {
  /** Root pitch class 0..11 (C=0 .. B=11) */
  root: number;
  quality: ChordQuality;
  /** Absolute chord symbol e.g. "F", "G", "Em", "Am", "G7" */
  symbol: string;
  /** Roman numeral relative to tonic e.g. "IV", "V", "iii", "vi", "V7" */
  roman: string;
  /** Nashville number relative to tonic e.g. "4", "5", "3m", "6m" */
  nashville: string;
  startSec: number;
  endSec: number;
  confidence: number;
}

export interface HarmonyResult {
  key: KeyEstimate;
  chords: ChordSegment[];
  /** Compact Roman numeral progression string e.g. "IV → V → iii → vi" */
  progression: string;
}

export interface AnalysisResult {
  durationSec: number;
  sampleRate: number;
  classification: ClassificationResult;
  activeMode: AnalysisMode;
  pitchgram: Pitchgram;
  chromagram: Chromagram;
  notes: MidiNote[];
  harmony: HarmonyResult;
}
