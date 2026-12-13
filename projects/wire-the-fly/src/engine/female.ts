/** The female in the love-song level: wanders, sidesteps, dances around him, flees bumps. */

import { DT } from './neurons';
import { clampToDish, DISH_R, dist, relAngle, wrapAngle } from './geom';
import type { Rng } from './rng';
import type { Vec } from './types';

/** Walking within this distance of her counts as a bump. */
export const BUMP_R = 30;
/** Closest she ever ends up after her own moves; inside BUMP_R so a walking fly still bumps. */
export const OVERLAP_R = 18;
export const GOOD_SONG_DIST = 72;
export const GOOD_SONG_ANGLE = (25 * Math.PI) / 180;
export const MAX_BUMPS = 3;
export const MAX_BAD_SONGS = 3;
export const FEMALE_SPEED = 16;

export interface FemaleState {
  x: number;
  y: number;
  heading: number;
  turnRate: number;
  nextTurn: number;
  nextSidestep: number;
  sidestep: number;
  sideDir: number;
  circling: boolean;
  flee: number;
  gone: boolean;
}

/** What she needs to know about him. */
export interface Suitor extends Vec {
  heading: number;
  air: number;
}

export function createFemale(setup: Vec & { heading: number }, rng: Rng): FemaleState {
  return {
    x: setup.x,
    y: setup.y,
    heading: setup.heading,
    turnRate: 0,
    nextTurn: 0,
    nextSidestep: rng.range(1.2, 2.4),
    sidestep: 0,
    sideDir: 1,
    circling: false,
    flee: 0,
    gone: false,
  };
}

/** A song pulse counts when he is on the ground, close to her and facing her. */
export function isGoodSong(fe: FemaleState | null, fly: Suitor): boolean {
  return (
    !!fe &&
    !fe.gone &&
    fly.air <= 0 &&
    dist(fly, fe) < GOOD_SONG_DIST &&
    Math.abs(relAngle(fly, fe)) < GOOD_SONG_ANGLE
  );
}

/** True when a step he just took walked into her (and she isn't already running). */
export function walkedInto(fe: FemaleState, fly: Vec, walked: boolean): boolean {
  return !fe.gone && fe.flee <= 0 && walked && dist(fly, fe) < BUMP_R;
}

export function updateFemale(fe: FemaleState, fly: Vec, t: number, rng: Rng): void {
  if (fe.gone) return;
  const f = fly;
  if (fe.flee > 0) {
    fe.flee -= DT;
    const away = Math.atan2(fe.y - f.y, fe.x - f.x);
    fe.heading = away;
    fe.x += Math.cos(away) * 90 * DT;
    fe.y += Math.sin(away) * 90 * DT;
    clampToDish(fe, 14);
    return;
  }
  if (t >= fe.nextTurn) {
    fe.turnRate = rng.range(-1.4, 1.4);
    fe.nextTurn = t + rng.range(0.6, 1.6);
  }
  fe.heading = wrapAngle(fe.heading + fe.turnRate * DT);
  // Keep off the walls.
  const r = Math.hypot(fe.x, fe.y);
  if (r > DISH_R - 50) {
    const inward = Math.atan2(-fe.y, -fe.x);
    fe.heading = wrapAngle(fe.heading + wrapAngle(inward - fe.heading) * 2.5 * DT);
  }
  // Don't walk into him.
  const dF = dist(fe, f);
  if (dF < 40) {
    const away = Math.atan2(fe.y - f.y, fe.x - f.x);
    fe.heading = wrapAngle(fe.heading + wrapAngle(away - fe.heading) * 4 * DT);
  }
  if (t >= fe.nextSidestep && fe.sidestep <= 0) {
    // Near him she dances around him in quick arcs; far away she just sidesteps.
    fe.circling = dF < 85;
    fe.sidestep = fe.circling ? 0.55 : 0.3;
    fe.sideDir = rng.sign();
    fe.nextSidestep = t + (fe.circling ? rng.range(0.8, 1.4) : rng.range(1.4, 2.6));
  }
  let vx = Math.cos(fe.heading) * FEMALE_SPEED;
  let vy = Math.sin(fe.heading) * FEMALE_SPEED;
  if (fe.sidestep > 0) {
    fe.sidestep -= DT;
    const base = fe.circling ? Math.atan2(fe.y - f.y, fe.x - f.x) : fe.heading;
    const side = base + (fe.sideDir * Math.PI) / 2;
    const speed = fe.circling ? 115 : 120;
    vx = Math.cos(side) * speed;
    vy = Math.sin(side) * speed;
  }
  fe.x += vx * DT;
  fe.y += vy * DT;
  clampToDish(fe, 14);
  // Her own moves never land on top of him.
  if (dist(fe, f) < OVERLAP_R) {
    const a = Math.atan2(fe.y - f.y, fe.x - f.x);
    fe.x = f.x + Math.cos(a) * OVERLAP_R;
    fe.y = f.y + Math.sin(a) * OVERLAP_R;
  }
}
