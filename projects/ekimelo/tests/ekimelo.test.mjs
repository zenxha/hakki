import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { encodeMidi, decodeMidi, midiToName, nameToMidi, midiToFreq } from '../src/midi.js';
import { MELODIES_LIST, MELODIES_BY_ID } from '../src/melodies.js';
import { STATIONS, STATIONS_BY_ID, ERAS, getStationEntryForEra } from '../src/stations.js';
import { SYNTH_PRESETS, SYNTH_PRESETS_BY_ID } from '../src/synth.js';
import {
  parseSysexCartridge,
  sysexChecksum,
  describeVoice,
  detectPatchOctaveShift,
  buildUnpackedVoice,
  BUILTIN_DX7_VOICES,
  BULK_SYSEX_SIZE,
} from '../src/dx7/sysex.js';
import { Dx7SynthEngine, renderNotesOffline } from '../src/dx7/engine.js';
import {
  project,
  coordsToSvgPath,
  TOKYO_BAY_POLYGON,
  RECLAIMED_ISLANDS,
  TOKYO_RIVERS,
  TOKYO_PARKS,
  GEO_LABELS,
} from '../src/geography.js';
import {
  evaluateAtmosphere,
  contrastRatio,
  formatClockHour,
  getServiceSchedule,
} from '../src/atmosphere.js';
import { buildTrack, sampleTrack, TokyoTrainFleet } from '../src/trains.js';
import { decodePolyline, stitchRailSegments } from '../src/map.js';
import { TokyoParticleLayer } from '../src/particles.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIDIS_DIR = path.resolve(__dirname, '..', 'midis');

test('MIDI note helpers convert cleanly', () => {
  assert.equal(nameToMidi('A4'), 69);
  assert.equal(nameToMidi('C4'), 60);
  assert.equal(nameToMidi('Bb5'), 82);
  assert.equal(nameToMidi('F#5'), 78);
  assert.equal(midiToName(60), 'C4');
  assert.equal(midiToName(69), 'A4');
  assert.ok(Math.abs(midiToFreq(69) - 440) < 1e-9);
});

test('All 44 real .mid files exist, decode cleanly, trim leading silence, and round-trip', () => {
  const midiMelodies = MELODIES_LIST.filter((m) => m.midiFile !== null);
  assert.equal(midiMelodies.length, 44, `Expected 44 real MIDI files, got ${midiMelodies.length}`);

  for (const m of midiMelodies) {
    assert.ok(SYNTH_PRESETS_BY_ID[m.defaultSynth], `${m.id} has unknown defaultSynth ${m.defaultSynth}`);

    const filePath = path.join(MIDIS_DIR, m.midiFile);
    assert.ok(fs.existsSync(filePath), `Missing MIDI file: ${filePath}`);

    const bytes = new Uint8Array(fs.readFileSync(filePath));
    assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'MThd', `${m.midiFile} invalid MThd`);

    const decoded = decodeMidi(bytes, { trimLeadingSilence: true });
    assert.ok(decoded.notes.length >= 10, `${m.midiFile} decoded too few notes (${decoded.notes.length})`);
    assert.ok(decoded.durationSec > 1.5, `${m.midiFile} duration too short (${decoded.durationSec})`);
    assert.ok(decoded.notes[0].startSec <= 0.16, `${m.midiFile} leading silence was not trimmed (${decoded.notes[0].startSec}s)`);

    // Re-encode modified version & verify binary round-trip
    const reencoded = encodeMidi(decoded.notes, {
      bpm: decoded.bpm,
      pitchShift: -1,
      speedRatio: 1.05,
      trackName: m.titleEn,
    });
    const redecoded = decodeMidi(reencoded, { trimLeadingSilence: false });
    assert.equal(redecoded.notes.length, decoded.notes.length, `${m.midiFile} round-trip note count mismatch`);
    assert.equal(redecoded.notes[0].midi, decoded.notes[0].midi - 1, `${m.midiFile} pitchShift mismatch`);
  }
});

