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

test('Synth preset catalog contains all 8 historic hardware variations', () => {
  assert.equal(SYNTH_PRESETS.length, 8);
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
