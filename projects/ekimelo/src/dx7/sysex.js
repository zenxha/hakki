/**
 * Yamaha DX7 SysEx (.syx) Cartridge & Single-Voice Parser / Unpacker.
 *
 * Supports:
 * - Standard 32-voice DX7 bulk dumps (4104 bytes: F0 43 0n 09 20 00 ... cs F7)
 * - Raw 4096-byte 32-voice dumps (32 * 128 packed bytes)
 * - Single-voice DX7 dumps (163 bytes: F0 43 0n 00 01 1B ... cs F7) or raw 155/156 bytes
 * - Multi-message .syx streams (scans for DX7 bulk/voice blocks, safely skipping
 *   DX7II ACED / performance SysEx messages so hybrid cartridges still load)
 *
 * Unpacked voice layout matches MSFA / Dexed (156 bytes):
 *   0..125 : 6 operators * 21 bytes (op 0 = OP6 ... op 5 = OP1)
 *            [0..3] R1..R4, [4..7] L1..L4, [8] BP, [9] LD, [10] RD,
 *            [11] LC, [12] RC, [13] RS, [14] AMS, [15] KVS, [16] OL,
 *            [17] mode (0=ratio, 1=fixed), [18] coarse, [19] fine, [20] detune (0..14)
 * 126..133 : Pitch EG R1..R4, L1..L4
 *      134 : Algorithm (0..31)
 *      135 : Feedback (0..7)
 *      136 : Osc Key Sync (0..1)
 * 137..143 : LFO Speed, Delay, PMD, AMD, Sync, Wave, Pitch Mod Sens
 *      144 : Transpose (0..48, 24 = C3 / 0 st)
 * 145..154 : 10-byte ASCII voice name
 *      155 : Operator on/off bitmask (0x3f = all 6 on)
 */

export const PACKED_VOICE_SIZE = 128;
export const UNPACKED_VOICE_SIZE = 156;
export const BULK_DATA_SIZE = 32 * PACKED_VOICE_SIZE; // 4096
export const BULK_SYSEX_SIZE = 4104;
export const SINGLE_SYSEX_SIZE = 163;

function normParam(value, max) {
  if (value <= max) return value;
  return Math.floor((value / 255) * max);
}

export function sysexChecksum(bytes, offset = 0, length = bytes.length - offset) {
  let sum = 0;
  for (let i = 0; i < length; i++) {
    sum -= bytes[offset + i];
  }
  return sum & 0x7f;
}

export function normalizeVoiceName(bytes, offset = 0) {
  let out = '';
  for (let i = 0; i < 10; i++) {
    let c = (bytes[offset + i] ?? 32) & 0x7f;
    if (c === 92) c = 89; // yen -> 'Y'
    else if (c === 126) c = 62; // >> -> '>'
    else if (c === 127) c = 60; // << -> '<'
    else if (c < 32 || c > 126) c = 32;
    out += String.fromCharCode(c);
  }
  return out;
}

/**
 * Unpack one 128-byte packed DX7 bulk voice into a 156-byte MSFA/Dexed program.
 */
