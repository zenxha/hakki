/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import { runHeadless } from '../src/engine/sim';
import { LEVELS } from '../src/levels';

describe('engine purity', () => {
  it('engine and level sources never touch the DOM or browser globals', () => {
    const sources = {
      ...import.meta.glob('../src/engine/*.ts', { query: '?raw', import: 'default', eager: true }),
      ...import.meta.glob('../src/levels/*.ts', { query: '?raw', import: 'default', eager: true }),
    } as Record<string, string>;
    const banned = /\b(document|window|localStorage|requestAnimationFrame|navigator|performance|Date\.now|Math\.random)\b/;
    const names = Object.keys(sources);
    expect(names.length).toBeGreaterThan(10);
    for (const name of names) {
      const src = (sources[name] as string).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(banned.test(src), name).toBe(false);
    }
  });

  it('runs a whole level in a node environment without a DOM', () => {
    expect(typeof (globalThis as { document?: unknown }).document).toBe('undefined');
    const level = LEVELS[0];
    if (!level) throw new Error('missing level');
    expect(runHeadless(level, level.solution, 1).won).toBe(true);
  });
});
