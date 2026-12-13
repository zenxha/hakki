import { describe, expect, it } from 'vitest';
import {
  KEY_PREFIX,
  loadProgress,
  loadSettings,
  PROGRESS_KEY,
  saveProgress,
  saveSettings,
  SETTINGS_KEY,
  withCircuit,
  withStars,
  type StorageLike,
} from '../src/save/progress';

class FakeStorage implements StorageLike {
  data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

class BrokenStorage implements StorageLike {
  getItem(): string | null {
    throw new Error('denied');
  }
  setItem(): void {
    throw new Error('quota');
  }
}

describe('progress', () => {
  it('round-trips stars and wiring under a prefixed, versioned key', () => {
    const s = new FakeStorage();
    let p = loadProgress(s);
    p = withStars(p, 'first-whiff', 2);
    p = withCircuit(p, 'first-whiff', { inter: [], wires: [{ from: 'smell', to: 'walk', kind: 'strongExc' }] });
    expect(saveProgress(s, p)).toBe(true);
    expect(PROGRESS_KEY).toBe('wire-the-fly:v1:progress');
    for (const key of s.data.keys()) expect(key.startsWith(KEY_PREFIX)).toBe(true);
    const back = loadProgress(s);
    expect(back).toEqual(p);
    expect(back.levels['first-whiff']?.stars).toBe(2);
  });

  it('keeps the best stars', () => {
    let p = loadProgress(null);
    p = withStars(p, 'freeze', 3);
    p = withStars(p, 'freeze', 1);
    expect(p.levels.freeze?.stars).toBe(3);
  });

  it('ignores corrupted JSON and wrong versions', () => {
    const s = new FakeStorage();
    s.setItem(PROGRESS_KEY, '{not json');
    expect(loadProgress(s)).toEqual({ version: 1, levels: {} });
    s.setItem(PROGRESS_KEY, JSON.stringify({ version: 99, levels: { a: { stars: 3 } } }));
    expect(loadProgress(s).levels).toEqual({});
    s.setItem(PROGRESS_KEY, JSON.stringify({ version: 1, levels: { a: { stars: 'lots' }, b: null, c: { stars: 9 } } }));
    expect(loadProgress(s).levels).toEqual({ a: { stars: 0 }, c: { stars: 3 } });
  });

  it('never throws when storage is missing or broken', () => {
    expect(loadProgress(null).levels).toEqual({});
    expect(saveProgress(null, loadProgress(null))).toBe(false);
    const b = new BrokenStorage();
    expect(loadProgress(b).levels).toEqual({});
    expect(saveProgress(b, loadProgress(b))).toBe(false);
    expect(loadSettings(b).speed).toBe(1);
  });
});

describe('settings', () => {
  it('round-trips and rejects odd values', () => {
    const s = new FakeStorage();
    saveSettings(s, { speed: 4, hintOpen: true });
    expect(SETTINGS_KEY.startsWith(KEY_PREFIX)).toBe(true);
    expect(loadSettings(s)).toEqual({ speed: 4, hintOpen: true });
    s.setItem(SETTINGS_KEY, JSON.stringify({ speed: 3, hintOpen: 'yes' }));
    expect(loadSettings(s)).toEqual({ speed: 1, hintOpen: false });
  });
});