test('MIDI decoder handles SMF Format 1 multi-track files with running status', () => {
  const mthd = [
    0x4d, 0x54, 0x68, 0x64, 0x00, 0x00, 0x00, 0x06,
    0x00, 0x01, // Format 1
    0x00, 0x02, // 2 tracks
    0x01, 0xe0, // 480 TPQ
  ];
  const trk1Data = [0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, 0x00, 0xff, 0x2f, 0x00];
  const trk1 = [0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, trk1Data.length, ...trk1Data];
  const trk2Data = [
    0x00, 0x90, 72, 100,
    0x83, 0x60, 72, 0,
    0x00, 76, 105,
    0x83, 0x60, 76, 0,
    0x00, 0xff, 0x2f, 0x00,
  ];
  const trk2 = [0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, trk2Data.length, ...trk2Data];

  const parsed = decodeMidi(new Uint8Array([...mthd, ...trk1, ...trk2]), { trimLeadingSilence: false });
  assert.equal(parsed.format, 1);
  assert.equal(parsed.trackCount, 2);
  assert.equal(parsed.bpm, 120);
  assert.equal(parsed.notes.length, 2);
  assert.equal(parsed.notes[0].name, 'C5');
  assert.equal(parsed.notes[1].name, 'E5');
  assert.ok(Math.abs(parsed.notes[0].durationSec - 0.5) < 0.01);
});

test('Tokyo station archive has all 30 Yamanote stations + valid melody/synth links', () => {
  const yamanote = STATIONS.filter((s) => s.yamanoteIndex !== null);
  assert.equal(yamanote.length, 30, 'Yamanote Line must have all 30 stations');

  const indices = new Set(yamanote.map((s) => s.yamanoteIndex));
  assert.equal(indices.size, 30, 'Yamanote indices must be unique 0..29');

  for (const s of STATIONS) {
    assert.ok(s.history.length > 0, `Station ${s.id} has empty history`);
    for (const h of s.history) {
      assert.ok(MELODIES_BY_ID[h.melodyId], `Station ${s.id} references unknown melody ${h.melodyId}`);
      assert.ok(SYNTH_PRESETS_BY_ID[h.synth], `Station ${s.id} references unknown synth ${h.synth}`);
    }
    for (const era of ERAS) {
      const entry = getStationEntryForEra(s, era.id);
      assert.ok(entry, `Station ${s.id} returned null for era ${era.id}`);
    }
  }

  assert.equal(getStationEntryForEra(STATIONS_BY_ID.shinjuku, '1989').melodyId, 'shinjuku-1989');
  assert.equal(getStationEntryForEra(STATIONS_BY_ID.takadanobaba, '2008').melodyId, 'astro-boy-a');
  assert.equal(getStationEntryForEra(STATIONS_BY_ID.ebisu, '2008').melodyId, 'third-man');
  assert.equal(getStationEntryForEra(STATIONS_BY_ID.komagome, '2008').melodyId, 'sakura-sakura-a');
});

test('Synth preset catalog contains all 9 historic hardware variations (including DX7 Mark I)', () => {
  assert.equal(SYNTH_PRESETS.length, 9);
  assert.ok(SYNTH_PRESETS_BY_ID['dx7-mki']);
});

