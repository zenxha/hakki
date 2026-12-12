import { describe, expect, it } from 'vitest';
import { BUMP_R } from '../src/engine/female';
import { createRng } from '../src/engine/rng';
import type { WorldSetup } from '../src/engine/types';
import { actWalk, createWorld, EAT_R, stepWorld } from '../src/engine/world';

const base: WorldSetup = { fly: { x: 0, y: 0, heading: 0 }, fruits: [], puddles: [], sky: [] };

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

  it('walking into the female counts a bump and she flees', () => {
    const w = createWorld({ ...base, female: { x: BUMP_R + 1, y: 0, heading: 0 } }, createRng(1));
    actWalk(w);
    stepWorld(w, true);
    expect(w.bumps).toBe(1);
    expect(w.female?.flee).toBeGreaterThan(0);
  });
});
