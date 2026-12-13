/**
 * Browser Audio I/O:
 * - Microphone recording with live AnalyserNode oscilloscope feed
 * - Drag-and-drop audio file decoding (.wav, .mp3, .m4a, .ogg, .flac)
 * - Polyphonic playback of original audio, extracted MIDI notes, and voice-led chord progressions
 *   powered by `@hakki/piano` (FeltPianoEngine) and `@hakki/harmony` (voiceProgression).
 */

import { voiceProgression, type ChordSpec, type PitchClass } from '@hakki/harmony';
import { FeltPianoEngine, type PianoNoteEvent } from '@hakki/piano';
import type { ChordSegment, MidiNote, MonoAudio } from '../types';

function getAudioContext(): AudioContext {
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  return new Ctor();
}

export function mixToMono(buffer: AudioBuffer): MonoAudio {
  const len = buffer.length;
  const numCh = buffer.numberOfChannels;
  const samples = new Float32Array(len);
  for (let ch = 0; ch < numCh; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      samples[i] += data[i] / numCh;
    }
  }
  return { samples, sampleRate: buffer.sampleRate };
}

export async function decodeAudioFile(file: File): Promise<MonoAudio> {
  const arrayBuf = await file.arrayBuffer();
  const ctx = getAudioContext();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    return mixToMono(decoded);
  } finally {
    await ctx.close().catch(() => {});
  }
}

export class MicRecorder {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;

  get isRecording(): boolean {
    return this.recorder !== null && this.recorder.state === 'recording';
  }

  get elapsedSec(): number {
    return this.isRecording ? (performance.now() - this.startedAt) / 1000 : 0;
  }

