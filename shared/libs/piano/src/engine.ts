/**
 * FeltPianoEngine — manages AudioContext lifecycle, FeltMasterChain,
 * lazy Salamander SampleBank, voice polyphony, and felt-piano articulation.
 */

import { FeltMasterChain } from './master';
import { DEFAULT_SAMPLE_BASE_URL, SampleBank, triggerFeltNote } from './voice';
import type {
  ActiveVoice,
  PianoNoteEvent,
  PianoOptions,
  PlayChordOptions,
  PlayNotesOptions,
  SampleLoadState,
} from './types';

function createBrowserAudioContext(): AudioContext {
  const g = globalThis as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  if (!Ctor) {
    throw new Error('Web Audio API is unavailable in this environment.');
  }
  return new Ctor();
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class FeltPianoEngine {
  private ctx: AudioContext | null;
  private readonly ownsContext: boolean;
  private master: FeltMasterChain | null = null;
  private readonly sampleBank: SampleBank;
  private readonly activeVoices = new Set<ActiveVoice>();
  private readonly masterGainLevel: number;
  private readonly reverbWetLevel: number;
  private readonly feltWarmth: number;
  private disposed = false;

  constructor(options: PianoOptions = {}) {
    this.ctx = options.audioContext ?? null;
    this.ownsContext = !options.audioContext;
    this.masterGainLevel = options.masterGain ?? 0.85;
    this.reverbWetLevel = options.reverbWet ?? 0.26;
    this.feltWarmth = options.feltWarmth ?? 0.72;
    this.sampleBank = new SampleBank(options.sampleBaseUrl ?? DEFAULT_SAMPLE_BASE_URL);
  }

  get sampleState(): SampleLoadState {
    return this.sampleBank.state;
  }

  get audioContext(): AudioContext | null {
    return this.ctx;
  }

  onSampleStateChange(listener: (state: SampleLoadState) => void): () => void {
    return this.sampleBank.onStateChange(listener);
  }

  /**
   * Ensures an active AudioContext and master bus exist, resuming if suspended.
   */
  ensureContext(): AudioContext {
    if (this.disposed) {
      throw new Error('FeltPianoEngine has been disposed.');
    }
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = createBrowserAudioContext();
      this.master = null;
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.master) {
      this.master = new FeltMasterChain(this.ctx, {
        masterGain: this.masterGainLevel,
        reverbWet: this.reverbWetLevel,
      });
    }
    return this.ctx;
  }

  /**
   * Triggers background fetching of Salamander Grand Piano anchors.
   * Safe to call multiple times; never throws even when offline.
   */
  preloadSamples(): Promise<SampleLoadState> {
    if (this.disposed) return Promise.resolve('fallback');
    let ctx: AudioContext;
    try {
      ctx = this.ensureContext();
    } catch {
      return Promise.resolve('fallback');
    }
    return this.sampleBank.preload(ctx);
  }

  /**
   * Plays a single felt-piano note immediately (e.g., keyboard audition).
   */
  auditionNote(midi: number, velocity = 0.8, durationSec = 0.9): void {
    if (this.disposed) return;
    const ctx = this.ensureContext();
    this.kickLazyPreload(ctx);
    this.scheduleNoteAt(
      {
        midi,
        startSec: 0,
        durationSec,
        velocity,
      },
      ctx.currentTime + 0.01
    );
  }

  /**
   * Plays a chord with bottom-up micro-roll humanization and voice-role velocity balance:
   * - Bass note lands slightly ahead with warm fullness
   * - Inner voices are softly tucked
   * - Top voice is gently lifted for melodic clarity
   */
  playChord(midis: number[], options: PlayChordOptions = {}): void {
    if (this.disposed || midis.length === 0) return;
    const ctx = this.ensureContext();
    this.kickLazyPreload(ctx);

    const uniqueSorted = Array.from(new Set(midis)).sort((a, b) => a - b);
    const baseVel = clamp(options.velocity ?? 0.78, 0.08, 1.0);
    const durationSec = Math.max(0.1, options.durationSec ?? 1.8);
    const rollSec = Math.max(0, (options.rollMs ?? 14) / 1000);
    const baseStart = ctx.currentTime + Math.max(0.01, options.startOffsetSec ?? 0.015);

    const bassMidi = options.bassMidi ?? uniqueSorted[0];
    const upperNotes = uniqueSorted.filter((m) => m !== bassMidi);

    // Bass lands slightly ahead (6ms) of the upper-hand roll for grounded piano feel.
    const bassLeadSec = upperNotes.length > 0 ? 0.006 : 0;
    const upperStart = baseStart + bassLeadSec;

    this.scheduleNoteAt(
      {
        midi: bassMidi,
        startSec: 0,
        durationSec: durationSec + bassLeadSec,
        velocity: clamp(baseVel * 0.96, 0.08, 1.0),
        role: 'bass',
      },
      baseStart
    );

    const upperCount = upperNotes.length;
    for (let i = 0; i < upperCount; i++) {
      const midi = upperNotes[i];
      const isTop = i === upperCount - 1;
      const role = isTop ? 'top' : 'inner';
      const velScale = isTop ? 1.05 : 0.76;
      const offset = i * rollSec;

      this.scheduleNoteAt(
        {
          midi,
          startSec: offset,
          durationSec: Math.max(0.08, durationSec - offset),
          velocity: clamp(baseVel * velScale, 0.08, 1.0),
          role,
        },
        upperStart + offset
      );
    }
  }

  /**
   * Schedules an array of PianoNoteEvents relative to now + startOffsetSec.
   */
  playNotes(notes: PianoNoteEvent[], options: PlayNotesOptions = {}): void {
    if (this.disposed) return;
    if (options.stopPrevious !== false) {
      this.stop();
    }
    if (notes.length === 0) return;

    const ctx = this.ensureContext();
    this.kickLazyPreload(ctx);
    const origin = ctx.currentTime + Math.max(0.01, options.startOffsetSec ?? 0.03);

    for (const note of notes) {
      this.scheduleNoteAt(note, origin + Math.max(0, note.startSec));
    }
  }

  /**
   * Low-level sample-accurate note trigger used by both playNotes and ProgressionPlayer.
   */
  scheduleNoteAt(note: PianoNoteEvent, absoluteAudioTime: number): ActiveVoice {
    const ctx = this.ensureContext();
    const master = this.master!;
    this.pruneFinishedVoices(ctx.currentTime);

    const voice = triggerFeltNote({
      ctx,
      destination: master.input,
      midi: note.midi,
      startTime: absoluteAudioTime,
      durationSec: note.durationSec,
      velocity: note.velocity,
      sampleBank: this.sampleBank,
      feltWarmth: this.feltWarmth,
    });

    this.activeVoices.add(voice);
    return voice;
  }

  setMasterGain(value: number): void {
    this.master?.setMasterGain(value);
  }

  setReverbWet(value: number): void {
    this.master?.setReverbWet(value);
  }

  /**
   * Smoothly damps and stops all active voices with click-free release.
   */
  stop(): void {
    const now = this.ctx?.currentTime;
    for (const voice of this.activeVoices) {
      voice.stop(now);
    }
    this.activeVoices.clear();
  }

  /**
   * Releases all audio resources, cancels sample fetches, and closes owned AudioContext.
   */
  dispose(): void {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
    this.sampleBank.dispose();
    if (this.master) {
      this.master.dispose();
      this.master = null;
    }
    if (this.ownsContext && this.ctx && this.ctx.state !== 'closed') {
      this.ctx.close().catch(() => {});
    }
    this.ctx = null;
  }

  private kickLazyPreload(ctx: AudioContext): void {
    if (this.sampleBank.state === 'idle') {
      void this.sampleBank.preload(ctx);
    }
  }

  private pruneFinishedVoices(now: number): void {
    for (const voice of this.activeVoices) {
      if (voice.endTime <= now) {
        this.activeVoices.delete(voice);
      }
    }
  }
}