export function unpackVoice(packed, offset = 0) {
  const out = new Uint8Array(UNPACKED_VOICE_SIZE);

  for (let op = 0; op < 6; op++) {
    const pp = offset + op * 17;
    const up = op * 21;

    for (let i = 0; i < 11; i++) {
      out[up + i] = normParam(packed[pp + i] & 0x7f, 99);
    }

    const curves = packed[pp + 11] & 0x0f;
    out[up + 11] = curves & 0x03; // left curve
    out[up + 12] = (curves >> 2) & 0x03; // right curve

    const detRs = packed[pp + 12] & 0x7f;
    out[up + 13] = detRs & 0x07; // rate scaling

    const kvsAms = packed[pp + 13] & 0x1f;
    out[up + 14] = kvsAms & 0x03; // amp mod sens
    out[up + 15] = (kvsAms >> 2) & 0x07; // key vel sens

    out[up + 16] = normParam(packed[pp + 14] & 0x7f, 99); // output level

    const fcMode = packed[pp + 15] & 0x3f;
    out[up + 17] = fcMode & 0x01; // osc mode (0=ratio, 1=fixed)
    out[up + 18] = (fcMode >> 1) & 0x1f; // freq coarse (0..31)
    out[up + 19] = normParam(packed[pp + 16] & 0x7f, 99); // freq fine (0..99)
    out[up + 20] = Math.min(14, (detRs >> 3) & 0x0f); // detune (0..14)
  }

  // Pitch EG R1..R4, L1..L4
  for (let i = 0; i < 8; i++) {
    out[126 + i] = normParam(packed[offset + 102 + i] & 0x7f, 99);
  }

  out[134] = packed[offset + 110] & 0x1f; // algorithm (0..31)

  const oksFb = packed[offset + 111] & 0x0f;
  out[135] = oksFb & 0x07; // feedback (0..7)
  out[136] = (oksFb >> 3) & 0x01; // osc key sync

  out[137] = normParam(packed[offset + 112] & 0x7f, 99); // LFO speed
  out[138] = normParam(packed[offset + 113] & 0x7f, 99); // LFO delay
  out[139] = normParam(packed[offset + 114] & 0x7f, 99); // LFO pitch mod depth
  out[140] = normParam(packed[offset + 115] & 0x7f, 99); // LFO amp mod depth

  const lpmsLfwLks = packed[offset + 116] & 0x7f;
  out[141] = lpmsLfwLks & 0x01; // LFO sync
  out[142] = Math.min(5, (lpmsLfwLks >> 1) & 0x07); // LFO wave
  out[143] = (lpmsLfwLks >> 4) & 0x07; // pitch mod sens

  out[144] = Math.min(48, packed[offset + 117] & 0x7f); // transpose (24 = 0 st)

  for (let i = 0; i < 10; i++) {
    out[145 + i] = packed[offset + 118 + i] & 0x7f;
  }

  out[155] = 0x3f; // all 6 operators enabled
  return out;
}

/**
 * Normalize a 155- or 156-byte unpacked single-voice buffer into a clean 156-byte program.
 */
export function normalizeUnpackedVoice(raw, offset = 0) {
  const out = new Uint8Array(UNPACKED_VOICE_SIZE);
  for (let op = 0; op < 6; op++) {
    const up = op * 21;
    const sp = offset + up;
    for (let i = 0; i < 11; i++) out[up + i] = normParam(raw[sp + i] & 0x7f, 99);
    out[up + 11] = raw[sp + 11] & 0x03;
    out[up + 12] = raw[sp + 12] & 0x03;
    out[up + 13] = raw[sp + 13] & 0x07;
    out[up + 14] = raw[sp + 14] & 0x03;
    out[up + 15] = raw[sp + 15] & 0x07;
    out[up + 16] = normParam(raw[sp + 16] & 0x7f, 99);
    out[up + 17] = raw[sp + 17] & 0x01;
    out[up + 18] = raw[sp + 18] & 0x1f;
    out[up + 19] = normParam(raw[sp + 19] & 0x7f, 99);
    out[up + 20] = Math.min(14, raw[sp + 20] & 0x0f);
  }
  for (let i = 0; i < 8; i++) out[126 + i] = normParam(raw[offset + 126 + i] & 0x7f, 99);
  out[134] = raw[offset + 134] & 0x1f;
  out[135] = raw[offset + 135] & 0x07;
  out[136] = raw[offset + 136] & 0x01;
  out[137] = normParam(raw[offset + 137] & 0x7f, 99);
  out[138] = normParam(raw[offset + 138] & 0x7f, 99);
  out[139] = normParam(raw[offset + 139] & 0x7f, 99);
  out[140] = normParam(raw[offset + 140] & 0x7f, 99);
  out[141] = raw[offset + 141] & 0x01;
  out[142] = Math.min(5, raw[offset + 142] & 0x07);
  out[143] = raw[offset + 143] & 0x07;
  out[144] = Math.min(48, raw[offset + 144] & 0x7f);
  for (let i = 0; i < 10; i++) out[145 + i] = raw[offset + 145 + i] & 0x7f;
  out[155] = raw.length - offset >= 156 ? (raw[offset + 155] & 0x3f) || 0x3f : 0x3f;
  return out;
}

