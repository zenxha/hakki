import { describe, expect, it } from 'vitest';
import { DT } from '../src/engine/neurons';
import { CATCH_R, createSky, diveInProgress, escapedDive, updateSky } from '../src/engine/sky';
import type { SkyEvent } from '../src/engine/types';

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