  async start(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone API unavailable in this browser context.');
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    this.ctx = getAudioContext();
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    src.connect(this.analyser);

    this.chunks = [];
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';

    this.recorder = mimeType
      ? new MediaRecorder(this.stream, { mimeType })
      : new MediaRecorder(this.stream);
    this.recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) this.chunks.push(ev.data);
    };
    this.startedAt = performance.now();
    this.recorder.start(100);
  }

  getWaveform(out: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyser) return false;
    this.analyser.getByteTimeDomainData(out);
    return true;
  }

  async stop(): Promise<MonoAudio> {
    const rec = this.recorder;
    if (!rec) throw new Error('Recorder is not active.');

    const blob = await new Promise<Blob>((resolve, reject) => {
      rec.onstop = () => resolve(new Blob(this.chunks, { type: rec.mimeType || 'audio/webm' }));
      rec.onerror = () => reject(new Error('Recording failed.'));
      rec.stop();
    });

    this.cleanup();

    const arrayBuf = await blob.arrayBuffer();
    const decodeCtx = getAudioContext();
    try {
      const decoded = await decodeCtx.decodeAudioData(arrayBuf);
      return mixToMono(decoded);
    } finally {
      await decodeCtx.close().catch(() => {});
    }
  }

  cleanup(): void {
    this.recorder = null;
    this.analyser = null;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

export class StudioPlayer {
  private ctx: AudioContext | null = null;
  private piano: FeltPianoEngine | null = null;
  private activeNodes: AudioNode[] = [];
  private startedAt = 0;
  private durationSec = 0;
  private mode: 'idle' | 'original' | 'midi' | 'chords' = 'idle';
  private preloaded = false;

  get isPlaying(): boolean {
    return this.mode !== 'idle' && this.getCurrentTime() < this.durationSec;
  }

  get activePlaybackMode(): 'idle' | 'original' | 'midi' | 'chords' {
    return this.isPlaying ? this.mode : 'idle';
  }

  getCurrentTime(): number {
    if (!this.ctx || this.mode === 'idle') return 0;
    const t = this.ctx.currentTime - this.startedAt;
    if (t >= this.durationSec) {
      this.mode = 'idle';
      return 0;
    }
    return Math.max(0, t);
  }

  stop(): void {
    for (const node of this.activeNodes) {
      try {
        if ('stop' in node && typeof (node as AudioScheduledSourceNode).stop === 'function') {
          (node as AudioScheduledSourceNode).stop();
        }
        node.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activeNodes = [];
    this.piano?.stop();
    this.mode = 'idle';
    this.durationSec = 0;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = getAudioContext();
      this.piano?.dispose();
      this.piano = null;
      this.preloaded = false;
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private ensurePiano(ctx: AudioContext): FeltPianoEngine {
    if (!this.piano) {
      this.piano = new FeltPianoEngine({
        audioContext: ctx,
        masterGain: 0.85,
        reverbWet: 0.24,
        feltWarmth: 0.72,
      });
    }
    if (!this.preloaded) {
      this.preloaded = true;
      void this.piano.preloadSamples();
    }
    return this.piano;
  }

  playOriginal(audio: MonoAudio): void {
    this.stop();
    const ctx = this.ensureContext();
    const buf = ctx.createBuffer(1, audio.samples.length, audio.sampleRate);
    buf.getChannelData(0).set(audio.samples);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.value = 0.85;
    src.connect(gain);
    gain.connect(ctx.destination);

    this.startedAt = ctx.currentTime + 0.03;
    this.durationSec = audio.samples.length / audio.sampleRate;
    this.mode = 'original';
    this.activeNodes = [src, gain];
    src.start(this.startedAt);
  }

  playMidiNotes(notes: MidiNote[], totalDurationSec: number): void {
    this.stop();
    if (notes.length === 0) return;
    const ctx = this.ensureContext();
    const piano = this.ensurePiano(ctx);

    const events: PianoNoteEvent[] = notes.map((n) => ({
      midi: n.midi,
      startSec: Math.max(0, n.startSec),
      durationSec: Math.max(0.08, n.durationSec),
      velocity: Math.max(0.12, Math.min(1, n.velocity / 127)),
    }));

    const startOffsetSec = 0.04;
    this.startedAt = ctx.currentTime + startOffsetSec;
    this.durationSec = Math.max(
      totalDurationSec,
      ...notes.map((n) => n.startSec + n.durationSec + 0.2)
    );
    this.mode = 'midi';
    piano.playNotes(events, { startOffsetSec, stopPrevious: true });
  }

  auditionNote(midi: number): void {
    const ctx = this.ensureContext();
    const piano = this.ensurePiano(ctx);
    piano.auditionNote(midi, 0.85, 0.75);
  }

  auditionChord(chord: ChordSegment, tonic = 0): void {
    this.stop();
    const ctx = this.ensureContext();
    const piano = this.ensurePiano(ctx);
    const spec: ChordSpec = {
      root: (((chord.root % 12) + 12) % 12) as PitchClass,
      quality: chord.quality,
    };
    const [voiced] = voiceProgression([spec], {
      style: 'smooth',
      tonic: (((tonic % 12) + 12) % 12) as PitchClass,
      loop: false,
    });
    if (!voiced) return;
    piano.playChord(voiced.voicing.midi, {
      bassMidi: voiced.voicing.bass,
      durationSec: Math.max(0.65, chord.endSec - chord.startSec),
      velocity: 0.78,
      rollMs: 14,
    });
  }

  playChords(chords: ChordSegment[], totalDurationSec: number, tonic = 0): void {
    this.stop();
    if (chords.length === 0) return;
    const ctx = this.ensureContext();
    const piano = this.ensurePiano(ctx);

    const specs: ChordSpec[] = chords.map((c) => ({
      root: (((c.root % 12) + 12) % 12) as PitchClass,
      quality: c.quality,
    }));
    const voiced = voiceProgression(specs, {
      style: 'smooth',
      tonic: (((tonic % 12) + 12) % 12) as PitchClass,
      loop: chords.length > 1,
    });

    const events: PianoNoteEvent[] = [];
    const baseTimeOffset = chords.length === 1 ? chords[0].startSec : 0;
    const rollSec = 0.014;

    voiced.forEach((vc, idx) => {
      const ch = chords[idx];
      const relStart = Math.max(0, ch.startSec - baseTimeOffset);
      const dur = Math.max(0.35, ch.endSec - ch.startSec);
      const { bass, upper } = vc.voicing;

      events.push({
        midi: bass,
        startSec: relStart,
        durationSec: dur,
        velocity: 0.74,
        chordIndex: idx,
        role: 'bass',
      });

      const upperCount = upper.length;
      upper.forEach((midi, uIdx) => {
        const isTop = uIdx === upperCount - 1;
        const roll = 0.006 + uIdx * rollSec;
        events.push({
          midi,
          startSec: relStart + roll,
          durationSec: Math.max(0.18, dur - roll),
          velocity: isTop ? 0.8 : 0.62,
          chordIndex: idx,
          role: isTop ? 'top' : 'inner',
        });
      });
    });

    const startOffsetSec = 0.04;
    this.startedAt = ctx.currentTime + startOffsetSec;
    this.durationSec =
      chords.length === 1
        ? Math.max(0.45, chords[0].endSec - chords[0].startSec + 0.15)
        : Math.max(totalDurationSec, ...chords.map((c) => c.endSec + 0.15));
    this.mode = 'chords';
    piano.playNotes(events, { startOffsetSec, stopPrevious: true });
  }
}
