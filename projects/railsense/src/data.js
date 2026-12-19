/**
 * Transit dataset loader, binary matrix reader, optimal route decoder,
 * and N02-25 track polyline geometry tracer for railsense.
 *
 * Pure ES module — works identically in the browser (fetch) and Node (fs).
 */

const SEATED_FLAG = 0x8000;
const WALK_FLAG = 0x4000;
const RAILWAY_MASK = 0x3fff;
const UINT16_NONE = 65535;
const UINT8_NONE = 255;
const POLYLINE_SCALE = 1e5;

/** Decode a Google-style precision-5 polyline (lat, lng) into [lng, lat] pairs. */
export function decodePolyline(text) {
  if (!text) return null;
  const values = [];
  let acc = 0;
  let shift = 0;
  for (let i = 0; i < text.length; i++) {
    const chunk = text.charCodeAt(i) - 63;
    if (chunk < 0 || chunk > 63) return null;
    acc += (chunk & 0x1f) * 2 ** shift;
    shift += 5;
    if (chunk < 0x20) {
      const half = Math.floor(acc / 2);
      values.push(acc % 2 === 1 ? -half - 1 : half);
      acc = 0;
      shift = 0;
    }
  }
  if (shift !== 0 || values.length % 2 !== 0) return null;
  const points = [];
  let lat = 0;
  let lng = 0;
  for (let k = 0; k < values.length; k += 2) {
    lat += values[k];
    lng += values[k + 1];
    points.push([lng / POLYLINE_SCALE, lat / POLYLINE_SCALE]);
  }
  return points;
}

function toU16(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const count = bytes.byteLength / 2;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Uint16Array(count);
  for (let i = 0; i < count; i++) out[i] = view.getUint16(i * 2, true);
  return out;
}

function toU32(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const count = bytes.byteLength / 4;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Uint32Array(count);
  for (let i = 0; i < count; i++) out[i] = view.getUint32(i * 4, true);
  return out;
}

function toU8(buf) {
  return buf instanceof Uint8Array ? buf : new Uint8Array(buf);
}

/** Parse pre-fetched JSON documents and binary buffers into a ready-to-query dataset. */
export function parseDataset({
  stationsDoc,
  shapesDoc,
  metaDoc,
  outMinBuf,
  outXferBuf,
  outRoutesBuf,
  outRoutesIdxBuf,
  homeMinBuf,
  homeXferBuf,
}) {
  const stations = stationsDoc.stations;
  const railways = stationsDoc.railways;
  const nStations = stationsDoc.n_stations;
  const nCandidates = stationsDoc.n_candidates;

  // Build fast lookup maps for station index -> position(s) on each railway
  const railwayStationSet = railways.map((r) => new Set(r.stations));

  // Decode N02-25 track shapes lazily or upfront (65 KB decodes in ~3 ms)
  const shapes = shapesDoc?.railways
    ? shapesDoc.railways.map((segList) => segList.map((enc) => (enc ? decodePolyline(enc) : null)))
    : null;

  const outRoutes = toU16(outRoutesBuf);
  const outRoutesIdx = toU32(outRoutesIdxBuf);

  return {
    nStations,
    nCandidates,
    stations,
    railways,
    railwayStationSet,
    shapes,
    meta: metaDoc || null,
    outMin: toU16(outMinBuf),
    outXfer: toU8(outXferBuf),
    outRoutes,
    outRoutesIdx,
    homeMin: homeMinBuf ? toU16(homeMinBuf) : null,
    homeXfer: homeXferBuf ? toU8(homeXferBuf) : null,
    walkLinks: buildWalkLinks(nStations, nCandidates, outRoutes, outRoutesIdx),
  };
}

/**
 * Derive the walking-transfer graph between differently-named stations
 * (e.g. 馬喰横山 ↔ 馬喰町) from the walk hops already encoded in `out_routes.u16`.
 * Links are undirected. Returns, for each station index, a sorted array of linked station indices.
 */
