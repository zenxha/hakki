/**
 * Clock-driven ambient Tokyo train simulation on exact MLIT N02-25 tracks.
 * Stitches JY (Yamanote closed loop), JC (Chuo Rapid), JB (Chuo-Sobu),
 * and JK (Keihin-Tohoku) segments into arc-length-parameterized tracks,
 * runs inner/outer loop and bidirectional trains with JST headway density,
 * and emits subtle station departure callbacks.
 */

import { getServiceSchedule } from './atmosphere.js';

const LINE_SPECS = [
  { code: 'JY', closed: true, speed: 24, dwellSec: 0.85, maxTrains: 20 },
  { code: 'JC', closed: false, speed: 30, dwellSec: 0.65, maxTrains: 5 },
  { code: 'JB', closed: false, speed: 22, dwellSec: 0.70, maxTrains: 5 },
  { code: 'JK', closed: false, speed: 26, dwellSec: 0.70, maxTrains: 5 },
];

/**
 * Stitch ordered decoded polyline segments into a single arc-length-parameterized track.
 */
export function buildTrack(decodedSegments, projectFn, closed = false) {
  const pts = [];
  for (const seg of decodedSegments) {
    for (const [lng, lat] of seg) {
      const p = projectFn(lng, lat);
      const prev = pts[pts.length - 1];
      if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.25) {
        pts.push(p);
      }
    }
  }
  if (closed && pts.length > 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) > 0.5) {
      pts.push({ x: first.x, y: first.y });
    }
  }

  const cumLen = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    cumLen.push(total);
  }

  return { pts, cumLen, length: total, closed };
}

/**
 * Sample position { x, y, angle } at arc distance `dist` along a built track.
 */
export function sampleTrack(track, dist) {
  const { pts, cumLen, length, closed } = track;
  if (!pts.length || length <= 0) return { x: 0, y: 0, angle: 0 };

  let d = dist;
  if (closed) {
    d = ((d % length) + length) % length;
  } else {
    d = Math.max(0, Math.min(length, d));
  }

  // Binary search segment containing d
  let lo = 0;
  let hi = cumLen.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cumLen[mid] <= d) lo = mid;
    else hi = mid;
  }

  const segLen = cumLen[hi] - cumLen[lo];
  const t = segLen > 1e-6 ? (d - cumLen[lo]) / segLen : 0;
  const a = pts[lo];
  const b = pts[hi];
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    angle: Math.atan2(b.y - a.y, b.x - a.x),
  };
}

/**
 * Project station world points onto their nearest arc-length along a track.
 */
export function mapStationsToTrack(track, stations, stationWorldPos, lineCode) {
  const stops = [];
  for (const s of stations) {
    if (!s.lines.includes(lineCode)) continue;
    const pos = stationWorldPos.get(s.id);
    if (!pos) continue;

    let bestDist = 0;
    let bestErr = Infinity;
    for (let i = 0; i < track.pts.length; i++) {
      const err = Math.hypot(track.pts[i].x - pos.x, track.pts[i].y - pos.y);
      if (err < bestErr) {
        bestErr = err;
        bestDist = track.cumLen[i];
      }
    }
    if (bestErr < 18) {
      stops.push({ stationId: s.id, dist: bestDist, x: pos.x, y: pos.y });
    }
  }
  stops.sort((a, b) => a.dist - b.dist);
  return stops;
}

export class TokyoTrainFleet {
  constructor({ railData, decodePolyline, project, stations, stationWorldPos, onDeparture }) {
    this.tracks = {};
    this.stopsByLine = {};
    this.trains = [];
    this.onDeparture = onDeparture;
    this.decimalHour = 12.5;
    this.schedule = getServiceSchedule(this.decimalHour);

    const precision = railData?.precision ?? 5;
    const primary = railData?.primary || {};

    for (const spec of LINE_SPECS) {
      const segs = (primary[spec.code] || []).map((enc) => decodePolyline(enc, precision));
      if (!segs.length) continue;
      const track = buildTrack(segs, project, spec.closed);
      if (track.length < 20) continue;

      this.tracks[spec.code] = track;
      this.stopsByLine[spec.code] = mapStationsToTrack(track, stations, stationWorldPos, spec.code);

      // Pre-allocate deterministic train slots evenly spaced around the line
      for (let i = 0; i < spec.maxTrains; i++) {
        const dir = i % 2 === 0 ? 1 : -1;
        const frac = (i + (dir > 0 ? 0.13 : 0.61)) / spec.maxTrains;
        this.trains.push({
          id: `${spec.code}-${i}`,
          line: spec.code,
          slot: i,
          dir,
          dist: frac * track.length,
          speed: spec.speed * (0.94 + ((i * 7) % 11) * 0.012),
          dwellSec: spec.dwellSec,
          dwellLeft: 0,
          lastStopId: null,
          opacity: 0,
          x: 0,
          y: 0,
          angle: 0,
        });
      }
    }
  }

