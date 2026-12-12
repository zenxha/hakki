/**
 * Pure binary Standard MIDI File (SMF Format 0) Encoder & Decoder.
 * Zero dependencies — generates genuine `.mid` files playable in any DAW, MuseScore, or synth.
 */

import type { MidiNote } from '../types';
import { midiToName } from '../dsp/pitchgram';

export interface MidiEncodeOptions {
  bpm?: number;
  ticksPerQuarter?: number;
  trackName?: string;
}

function writeVarLen(value: number, out: number[]): void {
  let v = Math.max(0, Math.floor(value));
  const bytes: number[] = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.push((v & 0x7f) | 0x80);
    v >>= 7;
  }
  for (let i = bytes.length - 1; i >= 0; i--) {
    out.push(bytes[i]);
  }
}

function writeU16BE(val: number, out: number[]): void {
  out.push((val >> 8) & 0xff, val & 0xff);
}

function writeU32BE(val: number, out: number[]): void {
  out.push((val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff);
}

export function encodeMidi(notes: MidiNote[], opts: MidiEncodeOptions = {}): Uint8Array {
  const bpm = opts.bpm ?? 120;
  const tpq = opts.ticksPerQuarter ?? 480;
  const trackName = opts.trackName ?? 'HAKKI Piano Transcription';

  const usPerQuarter = Math.round(60_000_000 / bpm);
  const ticksPerSec = (tpq * bpm) / 60;

  interface RawEvent {
    tick: number;
    order: number; // NoteOff before NoteOn at identical ticks
    bytes: number[];
  }

  const events: RawEvent[] = [];

  // Track Name meta event (FF 03 len text)
  const nameBytes = Array.from(new TextEncoder().encode(trackName));
  events.push({
    tick: 0,
    order: 0,
    bytes: [0xff, 0x03, nameBytes.length, ...nameBytes],
  });

  // Set Tempo meta event (FF 51 03 tt tt tt)
  events.push({
    tick: 0,
    order: 1,
    bytes: [
      0xff,
      0x51,
      0x03,
      (usPerQuarter >> 16) & 0xff,
      (usPerQuarter >> 8) & 0xff,
      usPerQuarter & 0xff,
    ],
  });

  // Program Change channel 0 -> Acoustic Grand Piano (0)
  events.push({
    tick: 0,
    order: 2,
    bytes: [0xc0, 0x00],
  });

  for (const n of notes) {
    const pitch = Math.max(0, Math.min(127, Math.round(n.midi)));
    const vel = Math.max(1, Math.min(127, Math.round(n.velocity)));
    const startTick = Math.max(0, Math.round(n.startSec * ticksPerSec));
    const endTick = Math.max(startTick + 1, Math.round((n.startSec + n.durationSec) * ticksPerSec));

    events.push({ tick: startTick, order: 4, bytes: [0x90, pitch, vel] });
    events.push({ tick: endTick, order: 3, bytes: [0x80, pitch, 0x00] });
  }

  events.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const trackData: number[] = [];
  let prevTick = 0;
  for (const ev of events) {
    const delta = Math.max(0, ev.tick - prevTick);
    prevTick = ev.tick;
    writeVarLen(delta, trackData);
    for (const b of ev.bytes) trackData.push(b);
  }

  // End of Track meta event (FF 2F 00)
  writeVarLen(0, trackData);
  trackData.push(0xff, 0x2f, 0x00);

  const fileBytes: number[] = [];
  // MThd header chunk
  fileBytes.push(0x4d, 0x54, 0x68, 0x64); // "MThd"
  writeU32BE(6, fileBytes);
  writeU16BE(0, fileBytes); // Format 0
  writeU16BE(1, fileBytes); // 1 track
  writeU16BE(tpq, fileBytes);

  // MTrk chunk
  fileBytes.push(0x4d, 0x54, 0x72, 0x6b); // "MTrk"
  writeU32BE(trackData.length, fileBytes);
  for (const b of trackData) fileBytes.push(b);

  return new Uint8Array(fileBytes);
}

/**
 * Clean SMF Format 0 decoder used to mathematically verify round-trip `.mid` binary integrity.
 */
export function decodeMidi(bytes: Uint8Array): { bpm: number; notes: MidiNote[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'MThd') throw new Error(`Invalid MIDI header: ${magic}`);

  const tpq = view.getUint16(12, false);
  const trkMagic = String.fromCharCode(bytes[14], bytes[15], bytes[16], bytes[17]);
  if (trkMagic !== 'MTrk') throw new Error(`Invalid MIDI track header: ${trkMagic}`);
  const trkLen = view.getUint32(18, false);

  let offset = 22;
  const end = 22 + trkLen;
  let tick = 0;
  let bpm = 120;
  const active = new Map<number, { startTick: number; velocity: number }>();
  const rawNotes: Array<{ midi: number; startTick: number; endTick: number; velocity: number }> = [];

  const readVarLen = () => {
    let val = 0;
    let b = 0;
    do {
      b = bytes[offset++];
      val = (val << 7) | (b & 0x7f);
    } while (b & 0x80);
    return val;
  };

  while (offset < end) {
    tick += readVarLen();
    const status = bytes[offset++];
    if (status === 0xff) {
      const metaType = bytes[offset++];
      const len = readVarLen();
      if (metaType === 0x51 && len === 3) {
        const usPerQuarter = (bytes[offset] << 16) | (bytes[offset + 1] << 8) | bytes[offset + 2];
        bpm = 60_000_000 / usPerQuarter;
      }
      offset += len;
    } else if ((status & 0xf0) === 0xc0 || (status & 0xf0) === 0xd0) {
      offset += 1;
    } else if ((status & 0xf0) === 0x90) {
      const pitch = bytes[offset++];
      const vel = bytes[offset++];
      if (vel > 0) {
        active.set(pitch, { startTick: tick, velocity: vel });
      } else {
        const start = active.get(pitch);
        if (start) {
          rawNotes.push({ midi: pitch, startTick: start.startTick, endTick: tick, velocity: start.velocity });
          active.delete(pitch);
        }
      }
    } else if ((status & 0xf0) === 0x80) {
      const pitch = bytes[offset++];
      offset++; // release vel
      const start = active.get(pitch);
      if (start) {
        rawNotes.push({ midi: pitch, startTick: start.startTick, endTick: tick, velocity: start.velocity });
        active.delete(pitch);
      }
    } else {
      offset += 2;
    }
  }

  const ticksPerSec = (tpq * bpm) / 60;
  const notes: MidiNote[] = rawNotes
    .map((n) => ({
      midi: n.midi,
      name: midiToName(n.midi),
      startSec: n.startTick / ticksPerSec,
      durationSec: (n.endTick - n.startTick) / ticksPerSec,
      velocity: n.velocity,
    }))
    .sort((a, b) => a.startSec - b.startSec || a.midi - b.midi);

  return { bpm, notes };
}
