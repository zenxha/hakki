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
  areWalkLinked,
  readWalks,
} from '../src/data.js';
import {
  generateRound,
  getBestRoute,
  getBoardingOptions,
  getLinesFromStation,
  getStopsOnLine,
  gradeRoute,
  matchesStationQuery,
  walkMinutes,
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

function findRailway(id) {
  const r = ds.railways.find((rail) => rail.id === id);
  assert.ok(r, `Railway ${id} should exist`);
  return r;
}

describe('railsense walking transfers', () => {
  it('links differently-named station complexes in both directions', () => {
    const bakuroYokoyama = findStation('bakuro-yokoyama').i;
    const bakurocho = findStation('bakurocho').i;
    const higashiNihombashi = findStation('higashi-nihombashi').i;
    const hamamatsucho = findStation('hamamatsucho').i;
    const monorail = findStation('monorail-hamamatsucho').i;

    for (const [a, b] of [
      [bakuroYokoyama, bakurocho],
      [bakuroYokoyama, higashiNihombashi],
      [bakurocho, higashiNihombashi],
      [hamamatsucho, monorail],
    ]) {
      assert.ok(areWalkLinked(ds, a, b), `${ds.stations[a].ja} -> ${ds.stations[b].ja}`);
      assert.ok(areWalkLinked(ds, b, a), `${ds.stations[b].ja} -> ${ds.stations[a].ja}`);
    }
    assert.equal(areWalkLinked(ds, findStation('shinjuku').i, findStation('tokyo').i), false);
  });

  it('links the walks kaname lists, including ones no stored route uses', () => {
    for (const [a, b] of [
      ['otemachi', 'tokyo'],
      ['shimbashi', 'shiodome'],
      ['ochanomizu', 'shin-ochanomizu'],
      ['naka-okachimachi', 'ueno-hirokoji'],
      ['tachikawa-kita', 'tachikawa-minami'],
      ['haneda-airport-terminal-1', 'haneda-airport-terminal-2'],
    ]) {
      assert.ok(areWalkLinked(ds, findStation(a).i, findStation(b).i), `${a} -> ${b}`);
      assert.ok(areWalkLinked(ds, findStation(b).i, findStation(a).i), `${b} -> ${a}`);
    }
  });

  it('takes walk minutes from the data', () => {
    const otemachi = findStation('otemachi').i;
    const tokyo = findStation('tokyo').i;
    assert.equal(walkMinutes(ds, otemachi, tokyo), 8);
    assert.equal(walkMinutes(ds, tokyo, otemachi), 8);
    const option = getBoardingOptions(ds, tokyo).find((o) => o.walk && o.from === otemachi);
    assert.equal(option.walkMin, 8);
  });

  it('refuses stations.json without walks', () => {
    assert.throws(() => readWalks([{ id: 'old', walks: [] }, { id: 'older' }]), /no walks for older/);
  });

  it('offers lines at walk-linked stations after the station’s own lines', () => {
    const hamamatsucho = findStation('hamamatsucho');
    const monorail = findStation('monorail-hamamatsucho');
    const monorailLine = findRailway('TokyoMonorail.HanedaAirport');
    const options = getBoardingOptions(ds, hamamatsucho.i);

    const own = options.filter((o) => !o.walk);
    assert.deepEqual(
      own.map((o) => o.rail.i),
      getLinesFromStation(ds, hamamatsucho.i).map((r) => r.i)
    );
    assert.ok(own.every((o) => o.from === hamamatsucho.i));

    const viaWalk = options.find((o) => o.walk && o.rail.i === monorailLine.i);
    assert.ok(viaWalk, 'Tokyo Monorail should be reachable by walking to モノレール浜松町');
    assert.equal(viaWalk.from, monorail.i);
    assert.ok(viaWalk.walkMin >= 1 && viaWalk.walkMin <= 8);
    assert.ok(options.findIndex((o) => o.walk) >= own.length, 'walk options come last');
  });

  it('grades the exact optimal route with a walk transfer as optimal', () => {
    // 秋葉原 → 天王洲アイル: 山手線 to 浜松町, walk to モノレール浜松町, 東京モノレール
    const akihabara = findStation('akihabara');
    const tennozu = findStation('tennozu-isle');
    const opt = getOptimalRoute(ds, akihabara.i, tennozu.i);
    assert.ok(opt.hops.some((h) => h.walk), 'fixture route should contain a walk hop');

    const legs = opt.hops.map((h) => ({ railway: h.railway, from: h.from, to: h.to, walk: h.walk }));
    const result = gradeRoute(ds, { origin: akihabara.i, dest: tennozu.i, legs });
    assert.equal(result.valid, true);
    assert.equal(result.exactMatch, true);
    assert.equal(result.deltaMin, 0);
    assert.equal(result.score, 100);
  });

  it('builds and grades 浅草 → 神保町 via the 東日本橋 → 馬喰横山 walk', () => {
    const asakusa = findStation('asakusa-tokyometro');
    const jimbocho = findStation('jimbocho');
    const higashiNihombashi = findStation('higashi-nihombashi');
    const bakuroYokoyama = findStation('bakuro-yokoyama');
    const asakusaLine = findRailway('Toei.Asakusa');
    const shinjukuLine = findRailway('Toei.Shinjuku');

    // The UI finds the 新宿線 as a walk option at 東日本橋
    const option = getBoardingOptions(ds, higashiNihombashi.i).find(
      (o) => o.rail.i === shinjukuLine.i
    );
    assert.ok(option && option.walk && option.from === bakuroYokoyama.i);

    const result = gradeRoute(ds, {
      origin: asakusa.i,
      dest: jimbocho.i,
      legs: [
        { railway: asakusaLine.i, from: asakusa.i, to: higashiNihombashi.i },
        { railway: shinjukuLine.i, from: bakuroYokoyama.i, to: jimbocho.i, walk: true },
      ],
    });
    assert.equal(result.valid, true);
    assert.equal(result.exactMatch, true);
    assert.equal(result.deltaMin, 0);
  });

  it('grades a walk from the origin by its real time when it beats the stored route', () => {
    // Stored 馬喰町 → 神保町 is 総武快速 → 丸ノ内線 → 半蔵門線 (22 min); walking to 馬喰横山
    // and riding the 新宿線 is far faster, and must not be clamped up to the stored time.
    const bakurocho = findStation('bakurocho');
    const bakuroYokoyama = findStation('bakuro-yokoyama');
    const jimbocho = findStation('jimbocho');
    const shinjukuLine = findRailway('Toei.Shinjuku');
    const stored = getOptimalRoute(ds, bakurocho.i, jimbocho.i);
    const best = getBestRoute(ds, bakurocho.i, jimbocho.i);
    assert.ok(best.minutes < stored.minutes, `walk-first ${best.minutes} < stored ${stored.minutes}`);

    const result = gradeRoute(ds, {
      origin: bakurocho.i,
      dest: jimbocho.i,
      legs: [{ railway: shinjukuLine.i, from: bakuroYokoyama.i, to: jimbocho.i, walk: true }],
    });
    assert.equal(result.valid, true);
    assert.equal(result.exactMatch, true);
    assert.equal(result.playerMinutes, best.minutes);
    assert.equal(result.optimalMinutes, best.minutes);
    assert.equal(result.playerTransfers, 0, 'walking from the origin is not a transfer');
  });

  it('uses a walk-first route as the answer when it is faster (京成上野 → 品川 via 上野)', () => {
    const keiseiUeno = findStation('keisei-ueno');
    const ueno = findStation('ueno');
    const shinagawa = findStation('shinagawa');
    const stored = getOptimalRoute(ds, keiseiUeno.i, shinagawa.i);
    const best = getBestRoute(ds, keiseiUeno.i, shinagawa.i);

    assert.ok(best.minutes < stored.minutes);
    assert.equal(best.hops[0].walk, true);
    assert.equal(best.hops[0].from, ueno.i);
    assert.equal(best.hops[best.hops.length - 1].to, shinagawa.i);

    // Taking the stored (slower) route is now graded as slower than the answer
    const storedLegs = stored.hops.map((h) => ({ railway: h.railway, from: h.from, to: h.to, walk: h.walk }));
    const result = gradeRoute(ds, { origin: keiseiUeno.i, dest: shinagawa.i, legs: storedLegs });
    assert.equal(result.valid, true);
    assert.equal(result.exactMatch, false);
    assert.ok(result.deltaMin > 0);
  });

  it('never returns a best route slower than the stored one', () => {
    for (let o = 0; o < ds.nCandidates; o += 7) {
      for (let d = 0; d < ds.nCandidates; d += 11) {
        if (o === d) continue;
        const stored = getOptimalRoute(ds, o, d);
        const best = getBestRoute(ds, o, d);
        if (!stored) continue;
        assert.ok(best.minutes <= stored.minutes);
      }
    }
  });

  it('rejects walks between stations that are not linked', () => {
    const akihabara = findStation('akihabara');
    const tennozu = findStation('tennozu-isle');
    const shinagawa = findStation('shinagawa');
    const yamanote = findRailway('JR-East.Yamanote');
    const monorailLine = findRailway('TokyoMonorail.HanedaAirport');
    const monorail = findStation('monorail-hamamatsucho');

    // Riding to 品川 and "walking" to モノレール浜松町 is not a real transfer
    const notLinked = gradeRoute(ds, {
      origin: akihabara.i,
      dest: tennozu.i,
      legs: [
        { railway: yamanote.i, from: akihabara.i, to: shinagawa.i },
        { railway: monorailLine.i, from: monorail.i, to: tennozu.i, walk: true },
      ],
    });
    assert.equal(notLinked.valid, false);

    // A linked pair still needs `walk: true` on the leg
    const hamamatsucho = findStation('hamamatsucho');
    const unflagged = gradeRoute(ds, {
      origin: akihabara.i,
      dest: tennozu.i,
      legs: [
        { railway: yamanote.i, from: akihabara.i, to: hamamatsucho.i },
        { railway: monorailLine.i, from: monorail.i, to: tennozu.i },
      ],
    });
    assert.equal(unflagged.valid, false);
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
