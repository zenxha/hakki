/**
 * Quiz round generator, station/line helpers, and timetable-backed route grader.
 */

import {
  areWalkLinked,
  getBestTime,
  getBestTransfers,
  getOptimalRoute,
  traceRailwayPath,
} from './data.js';

const TRANSFER_PENALTY_MIN = 4;
const WALK_METERS_PER_MIN = 80;

/** Haversine distance in kilometers between two stations. */
export function stationDistanceKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const lat1 = a.lat * rad;
  const lat2 = b.lat * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Return railways serving `stationIdx`, sorted by prominence (number of hubs served). */
export function getLinesFromStation(ds, stationIdx) {
  const st = ds.stations[stationIdx];
  if (!st) return [];
  return st.railways
    .map((ri) => ds.railways[ri])
    .filter(Boolean)
    .sort((a, b) => b.stations.length - a.stations.length || a.i - b.i);
}

/** Estimated walking minutes between two linked stations (straight line at 80 m/min). */
export function walkMinutes(ds, a, b) {
  const km = stationDistanceKm(ds.stations[a], ds.stations[b]);
  return Math.max(1, Math.ceil((km * 1000) / WALK_METERS_PER_MIN));
}

/**
 * The fastest known route from `origin` to hub `dest`, or null.
 * The stored routes never start with a walk ("station complexes as endpoints, no walk"),
 * so also try walking from the origin to each linked station and taking that station's
 * stored route (e.g. 京成上野 → walk → 上野 → 品川). A walk at the start is not a transfer.
 */
export function getBestRoute(ds, origin, dest) {
  let best = getOptimalRoute(ds, origin, dest);
  for (const linked of ds.walkLinks?.[origin] ?? []) {
    if (linked === dest) continue; // the route must end on a train
    const via = getOptimalRoute(ds, linked, dest);
    if (!via || via.hops.length === 0) continue;
    const minutes = walkMinutes(ds, origin, linked) + via.minutes;
    if (best && minutes >= best.minutes) continue;
    const [first, ...rest] = via.hops;
    best = {
      minutes,
      transfers: via.transfers,
      hops: [{ ...first, from: linked, walk: true }, ...rest],
    };
  }
  return best;
}

/**
 * Every way to board a train from `stationIdx`: its own lines first, then the lines of
 * each walk-linked station (e.g. 馬喰町 → walk → 馬喰横山 → 都営新宿線).
 * Returns `Array<{ rail, from, walk, walkMin }>`, where `from` is the boarding station.
 * Not deduped by railway: boarding the same line at a linked station can be the better choice.
 */
export function getBoardingOptions(ds, stationIdx) {
  const options = getLinesFromStation(ds, stationIdx).map((rail) => ({
    rail,
    from: stationIdx,
    walk: false,
    walkMin: 0,
  }));
  for (const linked of ds.walkLinks?.[stationIdx] ?? []) {
    const walkMin = walkMinutes(ds, stationIdx, linked);
    for (const rail of getLinesFromStation(ds, linked)) {
      options.push({ rail, from: linked, walk: true, walkMin });
    }
  }
  return options;
}

/**
 * Return all other stations reachable on `railwayIdx` from `fromStationIdx`,
 * annotated with shortest stop count along the line (respecting loops).
 */
export function getStopsOnLine(ds, railwayIdx, fromStationIdx) {
  const rail = ds.railways[railwayIdx];
  if (!rail) return [];
  const seen = new Set([fromStationIdx]);
  const results = [];
  for (const sIdx of rail.stations) {
    if (seen.has(sIdx)) continue;
    seen.add(sIdx);
    const traced = traceRailwayPath(ds, railwayIdx, fromStationIdx, sIdx);
    if (!traced) continue;
    results.push({
      station: ds.stations[sIdx],
      stops: traced.stops,
      isHub: sIdx < ds.nCandidates,
    });
  }
  return results;
}

/**
 * Filter stations by query string (matches Japanese, English, or aliases, case-insensitive).
 */
