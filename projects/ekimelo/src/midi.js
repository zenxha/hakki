/**
 * Standard MIDI File (SMF Format 0 & Format 1) Encoder & Decoder.
 * Zero-dependency binary implementation supporting multi-track Format 1 files,
 * running status, tempo maps, GM Program Change, CC7/CC11 channel balance,
 * and automatic Yamaha XG leading-silence trimming.
 */

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToName(midi) {
  const m = Math.max(0, Math.min(127, Math.round(midi)));
  const octave = Math.floor(m / 12) - 1;
  return `${NOTE_NAMES[m % 12]}${octave}`;
}

export function nameToMidi(name) {
  const match = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(String(name).trim());
  if (!match) throw new Error(`Invalid note name: ${name}`);
  const baseMap = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let semitone = baseMap[match[1].toUpperCase()];
  if (match[2] === '#') semitone += 1;
  if (match[2] === 'b') semitone -= 1;
  const octave = parseInt(match[3], 10);
  return (octave + 1) * 12 + semitone;
}

export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function writeVarLen(value, out) {
  let v = Math.max(0, Math.floor(value));
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.push((v & 0x7f) | 0x80);
    v >>= 7;
  }
  for (let i = bytes.length - 1; i >= 0; i--) {
    out.push(bytes[i]);
  }
}

function writeU16BE(val, out) {
  out.push((val >> 8) & 0xff, val & 0xff);
}

