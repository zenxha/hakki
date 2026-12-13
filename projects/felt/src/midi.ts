/**
 * Minimal zero-dependency Standard MIDI File (Type 0) exporter
 * for voiced felt-piano progressions.
 */

import type { PianoNoteEvent } from '@hakki/piano';

const TICKS_PER_QUARTER = 480;

function writeVarLen(value: number): number[] {
  let v = Math.max(0, Math.round(value));
  const bytes: number[] = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

function writeUint16(value: number): number[] {
  return [(value >> 8) & 0xff, value & 0xff];
}

function writeUint32(value: number): number[] {
  return [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ];
}

interface RawMidiEvent {
  tick: number;
  order: number;
  bytes: number[];
}

/**
 * Encodes timed PianoNoteEvents into a valid Standard MIDI File (SMF Format 0).
 */
export function encodeMidiFile(
  notes: readonly PianoNoteEvent[],
  bpm: number,
  trackName = 'HAKKI Felt',
): Uint8Array {
  const safeBpm = Math.max(20, Math.min(300, bpm || 96));
  const microsecPerQuarter = Math.round(60_000_000 / safeBpm);
  const ticksPerSec = (TICKS_PER_QUARTER * safeBpm) / 60;

  const events: RawMidiEvent[] = [];

  // Track name meta event
  const nameBytes = Array.from(new TextEncoder().encode(trackName));
  events.push({
    tick: 0,
    order: 0,
    bytes: [0xff, 0x03, ...writeVarLen(nameBytes.length), ...nameBytes],
  });

  // Set tempo meta event
  events.push({
    tick: 0,
    order: 1,
    bytes: [
      0xff,
      0x51,
      0x03,
      (microsecPerQuarter >> 16) & 0xff,
      (microsecPerQuarter >> 8) & 0xff,
      microsecPerQuarter & 0xff,
    ],
  });

  // Acoustic Grand Piano program change (channel 0, program 0)
  events.push({
    tick: 0,
    order: 2,
    bytes: [0xc0, 0x00],
  });

  for (const note of notes) {
    const midi = Math.max(0, Math.min(127, Math.round(note.midi)));
    const vel = Math.max(1, Math.min(127, Math.round(note.velocity * 127)));
    const startTick = Math.max(0, Math.round(note.startSec * ticksPerSec));
    const endTick = Math.max(
      startTick + 1,
      Math.round((note.startSec + note.durationSec) * ticksPerSec),
    );

    events.push({
      tick: startTick,
      order: 4,
      bytes: [0x90, midi, vel],
    });
    events.push({
      tick: endTick,
      order: 3, // Note-off before simultaneous note-on on same pitch
      bytes: [0x80, midi, 0x00],
    });
  }

  events.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const trackData: number[] = [];
  let lastTick = 0;
  for (const ev of events) {
    const delta = Math.max(0, ev.tick - lastTick);
    trackData.push(...writeVarLen(delta), ...ev.bytes);
    lastTick = ev.tick;
  }

  // End of track
  trackData.push(0x00, 0xff, 0x2f, 0x00);

  // MThd header chunk
  const header = [
    0x4d, 0x54, 0x68, 0x64, // "MThd"
    ...writeUint32(6),
    ...writeUint16(0), // Format 0
    ...writeUint16(1), // 1 track
    ...writeUint16(TICKS_PER_QUARTER),
  ];

  // MTrk track chunk
  const track = [
    0x4d, 0x54, 0x72, 0x6b, // "MTrk"
    ...writeUint32(trackData.length),
    ...trackData,
  ];

  return new Uint8Array([...header, ...track]);
}

export function downloadMidiFile(
  notes: readonly PianoNoteEvent[],
  bpm: number,
  filename: string,
): void {
  const bytes = encodeMidiFile(notes, bpm, filename.replace(/\.mid$/i, ''));
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/midi' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.mid') ? filename : `${filename}.mid`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
