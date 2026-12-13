/** Small helpers for writing level data. */

import type { Rng } from '../engine/rng';
import type { Circuit, InterId, NodeId, SkyEvent, SkyEventKind, Vec, WaspCycle, Wire, WireKind } from '../engine/types';
import { DISH_R } from '../engine/geom';

export const S: WireKind = 'strongExc';
export const W: WireKind = 'weakExc';
export const SI: WireKind = 'strongInh';
export const WI: WireKind = 'weakInh';

export function wire(from: NodeId, to: NodeId, kind: WireKind = S): Wire {
  return { from, to, kind };
}

export function circuit(wires: Wire[], inter: InterId[] = []): Circuit {
  return { inter, wires };
}

export const UP = -Math.PI / 2;

export function polar(r: number, a: number): Vec {
  return { x: Math.cos(a) * r, y: Math.sin(a) * r };
}

/**
 * A point at distance `d` from `from`, at a signed angle `rel` from `heading` (positive = left,
 * matching relAngle), pulled inside the dish.
 */
export function relPoint(from: Vec, heading: number, rel: number, d: number, margin = 40): Vec {
  const a = heading - rel;
  let x = from.x + Math.cos(a) * d;
  let y = from.y + Math.sin(a) * d;
  const r = Math.hypot(x, y);
  const max = DISH_R - margin;
  if (r > max) {
    x *= max / r;
    y *= max / r;
  }
  return { x, y };
}

/** `count` fruit spots, each at least `minGap` from the previous one and from `start`. */
export function fruitTrail(rng: Rng, start: Vec, heading: number, count: number, minGap = 90): Vec[] {
  const out: Vec[] = [];
  // First fruit: off to one side so walking straight misses it.
  out.push(relPoint(start, heading, rng.sign() * rng.range(1.2, 2.3), rng.range(95, 140), 45));
  let prev = out[0] as Vec;
  while (out.length < count) {
    let p: Vec = { x: 0, y: 0 };
    for (let tries = 0; tries < 40; tries++) {
      p = polar(rng.range(30, DISH_R - 50), rng.range(-Math.PI, Math.PI));
      if (Math.hypot(p.x - prev.x, p.y - prev.y) >= minGap) break;
    }
    out.push(p);
    prev = p;
  }
  return out;
}

export interface SkyPlan {
  kind: SkyEventKind;
  track?: number;
  dur: number;
}

/** Lay sky events end to end with seeded gaps. */
export function skySchedule(rng: Rng, plans: SkyPlan[], firstAt: number, gap: [number, number]): SkyEvent[] {
  const out: SkyEvent[] = [];
  let t = firstAt;
  for (const p of plans) {
    const track = p.track ?? 0;
    out.push({ kind: p.kind, start: t, track, dur: p.dur, angle: rng.range(-Math.PI, Math.PI) });
    t += track + p.dur + rng.range(gap[0], gap[1]);
  }
  return out;
}

/** Wasp sleep / stir / watch cycles from `firstAt` to `until`. */
export function waspCycles(
  rng: Rng,
  firstAt: number,
  until: number,
  stir: number,
  watch: [number, number],
  sleep: [number, number],
): WaspCycle[] {
  const out: WaspCycle[] = [];
  let t = firstAt;
  while (t < until) {
    const w = t + stir;
    const end = w + rng.range(watch[0], watch[1]);
    out.push({ stir: t, watch: w, end });
    t = end + rng.range(sleep[0], sleep[1]);
  }
  return out;
}