test('DX7 SysEx parser unpacks 32-voice bulk dumps, verifies checksums, and describes voices', () => {
  const bulk = new Uint8Array(BULK_SYSEX_SIZE);
  bulk.set([0xf0, 0x43, 0x00, 0x09, 0x20, 0x00], 0);
  // Write a synthetic packed voice at slot #26 (index 25): Algorithm 2, FB 7, transpose -12, name "Melodrama "
  const base = 6 + 25 * 128;
  // OP1 (index 5): R=[99,32,12,42] L=[98,75,0,0] OL=99 mode=0 coarse=4
  const op1 = base + 5 * 17;
  bulk.set([99, 32, 12, 42, 98, 75, 0, 0, 0, 0, 0, 0, 7 << 3, 3 << 2, 99, 4 << 1, 0], op1);
  bulk[base + 110] = 1; // Algorithm 2 (0-indexed 1)
  bulk[base + 111] = 7 | (1 << 3); // FB 7 + osc sync
  bulk[base + 117] = 12; // transpose -12 (12 - 24)
  const name = 'Melodrama ';
  for (let i = 0; i < 10; i++) bulk[base + 118 + i] = name.charCodeAt(i);
  bulk[4102] = sysexChecksum(bulk, 6, 4096);
  bulk[4103] = 0xf7;

  const cart = parseSysexCartridge(bulk, 'test.syx');
  assert.equal(cart.format, 'dx7-bulk-32');
  assert.equal(cart.checksumOk, true);
  assert.equal(cart.voices.length, 32);

  const info = describeVoice(cart.voices[25].data);
  assert.equal(info.name, 'Melodrama');
  assert.equal(info.algorithm, 2);
  assert.equal(info.feedback, 7);
  assert.equal(info.oscSync, true);
  assert.equal(info.transpose, -12);
  assert.equal(info.ops[5].op, 1);
  assert.equal(info.ops[5].coarse, 4);
  assert.equal(info.ops[5].level, 99);

  // Auto-octave detects -1 oct for Melodrama-style patches (transpose -12, sustaining 4x carrier -> +12 st)
  assert.equal(detectPatchOctaveShift(cart.voices[25].data), -1);
  // Built-in clean-room JR-SH voices are already concert-tuned (0 oct shift)
  for (const [id, voice] of Object.entries(BUILTIN_DX7_VOICES)) {
    assert.equal(detectPatchOctaveShift(voice), 0, `Built-in voice ${id} should be concert-tuned`);
  }
});

test('DX7 Mark I & Modern engines render accurate A4 tuning, match closely, and handle all 32 algorithms', () => {
  // Pure sine OP1 at 1x ratio on A4 (MIDI 69) -> 440 Hz
  const sine440 = buildUnpackedVoice({
    name: 'SINE 440',
    algorithm: 32,
    ops: [{ op: 1, ol: 99, coarse: 1, r: [99, 99, 99, 99], l: [99, 99, 99, 0] }],
  });
  const a4 = renderNotesOffline(
    [{ midi: 69, startSec: 0, durationSec: 0.4, velocity: 100 }],
    sine440,
    { sampleRate: 44100, engineMode: 'mark1', tailSec: 0 }
  );
  let zc = 0;
  for (let i = 4410; i < 4410 + 11025; i++) {
    if (a4[i - 1] <= 0 && a4[i] > 0) zc++;
  }
  assert.ok(Math.abs(zc / 0.25 - 440) <= 4, `Expected ~440 Hz, got ${zc / 0.25}`);

  // Mark I vs Modern correlation on built-in JR-SH voice
  const patch = BUILTIN_DX7_VOICES['sh-melodrama'];
  const notes = [{ midi: 72, startSec: 0, durationSec: 0.35, velocity: 100 }];
  const mk1 = renderNotesOffline(notes, patch, { sampleRate: 44100, engineMode: 'mark1', tailSec: 0.25 });
  const mod = renderNotesOffline(notes, patch, { sampleRate: 44100, engineMode: 'modern', tailSec: 0.25 });
  let dot = 0;
  let n1 = 0;
  let n2 = 0;
  for (let i = 0; i < mk1.length; i++) {
    assert.ok(Number.isFinite(mk1[i]) && Number.isFinite(mod[i]));
    dot += mk1[i] * mod[i];
    n1 += mk1[i] * mk1[i];
    n2 += mod[i] * mod[i];
  }
  const corr = dot / Math.sqrt(n1 * n2);
  assert.ok(corr > 0.99, `Expected Mark I vs Modern correlation > 0.99, got ${corr.toFixed(4)}`);

  // Smoke-test all 32 algorithms with max feedback in Mark I mode
  const engine = new Dx7SynthEngine(44100, 'mark1');
  const buf = new Float32Array(256);
  for (let alg = 0; alg < 32; alg++) {
    const p = new Uint8Array(patch);
    p[134] = alg;
    p[135] = 7;
    engine.loadPatch(p);
    engine.noteOn(64, 100);
    engine.render(buf, 256);
    let peak = 0;
    for (let i = 0; i < buf.length; i++) {
      assert.ok(Number.isFinite(buf[i]), `Non-finite sample on algorithm ${alg + 1}`);
      peak = Math.max(peak, Math.abs(buf[i]));
    }
    assert.ok(peak > 0.01, `Silent output on algorithm ${alg + 1}`);
  }
});

