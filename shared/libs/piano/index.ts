/**
 * @hakki/piano — Zero-dependency Web Audio felt-piano library.
 */

export { FeltPianoEngine } from './src/engine';
export { ProgressionPlayer, compileProgression } from './src/comping';
export {
  PIANO_ATTRIBUTION,
  DEFAULT_SAMPLE_BASE_URL,
  SALAMANDER_ANCHORS,
  SampleBank,
  midiToFreq,
  pickAnchor,
  triggerFeltNote,
} from './src/voice';
export type { SalamanderAnchor, TriggerFeltNoteParams } from './src/voice';
export { FeltMasterChain, generateWarmRoomIR } from './src/master';
export type { FeltMasterOptions } from './src/master';
export type {
  ActiveVoice,
  AnchorMatch,
  ChordTiming,
  CompiledProgression,
  CompingFeel,
  CompingOptions,
  PianoNoteEvent,
  PianoOptions,
  PlayChordOptions,
  PlayNotesOptions,
  PlaybackState,
  ProgressionPlayerOptions,
  SampleLoadState,
  VoiceRole,
  VoicingEvent,
} from './src/types';
