import { describe, expect, it } from 'vitest';
import { validateCircuit, wireCount } from '../src/engine/circuit';
import { createSim, runHeadless } from '../src/engine/sim';
import { LEVELS } from '../src/levels';

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const puzzles = LEVELS.filter((l) => !l.sandbox);

describe('level list', () => {
  it('is numbered in order with unique ids', () => {
    LEVELS.forEach((l, i) => expect(l.number).toBe(i + 1));
    expect(new Set(LEVELS.map((l) => l.id)).size).toBe(LEVELS.length);
  });
});

for (const level of puzzles) {
  describe(`level ${level.number}: ${level.title}`, () => {
    it('preset, reference and wrong wirings are valid circuits for the board', () => {
      expect(validateCircuit(level, level.preset)).toEqual([]);
      expect(validateCircuit(level, level.solution)).toEqual([]);
      for (const w of level.wrongWirings) expect(validateCircuit(level, w.circuit), w.name).toEqual([]);
    });

    it('reference uses no more wires than par, so two stars are reachable', () => {
      expect(wireCount(level.solution)).toBeLessThanOrEqual(level.par);
    });

    it('has at least one wrong wiring', () => {
      expect(level.wrongWirings.length).toBeGreaterThan(0);
    });

    for (const seed of SEEDS) {
      it(`reference wins on seed ${seed} with time to spare`, () => {
        const r = runHeadless(level, level.solution, seed);
        expect(r.stats.loseMessage).toBe('');
        expect(r.won).toBe(true);
        // At least 25% of the clock left over.
        expect(r.stats.time).toBeLessThan(level.timeLimit * 0.75);
      });
    }

    for (const wrong of level.wrongWirings) {
      it(`"${wrong.name}" fails on every seed`, () => {
        for (const seed of SEEDS) {
          const r = runHeadless(level, wrong.circuit, seed);
          expect(r.won, `seed ${seed}`).toBe(false);
          expect(r.stats.lose, `seed ${seed}`).not.toBeNull();
        }
      });
    }
  });
}

describe('determinism', () => {
  it('same level, circuit and seed give identical stats and spike trains', () => {
    for (const level of puzzles) {
      const a = runHeadless(level, level.solution, 3, { record: true });
      const b = runHeadless(level, level.solution, 3, { record: true });
      expect(a.stats).toEqual(b.stats);
      expect(a.spikeTrains).toEqual(b.spikeTrains);
    }
  });

  it('different seeds can differ', () => {
    const level = puzzles[1];
    if (!level) throw new Error('missing level');
    const a = runHeadless(level, level.solution, 1, { record: true });
    const b = runHeadless(level, level.solution, 2, { record: true });
    expect(a.spikeTrains).not.toEqual(b.spikeTrains);
  });

  it('step exposes spikes, voltages and stimuli sized to the brain', () => {
    const level = puzzles[0];
    if (!level) throw new Error('missing level');
    const sim = createSim(level, level.solution, 1);
    sim.step();
    expect(sim.spikes).toHaveLength(sim.nodes.length);
    expect(sim.v).toHaveLength(sim.nodes.length);
    expect(sim.stim).toHaveLength(level.sensors.length);
  });
});