test('Real MLIT Tokyo rail geometry JSON covers all 33 stations and primary lines', () => {
  const railPath = path.resolve(__dirname, '..', 'data', 'tokyo-rail.json');
  assert.ok(fs.existsSync(railPath), 'Missing data/tokyo-rail.json');
  const rail = JSON.parse(fs.readFileSync(railPath, 'utf8'));
  for (const s of STATIONS) {
    const coord = rail.stations[s.id];
    assert.ok(Array.isArray(coord) && coord.length === 2, `Missing real coordinate for ${s.id}`);
    assert.ok(coord[0] > 139.6 && coord[0] < 139.9, `Longitude out of Tokyo range for ${s.id}`);
    assert.ok(coord[1] > 35.6 && coord[1] < 35.8, `Latitude out of Tokyo range for ${s.id}`);
  }
  assert.equal(rail.primary.JY.length, 30, 'Expected 30 Yamanote MLIT segments');
  assert.ok(rail.context.length > 400, 'Expected Central Tokyo context rail web');

  // Stitching bridges MLIT station platform gaps into seamless single lines
  assert.equal(stitchRailSegments(rail.primary.JY, rail.precision, { maxGapWorld: 20, closeLoop: true }).length, 1);
  assert.equal(stitchRailSegments(rail.primary.JC, rail.precision, { maxGapWorld: 20 }).length, 1);
  assert.equal(stitchRailSegments(rail.primary.JB, rail.precision, { maxGapWorld: 20 }).length, 1);
  assert.equal(stitchRailSegments(rail.primary.JK, rail.precision, { maxGapWorld: 20 }).length, 1);

  // Real OpenStreetMap Tokyo geography JSON (bay, islands, rivers, moats, parks)
  const geoPath = path.resolve(__dirname, '..', 'data', 'tokyo-geography.json');
  assert.ok(fs.existsSync(geoPath), 'Missing data/tokyo-geography.json');
  const geo = JSON.parse(fs.readFileSync(geoPath, 'utf8'));
  assert.ok(geo.water.length > 200, 'Expected real OSM Tokyo water polygons');
  assert.ok(geo.waterShores.length > 200, 'Expected real OSM Tokyo shoreline strokes');
  assert.ok(geo.parks.length > 100, 'Expected real OSM Tokyo park polygons');
});

test('Tokyo geography layer covers bay, islands, rivers, and parks with valid Tokyo coords', () => {
  assert.ok(TOKYO_BAY_POLYGON.length >= 10);
  assert.ok(RECLAIMED_ISLANDS.length >= 5);
  assert.ok(TOKYO_RIVERS.length >= 5);
  assert.ok(TOKYO_PARKS.length >= 6);
  assert.ok(GEO_LABELS.length >= 6);

  const bayPath = coordsToSvgPath(TOKYO_BAY_POLYGON, true);
  assert.ok(bayPath.startsWith('M') && bayPath.endsWith('Z'));

  // Imperial Palace projects near origin (0, 0)
  const palace = project(139.7528, 35.6852);
  assert.ok(Math.abs(palace.x) < 100 && Math.abs(palace.y) < 100);

  // Rivers flow downstream toward lower latitude / Tokyo Bay
  const sumida = TOKYO_RIVERS.find((r) => r.id === 'sumida');
  assert.ok(sumida);
  assert.ok(sumida.coords[0][1] > sumida.coords[sumida.coords.length - 1][1]);
});

