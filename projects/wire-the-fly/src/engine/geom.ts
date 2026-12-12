/** Dish geometry shared by the world and everything that moves in it. */

import { DT } from './neurons';
import type { Vec } from './types';

/** The dish is a circle of this radius around (0, 0). */
export const DISH_R = 200;

export function wrapAngle(a: number): number {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x < -Math.PI) x += 2 * Math.PI;
  return x;
}

/**
 * Signed angle from a heading to a point; positive means the point is on the left
 * (counter-clockwise on screen, where y grows downward).
 */
export function relAngle(from: { x: number; y: number; heading: number }, p: Vec): number {
  return -wrapAngle(Math.atan2(p.y - from.y, p.x - from.x) - from.heading);
}

export function dist(a: Vec, b: Vec): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Pull a point back inside the dish, `margin` from the wall. Returns true if it moved. */
export function clampToDish(p: Vec, margin: number): boolean {
  const r = Math.hypot(p.x, p.y);
  const max = DISH_R - margin;
  if (r > max) {
    p.x *= max / r;
    p.y *= max / r;
    return true;
  }
  return false;
}

/** Move `p` toward `target` by at most `speed` per second for one step. */
export function chase(p: Vec, target: Vec, speed: number): void {
  const dx = target.x - p.x;
  const dy = target.y - p.y;
  const d = Math.hypot(dx, dy);
  const step = speed * DT;
  if (d <= step) {
    p.x = target.x;
    p.y = target.y;
  } else {
    p.x += (dx / d) * step;
    p.y += (dy / d) * step;
  }
}
