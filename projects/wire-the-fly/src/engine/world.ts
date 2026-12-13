/** The petri dish: the fly, fruit and puddles, plus the sky, wasp and female it hosts. */

import { createFemale, isGoodSong, MAX_BAD_SONGS, MAX_BUMPS, updateFemale, walkedInto, type FemaleState } from './female';
import { clampToDish, DISH_R, dist, wrapAngle } from './geom';
import { DT } from './neurons';
import type { Rng } from './rng';
import { createSky, diveInProgress, escapedDive, updateSky, type SkyState } from './sky';
import type { LoseReason, Puddle, SkyEvent, Vec, WorldSetup } from './types';
import { createWasp, noteMovement, updateWasp, waspSeesYou, type WaspState } from './wasp';

export const FLY_R = 7;
export const EAT_R = 20;
export const WALK_STEP = 1.4;
export const TURN_STEP = (5 * Math.PI) / 180;
export const JUMP_DIST = 72;
export const JUMP_AIR_S = 0.3;
export const JUMP_COOLDOWN_S = 0.45;
export const SONG_COOLDOWN_S = 0.2;
export const MAX_WASTED_JUMPS = 3;

export interface FlyState {
  x: number;
  y: number;
  heading: number;
  /** Seconds left in the current hop, 0 on the ground. */
  air: number;
  vx: number;
  vy: number;
  jumpCooldown: number;
  songCooldown: number;
}

export type WorldEventKind =
  | 'eat'
  | 'jump'
  | 'wasted'
  | 'escape'
  | 'caught'
  | 'bump'
  | 'goodSong'
  | 'badSong'
  | 'splash'
  | 'stung';

export interface WorldEvent {
  kind: WorldEventKind;
  x: number;
  y: number;
}

export interface WorldState {
  t: number;
  fly: FlyState;
  fruit: Vec | null;
  fruitQueue: Vec[];
  respawnFruit: boolean;
  puddles: Puddle[];
  forgiving: boolean;
  tiring: boolean;
  sky: SkyEvent[];
  skyState: SkyState;
  wasp: WaspState | null;
  female: FemaleState | null;
  /** Counters the sim copies into Stats. */
  eaten: number;
  jumps: number;
  wastedJumps: number;
  bumps: number;
  goodSongs: number;
  badSongs: number;
  distance: number;
  divesSurvived: number;
  caught: number;
  closestPuddle: number;
  lose: LoseReason | null;
  /** Things that happened this step, for effects in the UI. */
  events: WorldEvent[];
  rng: Rng;
}

export function createWorld(setup: WorldSetup, rng: Rng, tiring = false): WorldState {
  const queue = setup.fruits.map((f) => ({ ...f }));
  const first = queue.shift() ?? null;
  return {
    t: 0,
    fly: {
      x: setup.fly.x,
      y: setup.fly.y,
      heading: setup.fly.heading,
      air: 0,
      vx: 0,
      vy: 0,
      jumpCooldown: 0,
      songCooldown: 0,
    },
    fruit: first,
    fruitQueue: queue,
    respawnFruit: setup.respawnFruit ?? false,
    puddles: setup.puddles.map((p) => ({ ...p })),
    forgiving: setup.forgiving ?? false,
    tiring,
    sky: setup.sky.slice().sort((a, b) => a.start - b.start),
    skyState: createSky(),
    wasp: setup.wasp ? createWasp(setup.wasp) : null,
    female: setup.female ? createFemale(setup.female, rng) : null,
    eaten: 0,
    jumps: 0,
    wastedJumps: 0,
    bumps: 0,
    goodSongs: 0,
    badSongs: 0,
    distance: 0,
    divesSurvived: 0,
    caught: 0,
    closestPuddle: Infinity,
    lose: null,
    events: [],
    rng,
  };
}

function moveFly(w: WorldState, dx: number, dy: number): void {
  const f = w.fly;
  const ox = f.x;
  const oy = f.y;
  f.x += dx;
  f.y += dy;
  clampToDish(f, FLY_R);
  if (w.wasp) noteMovement(w.wasp, Math.hypot(f.x - ox, f.y - oy));
}

// ----- muscle actions (called once per muscle spike, before the world update) -----

export function actWalk(w: WorldState): void {
  const f = w.fly;
  if (f.air > 0 || w.lose) return;
  const ox = f.x;
  const oy = f.y;
  moveFly(w, Math.cos(f.heading) * WALK_STEP, Math.sin(f.heading) * WALK_STEP);
  w.distance += Math.hypot(f.x - ox, f.y - oy);
}

export function actTurn(w: WorldState, dir: 1 | -1): void {
  // dir +1 = left (counter-clockwise on screen), -1 = right.
  w.fly.heading = wrapAngle(w.fly.heading - dir * TURN_STEP);
}