/**
 * Parse a .syx binary (Uint8Array or ArrayBuffer) into an array of decoded voices.
 * Handles 32-voice bulk dumps, single-voice dumps, multi-message DX7/DX7II streams,
 * and raw headerless 4096-byte or 155-byte dumps.
 */
export function parseSysexCartridge(input, fileName = 'cartridge.syx') {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 155) {
    throw new Error(`File too small (${bytes.length} bytes) to be a DX7 SysEx cartridge`);
  }

  const voices = [];
  let checksumOk = true;
  let format = 'unknown';

  // Scan SysEx messages F0 ... F7
  if (bytes[0] === 0xf0) {
    let pos = 0;
    while (pos < bytes.length) {
      while (pos < bytes.length && bytes[pos] !== 0xf0) pos++;
      if (pos >= bytes.length) break;

      let end = pos + 1;
      while (end < bytes.length && bytes[end] !== 0xf7) end++;
      if (end >= bytes.length) break;

      const msgLen = end - pos + 1;
      const isYamaha = bytes[pos + 1] === 0x43;

      // 32-voice DX7 bulk dump: F0 43 0n 09 20 00 <4096 bytes> <cs> F7 (4104 bytes)
      if (msgLen === BULK_SYSEX_SIZE && isYamaha && bytes[pos + 3] === 0x09) {
        format = 'dx7-bulk-32';
        const expected = sysexChecksum(bytes, pos + 6, BULK_DATA_SIZE);
        if (expected !== bytes[pos + 4102]) checksumOk = false;
        for (let i = 0; i < 32; i++) {
          const data = unpackVoice(bytes, pos + 6 + i * PACKED_VOICE_SIZE);
          voices.push({
            index: voices.length,
            name: normalizeVoiceName(data, 145).trim() || `Voice ${voices.length + 1}`,
            rawName: normalizeVoiceName(data, 145),
            data,
          });
        }
      }
      // Single-voice DX7 dump: F0 43 0n 00 01 1B <155 bytes> <cs> F7 (163 bytes)
      else if (msgLen === SINGLE_SYSEX_SIZE && isYamaha && bytes[pos + 3] === 0x00) {
        format = 'dx7-single';
        const expected = sysexChecksum(bytes, pos + 6, 155);
        if (expected !== bytes[pos + 161]) checksumOk = false;
        const data = normalizeUnpackedVoice(bytes, pos + 6);
        voices.push({
          index: voices.length,
          name: normalizeVoiceName(data, 145).trim() || `Voice ${voices.length + 1}`,
          rawName: normalizeVoiceName(data, 145),
          data,
        });
      }

      pos = end + 1;
    }
  }

  // Fallback for headerless 4096-byte (32-voice) or 155/156-byte (1-voice) dumps
  if (voices.length === 0) {
    if (bytes.length >= BULK_DATA_SIZE) {
      format = 'raw-bulk-32';
      checksumOk = false;
      const start = bytes[0] === 0xf0 && bytes.length >= BULK_DATA_SIZE + 6 ? 6 : 0;
      for (let i = 0; i < 32; i++) {
        const data = unpackVoice(bytes, start + i * PACKED_VOICE_SIZE);
        voices.push({
          index: i,
          name: normalizeVoiceName(data, 145).trim() || `Voice ${i + 1}`,
          rawName: normalizeVoiceName(data, 145),
          data,
        });
      }
    } else if (bytes.length === 155 || bytes.length === 156) {
      format = 'raw-single';
      checksumOk = false;
      const data = normalizeUnpackedVoice(bytes, 0);
      voices.push({
        index: 0,
        name: normalizeVoiceName(data, 145).trim() || 'Voice 1',
        rawName: normalizeVoiceName(data, 145),
        data,
      });
    } else {
      throw new Error('Unrecognized DX7 SysEx format (expected 4104-byte 32-voice or 163-byte single-voice .syx)');
    }
  }

  return {
    fileName,
    format,
    checksumOk,
    voices,
  };
}

/**
 * Summarize an unpacked 156-byte voice for display/debugging.
 */
