/**
 * Core types for the zero-dependency Web Audio felt-piano library.
 */

export type CompingFeel = 'block' | 'jazz' | 'ballad';

export type SampleLoadState = 'idle' | 'loading' | 'ready' | 'fallback';

export type VoiceRole = 'bass' | 'inner' | 'top' | 'phrase';

export interface PianoNoteEvent {
  /** MIDI note number (21 = A0 .. 108 = C8). */
  midi: number;
  /** Start time in seconds relative to progression/batch origin. */
  startSec: number;
  /** Held duration in seconds before damper release begins. */
  durationSec: number;
  /** Normalized velocity in [0, 1]. */
  velocity: number;
  /** Optional index of the source chord in a progression. */
  chordIndex?: number;
  /** Optional musical role for felt voicing balance. */
  role?: VoiceRole;
}

export interface VoicingPhraseNote {
  /** MIDI pitch for an intermediate scale/approach phrasing note. */
  midi: number;
  /** Beat offset relative to the start of this chord. */
  beatOffset: number;
  /** Held duration in beats. */
  durationBeats: number;
  /** Velocity multiplier relative to base comping velocity. */
  velocityScale: number;
}

export interface VoicingEvent {
  /** MIDI note number for the bass voice. */
  bass: number;
  /** MIDI note numbers for the upper-structure voices. */
  upper: number[];
  /** Duration of this chord in beats. */
  beats: number;
  /** Optional intermediate phrasing notes connecting this chord into the next. */
  phraseNotes?: VoicingPhraseNote[];
}

export interface CompingOptions {
  /** Tempo in beats per minute. */
  bpm: number;
  /** Rhythmic accompaniment style. */
  feel: CompingFeel;
  /** Beats per measure for beat-tick reporting (default 4). */
  beatsPerBar?: number;
  /** Swing ratio for eighth notes in jazz feel (default 0.62). */
  swing?: number;
  /** Base velocity in [0, 1] (default 0.78). */
  velocity?: number;
  /** Enable deterministic subtle humanization (default true). */
  humanize?: boolean;
}

export interface ChordTiming {
  index: number;
  startSec: number;
  endSec: number;
  midis: number[];
}

export interface CompiledProgression {
  notes: PianoNoteEvent[];
  totalDurationSec: number;
  chordTimings: ChordTiming[];
}

export interface PlaybackState {
  isPlaying: boolean;
  playheadSec: number;
  totalDurationSec: number;
  activeChordIndex: number;
  activeMidis: number[];
  /** Currently sounding intermediate phrase MIDI pitches (subset of activeMidis). */
  activePhraseMidis: number[];
  /** Zero-based measure index at the playhead (-1 when stopped). */
  activeMeasureIndex: number;
  /** Zero-based beat index within the active measure (-1 when stopped). */
  activeBeatInBar: number;
}

export interface PianoOptions {
  /** Base URL for Salamander Grand Piano MP3 anchors. */
  sampleBaseUrl?: string;
  /** Master output gain in [0, 1.5] (default 0.85). */
  masterGain?: number;
  /** Wet reverb send level in [0, 1] (default 0.26). */
  reverbWet?: number;
  /** Felt damper warmth in [0, 1]; higher = darker/softer felt (default 0.72). */
  feltWarmth?: number;
  /** Optional externally owned AudioContext. */
  audioContext?: AudioContext;
}

export interface PlayChordOptions {
  /** Held duration in seconds (default 1.8). */
  durationSec?: number;
  /** Base velocity in [0, 1] (default 0.78). */
  velocity?: number;
  /** Bottom-up arpeggio roll step in milliseconds (default 14). */
  rollMs?: number;
  /** Explicit bass MIDI note; defaults to lowest note in chord. */
  bassMidi?: number;
  /** Start offset in seconds from now (default 0.015). */
  startOffsetSec?: number;
}

export interface PlayNotesOptions {
  /** Start offset in seconds from now (default 0.03). */
  startOffsetSec?: number;
  /** Stop currently sounding voices before scheduling (default true). */
  stopPrevious?: boolean;
}

export interface AnchorMatch {
  anchorMidi: number;
  semitoneOffset: number;
}

export interface ActiveVoice {
  /** Smoothly damp and stop this voice at the given AudioContext time. */
  stop(atTime?: number): void;
  /** AudioContext time when this voice finishes decaying and disconnects. */
  readonly endTime: number;
}

export interface ProgressionPlayerOptions {
  engine?: import('./engine').FeltPianoEngine;
  pianoOptions?: PianoOptions;
  bpm?: number;
  feel?: CompingFeel;
  beatsPerBar?: number;
  loop?: boolean;
  swing?: number;
  velocity?: number;
}