export function actJump(w: WorldState): void {
  const f = w.fly;
  if (f.air > 0 || f.jumpCooldown > 0 || w.lose) return;
  let lx = f.x + Math.cos(f.heading) * JUMP_DIST;
  let ly = f.y + Math.sin(f.heading) * JUMP_DIST;
  if (Math.hypot(lx, ly) > DISH_R - FLY_R - 4) {
    // Would leave the dish: turn to face the middle and hop.
    f.heading = wrapAngle(Math.atan2(-f.y, -f.x));
    lx = f.x + Math.cos(f.heading) * JUMP_DIST;
    ly = f.y + Math.sin(f.heading) * JUMP_DIST;
  }
  f.air = JUMP_AIR_S;
  f.vx = (lx - f.x) / JUMP_AIR_S;
  f.vy = (ly - f.y) / JUMP_AIR_S;
  f.jumpCooldown = JUMP_COOLDOWN_S;
  w.jumps++;
  w.events.push({ kind: 'jump', x: f.x, y: f.y });
  if (!diveInProgress(w.skyState)) {
    w.wastedJumps++;
    w.events.push({ kind: 'wasted', x: f.x, y: f.y });
    if (w.tiring && w.wastedJumps >= MAX_WASTED_JUMPS) w.lose = 'tired';
  } else {
    w.skyState.lostTrack = true;
  }
}

export function actSing(w: WorldState): void {
  const f = w.fly;
  if (f.songCooldown > 0 || w.lose) return;
  f.songCooldown = SONG_COOLDOWN_S;
  const fe = w.female;
  if (isGoodSong(fe, f)) {
    w.goodSongs++;
    w.events.push({ kind: 'goodSong', x: f.x, y: f.y });
  } else {
    w.badSongs++;
    w.events.push({ kind: 'badSong', x: f.x, y: f.y });
    if (fe && !fe.gone && w.badSongs >= MAX_BAD_SONGS && !w.forgiving) {
      fe.gone = true;
      w.lose = 'leftAlone';
    }
  }
}

// ----- world update -----

function resolveDive(w: WorldState, e: SkyEvent): void {
  if (e.kind !== 'dive' || w.lose) return;
  const f = w.fly;
  if (escapedDive(w.skyState, f)) {
    w.divesSurvived++;
    w.events.push({ kind: 'escape', x: f.x, y: f.y });
  } else {
    w.events.push({ kind: 'caught', x: f.x, y: f.y });
    if (w.forgiving) w.caught++;
    else w.lose = 'caught';
  }
}

function checkWasp(w: WorldState): void {
  const wasp = w.wasp;
  if (!wasp) return;
  updateWasp(wasp, w.t);
  if (waspSeesYou(wasp) && !w.lose) {
    w.events.push({ kind: 'stung', x: w.fly.x, y: w.fly.y });
    if (w.forgiving) wasp.moved = -1e9;
    else w.lose = 'stung';
  }
}

function checkBump(w: WorldState, walked: boolean): void {
  const fe = w.female;
  if (!fe || !walkedInto(fe, w.fly, walked)) return;
  w.bumps++;
  fe.flee = 0.7;
  w.events.push({ kind: 'bump', x: fe.x, y: fe.y });
  if (w.bumps >= MAX_BUMPS && !w.forgiving) {
    fe.gone = true;
    w.lose = 'leftAlone';
  } else if (w.forgiving && w.bumps % MAX_BUMPS === 0) {
    fe.flee = 1.6;
  }
}

function updateFruit(w: WorldState): void {
  const f = w.fly;
  if (w.fruit && f.air <= 0 && dist(f, w.fruit) < EAT_R) {
    w.eaten++;
    w.events.push({ kind: 'eat', x: w.fruit.x, y: w.fruit.y });
    w.fruit = w.fruitQueue.shift() ?? null;
    if (!w.fruit && w.respawnFruit) {
      const a = w.rng.range(-Math.PI, Math.PI);
      const r = w.rng.range(40, DISH_R - 40);
      w.fruit = { x: Math.cos(a) * r, y: Math.sin(a) * r };
    }
  }
}

function updatePuddles(w: WorldState): void {
  const f = w.fly;
  for (const p of w.puddles) {
    const gap = dist(f, p) - p.r - FLY_R;
    if (gap < w.closestPuddle) w.closestPuddle = gap;
  }
  if (f.air > 0) return;
  for (const p of w.puddles) {
    if (dist(f, p) < p.r + FLY_R * 0.6) {
      if (w.forgiving) {
        const a = Math.atan2(f.y - p.y, f.x - p.x);
        f.x = p.x + Math.cos(a) * (p.r + FLY_R + 2);
        f.y = p.y + Math.sin(a) * (p.r + FLY_R + 2);
        f.heading = wrapAngle(a);
        w.events.push({ kind: 'splash', x: f.x, y: f.y });
      } else if (!w.lose) {
        w.events.push({ kind: 'splash', x: f.x, y: f.y });
        w.lose = 'puddle';
      }
      return;
    }
  }
}

/** Advance everything but the muscles by one step. `walked` says if a walk spike moved the fly. */
export function stepWorld(w: WorldState, walked: boolean): void {
  const f = w.fly;
  if (f.air > 0) {
    const dtA = Math.min(DT, f.air);
    moveFly(w, f.vx * dtA, f.vy * dtA);
    f.air -= DT;
    if (f.air < 1e-9) f.air = 0;
  }
  if (f.jumpCooldown > 0) f.jumpCooldown = Math.max(0, f.jumpCooldown - DT);
  if (f.songCooldown > 0) f.songCooldown = Math.max(0, f.songCooldown - DT);
  w.t += DT;
  updateSky(w.skyState, w.sky, w.t, f, (e) => resolveDive(w, e));
  checkWasp(w);
  // Bumps are judged on where his step put him, before she gets to move away.
  checkBump(w, walked);
  if (w.female) updateFemale(w.female, f, w.t, w.rng);
  updateFruit(w);
  updatePuddles(w);
}
