/** The wasp at the edge of the dish: sleeps, stirs, then watches for movement. */

import type { WaspCycle } from './types';

/** Moving more than this while the wasp watches gets you stung. */
export const STING_DIST = 1.5;

export interface WaspState {
  x: number;
  y: number;
  cycles: WaspCycle[];
  mode: 'sleep' | 'stir' | 'watch';
  /** Distance the fly has moved during the current watch. */
  moved: number;
}

export function createWasp(setup: { x: number; y: number; cycles: WaspCycle[] }): WaspState {
  return { x: setup.x, y: setup.y, cycles: setup.cycles.slice(), mode: 'sleep', moved: 0 };
}

/** Set the mode for time `t`; a new watch starts counting movement from zero. */
export function updateWasp(wasp: WaspState, t: number): void {
  let mode: WaspState['mode'] = 'sleep';
  for (const c of wasp.cycles) {
    if (t >= c.stir && t < c.watch) mode = 'stir';
    else if (t >= c.watch && t < c.end) mode = 'watch';
  }
  if (mode === 'watch' && wasp.mode !== 'watch') wasp.moved = 0;
  wasp.mode = mode;
}

/** Record fly movement; only counts while the wasp is watching. */
export function noteMovement(wasp: WaspState, moved: number): void {
  if (wasp.mode === 'watch') wasp.moved += moved;
}

/** True when the wasp has seen enough movement to sting. */
export function waspSeesYou(wasp: WaspState): boolean {
  return wasp.mode === 'watch' && wasp.moved > STING_DIST;
}
