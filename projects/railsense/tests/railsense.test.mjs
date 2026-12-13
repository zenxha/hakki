import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  decodePolyline,
  loadDataset,
  parseDataset,
  getBestTime,
  getBestTransfers,
  getOptimalRoute,
  traceRailwayPath,
  getLegGeometry,
} from '../src/data.js';
import {
  generateRound,
  getLinesFromStation,
  getStopsOnLine,
  gradeRoute,
  matchesStationQuery,
} from '../src/quiz.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../data');

let ds;

before(() => {
  ds = parseDataset({
    stationsDoc: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'stations.json'), 'utf8')),
    shapesDoc: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'shapes.json'), 'utf8')),
    metaDoc: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'meta.json'), 'utf8')),
    outMinBuf: fs.readFileSync(path.join(DATA_DIR, 'out_min.u16')),
    outXferBuf: fs.readFileSync(path.join(DATA_DIR, 'out_xfer.u8')),
    outRoutesBuf: fs.readFileSync(path.join(DATA_DIR, 'out_routes.u16')),
    outRoutesIdxBuf: fs.readFileSync(path.join(DATA_DIR, 'out_routes_idx.u32')),
    homeMinBuf: fs.readFileSync(path.join(DATA_DIR, 'home_min.u16')),
    homeXferBuf: fs.readFileSync(path.join(DATA_DIR, 'home_xfer.u8')),
  });
});

function findStation(id) {
  const s = ds.stations.find((st) => st.id === id);
  assert.ok(s, `Station ${id} should exist`);
  return s;
}

describe('railsense dataset & decoder', () => {
  it('loads 1,419 stations, 207 hubs, 179 railways, and N02-25 shapes', () => {
    assert.equal(ds.nStations, 1419);
    assert.equal(ds.nCandidates, 207);
    assert.equal(ds.railways.length, 179);
    assert.equal(ds.shapes.length, 179);
  });

  it('decodes polylines accurately', () => {
    // Standard Google polyline example: (38.5, -120.2), (40.7, -120.95), (43.252, -126.453)
    const pts = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    assert.equal(pts.length, 3);
    assert.ok(Math.abs(pts[0][1] - 38.5) < 1e-4);
    assert.ok(Math.abs(pts[0][0] - -120.2) < 1e-4);
  });

  it('decodes real Shinjuku -> Asakusa optimal route with N02-25 geometry', () => {
    const shinjuku = findStation('shinjuku');
    const asakusa = findStation('asakusa-tokyometro');
    const route = getOptimalRoute(ds, shinjuku.i, asakusa.i);

    assert.ok(route, 'Route should exist');
    assert.ok(route.minutes >= 15 && route.minutes <= 40, `Expected 15..40 min, got ${route.minutes}`);
    assert.ok(route.hops.length >= 1);
    assert.equal(route.hops[route.hops.length - 1].to, asakusa.i);

    for (const hop of route.hops) {
      const geom = getLegGeometry(ds, hop.railway, hop.from, hop.to);
      assert.ok(geom.length >= 2, 'Each hop should produce >= 2 geometry points');
    }
  });

  it('traces shortest arc on loop lines (Yamanote)', () => {
    const yamanote = ds.railways.find((r) => r.id === 'JR-East.Yamanote');
    assert.ok(yamanote && yamanote.loop);
    const shinjuku = findStation('shinjuku');
    const shibuya = findStation('shibuya');
    const traced = traceRailwayPath(ds, yamanote.i, shinjuku.i, shibuya.i);
    assert.ok(traced);
    assert.equal(traced.stops, 3, 'Shinjuku -> Yoyogi -> Harajuku -> Shibuya is 3 stops');
  });
});

describe('railsense quiz generator & grader', () => {
  it('generates valid Central and Greater Tokyo rounds deterministically', () => {
    let seed = 42;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };

    for (const area of ['central', 'tokyo']) {
      const round = generateRound(ds, { area, rng });
      assert.notEqual(round.origin, round.dest);
      assert.ok(round.dest < ds.nCandidates);
      assert.ok(round.optimal.minutes > 0);
      assert.ok(round.optimal.hops.length >= 1);
    }
  });

  it('awards 100 and delta 0 when player submits the exact optimal route', () => {
    const shinjuku = findStation('shinjuku');
    const asakusa = findStation('asakusa-tokyometro');
    const opt = getOptimalRoute(ds, shinjuku.i, asakusa.i);
    const legs = opt.hops.map((h) => ({ railway: h.railway, from: h.from, to: h.to, walk: h.walk }));

    const result = gradeRoute(ds, { origin: shinjuku.i, dest: asakusa.i, legs });
    assert.equal(result.valid, true);
    assert.equal(result.exactMatch, true);
    assert.equal(result.isOptimal, true);
    assert.equal(result.deltaMin, 0);
    assert.equal(result.score, 100);
    assert.equal(result.playerMinutes, opt.minutes);
  });

  it('scores a valid non-optimal detour higher in minutes than the optimal route', () => {
    const shinjuku = findStation('shinjuku');
    const tokyo = findStation('tokyo');
    const yamanote = ds.railways.find((r) => r.id === 'JR-East.Yamanote');
    const opt = getOptimalRoute(ds, shinjuku.i, tokyo.i);

    // Taking Yamanote all the way around instead of Chuo Rapid
    const result = gradeRoute(ds, {
      origin: shinjuku.i,
      dest: tokyo.i,
      legs: [{ railway: yamanote.i, from: shinjuku.i, to: tokyo.i }],
    });
    assert.equal(result.valid, true);
    assert.ok(result.playerMinutes >= opt.minutes);
    assert.ok(result.score <= 100 && result.score >= 0);
  });

  it('rejects disconnected or invalid legs', () => {
    const shinjuku = findStation('shinjuku');
    const asakusa = findStation('asakusa-tokyometro');
    const yamanote = ds.railways.find((r) => r.id === 'JR-East.Yamanote');

    const bad = gradeRoute(ds, {
      origin: shinjuku.i,
      dest: asakusa.i,
      legs: [{ railway: yamanote.i, from: shinjuku.i, to: asakusa.i }],
    });
    assert.equal(bad.valid, false);
  });

  it('queries station lines, stops, and bilingual search cleanly', () => {
    const shinjuku = findStation('shinjuku');
    const lines = getLinesFromStation(ds, shinjuku.i);
    assert.ok(lines.length >= 5);

    const stops = getStopsOnLine(ds, lines[0].i, shinjuku.i);
    assert.ok(stops.length >= 5);

    assert.equal(matchesStationQuery(shinjuku, 'shin'), true);
    assert.equal(matchesStationQuery(shinjuku, '新宿'), true);
    assert.equal(matchesStationQuery(shinjuku, 'osaka'), false);
  });
});

describe('railsense loadDataset', () => {
  it('rejects when a data file is missing instead of parsing the error page', async (t) => {
    t.mock.method(globalThis, 'fetch', async (url) => {
      const file = path.join(DATA_DIR, path.basename(String(url)));
      if (url.endsWith('/out_routes.u16') || !fs.existsSync(file)) {
        return new Response('<!DOCTYPE html><title>404</title>', { status: 404 });
      }
      return new Response(fs.readFileSync(file));
    });
    await assert.rejects(loadDataset('./data'), /out_routes\.u16 returned HTTP 404/);
  });
});
