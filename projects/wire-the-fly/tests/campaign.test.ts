import { describe, expect, it } from 'vitest';
import { createSim, runHeadless } from '../src/engine/sim';
import { LEVELS } from '../src/levels';
import { scoreRun } from '../src/levels/score';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const puzzles = LEVELS.filter((l) => !l.sandbox);

describe('campaign', () => {
  it('has seven puzzles and ends with free play', () => {
    expect(puzzles).toHaveLength(7);
    expect(LEVELS[LEVELS.length - 1]?.sandbox).toBe(true);
  });
});

describe('free play', () => {
  const sandbox = LEVELS.find((l) => l.sandbox);
  it('never ends on its own and forgives puddles and birds', () => {
    expect(sandbox).toBeDefined();
    if (!sandbox) return;
    expect(sandbox.win).toBeNull();
    expect(sandbox.maxInterneurons).toBe(6);
    const r = runHeadless(sandbox, sandbox.solution, 1, { maxTime: 60 });
    expect(r.stats.outcome).toBe('running');
    expect(r.stats.time).toBeCloseTo(60, 5);
  });
});

describe('false alarm schedule', () => {
  const level = LEVELS.find((l) => l.id === 'false-alarm');
  it('every seed has several real dives, leaves and flybys, all alarms before the last dive', () => {
    expect(level).toBeDefined();
    if (!level) return;
    for (const seed of SEEDS) {
      const sim = createSim(level, level.solution, seed);
      const sky = sim.world.sky;
      const count = (k: string) => sky.filter((e) => e.kind === k).length;
      expect(count('dive')).toBeGreaterThanOrEqual(3);
      expect(count('leaf')).toBeGreaterThanOrEqual(3);
      expect(count('flyby')).toBeGreaterThanOrEqual(3);
      expect(sky[sky.length - 1]?.kind).toBe('dive');
    }
  });
});


describe('love song', () => {
  it('walking into her three times and she leaves', () => {
    const level = LEVELS.find((l) => l.id === 'love-song');
    const noBrake = level?.wrongWirings.find((x) => x.name === 'No brake');
    if (!level || !noBrake) throw new Error('missing level 7 or its no-brake wiring');
    for (const seed of SEEDS) {
      const r = runHeadless(level, noBrake.circuit, seed);
      expect(r.stats.bumps, `seed ${seed}`).toBe(3);
      expect(r.stats.lose, `seed ${seed}`).toBe('leftAlone');
    }
  });
});

describe('scoring', () => {
  it('gives three stars to the reference where its bonus holds, none to a loss', () => {
    const level = puzzles[0];
    if (!level) throw new Error('missing level');
    const win = runHeadless(level, level.solution, 1);
    expect(scoreRun(level, level.solution, win.stats)).toEqual({ solved: true, underPar: true, bonus: true, stars: 3 });
    const wrong = level.wrongWirings[0];
    if (!wrong) throw new Error('missing wrong wiring');
    const loss = runHeadless(level, wrong.circuit, 1);
    expect(scoreRun(level, wrong.circuit, loss.stats).stars).toBe(0);
  });
});
