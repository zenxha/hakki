import type { ChallengeParams, Difficulty, GameMode, Lang } from '../types.ts';

/** FNV-1a 32-bit string hash for deterministic seeding. */
export function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic Mulberry32 PRNG returning floats in [0, 1). */
export function createPrng(seed: string | number): () => number {
  let a = typeof seed === 'number' ? seed >>> 0 : hashString(seed);
  if (a === 0) a = 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pick deterministic integer in [min, max] inclusive. */
export function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

/** Deterministic Fisher-Yates shuffle returning a new array. */
export function shuffleDeterministic<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

/** Return YYYY-MM-DD in UTC (or local if requested) for deterministic daily challenges. */
export function getDailySeed(date: Date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Launch date (UTC) used to number daily puzzles (#1 on 2026-12-12). */
export const DAILY_EPOCH_UTC = Date.UTC(2026, 11, 12);

const MS_PER_DAY = 86_400_000;

export function isDailySeed(seed: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(seed);
}

/** Return 1-based puzzle number since launch for a daily YYYY-MM-DD seed, or null if not/pre-launch. */
export function getDailyNumber(seed: string): number | null {
  if (!isDailySeed(seed)) return null;
  const [y, m, d] = seed.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d);
  const num = Math.floor((utc - DAILY_EPOCH_UTC) / MS_PER_DAY) + 1;
  return num >= 1 ? num : null;
}

/** Create a short human-readable custom seed. */
export function makeRandomSeed(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

const VALID_MODES = new Set<GameMode>(['centroid', 'dials', 'quickdraw']);
const VALID_LANGS = new Set<Lang>(['en', 'ja']);
const VALID_DIFFS = new Set<Difficulty>(['easy', 'medium', 'hard']);

export function parseChallengeParams(
  search: string,
  defaults?: Partial<ChallengeParams>,
): ChallengeParams {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const rawMode = params.get('mode') as GameMode | null;
  const rawLang = params.get('lang') as Lang | null;
  const rawDiff = params.get('difficulty') as Difficulty | null;
  const rawSeed = params.get('seed')?.trim();

  return {
    mode: rawMode && VALID_MODES.has(rawMode) ? rawMode : (defaults?.mode ?? 'centroid'),
    lang: rawLang && VALID_LANGS.has(rawLang) ? rawLang : (defaults?.lang ?? 'en'),
    difficulty: rawDiff && VALID_DIFFS.has(rawDiff) ? rawDiff : (defaults?.difficulty ?? 'medium'),
    seed: rawSeed && rawSeed.length > 0 ? rawSeed.slice(0, 40) : (defaults?.seed ?? getDailySeed()),
  };
}

export function formatChallengeSearch(params: ChallengeParams): string {
  const q = new URLSearchParams();
  q.set('mode', params.mode);
  q.set('lang', params.lang);
  q.set('difficulty', params.difficulty);
  q.set('seed', params.seed);
  return `?${q.toString()}`;
}

export function buildChallengeUrl(baseUrl: string, params: ChallengeParams): string {
  const cleanBase = baseUrl.split('?')[0].split('#')[0];
  return `${cleanBase}${formatChallengeSearch(params)}`;
}