test('24h solar atmosphere maintains crisp contrast across all 96 quarter-hours and drives Tokyo schedule', () => {
  for (let q = 0; q < 96; q++) {
    const h = q * 0.25;
    const atmo = evaluateAtmosphere(h);
    const ratio = contrastRatio(atmo.rgb.fg, atmo.rgb.bg);
    assert.ok(ratio >= 4.2, `Low fg/bg contrast ${ratio.toFixed(2)} at hour ${h}`);
  }

  assert.equal(evaluateAtmosphere(12.5).isLightTheme, true);
  assert.equal(evaluateAtmosphere(23.0).isLightTheme, false);
  assert.equal(formatClockHour(16.5), '16:30');
  assert.equal(formatClockHour(0.05), '00:03');

  // Tokyo rail service rhythm
  assert.equal(getServiceSchedule(2.5).mode, 'overnight');
  assert.equal(getServiceSchedule(2.5).jyCount, 0);
  assert.equal(getServiceSchedule(8.25).mode, 'rush-am');
  assert.ok(getServiceSchedule(8.25).jyCount >= 18);
  assert.equal(getServiceSchedule(13.0).mode, 'daytime');
  assert.equal(getServiceSchedule(18.5).mode, 'rush-pm');
  assert.equal(getServiceSchedule(23.5).mode, 'last-train');
});

test('Ambient Tokyo train fleet stitches MLIT tracks and adapts density to JST clock', () => {
  const railPath = path.resolve(__dirname, '..', 'data', 'tokyo-rail.json');
  const rail = JSON.parse(fs.readFileSync(railPath, 'utf8'));

  const jySegs = rail.primary.JY.map((enc) => decodePolyline(enc, rail.precision));
  const jyTrack = buildTrack(jySegs, project, true);
  assert.ok(jyTrack.length > 1200, `Expected full Yamanote track length, got ${jyTrack.length}`);
  const startPt = sampleTrack(jyTrack, 0);
  const wrapPt = sampleTrack(jyTrack, jyTrack.length);
  assert.ok(Math.hypot(startPt.x - wrapPt.x, startPt.y - wrapPt.y) < 1.5, 'Closed JY loop should wrap seamlessly');

  const stationWorldPos = new Map(
    STATIONS.map((s) => {
      const c = rail.stations[s.id];
      return [s.id, project(c[0], c[1])];
    })
  );

  let departures = 0;
  const fleet = new TokyoTrainFleet({
    railData: rail,
    decodePolyline,
    project,
    stations: STATIONS,
    stationWorldPos,
    onDeparture: () => { departures++; },
  });

  // Morning rush activates full fleet
  fleet.setHour(8.25);
  const activeRush = fleet.trains.filter((t) => fleet.isSlotActive(t)).length;
  assert.ok(activeRush >= 28, `Expected dense rush-hour fleet, got ${activeRush}`);

  // Stepping forward moves trains along tracks and eventually triggers station departures
  for (let i = 0; i < 400; i++) fleet.step(0.05, false);
  assert.ok(departures > 0, 'Expected trains to dwell and depart from stations');

  // Overnight maintenance puts passenger fleet to sleep
  fleet.setHour(2.5);
  const activeNight = fleet.trains.filter((t) => fleet.isSlotActive(t)).length;
  assert.equal(activeNight, 0);
});

test('TokyoParticleLayer manages river currents, bay glints, air specks, and restrained pulses', () => {
  const layer = new TokyoParticleLayer(null);
  assert.ok(layer.currents.length > 20, 'Expected flowing river current particles');
  assert.ok(layer.bayGlints.length > 10, 'Expected Tokyo Bay water glints');
  assert.ok(layer.airMotes.length > 8, 'Expected subtle seasonal air specks');

  layer.setAtmosphere(evaluateAtmosphere(17.1));
  layer.emitTrainDeparture({ x: 100, y: 20, line: 'JY' });
  layer.emitNoteOnset({ x: 100, y: 20, midi: 72, velocity: 108, isBell: false });
  // Immediate rapid note onset is throttled so rapid passages never strobe
  layer.emitNoteOnset({ x: 100, y: 20, midi: 76, velocity: 108, isBell: false });
  assert.equal(layer.ripples.length, 2);

  // Stepping past lifetime expires ephemeral ripples cleanly
  for (let i = 0; i < 60; i++) layer.step(0.05, false);
  assert.equal(layer.ripples.length, 0);
});