export function buildWalkLinks(nStations, nCandidates, outRoutes, outRoutesIdx) {
  const sets = new Map();
  const link = (a, b) => {
    if (a === b) return;
    if (!sets.has(a)) sets.set(a, new Set());
    if (!sets.has(b)) sets.set(b, new Set());
    sets.get(a).add(b);
    sets.get(b).add(a);
  };

  for (let c = 0; c < nCandidates; c++) {
    let pos = outRoutesIdx[c];
    const end = outRoutesIdx[c + 1];
    for (let origin = 0; origin < nStations && pos < end; origin++) {
      const count = outRoutes[pos++];
      let prev = origin;
      for (let h = 0; h < count; h++) {
        const word = outRoutes[pos++];
        if (word & WALK_FLAG) {
          const boarding = outRoutes[pos++];
          link(prev, boarding);
        }
        prev = outRoutes[pos++];
      }
    }
  }

  const links = Array.from({ length: nStations }, () => []);
  for (const [station, set] of sets) links[station] = [...set].sort((a, b) => a - b);
  return links;
}

/** Whether stations `a` and `b` are linked by a walking transfer. */
export function areWalkLinked(ds, a, b) {
  return ds.walkLinks?.[a]?.includes(b) ?? false;
}

/**
 * Fetch one dataset file and read its body as `kind` ('json' or 'arrayBuffer').
 * Throws on an HTTP error, so a missing binary is never parsed as a 404 page.
 */
