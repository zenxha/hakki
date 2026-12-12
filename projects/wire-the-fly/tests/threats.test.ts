import { describe, expect, it } from 'vitest';
import {
  BUMP_R,
  createFemale,
  GOOD_SONG_DIST,
  isGoodSong,
  OVERLAP_R,
  updateFemale,
  walkedInto,
} from '../src/engine/female';
import { dist } from '../src/engine/geom';
import { DT } from '../src/engine/neurons';
import { createRng } from '../src/engine/rng';
import { CATCH_R, createSky, diveInProgress, escapedDive, updateSky } from '../src/engine/sky';
import type { SkyEvent } from '../src/engine/types';
import { createWasp, noteMovement, STING_DIST, updateWasp, waspSeesYou } from '../src/engine/wasp';

/** Run the sky over `seconds` with a fly that never moves; returns the events that ended. */
function runSky(events: SkyEvent[], seconds: number, air = 0) {
  const s = createSky();
  const fly = { x: 20, y: -10, air };
  const ended: SkyEvent[] = [];
  const phases = new Set<string>();
  let caughtAtEnd: boolean | null = null;
  for (let t = DT; t < seconds; t += DT) {
    updateSky(s, events, t, fly, (e) => {
      ended.push(e);
      caughtAtEnd = !escapedDive(s, fly);
    });
    phases.add(s.phase);
  }
  return { s, ended, phases, caughtAtEnd };
}

describe('sky', () => {
  const dive: SkyEvent = { kind: 'dive', start: 0.5, track: 1, dur: 0.7, angle: 1 };

  it('a dive tracks, then dives onto a fly that stays put', () => {
    const r = runSky([dive], 3);
    expect(r.phases).toEqual(new Set(['none', 'track', 'dive']));
    expect(r.ended).toEqual([dive]);
    expect(r.caughtAtEnd).toBe(true);
  });

  it('a fly in the air at the end of the dive escapes', () => {
    const r = runSky([dive], 3, 0.2);
    expect(r.caughtAtEnd).toBe(false);
  });

  it('leaves and flybys never count as a dive in progress', () => {
    const s = createSky();
    const fly = { x: 0, y: 0, air: 0 };
    const events: SkyEvent[] = [
      { kind: 'leaf', start: 0.1, track: 0, dur: 0.8, angle: 0 },
      { kind: 'flyby', start: 1.5, track: 0, dur: 1.4, angle: 2 },
    ];
    for (let t = DT; t < 3.5; t += DT) {
      updateSky(s, events, t, fly, () => {});
      expect(diveInProgress(s)).toBe(false);
    }
  });

  it('the shadow only catches within its reach', () => {
    const s = createSky();
    s.shadow = { x: 0, y: 0 };
    expect(escapedDive(s, { x: CATCH_R - 1, y: 0, air: 0 })).toBe(false);
    expect(escapedDive(s, { x: CATCH_R + 1, y: 0, air: 0 })).toBe(true);
  });
});

describe('wasp', () => {
  const cycles = [{ stir: 1, watch: 1.5, end: 3 }];

  it('sleeps, stirs, watches and sleeps again', () => {
    const w = createWasp({ x: 0, y: 200, cycles });
    const at = (t: number) => {
      updateWasp(w, t);
      return w.mode;
    };
    expect([at(0.5), at(1.2), at(2), at(3.5)]).toEqual(['sleep', 'stir', 'watch', 'sleep']);
  });

  it('only movement while it watches counts, and a little is allowed', () => {
    const w = createWasp({ x: 0, y: 200, cycles });
    updateWasp(w, 1.2);
    noteMovement(w, 10);
    updateWasp(w, 2);
    expect(waspSeesYou(w)).toBe(false);
    noteMovement(w, STING_DIST * 0.9);
    expect(waspSeesYou(w)).toBe(false);
    noteMovement(w, STING_DIST * 0.2);
    expect(waspSeesYou(w)).toBe(true);
  });
});

describe('female', () => {
  it('a step that lands inside the bump radius counts, unless she is already fleeing', () => {
    const fe = createFemale({ x: BUMP_R - 1, y: 0, heading: 0 }, createRng(1));
    expect(walkedInto(fe, { x: 0, y: 0 }, true)).toBe(true);
    expect(walkedInto(fe, { x: 0, y: 0 }, false)).toBe(false);
    fe.flee = 0.5;
    expect(walkedInto(fe, { x: 0, y: 0 }, true)).toBe(false);
  });

  it('her own moves keep her inside the bump radius but never on top of him', () => {
    expect(OVERLAP_R).toBeLessThan(BUMP_R);
    const rng = createRng(4);
    const fe = createFemale({ x: 5, y: 0, heading: Math.PI }, rng);
    const fly = { x: 0, y: 0 };
    for (let t = 0; t < 5; t += DT) {
      updateFemale(fe, fly, t, rng);
      expect(dist(fe, fly)).toBeGreaterThanOrEqual(OVERLAP_R - 1e-9);
    }
  });

  it('a good song needs him close, on the ground and facing her', () => {
    const fe = createFemale({ x: 40, y: 0, heading: 0 }, createRng(1));
    expect(isGoodSong(fe, { x: 0, y: 0, heading: 0, air: 0 })).toBe(true);
    expect(isGoodSong(fe, { x: 0, y: 0, heading: Math.PI / 2, air: 0 })).toBe(false);
    expect(isGoodSong(fe, { x: 0, y: 0, heading: 0, air: 0.1 })).toBe(false);
    expect(isGoodSong(fe, { x: 40 - GOOD_SONG_DIST - 1, y: 0, heading: 0, air: 0 })).toBe(false);
    expect(isGoodSong(null, { x: 0, y: 0, heading: 0, air: 0 })).toBe(false);
  });
});
