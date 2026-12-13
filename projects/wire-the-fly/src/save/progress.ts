/** Progress in localStorage: best stars and last wiring per level. Never throws. */

import type { Circuit } from '../engine/types';

export const KEY_PREFIX = 'wire-the-fly:';
export const PROGRESS_KEY = `${KEY_PREFIX}v1:progress`;
export const SETTINGS_KEY = `${KEY_PREFIX}v1:settings`;

/** The subset of Storage we use, so tests can pass a fake. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface LevelProgress {
  /** Best stars ever earned, 0..3. */
  stars: number;
  /** Last wiring the player ran or edited; sanitized against the level on load. */
  circuit?: Circuit;
}

export interface Progress {
  version: 1;
  levels: Record<string, LevelProgress>;
}

export interface Settings {
  speed: 1 | 2 | 4;
  hintOpen: boolean;
}

export function emptyProgress(): Progress {
  return { version: 1, levels: {} };
}

export function defaultSettings(): Settings {
  return { speed: 1, hintOpen: false };
}

/** localStorage if usable, else null (private mode, sandboxed iframes, node). */
export function browserStorage(): StorageLike | null {
  try {
    const s = (globalThis as { localStorage?: StorageLike }).localStorage;
    return s ?? null;
  } catch {
    return null;
  }
}

function readJson(storage: StorageLike | null, key: string): unknown {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function writeJson(storage: StorageLike | null, key: string, value: unknown): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadProgress(storage: StorageLike | null): Progress {
  const raw = readJson(storage, PROGRESS_KEY);
  const out = emptyProgress();
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as { version?: unknown; levels?: unknown };
  if (r.version !== 1 || !r.levels || typeof r.levels !== 'object') return out;
  for (const [id, lp] of Object.entries(r.levels as Record<string, unknown>)) {
    if (!lp || typeof lp !== 'object') continue;
    const { stars, circuit } = lp as { stars?: unknown; circuit?: unknown };
    const s = typeof stars === 'number' && Number.isFinite(stars) ? Math.max(0, Math.min(3, Math.round(stars))) : 0;
    const entry: LevelProgress = { stars: s };
    if (circuit && typeof circuit === 'object') entry.circuit = circuit as Circuit;
    out.levels[id] = entry;
  }
  return out;
}

export function saveProgress(storage: StorageLike | null, p: Progress): boolean {
  return writeJson(storage, PROGRESS_KEY, p);
}

/** Keep the best star count. */
export function withStars(p: Progress, levelId: string, stars: number): Progress {
  const prev = p.levels[levelId];
  const best = Math.max(prev?.stars ?? 0, stars);
  return { ...p, levels: { ...p.levels, [levelId]: { ...prev, stars: best } } };
}

export function withCircuit(p: Progress, levelId: string, circuit: Circuit): Progress {
  const prev = p.levels[levelId];
  return { ...p, levels: { ...p.levels, [levelId]: { stars: prev?.stars ?? 0, circuit } } };
}

export function loadSettings(storage: StorageLike | null): Settings {
  const raw = readJson(storage, SETTINGS_KEY);
  const out = defaultSettings();
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as { speed?: unknown; hintOpen?: unknown };
  if (r.speed === 1 || r.speed === 2 || r.speed === 4) out.speed = r.speed;
  if (typeof r.hintOpen === 'boolean') out.hintOpen = r.hintOpen;
  return out;
}

export function saveSettings(storage: StorageLike | null, s: Settings): boolean {
  return writeJson(storage, SETTINGS_KEY, s);
}