async function fetchDataFile(url, kind) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} returned HTTP ${res.status}`);
  return res[kind]();
}

/** Fetch all dataset files from `baseUrl` in the browser. */
export async function loadDataset(baseUrl = './data') {
  const [
    stationsDoc,
    shapesDoc,
    metaDoc,
    outMinBuf,
    outXferBuf,
    outRoutesBuf,
    outRoutesIdxBuf,
    homeMinBuf,
    homeXferBuf,
  ] = await Promise.all([
    fetchDataFile(`${baseUrl}/stations.json`, 'json'),
    fetchDataFile(`${baseUrl}/shapes.json`, 'json'),
    fetchDataFile(`${baseUrl}/meta.json`, 'json'),
    fetchDataFile(`${baseUrl}/out_min.u16`, 'arrayBuffer'),
    fetchDataFile(`${baseUrl}/out_xfer.u8`, 'arrayBuffer'),
    fetchDataFile(`${baseUrl}/out_routes.u16`, 'arrayBuffer'),
    fetchDataFile(`${baseUrl}/out_routes_idx.u32`, 'arrayBuffer'),
    fetchDataFile(`${baseUrl}/home_min.u16`, 'arrayBuffer'),
    fetchDataFile(`${baseUrl}/home_xfer.u8`, 'arrayBuffer'),
  ]);

  return parseDataset({
    stationsDoc,
    shapesDoc,
    metaDoc,
    outMinBuf,
    outXferBuf,
    outRoutesBuf,
    outRoutesIdxBuf,
    homeMinBuf,
    homeXferBuf,
  });
}

/** Median timetable duration (minutes) from `from` to `to`, or null if unavailable. */
export function getBestTime(ds, from, to) {
  if (from === to) return 0;
  if (to < ds.nCandidates) {
    const v = ds.outMin[from * ds.nCandidates + to];
    return v === UINT16_NONE ? null : v;
  }
  if (from < ds.nCandidates && ds.homeMin) {
    const v = ds.homeMin[from * ds.nStations + to];
    return v === UINT16_NONE ? null : v;
  }
  return null;
}

/** Transfer count of the representative optimal journey from `from` to `to`, or null. */
export function getBestTransfers(ds, from, to) {
  if (from === to) return 0;
  if (to < ds.nCandidates) {
    const v = ds.outXfer[from * ds.nCandidates + to];
    return v === UINT8_NONE ? null : v;
  }
  if (from < ds.nCandidates && ds.homeXfer) {
    const v = ds.homeXfer[from * ds.nStations + to];
    return v === UINT8_NONE ? null : v;
  }
  return null;
}

/**
 * Decode the exact optimal route from any station `origin` to any hub `dest` (< nCandidates).
 * Returns `{ minutes, transfers, hops }` where each hop is `{ railway, from, to, seated, walk }`.
 */
export function getOptimalRoute(ds, origin, dest) {
  if (dest < 0 || dest >= ds.nCandidates) {
    throw new Error(`Destination ${dest} is not a candidate hub`);
  }
  if (origin < 0 || origin >= ds.nStations) {
    throw new Error(`Origin ${origin} out of range`);
  }
  const minutes = getBestTime(ds, origin, dest);
  const transfers = getBestTransfers(ds, origin, dest);
  if (origin === dest) {
    return { minutes: 0, transfers: 0, hops: [] };
  }
  if (minutes === null) {
    return null;
  }

  const start = ds.outRoutesIdx[dest];
  const end = ds.outRoutesIdx[dest + 1];
  let pos = start;
  const next = () => {
    if (pos >= end) throw new Error(`Truncated route block for candidate ${dest}`);
    return ds.outRoutes[pos++];
  };

  // Skip preceding stations in this candidate's block
  for (let s = 0; s < origin; s++) {
    const skip = next();
    for (let h = 0; h < skip; h++) {
      if (next() & WALK_FLAG) next();
      next();
    }
  }

  const count = next();
  const hops = [];
  let prev = origin;
  for (let h = 0; h < count; h++) {
    const word = next();
    const walk = (word & WALK_FLAG) !== 0;
    const seated = (word & SEATED_FLAG) !== 0;
    const from = walk ? next() : prev;
    const to = next();
    hops.push({ railway: word & RAILWAY_MASK, from, to, seated, walk });
    prev = to;
  }

  return { minutes, transfers: transfers ?? Math.max(0, hops.length - 1), hops };
}

/**
 * Find the shortest sequence of consecutive station-index pairs along `railwayIdx`
 * between `fromStation` and `toStation`, handling loop lines (e.g. Yamanote, Oedo).
 * Returns `{ stops, segments: Array<{ segIdx, reversed }> }` or null if not both on line.
 */
export function traceRailwayPath(ds, railwayIdx, fromStation, toStation) {
  const rail = ds.railways[railwayIdx];
  if (!rail) return null;
  const list = rail.stations;
  const n = list.length;
  if (n < 2) return null;

  const fromPositions = [];
  const toPositions = [];
  for (let i = 0; i < n; i++) {
    if (list[i] === fromStation) fromPositions.push(i);
    if (list[i] === toStation) toPositions.push(i);
  }
  if (fromPositions.length === 0 || toPositions.length === 0) return null;

  let best = null;
  const consider = (segments) => {
    if (!best || segments.length < best.length) best = segments;
  };

  for (const a of fromPositions) {
    for (const b of toPositions) {
      if (a === b) return { stops: 0, segments: [] };
      // Direct linear walk a -> b
      const linear = [];
      if (a < b) {
        for (let k = a; k < b; k++) linear.push({ segIdx: k, reversed: false });
      } else {
        for (let k = a - 1; k >= b; k--) linear.push({ segIdx: k, reversed: true });
      }
      consider(linear);

      // Wrap-around walk on loop lines (segment n-1 connects list[n-1] -> list[0])
      if (rail.loop && n > 2) {
        const wrapFwd = [];
        let cur = a;
        while (cur !== b) {
          wrapFwd.push({ segIdx: cur, reversed: false });
          cur = (cur + 1) % n;
        }
        consider(wrapFwd);

        const wrapBwd = [];
        cur = a;
        while (cur !== b) {
          const prev = (cur - 1 + n) % n;
          wrapBwd.push({ segIdx: prev, reversed: true });
          cur = prev;
        }
        consider(wrapBwd);
      }
    }
  }

  return best ? { stops: best.length, segments: best } : null;
}

/**
 * Return an ordered array of [lng, lat] points tracing N02-25 track geometry
 * for a single ride on `railwayIdx` from `fromStation` to `toStation`.
 */
export function getLegGeometry(ds, railwayIdx, fromStation, toStation) {
  const rail = ds.railways[railwayIdx];
  const traced = traceRailwayPath(ds, railwayIdx, fromStation, toStation);
  const railShapes = ds.shapes?.[railwayIdx];

  if (!rail || !traced || traced.segments.length === 0) {
    const a = ds.stations[fromStation];
    const b = ds.stations[toStation];
    return a && b ? [[a.lng, a.lat], [b.lng, b.lat]] : [];
  }

  const n = rail.stations.length;
  const points = [];
  for (const { segIdx, reversed } of traced.segments) {
    const raw = railShapes?.[segIdx];
    let segPts;
    if (raw && raw.length >= 2) {
      segPts = reversed ? [...raw].reverse() : raw;
    } else {
      const sA = ds.stations[rail.stations[segIdx]];
      const sB = ds.stations[rail.stations[(segIdx + 1) % n]];
      segPts = reversed ? [[sB.lng, sB.lat], [sA.lng, sA.lat]] : [[sA.lng, sA.lat], [sB.lng, sB.lat]];
    }
    for (let i = 0; i < segPts.length; i++) {
      if (points.length > 0 && i === 0) continue;
      points.push(segPts[i]);
    }
  }
  return points;
}