export function matchesStationQuery(station, rawQuery) {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  if (station.ja.toLowerCase().includes(q)) return true;
  if (station.en.toLowerCase().includes(q)) return true;
  if (station.id.toLowerCase().includes(q)) return true;
  if (station.aliases?.some((a) => a.toLowerCase().includes(q))) return true;
  return false;
}

/**
 * Generate a single quiz round `{ origin, dest, optimal, area }`.
 * - `central`: major hubs within 10 km of Tokyo Station, 9-42 min, prefers 1-2 transfers.
 * - `tokyo`: stations within 22 km -> hubs within 22 km, 14-65 min, prefers 1-2 transfers.
 */
export function generateRound(ds, { area = 'central', rng = Math.random, excludePairs = new Set() } = {}) {
  const isCentral = area === 'central';
  const maxDist = isCentral ? 10.0 : 22.0;
  const minTime = isCentral ? 9 : 14;
  const maxTime = isCentral ? 42 : 65;

  const hubPool = [];
  const originPool = [];
  for (let i = 0; i < ds.nStations; i++) {
    const s = ds.stations[i];
    if (s.dist_km > maxDist) continue;
    if (i < ds.nCandidates) {
      hubPool.push(i);
      originPool.push(i);
    } else if (!isCentral && s.lines >= 1) {
      originPool.push(i);
    }
  }

  if (hubPool.length < 2) {
    throw new Error(`Not enough stations in pool for area=${area}`);
  }

  // Try up to 400 random samples to find a well-balanced pair
  let fallback = null;
  for (let attempt = 0; attempt < 400; attempt++) {
    const origin = originPool[Math.floor(rng() * originPool.length)];
    const dest = hubPool[Math.floor(rng() * hubPool.length)];
    if (origin === dest) continue;

    const key = `${origin}->${dest}`;
    if (excludePairs.has(key)) continue;

    const optimal = getBestRoute(ds, origin, dest);
    if (!optimal || optimal.hops.length === 0) continue;

    const { minutes, transfers } = optimal;
    if (minutes < minTime || minutes > maxTime) continue;
    if (transfers > 2) continue;

    // Avoid walking-only or ultra-trivial pairs
    const hasWalk = optimal.hops.some((h) => h.walk);
    if (hasWalk && attempt < 250) continue;

    const candidate = { origin, dest, optimal, area };
    if (!fallback) fallback = candidate;

    // Prefer pairs with 1-2 transfers (75% of the time) so it really tests transfer sense
    if (transfers >= 1 || rng() < 0.25) {
      return candidate;
    }
  }

  if (fallback) return fallback;
  throw new Error(`Could not generate a valid round for area=${area}`);
}

/**
 * Estimate duration in minutes for a single ride on `railwayIdx` from `from` to `to`.
 * Uses exact matrix lookup when the direct optimal route is a 1-hop ride on `railwayIdx`.
 */
export function estimateLegMinutes(ds, from, to, railwayIdx) {
  if (from === to) return 0;

  // If `to` is a hub, check whether the timetable-optimal route is a direct ride on this line
  if (to < ds.nCandidates) {
    const opt = getOptimalRoute(ds, from, to);
    if (opt && opt.hops.length === 1 && opt.hops[0].railway === railwayIdx) {
      return opt.minutes;
    }
  }

  const traced = traceRailwayPath(ds, railwayIdx, from, to);
  const directTime = getBestTime(ds, from, to);
  const distKm = stationDistanceKm(ds.stations[from], ds.stations[to]);
  const stops = traced ? traced.stops : Math.max(1, Math.round(distKm / 1.2));

  // Calibrated Tokyo rail heuristic: ~1.4 min/km + ~0.9 min/stop dwell
  const estimated = Math.max(2, Math.round(distKm * 1.4 + stops * 0.9));
  if (directTime !== null) {
    // A single-line ride can't be faster than the timetable-optimal time between the two stations
    return Math.max(directTime, estimated);
  }
  return estimated;
}

