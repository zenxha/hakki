/**
 * Core data types for @hakki/harmony — zero-dependency music theory,
 * voice-leading, and reharmonization engine.
 */

/** Chromatic pitch class 0..11 (C=0, C#/Db=1, ..., B=11). */
export type PitchClass = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11;

/** Core 6 chord qualities shared with `projects/ear` chromagram detection. */
export type BasicChordQuality = 'maj' | 'min' | '7' | 'maj7' | 'min7' | 'dim';

/** Full chord quality vocabulary supported by the harmony engine. */
export type ChordQuality =
  | BasicChordQuality
  | 'dim7'
  | 'm7b5'
  | 'minMaj7'
  | 'aug'
  | 'aug7'
  | 'sus2'
  | 'sus4'
  | '7sus4'
  | '6'
  | 'min6';

/** Upper-structure tensions / alterations. */
export type Tension = 'b9' | '9' | '#9' | '11' | '#11' | 'b13' | '13';

/** Canonical symbolic chord representation. */
export interface ChordSpec {
  /** Root pitch class 0..11 */
  root: PitchClass;
  /** Core harmonic quality */
  quality: ChordQuality;
  /** Optional upper-structure color tensions */
  tensions?: Tension[];
  /** True when the chord is an altered dominant (7alt: b9, #9, #11, b13) */
  isAlt?: boolean;
  /** Optional slash bass pitch class (e.g. C/E -> bass: 4) */
  bass?: PitchClass;
  /** Duration in beats (defaults to 4 when omitted) */
  beats?: number;
  /** Original parsed token if created by the parser */
  raw?: string;
}

/** Tonal-center estimation result (unified major/minor gravity). */
export interface KeyEstimate {
  /** Tonal center pitch class 0..11 (C=0 .. B=11) */
  tonic: PitchClass;
  /** Tonal center label e.g. "C", "E♭", "A" */
  label: string;
  /** Fit confidence 0..1 */
  confidence: number;
  /** Top tonal-center candidates ordered by score descending */
  candidates: Array<{ tonic: PitchClass; label: string; score: number }>;
}

/** Result of parsing a chord progression string. */
export interface ParsedProgression {
  chords: ChordSpec[];
  tonic: PitchClass;
  key: KeyEstimate;
  inputMode: 'symbol' | 'roman' | 'nashville' | 'mixed';
  beatsPerBar: number;
  errors: string[];
}

/** Piano voicing texture / style. */
export type VoicingStyle = 'smooth' | 'drop2' | 'shell' | 'rootless';

/** Musical role of a voiced note for UI color-coding and inspection. */
export type NoteRole = 'bass' | 'core' | 'ext';

/** Individual pitched note within a voiced chord. */
export interface VoicedNote {
  /** MIDI pitch number (0..127) */
  midi: number;
  /** Musical role: bass anchor, core chord tone, or upper color extension */
  role: NoteRole;
  /** Degree label relative to chord root (e.g. 'R', '3', 'b3', '5', 'b7', '7', '9', '#11', '13') */
  degree: string;
  /** Spelled pitch name with octave (e.g. 'F#3', 'B♭4') */
  name: string;
}

/** Raw MIDI voicing structure separated into bass and upper hand. */
export interface Voicing {
  /** Bass MIDI note in [28, 55] (E1..G3) */
  bass: number;
  /** Sorted upper-structure MIDI notes in [52, 79] (E3..G5) */
  upper: number[];
  /** Sorted combined MIDI notes [bass, ...upper] */
  midi: number[];
  /** Style used to generate this voicing */
  style: VoicingStyle;
  /** Bill Evans rootless form when style === 'rootless' */
  rootlessType?: 'A' | 'B';
}

/** Configuration for the DP/Viterbi voice-leading optimizer. */
export interface VoiceLeadingOptions {
  style: VoicingStyle;
  /** Tonal center used for enharmonic note-name spelling */
  tonic: PitchClass;
  /** When true, closes the loop C_{N-1} -> C_0 with exact cyclic DP */
  loop: boolean;
  /** Upper-structure centroid target MIDI (default 64 = E4) */
  centerMidi: number;
  /** Bass centroid target MIDI (default 42 = F#2) */
  bassCenterMidi: number;
}

/** Complete voiced chord output for playback, keyboard display, and inspection. */
export interface VoicedChord {
  chord: ChordSpec;
  voicing: Voicing;
  notes: VoicedNote[];
  /** Voice-leading transition cost from the preceding chord */
  transitionDistance: number;
}

/** Global harmonic spice level: 0=Triads, 1=7ths, 2=Color, 3=Jazz Reharm. */
export type SpiceLevel = 0 | 1 | 2 | 3;

/** Contextual reharmonization rule identifier. */
export type ReharmRuleId =
  | 'dom-to-minor-alt'
  | 'dom-to-major-nat'
  | 'passing-dim'
  | 'tritone-sub'
  | 'backdoor-bVII'
  | 'lydian-sharp11'
  | 'minor-color-9-11'
  | 'minor-plagal'
  | 'sec-dom-upgrade';

/** A single contextual reharmonization suggestion for a chord slot. */
export interface ReharmSuggestion {
  id: string;
  rule: ReharmRuleId;
  /** Short UI label e.g. "Tritone Sub (D♭9#11)" */
  label: string;
  /** One-line musical rationale */
  rationale: string;
  /** Replacement chord(s): 1 chord for swap, 2 chords for split-bar passing/approach */
  replacement: ChordSpec[];
  /** Ranking priority (higher surfaces first) */
  priority: number;
}

/** Preset grouping category. */
export type PresetCategory = 'pop-neo-soul' | 'jazz-standards' | 'cycles-labs';

/** Curated transposable harmonic preset. */
export interface Preset {
  id: string;
  name: string;
  category: PresetCategory;
  description: string;
  defaultTonic: PitchClass;
  defaultTempo: number;
  defaultStyle: VoicingStyle;
  defaultSpice: SpiceLevel;
  beatsPerBar: number;
  /** Human-readable Roman numeral or symbol progression string */
  progression: string;
  /** Canonical ChordSpec list in `defaultTonic` */
  chords: ChordSpec[];
}