function writeU32BE(val, out) {
  out.push((val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff);
}

const VOICE_TO_CHANNEL = {
  lead: 0,
  harmony: 1,
  bass: 2,
  pad: 3,
  bell: 4,
};

const VOICE_TO_PROGRAM = {
  lead: 98,    // FX 3 Crystal (classic JR chime family)
  harmony: 11, // Vibraphone
  bass: 4,     // Electric Piano 1
  pad: 93,     // Pad 6 Metallic
  bell: 14,    // Tubular Bells
};

function classifyVoice(program, pitch, channel) {
  if (pitch < 50 || (program >= 32 && program <= 39)) return 'bass';
  if ((program >= 48 && program <= 55) || (program >= 88 && program <= 95)) return 'pad';
  if (
    channel === 0 ||
    (program >= 8 && program <= 15) ||
    program === 98 ||
    program === 99 ||
    program === 100 ||
    program === 107
  ) {
    return pitch >= 57 ? 'lead' : 'harmony';
  }
  return pitch >= 67 ? 'lead' : 'harmony';
}

/**
 * Encode an array of structured note events into a binary Standard MIDI File (SMF Format 0).
 */
export function encodeMidi(notes, opts = {}) {
  const speedRatio = opts.speedRatio ?? 1.0;
  const pitchShift = Math.round(opts.pitchShift ?? 0);
  const bpm = Math.max(30, Math.min(300, (opts.bpm ?? 120) * speedRatio));
  const tpq = opts.ticksPerQuarter ?? 480;
  const trackName = opts.trackName ?? 'EkiMelo Tokyo Departure Melody';

  const usPerQuarter = Math.round(60_000_000 / bpm);
  const ticksPerSec = (tpq * bpm) / 60;

  const events = [];
  const nameBytes = Array.from(new TextEncoder().encode(trackName));
  events.push({
    tick: 0,
    order: 0,
    bytes: [0xff, 0x03, nameBytes.length, ...nameBytes],
  });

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

  const usedChannels = new Set();
  for (const n of notes) {
    const voice = n.voice ?? 'lead';
    const ch = VOICE_TO_CHANNEL[voice] ?? 0;
    if (!usedChannels.has(ch)) {
      usedChannels.add(ch);
      events.push({
        tick: 0,
        order: 2,
        bytes: [0xc0 | ch, n.program ?? VOICE_TO_PROGRAM[voice] ?? 0],
      });
    }

    const pitch = Math.max(0, Math.min(127, Math.round(n.midi + pitchShift)));
    const vel = Math.max(1, Math.min(127, Math.round(n.velocity ?? 96)));
    const scaledStart = n.startSec / speedRatio;
    const scaledDur = n.durationSec / speedRatio;
    const startTick = Math.max(0, Math.round(scaledStart * ticksPerSec));
    const endTick = Math.max(startTick + 1, Math.round((scaledStart + scaledDur) * ticksPerSec));

    events.push({ tick: startTick, order: 4, bytes: [0x90 | ch, pitch, vel] });
    events.push({ tick: endTick, order: 3, bytes: [0x80 | ch, pitch, 0x00] });
  }

  events.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const trackData = [];
  let prevTick = 0;
  for (const ev of events) {
    const delta = Math.max(0, ev.tick - prevTick);
    prevTick = ev.tick;
    writeVarLen(delta, trackData);
    for (const b of ev.bytes) trackData.push(b);
  }

  writeVarLen(0, trackData);
  trackData.push(0xff, 0x2f, 0x00);

  const fileBytes = [];
  fileBytes.push(0x4d, 0x54, 0x68, 0x64); // MThd
  writeU32BE(6, fileBytes);
  writeU16BE(0, fileBytes); // Format 0
  writeU16BE(1, fileBytes); // 1 track
  writeU16BE(tpq, fileBytes);

  fileBytes.push(0x4d, 0x54, 0x72, 0x6b); // MTrk
  writeU32BE(trackData.length, fileBytes);
  for (const b of trackData) fileBytes.push(b);

  return new Uint8Array(fileBytes);
}

/**
 * Decode Standard MIDI Files (Format 0 & Format 1) with running status, tempo map,
 * GM Program Change, CC7/CC11 balance, and automatic leading-silence trim.
 */
export function decodeMidi(bytes, opts = {}) {
  const trimLeadingSilence = opts.trimLeadingSilence ?? true;

  if (!(bytes instanceof Uint8Array)) {
    bytes = new Uint8Array(bytes);
  }
  if (bytes.length < 14) {
    throw new Error('MIDI file is too short');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'MThd') {
    throw new Error(`Invalid MIDI header: ${magic}`);
  }

  const headerLen = view.getUint32(4, false);
  const format = view.getUint16(8, false);
  const trackCount = view.getUint16(10, false);
  const division = view.getUint16(12, false);
  const tpq = division & 0x8000 ? 480 : division || 480;

  let offset = 8 + headerLen;
  const tempoChanges = [{ tick: 0, usPerQuarter: 500_000 }];
  const rawNotes = [];
  let trackName = '';

  const channelProgram = new Array(16).fill(0);
  const channelVolume = new Array(16).fill(100);
  const channelExpr = new Array(16).fill(127);

  const readVarLen = (limit) => {
    let val = 0;
    let b = 0;
    let count = 0;
    do {
      if (offset >= limit || count > 4) return val;
      b = bytes[offset++];
      val = (val << 7) | (b & 0x7f);
      count++;
    } while (b & 0x80);
    return val;
  };

  for (let t = 0; t < trackCount && offset + 8 <= bytes.length; t++) {
    const trkMagic = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    const trkLen = view.getUint32(offset + 4, false);
    offset += 8;
    const trkEnd = Math.min(bytes.length, offset + trkLen);

    if (trkMagic !== 'MTrk') {
      offset = trkEnd;
      continue;
    }

    let tick = 0;
    let runningStatus = 0;
    const active = new Map();

    while (offset < trkEnd) {
      tick += readVarLen(trkEnd);
      if (offset >= trkEnd) break;

      let status = bytes[offset];
      if (status & 0x80) {
        offset++;
        if (status < 0xf0) runningStatus = status;
      } else {
        status = runningStatus;
      }

      if (status === 0xff) {
        if (offset >= trkEnd) break;
        const metaType = bytes[offset++];
        const len = readVarLen(trkEnd);
        const dataEnd = Math.min(trkEnd, offset + len);
        if (metaType === 0x51 && len === 3 && offset + 2 < trkEnd) {
          const usPerQuarter =
            (bytes[offset] << 16) | (bytes[offset + 1] << 8) | bytes[offset + 2];
          if (usPerQuarter > 0) {
            tempoChanges.push({ tick, usPerQuarter });
          }
        } else if (metaType === 0x03 && !trackName && len > 0) {
          const decoded = new TextDecoder().decode(bytes.subarray(offset, dataEnd)).trim();
          if (decoded && !/^track/i.test(decoded)) trackName = decoded;
        }
        offset = dataEnd;
      } else if (status === 0xf0 || status === 0xf7) {
        const len = readVarLen(trkEnd);
        offset = Math.min(trkEnd, offset + len);
      } else {
        const type = status & 0xf0;
        const ch = status & 0x0f;

        if (type === 0xc0) {
          if (offset < trkEnd) channelProgram[ch] = bytes[offset++];
        } else if (type === 0xd0) {
          offset += 1;
        } else if (type === 0xb0) {
          if (offset + 1 >= trkEnd) break;
          const cc = bytes[offset++];
          const val = bytes[offset++];
          if (cc === 7) channelVolume[ch] = val;
          else if (cc === 11) channelExpr[ch] = val;
        } else if (type === 0x90 || type === 0x80) {
          if (offset + 1 >= trkEnd) break;
          const pitch = bytes[offset++];
          const vel = bytes[offset++];
          if (ch === 9) continue; // skip GM percussion channel 10
          // Skip GM sound-effect patches (120-127, e.g. bird tweets/applause) on pitched channels
          if (channelProgram[ch] >= 120) continue;

          const key = `${ch}:${pitch}`;
          if (type === 0x90 && vel > 0) {
            const gainScale = Math.min(1.25, (channelVolume[ch] / 100) * (channelExpr[ch] / 127));
            const scaledVel = Math.max(12, Math.min(127, Math.round(vel * gainScale)));
            const stack = active.get(key) ?? [];
            stack.push({
              startTick: tick,
              velocity: scaledVel,
              channel: ch,
              program: channelProgram[ch],
            });
            active.set(key, stack);
          } else {
            const stack = active.get(key);
            if (stack && stack.length > 0) {
              const start = stack.shift();
              rawNotes.push({
                midi: pitch,
                startTick: start.startTick,
                endTick: Math.max(start.startTick + 1, tick),
                velocity: start.velocity,
                channel: start.channel,
                program: start.program,
              });
            }
          }
        } else if (type === 0xa0 || type === 0xe0) {
          offset += 2;
        } else {
          break;
        }
      }
    }

    for (const [key, stack] of active.entries()) {
      const pitch = parseInt(key.split(':')[1], 10);
      for (const start of stack) {
        rawNotes.push({
          midi: pitch,
          startTick: start.startTick,
          endTick: Math.max(start.startTick + tpq / 2, tick),
          velocity: start.velocity,
          channel: start.channel,
          program: start.program,
        });
      }
    }

    offset = trkEnd;
  }

  tempoChanges.sort((a, b) => a.tick - b.tick);
  const tempoMap = [];
  for (const tc of tempoChanges) {
    if (tempoMap.length > 0 && tempoMap[tempoMap.length - 1].tick === tc.tick) {
      tempoMap[tempoMap.length - 1] = tc;
    } else {
      tempoMap.push(tc);
    }
  }

  let accSec = 0;
  const segments = tempoMap.map((tc, idx) => {
    if (idx > 0) {
      const prev = tempoMap[idx - 1];
      accSec += ((tc.tick - prev.tick) / tpq) * (prev.usPerQuarter / 1_000_000);
    }
    return { tick: tc.tick, sec: accSec, usPerQuarter: tc.usPerQuarter };
  });

  const tickToSec = (targetTick) => {
    let seg = segments[0];
    for (let i = 1; i < segments.length; i++) {
      if (segments[i].tick <= targetTick) seg = segments[i];
      else break;
    }
    return seg.sec + ((targetTick - seg.tick) / tpq) * (seg.usPerQuarter / 1_000_000);
  };

  let notes = rawNotes
    .map((n) => {
      const startSec = tickToSec(n.startTick);
      const endSec = tickToSec(n.endTick);
      return {
        midi: n.midi,
        name: midiToName(n.midi),
        startSec,
        durationSec: Math.max(0.04, endSec - startSec),
        velocity: n.velocity,
        voice: classifyVoice(n.program, n.midi, n.channel),
        channel: n.channel,
        program: n.program,
      };
    })
    .sort((a, b) => a.startSec - b.startSec || a.midi - b.midi);

  // Trim Yamaha XG reset leading silence (typically 1.5–2.8s before first note)
  if (trimLeadingSilence && notes.length > 0) {
    const firstStart = notes[0].startSec;
    if (firstStart > 0.15) {
      const trim = firstStart - 0.02;
      notes = notes.map((n) => ({
        ...n,
        startSec: Math.max(0, Math.round((n.startSec - trim) * 10000) / 10000),
      }));
    }
  }

  const durationSec = notes.reduce((mx, n) => Math.max(mx, n.startSec + n.durationSec), 0);
  const bpm = Math.round((60_000_000 / segments[0].usPerQuarter) * 10) / 10;

  return {
    bpm,
    format,
    trackCount,
    trackName: trackName || 'Imported MIDI',
    durationSec,
    notes,
  };
}
