/**
 * Pure-TS comping progression compiler & Web Audio lookahead ProgressionPlayer.
 *
 * `compileProgression` has zero Web Audio dependencies and is 100% deterministic
 * so it can be unit-tested directly in Node / Vitest.
 */

import { FeltPianoEngine } from './engine';
import type {
  ChordTiming,
  CompiledProgression,
  CompingFeel,
  CompingOptions,
  PianoNoteEvent,
  PlaybackState,
  ProgressionPlayerOptions,
  VoicingEvent,
} from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** Deterministic tiny humanization jitter in [-1, 1] from integer coordinates. */
function detJitter(chordIdx: number, stepIdx: number, voiceIdx: number): number {
  let h = (chordIdx * 374761393 + stepIdx * 668265263 + voiceIdx * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

function pushRolledUpper(
  out: PianoNoteEvent[],
  upperSorted: number[],
  startSec: number,
  durationSec: number,
  baseVel: number,
  rollSec: number,
  chordIndex: number,
  stepIdx: number,
  humanize: boolean
): void {
  const count = upperSorted.length;
  for (let i = 0; i < count; i++) {
    const midi = upperSorted[i];
    const isTop = i === count - 1;
    const role = isTop ? 'top' : 'inner';
    const roleGain = isTop ? 1.04 : 0.76;
    const microTime = humanize ? detJitter(chordIndex, stepIdx, i) * 0.0025 : 0;
    const microVel = humanize ? detJitter(chordIndex, stepIdx + 7, i) * 0.025 : 0;
    const noteStart = Math.max(0, startSec + i * rollSec + microTime);
    const noteDur = Math.max(0.06, durationSec - i * rollSec);

    out.push({
      midi,
      startSec: noteStart,
      durationSec: noteDur,
      velocity: clamp(baseVel * roleGain + microVel, 0.08, 1.0),
      chordIndex,
      role,
    });
  }
}

/**
 * Pure TypeScript progression compiler (zero Web Audio calls, 100% deterministic).
 * Converts a sequence of `VoicingEvent`s into timed `PianoNoteEvent`s + chord timings.
 */
export function compileProgression(
  events: readonly VoicingEvent[],
  options: CompingOptions
): CompiledProgression {
  const bpm = clamp(options.bpm || 96, 20, 300);
  const secPerBeat = 60 / bpm;
  const feel = options.feel;
  const swing = clamp(options.swing ?? 0.62, 0.5, 0.75);
  const baseVel = clamp(options.velocity ?? 0.78, 0.1, 1.0);
  const humanize = options.humanize !== false;

  const notes: PianoNoteEvent[] = [];
  const chordTimings: ChordTiming[] = [];

  let cursorSec = 0;

  for (let idx = 0; idx < events.length; idx++) {
    const ev = events[idx];
    const beats = Math.max(0.25, ev.beats);
    const chordDurSec = beats * secPerBeat;
    const startSec = cursorSec;
    const endSec = startSec + chordDurSec;

    const upperSorted = Array.from(new Set(ev.upper)).sort((a, b) => a - b);
    const allMidis = Array.from(new Set([ev.bass, ...upperSorted])).sort((a, b) => a - b);

    chordTimings.push({
      index: idx,
      startSec,
      endSec,
      midis: allMidis,
    });

    if (feel === 'block') {
      // Warm rolled voicing on beat 1 (14 ms bottom-up roll)
      const rollSec = 0.014;
      const hasRetouch = beats >= 4;
      const firstHold = hasRetouch ? 2 * secPerBeat - 0.02 : chordDurSec - 0.02;

      // Bass slightly grounded on beat 1, rings full chord duration
      notes.push({
        midi: ev.bass,
        startSec,
        durationSec: Math.max(0.12, chordDurSec - 0.02),
        velocity: clamp(baseVel * 0.95, 0.08, 1.0),
        chordIndex: idx,
        role: 'bass',
      });

      // Upper voices rolled bottom-up starting 6ms after bass
      pushRolledUpper(
        notes,
        upperSorted,
        startSec + 0.006,
        Math.max(0.12, firstHold),
        baseVel,
        rollSec,
        idx,
        0,
        humanize
      );

      // Subtle low-velocity re-touch on beat 3 for >= 4-beat chords
      if (hasRetouch && upperSorted.length > 0) {
        const beat3 = startSec + 2 * secPerBeat;
        const remainSec = Math.max(0.12, endSec - beat3 - 0.02);
        pushRolledUpper(
          notes,
          upperSorted,
          beat3,
          remainSec,
          baseVel * 0.56,
          0.011,
          idx,
          1,
          humanize
        );
      }
    } else if (feel === 'jazz') {
      // Grounded bass on beat 1, and beat 3 for >= 4-beat chords
      const hasBeat3Bass = beats >= 4;
      const bass1Dur = hasBeat3Bass ? 1.92 * secPerBeat : Math.max(0.15, chordDurSec - 0.03);
      notes.push({
        midi: ev.bass,
        startSec,
        durationSec: bass1Dur,
        velocity: clamp(baseVel * 0.94, 0.08, 1.0),
        chordIndex: idx,
        role: 'bass',
      });

      if (hasBeat3Bass) {
        const beat3 = startSec + 2 * secPerBeat;
        notes.push({
          midi: ev.bass,
          startSec: beat3,
          durationSec: Math.max(0.15, endSec - beat3 - 0.03),
          velocity: clamp(baseVel * 0.82, 0.08, 1.0),
          chordIndex: idx,
          role: 'bass',
        });
      }

      // Syncopated right-hand Charleston / alternating bar comping
      if (upperSorted.length > 0) {
        if (beats < 2) {
          // Short chord: crisp beat-1 comp hit
          pushRolledUpper(
            notes,
            upperSorted,
            startSec + 0.005,
            Math.max(0.12, chordDurSec * 0.82),
            baseVel * 0.88,
            0.01,
            idx,
            0,
            humanize
          );
        } else if (idx % 2 === 0) {
          // Even bar: classic Charleston — beat 1 + swung "and" of beat 2
          pushRolledUpper(
            notes,
            upperSorted,
            startSec + 0.005,
            Math.max(0.14, secPerBeat * 0.92),
            baseVel * 0.88,
            0.01,
            idx,
            0,
            humanize
          );

          const andOf2 = startSec + (1 + swing) * secPerBeat;
          if (andOf2 < endSec - 0.08) {
            const syncDur = Math.max(0.14, Math.min(endSec - andOf2 - 0.03, secPerBeat * 1.65));
            pushRolledUpper(
              notes,
              upperSorted,
              andOf2,
              syncDur,
              baseVel * 0.78,
              0.009,
              idx,
              1,
              humanize
            );
          }
        } else {
          // Odd bar: syncopated answer — swung "and" of beat 1 + warm beat 3 (if >= 3 beats)
          const andOf1 = startSec + swing * secPerBeat;
          if (andOf1 < endSec - 0.08) {
            pushRolledUpper(
              notes,
              upperSorted,
              andOf1,
              Math.max(0.12, secPerBeat * 0.62),
              baseVel * 0.74,
              0.009,
              idx,
              0,
              humanize
            );
          }

          if (beats >= 3) {
            const beat3 = startSec + 2 * secPerBeat;
            const holdDur = Math.max(0.14, endSec - beat3 - 0.03);
            pushRolledUpper(
              notes,
              upperSorted,
              beat3,
              holdDur,
              baseVel * 0.84,
              0.011,
              idx,
              1,
              humanize
            );
          }
        }
      }
    } else {
      // 'ballad': expressive 38 ms bottom-up arpeggiated roll + gentle upper shimmer on beat 3
      const rollSec = 0.038;
      const orderedVoicing = [ev.bass, ...upperSorted.filter((m) => m !== ev.bass)];
      const count = orderedVoicing.length;

      for (let i = 0; i < count; i++) {
        const midi = orderedVoicing[i];
        const isBass = i === 0;
        const isTop = i === count - 1 && !isBass;
        const role = isBass ? 'bass' : isTop ? 'top' : 'inner';
        const roleGain = isBass ? 0.94 : isTop ? 1.02 : 0.74;
        const microTime = humanize ? detJitter(idx, 0, i) * 0.003 : 0;
        const noteStart = Math.max(0, startSec + i * rollSec + microTime);
        const noteDur = Math.max(0.18, endSec - noteStart - 0.015);

        notes.push({
          midi,
          startSec: noteStart,
          durationSec: noteDur,
          velocity: clamp(baseVel * roleGain, 0.08, 1.0),
          chordIndex: idx,
          role,
        });
      }

      // Gentle upper-voice shimmer on beat 3 for >= 3-beat chords
      if (beats >= 3 && upperSorted.length > 0) {
        const beat3 = startSec + 2 * secPerBeat;
        const shimmerNotes = upperSorted.slice(-Math.min(2, upperSorted.length));
        const remainSec = Math.max(0.16, endSec - beat3 - 0.02);
        pushRolledUpper(
          notes,
          shimmerNotes,
          beat3,
          remainSec,
          baseVel * 0.52,
          0.032,
          idx,
          1,
          humanize
        );
      }
    }

    // Schedule intermediate scalewise/approach phrasing notes connecting into the next chord
    if (ev.phraseNotes && ev.phraseNotes.length > 0) {
      for (let p = 0; p < ev.phraseNotes.length; p++) {
        const pn = ev.phraseNotes[p];
        if (pn.beatOffset <= 0 || pn.beatOffset >= beats) continue;

        // Apply swing to off-beat eighth subdivisions in jazz feel
        let mappedBeat = pn.beatOffset;
        if (feel === 'jazz') {
          const wholeBeat = Math.floor(pn.beatOffset);
          const frac = pn.beatOffset - wholeBeat;
          if (Math.abs(frac - 0.5) < 0.05) {
            mappedBeat = wholeBeat + swing;
          }
        }

        const microTime = humanize ? detJitter(idx, 19 + p, p) * 0.004 : 0;
        const microVel = humanize ? detJitter(idx, 31 + p, p) * 0.025 : 0;
        const noteStart = Math.max(startSec + 0.02, startSec + mappedBeat * secPerBeat + microTime);
        const maxRemain = Math.max(0.08, endSec - noteStart - 0.01);
        const noteDur = Math.max(0.08, Math.min(maxRemain, pn.durationBeats * secPerBeat));

        notes.push({
          midi: pn.midi,
          startSec: noteStart,
          durationSec: noteDur,
          velocity: clamp(baseVel * pn.velocityScale + microVel, 0.08, 0.92),
          chordIndex: idx,
          role: 'phrase',
        });
      }
    }

    cursorSec = endSec;
  }

  notes.sort((a, b) => a.startSec - b.startSec || a.midi - b.midi);

  return {
    notes,
    totalDurationSec: cursorSec,
    chordTimings,
  };
}

const LOOKAHEAD_INTERVAL_MS = 25;
const SCHEDULE_WINDOW_SEC = 0.12;

/**
 * Web Audio lookahead transport player for compiled chord progressions.
 * Supports live bpm/feel/loop/event updates and 60fps UI state queries via `getPlaybackState()`.
 */
export class ProgressionPlayer {
  private readonly engine: FeltPianoEngine;
  private readonly ownsEngine: boolean;

  private events: VoicingEvent[] = [];
  private _bpm: number;
  private _feel: CompingFeel;
  private _beatsPerBar: number;
  private _loop: boolean;
  private _swing: number;
  private _velocity: number;

  private compiled: CompiledProgression = {
    notes: [],
    totalDurationSec: 0,
    chordTimings: [],
  };

  private _isPlaying = false;
  private timerId: ReturnType<typeof setInterval> | null = null;
  private cycleStartAudioTime = 0;
  private nextNoteIndex = 0;

  constructor(options: ProgressionPlayerOptions = {}) {
    if (options.engine) {
      this.engine = options.engine;
      this.ownsEngine = false;
    } else {
      this.engine = new FeltPianoEngine(options.pianoOptions);
      this.ownsEngine = true;
    }

    this._bpm = clamp(options.bpm ?? 96, 20, 300);
    this._feel = options.feel ?? 'block';
    this._beatsPerBar = Math.max(2, Math.round(options.beatsPerBar ?? 4));
    this._loop = options.loop ?? true;
    this._swing = clamp(options.swing ?? 0.62, 0.5, 0.75);
    this._velocity = clamp(options.velocity ?? 0.78, 0.1, 1.0);
  }

  get piano(): FeltPianoEngine {
    return this.engine;
  }

  get isPlaying(): boolean {
    return this._isPlaying;
  }

  get bpm(): number {
    return this._bpm;
  }

  set bpm(value: number) {
    const next = clamp(value, 20, 300);
    if (next === this._bpm) return;
    this._bpm = next;
    this.recompileLive(true);
  }

  get feel(): CompingFeel {
    return this._feel;
  }

  set feel(value: CompingFeel) {
    if (value === this._feel) return;
    this._feel = value;
    this.recompileLive(false);
  }

  get beatsPerBar(): number {
    return this._beatsPerBar;
  }

  set beatsPerBar(value: number) {
    const next = Math.max(2, Math.round(value));
    if (next === this._beatsPerBar) return;
    this._beatsPerBar = next;
  }

  get loop(): boolean {
    return this._loop;
  }

  set loop(value: boolean) {
    this._loop = value;
  }

  get swing(): number {
    return this._swing;
  }

  set swing(value: number) {
    const next = clamp(value, 0.5, 0.75);
    if (next === this._swing) return;
    this._swing = next;
    this.recompileLive(false);
  }

  updateEvents(events: readonly VoicingEvent[]): void {
    this.events = events.map((e) => ({
      bass: e.bass,
      upper: [...e.upper],
      beats: e.beats,
      phraseNotes: e.phraseNotes ? e.phraseNotes.map((p) => ({ ...p })) : undefined,
    }));
    this.recompileLive(false);
  }

  play(): void {
    this.stop();
    if (this.compiled.notes.length === 0 || this.compiled.totalDurationSec <= 0) {
      return;
    }

    const ctx = this.engine.ensureContext();
    if (this.engine.sampleState === 'idle') {
      void this.engine.preloadSamples();
    }

    this._isPlaying = true;
    this.cycleStartAudioTime = ctx.currentTime + 0.03;
    this.nextNoteIndex = 0;

    this.schedulerTick();
    this.timerId = setInterval(() => this.schedulerTick(), LOOKAHEAD_INTERVAL_MS);
  }

  stop(): void {
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    this._isPlaying = false;
    this.nextNoteIndex = 0;
    this.engine.stop();
  }

  dispose(): void {
    this.stop();
    if (this.ownsEngine) {
      this.engine.dispose();
    }
  }

  /**
   * Returns a live playback snapshot suitable for requestAnimationFrame UI sync.
   */
  getPlaybackState(): PlaybackState {
    const total = this.compiled.totalDurationSec;
    const ctx = this.engine.audioContext;

    if (!this._isPlaying || !ctx || total <= 0) {
      return {
        isPlaying: false,
        playheadSec: 0,
        totalDurationSec: total,
        activeChordIndex: -1,
        activeMidis: [],
        activePhraseMidis: [],
        activeMeasureIndex: -1,
        activeBeatInBar: -1,
      };
    }

    const elapsed = ctx.currentTime - this.cycleStartAudioTime;
    if (elapsed < 0) {
      return {
        isPlaying: true,
        playheadSec: 0,
        totalDurationSec: total,
        activeChordIndex: this.compiled.chordTimings.length > 0 ? 0 : -1,
        activeMidis: [],
        activePhraseMidis: [],
        activeMeasureIndex: 0,
        activeBeatInBar: 0,
      };
    }

    if (!this._loop && elapsed >= total) {
      this.stop();
      return {
        isPlaying: false,
        playheadSec: 0,
        totalDurationSec: total,
        activeChordIndex: -1,
        activeMidis: [],
        activePhraseMidis: [],
        activeMeasureIndex: -1,
        activeBeatInBar: -1,
      };
    }

    const playheadSec = this._loop ? elapsed % total : Math.min(elapsed, total);

    let activeChordIndex = -1;
    for (const ct of this.compiled.chordTimings) {
      if (playheadSec >= ct.startSec && playheadSec < ct.endSec) {
        activeChordIndex = ct.index;
        break;
      }
    }

    const activeSet = new Set<number>();
    const activePhraseSet = new Set<number>();
    for (const note of this.compiled.notes) {
      if (note.startSec > playheadSec) break;
      if (playheadSec < note.startSec + note.durationSec) {
        activeSet.add(note.midi);
        if (note.role === 'phrase') {
          activePhraseSet.add(note.midi);
        }
      }
    }
    const activeMidis = Array.from(activeSet).sort((a, b) => a - b);
    const activePhraseMidis = Array.from(activePhraseSet).sort((a, b) => a - b);

    const secPerBeat = 60 / this._bpm;
    const totalBeatsElapsed = Math.floor(playheadSec / secPerBeat);
    const activeMeasureIndex = Math.floor(totalBeatsElapsed / this._beatsPerBar);
    const activeBeatInBar = totalBeatsElapsed % this._beatsPerBar;

    return {
      isPlaying: true,
      playheadSec,
      totalDurationSec: total,
      activeChordIndex,
      activeMidis,
      activePhraseMidis,
      activeMeasureIndex,
      activeBeatInBar,
    };
  }

  private recompileLive(preserveRatio: boolean): void {
    const prevTotal = this.compiled.totalDurationSec;
    const ctx = this.engine.audioContext;
    let prevProgress = 0;

    if (this._isPlaying && ctx && prevTotal > 0) {
      const elapsed = Math.max(0, ctx.currentTime - this.cycleStartAudioTime);
      prevProgress = this._loop
        ? (elapsed % prevTotal) / prevTotal
        : clamp(elapsed / prevTotal, 0, 1);
    }

    this.compiled = compileProgression(this.events, {
      bpm: this._bpm,
      feel: this._feel,
      swing: this._swing,
      velocity: this._velocity,
    });

    if (!this._isPlaying || !ctx) return;

    const newTotal = this.compiled.totalDurationSec;
    if (newTotal <= 0 || this.compiled.notes.length === 0) {
      this.stop();
      return;
    }

    const now = ctx.currentTime;
    const newPlayhead = preserveRatio
      ? prevProgress * newTotal
      : Math.min(Math.max(0, now - this.cycleStartAudioTime) % newTotal, newTotal);

    this.cycleStartAudioTime = now - newPlayhead;

    // Advance nextNoteIndex to the first note at or after the current playhead.
    let idx = 0;
    while (
      idx < this.compiled.notes.length &&
      this.compiled.notes[idx].startSec < newPlayhead
    ) {
      idx++;
    }
    this.nextNoteIndex = idx;
  }

  private schedulerTick(): void {
    if (!this._isPlaying) return;
    const ctx = this.engine.audioContext;
    if (!ctx) return;

    const total = this.compiled.totalDurationSec;
    const notes = this.compiled.notes;
    if (total <= 0 || notes.length === 0) {
      this.stop();
      return;
    }

    const now = ctx.currentTime;
    const horizon = now + SCHEDULE_WINDOW_SEC;

    while (true) {
      if (this.nextNoteIndex >= notes.length) {
        if (this._loop) {
          this.cycleStartAudioTime += total;
          this.nextNoteIndex = 0;
        } else {
          if (now >= this.cycleStartAudioTime + total) {
            this.stop();
          }
          break;
        }
      }

      const note = notes[this.nextNoteIndex];
      const noteAudioTime = this.cycleStartAudioTime + note.startSec;

      if (noteAudioTime > horizon) {
        break;
      }

      // Skip notes that fell far behind (e.g. backgrounded browser tab)
      if (noteAudioTime >= now - 0.05) {
        this.engine.scheduleNoteAt(note, Math.max(now, noteAudioTime));
      }
      this.nextNoteIndex++;
    }
  }
}