export function describeVoice(patch) {
  const name = normalizeVoiceName(patch, 145).trim();
  const algorithm = (patch[134] & 0x1f) + 1;
  const feedback = patch[135] & 7;
  const oscSync = Boolean(patch[136] & 1);
  const transpose = patch[144] - 24;
  const ops = [];
  for (let op = 0; op < 6; op++) {
    const off = op * 21;
    const mode = patch[off + 17] ? 'fixed' : 'ratio';
    const coarse = patch[off + 18];
    const fine = patch[off + 19];
    const level = patch[off + 16];
    const freqLabel =
      mode === 'fixed'
        ? `${Math.pow(10, (coarse & 3) + fine / 100).toFixed(2)} Hz`
        : `${((coarse === 0 ? 0.5 : coarse) * (1 + fine / 100)).toFixed(2)}×`;
    ops.push({
      op: 6 - op,
      level,
      mode,
      coarse,
      fine,
      detune: patch[off + 20] - 7,
      freqLabel,
    });
  }
  return { name, algorithm, feedback, oscSync, transpose, ops };
}

/**
 * Build a clean-room 156-byte unpacked DX7 patch from friendly parameters.
 */
export function buildUnpackedVoice({
  name = 'INIT VOICE',
  algorithm = 1,
  feedback = 0,
  oscSync = 1,
  transpose = 0,
  lfo = {},
  pitchEg = { r: [99, 99, 99, 99], l: [50, 50, 50, 50] },
  ops = [],
}) {
  const out = new Uint8Array(UNPACKED_VOICE_SIZE);
  // Default all 6 ops silent
  for (let i = 0; i < 6; i++) {
    const off = i * 21;
    out[off + 0] = 99; out[off + 1] = 99; out[off + 2] = 99; out[off + 3] = 99;
    out[off + 4] = 99; out[off + 5] = 99; out[off + 6] = 99; out[off + 7] = 0;
    out[off + 18] = 1; // coarse 1
    out[off + 20] = 7; // detune 0
  }
  for (const spec of ops) {
    // spec.op is 1..6; unpacked index is 6 - spec.op
    const idx = 6 - spec.op;
    if (idx < 0 || idx > 5) continue;
    const off = idx * 21;
    const r = spec.r ?? [99, 99, 99, 99];
    const l = spec.l ?? [99, 99, 99, 0];
    for (let k = 0; k < 4; k++) {
      out[off + k] = r[k];
      out[off + 4 + k] = l[k];
    }
    out[off + 8] = spec.bp ?? 0;
    out[off + 9] = spec.ld ?? 0;
    out[off + 10] = spec.rd ?? 0;
    out[off + 11] = spec.lc ?? 0;
    out[off + 12] = spec.rc ?? 0;
    out[off + 13] = spec.rs ?? 0;
    out[off + 14] = spec.ams ?? 0;
    out[off + 15] = spec.kvs ?? 0;
    out[off + 16] = spec.ol ?? 0;
    out[off + 17] = spec.fixed ? 1 : 0;
    out[off + 18] = spec.coarse ?? 1;
    out[off + 19] = spec.fine ?? 0;
    out[off + 20] = Math.max(0, Math.min(14, (spec.detune ?? 0) + 7));
  }
  for (let k = 0; k < 4; k++) {
    out[126 + k] = pitchEg.r[k];
    out[130 + k] = pitchEg.l[k];
  }
  out[134] = Math.max(0, Math.min(31, algorithm - 1));
  out[135] = Math.max(0, Math.min(7, feedback));
  out[136] = oscSync ? 1 : 0;
  out[137] = lfo.speed ?? 35;
  out[138] = lfo.delay ?? 0;
  out[139] = lfo.pmd ?? 0;
  out[140] = lfo.amd ?? 0;
  out[141] = lfo.sync ?? 1;
  out[142] = lfo.wave ?? 0;
  out[143] = lfo.pms ?? 3;
  out[144] = Math.max(0, Math.min(48, transpose + 24));
  const padded = String(name).padEnd(10, ' ').slice(0, 10);
  for (let i = 0; i < 10; i++) out[145 + i] = padded.charCodeAt(i) & 0x7f;
  out[155] = 0x3f;
  return out;
}

