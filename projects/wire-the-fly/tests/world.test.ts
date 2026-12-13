import { describe, expect, it } from 'vitest';
import { BUMP_R } from '../src/engine/female';
import { MUSCLE_IDS, SENSOR_IDS } from '../src/engine/ids';
import { actMuscle, ALL_MUSCLES, MUSCLES } from '../src/engine/muscles';
import { createRng } from '../src/engine/rng';
import { ALL_SENSORS, computeStimuli, SENSORS } from '../src/engine/sensors';
import type { WorldSetup } from '../src/engine/types';
import { actWalk, createWorld, EAT_R, stepWorld } from '../src/engine/world';

const base: WorldSetup = { fly: { x: 0, y: 0, heading: 0 }, fruits: [], puddles: [], sky: [] };

describe('catalogs', () => {
  it('sensor and muscle catalogs match the id lists', () => {
    expect(Object.keys(SENSORS)).toEqual([...SENSOR_IDS]);
    expect(Object.keys(MUSCLES)).toEqual([...MUSCLE_IDS]);
    expect(ALL_SENSORS).toEqual(SENSOR_IDS);
    expect(ALL_MUSCLES).toEqual(MUSCLE_IDS);
  });

  it('every stimulus stays in [0, 1] in a busy dish', () => {
    const w = createWorld(
      {
        ...base,
        fruits: [{ x: 30, y: 0 }],
        puddles: [{ x: 0, y: 25, r: 20 }],
        sky: [{ kind: 'dive', start: 0, track: 0.1, dur: 0.7, angle: 0 }],
        wasp: { x: 0, y: 206, cycles: [{ stir: 0, watch: 0.1, end: 2 }] },
        female: { x: -40, y: 0, heading: 0 },
      },
      createRng(1),
    );
    const out = new Float32Array(ALL_SENSORS.length);
    for (let i = 0; i < 100; i++) {
      stepWorld(w, false);
      computeStimuli(w, ALL_SENSORS, out);
      for (const v of out) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('dish world', () => {
  it('walking reaches and eats the fruit, and the next one appears', () => {
    const w = createWorld({ ...base, fruits: [{ x: 30, y: 0 }, { x: -80, y: 0 }] }, createRng(1));
    for (let i = 0; i < 20 && w.eaten === 0; i++) {
      actWalk(w);
      stepWorld(w, true);
    }
    expect(w.eaten).toBe(1);
    expect(w.fly.x).toBeGreaterThan(30 - EAT_R);
    expect(w.fruit).toEqual({ x: -80, y: 0 });
  });

  it('a puddle ends the run, or bounces you off when forgiving', () => {
    const hard = createWorld({ ...base, puddles: [{ x: 20, y: 0, r: 10 }] }, createRng(1));
    const soft = createWorld({ ...base, puddles: [{ x: 20, y: 0, r: 10 }], forgiving: true }, createRng(1));
    for (let i = 0; i < 10; i++) {
      for (const w of [hard, soft]) {
        actWalk(w);
        stepWorld(w, true);
      }
    }
    expect(hard.lose).toBe('puddle');
    expect(soft.lose).toBeNull();
  });

  it('a jump with no dive in progress is wasted, three tire the fly out', () => {
    const w = createWorld(base, createRng(1), true);
    for (let i = 0; i < 400 && !w.lose; i++) {
      actMuscle(w, 'jump');
      stepWorld(w, false);
    }
    expect(w.wastedJumps).toBe(3);
    expect(w.lose).toBe('tired');
  });

  it('walking into the female counts a bump and she flees', () => {
    const w = createWorld({ ...base, female: { x: BUMP_R + 1, y: 0, heading: 0 } }, createRng(1));
    actWalk(w);
    stepWorld(w, true);
    expect(w.bumps).toBe(1);
    expect(w.female?.flee).toBeGreaterThan(0);
  });
});
