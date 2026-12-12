import { describe, expect, it } from 'vitest';
import { createRng } from '../src/engine/rng';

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