/**
 * Detect the optimal octave shift (-2..+1) so a DX7 patch plays at standard
 * concert pitch on GM/XG-transcribed MIDI files (like JR-SH .mid archives).
 * For example: Melodrama (transpose -12, sustaining OP1 at 4x) -> -1 oct;
 * Fuyu (transpose +12, carriers at 2x) -> -2 oct; KinzkHarp (-12, 2x) -> 0 oct.
 */
const CARRIER_MASKS = [
  0x28, 0x28, 0x24, 0x24, 0x2a, 0x2a, 0x28, 0x28,
  0x28, 0x24, 0x24, 0x28, 0x28, 0x28, 0x28, 0x20,
  0x20, 0x20, 0x26, 0x34, 0x36, 0x2e, 0x36, 0x3e,
  0x3e, 0x34, 0x34, 0x29, 0x3a, 0x39, 0x3e, 0x3f,
];

export function detectPatchOctaveShift(patch) {
  const alg = patch[134] & 0x1f;
  const mask = CARRIER_MASKS[alg] ?? 0x20;
  const transpose = patch[144] - 24;

  let bestWeight = -1;
  let dominantRatio = 1;

  for (let op = 0; op < 6; op++) {
    if (!(mask & (1 << op))) continue;
    const off = op * 21;
    const isFixed = patch[off + 17] !== 0;
    const ol = patch[off + 16];
    if (isFixed || ol < 40) continue;

    const l1 = patch[off + 4];
    const l2 = patch[off + 5];
    const l3 = patch[off + 6];
    const coarse = patch[off + 18];
    const fine = patch[off + 19];
    const ratio = (coarse === 0 ? 0.5 : coarse) * (1 + fine / 100);
    // Weight sustaining carriers more strongly than brief attack transients
    const weight = ol * (0.4 + (l1 * 0.2 + l2 * 0.5 + l3 * 0.3) / 100);
    if (weight > bestWeight) {
      bestWeight = weight;
      dominantRatio = ratio;
    }
  }

  if (bestWeight < 0 || dominantRatio <= 0) return 0;
  const effectiveSt = transpose + 12 * Math.log2(dominantRatio);
  const octShift = -Math.round(effectiveSt / 12);
  return Math.max(-2, Math.min(1, octShift)) || 0;
}

/**
 * Clean-room built-in DX7 voices (no copyrighted ROM data), concert-tuned to
 * 1x MIDI pitch so JR-SH melodies play authentically out of the box with zero setup.
 */
