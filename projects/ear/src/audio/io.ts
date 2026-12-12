/**
 * Browser Audio I/O:
 * - Microphone recording with live AnalyserNode oscilloscope feed
 * - Drag-and-drop audio file decoding (.wav, .mp3, .m4a, .ogg, .flac)
 * - Polyphonic playback of original audio, extracted MIDI notes, and extracted chord progressions
 */

import type { ChordQuality, ChordSegment, MidiNote, MonoAudio } from '../types';
import { midiToFreq } from '../dsp/pitchgram';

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

const CHORD_INTERVALS: Record<ChordQuality, number[]> = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  '7': [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  dim: [0, 3, 6],
};

export class StudioPlayer {
  private ctx: AudioContext | null = null;
  private activeNodes: AudioNode[] = [];
  private startedAt = 0;
  private durationSec = 0;
  private mode: 'idle' | 'original' | 'midi' | 'chords' = 'idle';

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
    this.mode = 'idle';
    this.durationSec = 0;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = getAudioContext();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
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
    const master = ctx.createGain();
    master.gain.value = 0.55;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp);
    comp.connect(ctx.destination);

    const t0 = ctx.currentTime + 0.04;
    this.startedAt = t0;
    this.durationSec = Math.max(
      totalDurationSec,
      ...notes.map((n) => n.startSec + n.durationSec + 0.2)
    );
    this.mode = 'midi';
    this.activeNodes = [master, comp];

    for (const n of notes) {
      this.schedulePianoVoice(ctx, master, n.midi, t0 + n.startSec, n.durationSec, n.velocity / 127);
    }
  }

  auditionNote(midi: number): void {
    const ctx = this.ensureContext();
    const master = ctx.createGain();
    master.gain.value = 0.45;
    master.connect(ctx.destination);
    this.schedulePianoVoice(ctx, master, midi, ctx.currentTime + 0.01, 0.55, 0.85);
  }

  playChords(chords: ChordSegment[], totalDurationSec: number): void {
    this.stop();
    if (chords.length === 0) return;
    const ctx = this.ensureContext();
    const master = ctx.createGain();
    master.gain.value = 0.48;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2100;
    master.connect(lp);
    lp.connect(ctx.destination);

    const t0 = ctx.currentTime + 0.04;
    this.startedAt = t0;
    this.durationSec = Math.max(totalDurationSec, ...chords.map((c) => c.endSec + 0.15));
    this.mode = 'chords';
    this.activeNodes = [master, lp];

    for (const ch of chords) {
      const dur = Math.max(0.2, ch.endSec - ch.startSec);
      const intervals = CHORD_INTERVALS[ch.quality];
      const baseMidi = 48 + ch.root; // C3..B3 root
      // Bass root an octave below
      this.schedulePadVoice(ctx, master, baseMidi - 12, t0 + ch.startSec, dur, 0.34);
      for (const iv of intervals) {
        this.schedulePadVoice(ctx, master, baseMidi + iv, t0 + ch.startSec, dur, 0.22);
      }
    }
  }

  private schedulePianoVoice(
    ctx: AudioContext,
    dest: AudioNode,
    midi: number,
    startTime: number,
    duration: number,
    vel: number
  ): void {
    const freq = midiToFreq(midi);
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const amp = ctx.createGain();

    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, startTime);
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2, startTime);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(7500, freq * 6.5), startTime);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(240, freq * 1.8),
      startTime + Math.max(0.15, duration)
    );

    const peak = 0.24 * Math.max(0.2, vel);
    amp.gain.setValueAtTime(0.0001, startTime);
    amp.gain.linearRampToValueAtTime(peak, startTime + 0.008);
    amp.gain.exponentialRampToValueAtTime(peak * 0.28, startTime + Math.max(0.08, duration));
    amp.gain.exponentialRampToValueAtTime(0.0001, startTime + duration + 0.16);

    const g2 = ctx.createGain();
    g2.gain.value = 0.32;
    osc1.connect(filter);
    osc2.connect(g2);
    g2.connect(filter);
    filter.connect(amp);
    amp.connect(dest);

    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + duration + 0.2);
    osc2.stop(startTime + duration + 0.2);
    this.activeNodes.push(osc1, osc2, filter, amp, g2);
  }

  private schedulePadVoice(
    ctx: AudioContext,
    dest: AudioNode,
    midi: number,
    startTime: number,
    duration: number,
    gainVal: number
  ): void {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(midiToFreq(midi), startTime);

    amp.gain.setValueAtTime(0.0001, startTime);
    amp.gain.linearRampToValueAtTime(gainVal, startTime + 0.05);
    amp.gain.setValueAtTime(gainVal * 0.9, startTime + Math.max(0.06, duration - 0.08));
    amp.gain.exponentialRampToValueAtTime(0.0001, startTime + duration + 0.08);

    osc.connect(amp);
    amp.connect(dest);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.12);
    this.activeNodes.push(osc, amp);
  }
}
