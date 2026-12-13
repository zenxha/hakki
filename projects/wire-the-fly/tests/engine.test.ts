import { describe, expect, it } from 'vitest';
import { DECAY, DT, stepLif, stepSensor, WEIGHTS } from '../src/engine/neurons';
import { createRng } from '../src/engine/rng';
import type { WireKind } from '../src/engine/types';

describe('rng', () => {
  it('is reproducible per seed and differs between seeds', () => {
    const a = createRng(7);
    const b = createRng(7);
    const c = createRng(8);
    const sa = Array.from({ length: 5 }, () => a.next());
    const sb = Array.from({ length: 5 }, () => b.next());
    const sc = Array.from({ length: 5 }, () => c.next());
    expect(sa).toEqual(sb);
    expect(sa).not.toEqual(sc);
    for (const x of sa) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it('forks independent streams', () => {
    const r = createRng(3);
    expect(r.fork(1).next()).not.toEqual(r.fork(2).next());
    expect(r.fork(1).next()).toEqual(createRng(3).fork(1).next());
  });

  it('int, shuffle and pick stay in range', () => {
    const r = createRng(11);
    for (let i = 0; i < 200; i++) {
      const n = r.int(2, 5);
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBeLessThanOrEqual(5);
    }
    expect(r.shuffle([1, 2, 3, 4]).sort()).toEqual([1, 2, 3, 4]);
    expect(['a', 'b']).toContain(r.pick(['a', 'b']));
  });
});

/**
 * Drive one LIF target from rate-coded sensors, in the same order the sim uses:
 * last step's spikes are delivered, then everything updates.
 */
function drive(
  inputs: { stim: number; phase: number; kind: WireKind }[],
  seconds = 5,
  warmup = 0,
): number {
  const steps = Math.round(seconds / DT);
  const acc = inputs.map((i) => i.phase);
  let prev = inputs.map(() => false);
  const v = new Float32Array(1);
  const refr = new Uint8Array(1);
  let fired = 0;
  for (let t = 0; t < steps; t++) {
    let input = 0;
    inputs.forEach((inp, k) => {
      if (prev[k]) input += WEIGHTS[inp.kind];
    });
    prev = inputs.map((inp, k) => {
      const r = stepSensor(acc[k] as number, inp.stim);
      acc[k] = r.acc;
      return r.spike;
    });
    if (stepLif(v, refr, 0, input) && t * DT >= warmup) fired++;
  }
  return fired;
}

const PHASES = Array.from({ length: 20 }, (_, i) => i / 20);

describe('neuron model', () => {
  it('uses a 5 ms step and a 20 ms membrane', () => {
    expect(DT).toBe(0.005);
    expect(DECAY).toBeCloseTo(Math.exp(-0.25), 6);
  });

  it('a sensor at full stimulus fires at about 50 Hz, silent at zero', () => {
    let acc = 0.3;
    let spikes = 0;
    for (let t = 0; t < 200; t++) {
      const r = stepSensor(acc, 1);
      acc = r.acc;
      if (r.spike) spikes++;
    }
    expect(spikes).toBe(50);
    let quiet = 0;
    acc = 0.9;
    for (let t = 0; t < 200; t++) {
      const r = stepSensor(acc, 0);
      acc = r.acc;
      if (r.spike) quiet++;
    }
    expect(quiet).toBe(0);
  });

  it('one weak excitatory wire from a maxed sensor never fires its target', () => {
    for (const phase of PHASES) {
      expect(drive([{ stim: 1, phase, kind: 'weakExc' }], 10)).toBe(0);
    }
  });

  it('two weak wires from two maxed sensors do fire it, whatever their phases', () => {
    for (const a of PHASES) {
      for (const b of PHASES) {
        expect(
          drive([
            { stim: 1, phase: a, kind: 'weakExc' },
            { stim: 1, phase: b, kind: 'weakExc' },
          ], 1),
        ).toBeGreaterThan(10);
      }
    }
  });

  it('one strong wire fires its target on every sensor spike', () => {
    const fired = drive([{ stim: 1, phase: 0.5, kind: 'strongExc' }], 2);
    expect(fired).toBeGreaterThanOrEqual(99);
  });

  it('a strong inhibitory wire holds a strongly driven cell down', () => {
    for (const a of PHASES) {
      for (const b of PHASES) {
        // Smell near its maximum drives walk; the wasp sensor holds it down.
        const fired = drive(
          [
            { stim: 1, phase: a, kind: 'strongExc' },
            { stim: 0.7, phase: b, kind: 'strongInh' },
          ],
          2,
          0.1,
        );
        // Spikes before the first inhibitory spike arrives don't count.
        expect(fired).toBe(0);
      }
    }
  });

  it('inhibition saturates at the voltage floor', () => {
    const v = new Float32Array([0]);
    const refr = new Uint8Array(1);
    for (let i = 0; i < 20; i++) stepLif(v, refr, 0, WEIGHTS.strongInh);
    expect(v[0]).toBeCloseTo(-5, 5);
  });
});