export const BUILTIN_DX7_VOICES = {
  // Shimmering Algorithm 2 bell chime (JR-SH1, JR-SH2, JR-SH5, JR-SH8)
  'sh-melodrama': buildUnpackedVoice({
    name: 'SH BELL   ',
    algorithm: 2,
    feedback: 7,
    oscSync: 1,
    transpose: -24, // Concert-tuned: OP1 (4x -> 1x) + OP3 (2x -> 0.5x warm bell body)
    ops: [
      { op: 6, ol: 79, fixed: true, coarse: 0, fine: 64, detune: 0, r: [96, 74, 10, 31], l: [99, 91, 0, 0], kvs: 0 },
      { op: 5, ol: 85, coarse: 12, fine: 0, detune: -6, r: [82, 26, 10, 27], l: [99, 90, 0, 0], kvs: 2 },
      { op: 4, ol: 75, coarse: 6, fine: 0, detune: -6, r: [84, 24, 10, 29], l: [98, 97, 36, 0], kvs: 3 },
      { op: 3, ol: 99, coarse: 2, fine: 0, detune: -6, r: [99, 40, 10, 40], l: [99, 28, 0, 0], kvs: 2 },
      { op: 2, ol: 80, coarse: 4, fine: 0, detune: 6, r: [99, 48, 10, 14], l: [99, 80, 58, 0], kvs: 2 },
      { op: 1, ol: 99, coarse: 4, fine: 0, detune: 6, r: [99, 32, 12, 42], l: [98, 75, 0, 0], kvs: 3 },
    ],
  }),
  // Plucked metallic Algorithm 3 koto/harp (JR-SH3, JR-SH3-3 Tokyo, JR-SH7-3)
  'sh-kinzkharp': buildUnpackedVoice({
    name: 'SH HARP   ',
    algorithm: 3,
    feedback: 7,
    oscSync: 1,
    transpose: -12, // OP4 (2x) + OP1 (2x) -> exact 1x concert pitch
    ops: [
      { op: 6, ol: 97, coarse: 14, fine: 0, detune: 1, r: [95, 48, 28, 24], l: [92, 76, 0, 0], kvs: 3 },
      { op: 5, ol: 74, coarse: 6, fine: 0, detune: 4, r: [95, 35, 23, 28], l: [99, 70, 0, 0], kvs: 2 },
      { op: 4, ol: 99, coarse: 2, fine: 0, detune: -6, r: [62, 99, 23, 39], l: [68, 99, 0, 0], kvs: 2 },
      { op: 3, ol: 90, coarse: 16, fine: 0, detune: -5, r: [95, 48, 28, 24], l: [93, 78, 0, 0], kvs: 2 },
      { op: 2, ol: 72, coarse: 6, fine: 0, detune: -2, r: [95, 35, 23, 28], l: [99, 70, 0, 0], kvs: 1 },
      { op: 1, ol: 95, coarse: 2, fine: 0, detune: 0, r: [99, 99, 23, 39], l: [99, 99, 0, 0], kvs: 2 },
    ],
  }),
  // Crystalline Algorithm 15 metallic bell (Fuyu-style sparkle)
  'sh-fuyu': buildUnpackedVoice({
    name: 'SH CRYSTAL',
    algorithm: 15,
    feedback: 7,
    oscSync: 0,
    transpose: -12, // OP3 (2x) + OP1 (2x) -> exact 1x concert pitch
    ops: [
      { op: 6, ol: 71, coarse: 7, fine: 0, detune: -6, r: [99, 36, 10, 18], l: [99, 98, 94, 0], kvs: 1 },
      { op: 5, ol: 77, fixed: true, coarse: 0, fine: 70, detune: -5, r: [99, 36, 10, 14], l: [99, 98, 94, 0], kvs: 0 },
      { op: 4, ol: 73, fixed: true, coarse: 0, fine: 54, detune: 6, r: [99, 36, 10, 10], l: [99, 98, 98, 0], kvs: 0 },
      { op: 3, ol: 97, coarse: 2, fine: 0, detune: 6, r: [99, 26, 8, 41], l: [99, 0, 0, 0], kvs: 1 },
      { op: 2, ol: 66, coarse: 7, fine: 2, detune: -6, r: [99, 36, 10, 22], l: [99, 0, 0, 0], kvs: 1 },
      { op: 1, ol: 97, coarse: 2, fine: 0, detune: 0, r: [99, 44, 10, 48], l: [99, 0, 0, 0], kvs: 1 },
    ],
  }),
  // Warm 1989 DX7 tine electric piano
  'fm-tine-ep': buildUnpackedVoice({
    name: 'FM TINE EP',
    algorithm: 5,
    feedback: 6,
    oscSync: 1,
    ops: [
      { op: 6, ol: 78, coarse: 14, fine: 0, detune: 2, r: [96, 56, 20, 48], l: [99, 70, 0, 0], kvs: 5, bp: 54, rd: 25, rc: 0 },
      { op: 5, ol: 84, coarse: 1, fine: 0, detune: 3, r: [96, 24, 18, 52], l: [99, 86, 0, 0], kvs: 2 },
      { op: 4, ol: 84, coarse: 1, fine: 0, detune: -2, r: [96, 30, 16, 48], l: [99, 82, 0, 0], kvs: 4, bp: 54, rd: 20, rc: 0 },
      { op: 3, ol: 98, coarse: 1, fine: 0, detune: -3, r: [99, 22, 16, 50], l: [99, 88, 0, 0], kvs: 2 },
      { op: 2, ol: 82, coarse: 1, fine: 0, detune: 0, r: [96, 38, 16, 48], l: [99, 76, 0, 0], kvs: 5, bp: 54, rd: 22, rc: 0 },
      { op: 1, ol: 99, coarse: 1, fine: 0, detune: 0, r: [99, 24, 18, 52], l: [99, 88, 0, 0], kvs: 2 },
    ],
  }),
};