  setHour(decimalHour) {
    this.decimalHour = decimalHour;
    this.schedule = getServiceSchedule(decimalHour);
  }

  isSlotActive(train) {
    if (this.schedule.mode === 'overnight') return false;
    if (train.line === 'JY') {
      return train.slot < this.schedule.jyCount;
    }
    const perCommuterLine = Math.max(0, Math.round(this.schedule.commuterCount / 3));
    return train.slot < perCommuterLine;
  }

  findNearestStation(train) {
    const stops = this.stopsByLine[train.line];
    if (!stops || !stops.length) return null;
    let best = stops[0];
    let bestErr = Infinity;
    for (const st of stops) {
      const err = Math.abs(st.dist - train.dist);
      if (err < bestErr) {
        bestErr = err;
        best = st;
      }
    }
    return best.stationId;
  }

  step(dtSec, reducedMotion = false) {
    const dt = Math.min(0.08, Math.max(0, dtSec));
    const speedMul = reducedMotion ? 0 : (this.schedule.speedMul || 1);

    for (const train of this.trains) {
      const track = this.tracks[train.line];
      if (!track) continue;

      const active = this.isSlotActive(train);
      const targetOpacity = active ? 1 : 0;
      train.opacity += (targetOpacity - train.opacity) * Math.min(1, dt * 3.5);

      if (train.opacity < 0.01 && !active) continue;

      if (speedMul > 0) {
        if (train.dwellLeft > 0) {
          train.dwellLeft = Math.max(0, train.dwellLeft - dt);
          if (train.dwellLeft === 0 && active && train.lastStopId && this.onDeparture) {
            const stop = this.stopsByLine[train.line]?.find((s) => s.stationId === train.lastStopId);
            if (stop) {
              this.onDeparture({
                stationId: stop.stationId,
                x: stop.x,
                y: stop.y,
                line: train.line,
                dir: train.dir,
              });
            }
          }
        } else {
          const prevDist = train.dist;
          let nextDist = prevDist + train.dir * train.speed * speedMul * dt;
          if (track.closed) {
            nextDist = ((nextDist % track.length) + track.length) % track.length;
          } else if (nextDist >= track.length) {
            nextDist = track.length;
            train.dir = -1;
          } else if (nextDist <= 0) {
            nextDist = 0;
            train.dir = 1;
          }

          // Check if train just arrived at a station along this line
          const stops = this.stopsByLine[train.line] || [];
          for (const st of stops) {
            if (st.stationId === train.lastStopId) continue;
            const crossedForward = train.dir > 0 && prevDist < st.dist && nextDist >= st.dist;
            const crossedBackward = train.dir < 0 && prevDist > st.dist && nextDist <= st.dist;
            if (crossedForward || crossedBackward) {
              nextDist = st.dist;
              train.dwellLeft = train.dwellSec;
              train.lastStopId = st.stationId;
              break;
            }
          }

          train.dist = nextDist;
        }
      }

      const sample = sampleTrack(track, train.dist);
      // Offset opposite directions gently onto parallel inner/outer rails
      const heading = train.dir > 0 ? sample.angle : sample.angle + Math.PI;
      const nx = -Math.sin(heading) * 1.9;
      const ny = Math.cos(heading) * 1.9;
      train.x = sample.x + nx;
      train.y = sample.y + ny;
      train.angle = (heading * 180) / Math.PI;
    }
  }
}