/** Check if player legs exactly match the optimal route hops. */
function matchesOptimal(legs, optimalHops) {
  if (legs.length !== optimalHops.length) return false;
  for (let i = 0; i < legs.length; i++) {
    if (legs[i].railway !== optimalHops[i].railway) return false;
    if (legs[i].from !== optimalHops[i].from) return false;
    if (legs[i].to !== optimalHops[i].to) return false;
    if (Boolean(legs[i].walk) !== Boolean(optimalHops[i].walk)) return false;
  }
  return true;
}

/**
 * Grade a player's submitted legs `Array<{ railway, from, to, walk? }>` against the optimal route.
 * A leg with `walk: true` starts with a walk from where the player is (the origin, or the
 * previous leg's end) to its `from` station, which must be walk-linked to it.
 */
export function gradeRoute(ds, { origin, dest, legs }) {
  if (!Array.isArray(legs) || legs.length === 0) {
    return { valid: false, error: 'Add at least one leg.' };
  }
  if (legs[legs.length - 1].to !== dest) {
    return { valid: false, error: 'Route must end at the destination station.' };
  }

  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    const prevEnd = i === 0 ? origin : legs[i - 1].to;
    if (leg.from !== prevEnd && !(leg.walk && areWalkLinked(ds, prevEnd, leg.from))) {
      return {
        valid: false,
        error: i === 0 ? 'Route must start at the origin station.' : 'Legs must connect continuously.',
      };
    }
    if (leg.from === leg.to) {
      return { valid: false, error: 'Each leg must move to a different station.' };
    }
    const onLine = ds.railwayStationSet[leg.railway];
    if (!onLine || !onLine.has(leg.from) || !onLine.has(leg.to)) {
      return { valid: false, error: 'Selected station is not on that line.' };
    }
  }

  const optimal = getBestRoute(ds, origin, dest);
  if (!optimal) {
    return { valid: false, error: 'No optimal route available for this pair.' };
  }

  const exactMatch = matchesOptimal(legs, optimal.hops);
  let playerMinutes;
  let playerTransfers = Math.max(0, legs.length - 1);

  if (exactMatch) {
    playerMinutes = optimal.minutes;
    playerTransfers = optimal.transfers;
  } else {
    let total = 0;
    let transfers = 0;
    for (let i = 0; i < legs.length; i++) {
      const prevEnd = i === 0 ? origin : legs[i - 1].to;
      const walked = legs[i].from !== prevEnd;
      if (walked) total += walkMinutes(ds, prevEnd, legs[i].from);
      total += estimateLegMinutes(ds, legs[i].from, legs[i].to, legs[i].railway);
      if (i > 0) {
        // Check if consecutive legs are actually a 0-transfer through-running pair
        // (never the case when the player walks between them)
        const combinedXfer = walked ? null : getBestTransfers(ds, legs[i - 1].from, legs[i].to);
        if (combinedXfer === 0 && legs[i - 1].railway !== legs[i].railway) {
          // Seated through-running: no transfer penalty
        } else {
          transfers += 1;
          total += TRANSFER_PENALTY_MIN;
        }
      }
    }
    playerMinutes = Math.max(optimal.minutes, total);
    playerTransfers = transfers;
  }

  const deltaMin = Math.max(0, playerMinutes - optimal.minutes);
  const isOptimal = deltaMin === 0 && playerTransfers <= optimal.transfers;

  // Clean 0..100 score: 100 for optimal, decays smoothly with extra minutes & transfers
  const extraXfer = Math.max(0, playerTransfers - optimal.transfers);
  const penalty = deltaMin * 4 + extraXfer * 6;
  const score = Math.max(0, Math.min(100, Math.round(100 - penalty)));

  return {
    valid: true,
    exactMatch,
    isOptimal,
    playerMinutes,
    playerTransfers,
    optimalMinutes: optimal.minutes,
    optimalTransfers: optimal.transfers,
    deltaMin,
    score,
    legs,
    optimalHops: optimal.hops,
  };
}
