/** Things overhead: diving birds (track, then dive), falling leaves and passing birds. */

import { chase, DISH_R, dist } from './geom';
import type { SkyEvent, Vec } from './types';

export const CATCH_R = 30;
export const SHADOW_TRACK_SPEED = 160;
export const SHADOW_DIVE_SPEED = 220;

export interface SkyState {
  /** Index into the event list of the event in progress, or -1. */
  active: number;
  phase: 'none' | 'track' | 'dive' | 'leaf' | 'flyby';
  /** 0..1 through the current phase. */
  progress: number;
  shadow: Vec;
  /** Dive target; frozen once the fly hops away mid-dive. */
  target: Vec;
  lostTrack: boolean;
  /** Cosmetic: bird or leaf scale overhead, 0..1. */
  size: number;
}

/** What the sky needs to know about the fly. */
export interface Prey extends Vec {
  air: number;
}

export function createSky(): SkyState {
  return {
    active: -1,
    phase: 'none',
    progress: 0,
    shadow: { x: 0, y: 0 },
    target: { x: 0, y: 0 },
    lostTrack: false,
    size: 0,
  };
}

/** True when a real dive is in its diving half (a hop now is well spent). */
export function diveInProgress(s: SkyState): boolean {
  return s.phase === 'dive';
}

/** At the end of a dive: did the fly get away? Airborne, or out of reach of the shadow. */
export function escapedDive(s: SkyState, fly: Prey): boolean {
  return fly.air > 0 || dist(fly, s.shadow) > CATCH_R;
}

/**
 * Advance the sky to time `t`. `events` are sorted and never overlap. `onEnd` is called with
 * an event at the step it finishes, before anything else changes.
 */
export function updateSky(
  s: SkyState,
  events: readonly SkyEvent[],
  t: number,
  fly: Prey,
  onEnd: (e: SkyEvent) => void,
): void {
  let idx = -1;
  for (let i = 0; i < events.length; i++) {
    const e = events[i] as SkyEvent;
    if (t >= e.start && t < e.start + e.track + e.dur) {
      idx = i;
      break;
    }
    if (e.start > t) break;
  }
  if (idx !== s.active) {
    if (s.active >= 0) onEnd(events[s.active] as SkyEvent);
    s.active = idx;
    s.lostTrack = false;
    if (idx >= 0) {
      const e = events[idx] as SkyEvent;
      // Birds sweep in from just off to one side of the fly.
      s.shadow = { x: fly.x + Math.cos(e.angle) * 110, y: fly.y + Math.sin(e.angle) * 110 };
      if (e.kind === 'leaf') {
        // Leaves drift down near the fly but land wherever they land.
        s.target = { x: fly.x + Math.cos(e.angle) * 18, y: fly.y + Math.sin(e.angle) * 18 };
        s.shadow = { ...s.target };
      }
    }
  }
  if (idx < 0) {
    s.phase = 'none';
    s.progress = 0;
    s.size = 0;
    return;
  }
  const e = events[idx] as SkyEvent;
  const local = t - e.start;
  if (e.kind === 'dive') {
    if (local < e.track) {
      s.phase = 'track';
      s.progress = local / e.track;
      s.size = 0.25 + 0.15 * s.progress;
      chase(s.shadow, fly, SHADOW_TRACK_SPEED);
      s.target = { x: fly.x, y: fly.y };
    } else {
      s.phase = 'dive';
      s.progress = (local - e.track) / e.dur;
      s.size = 0.4 + 0.6 * s.progress;
      if (!s.lostTrack && fly.air <= 0) s.target = { x: fly.x, y: fly.y };
      chase(s.shadow, s.target, SHADOW_DIVE_SPEED);
    }
  } else if (e.kind === 'leaf') {
    s.phase = 'leaf';
    s.progress = local / e.dur;
    s.size = 0.3 + 0.7 * s.progress;
  } else {
    s.phase = 'flyby';
    s.progress = local / e.dur;
    s.size = 0.22;
    // Crosses the dish high up, along a chord.
    const a = e.angle;
    const span = DISH_R * 1.4;
    const u = -1 + 2 * s.progress;
    s.shadow = {
      x: Math.cos(a) * span * u + Math.cos(a + Math.PI / 2) * 60,
      y: Math.sin(a) * span * u + Math.sin(a + Math.PI / 2) * 60,
    };
  }
}
