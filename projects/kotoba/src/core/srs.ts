import type { Lang, SrsCardState } from '../types.ts';

export const SRS_STORAGE_KEY = 'hakki.kotoba.srs.v1';

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * SM-2 spaced repetition review update.
 * quality: 0..5 (0-2 = miss/lapse -> resurface quickly, 3 = hard, 4 = good, 5 = bullseye).
 */
export function scheduleSm2(
  prev: SrsCardState | null,
  cardId: string,
  lang: Lang,
  quality: number,
  nowMs: number = Date.now(),
): SrsCardState {
  const q = Math.max(0, Math.min(5, Math.round(quality)));
  let repetitions = prev?.repetitions ?? 0;
  let intervalDays = prev?.intervalDays ?? 0;
  let easeFactor = prev?.easeFactor ?? 2.5;
  let lapses = prev?.lapses ?? 0;

  if (q < 3) {
    repetitions = 0;
    // Missed cards resurface immediately on next session / within 10 minutes
    intervalDays = 0;
    lapses += 1;
    easeFactor = Math.max(1.3, easeFactor - 0.2);
    return {
      cardId,
      lang,
      repetitions,
      intervalDays,
      easeFactor: Number(easeFactor.toFixed(3)),
      dueAt: nowMs + 1000, // resurface almost immediately in review queue
      lastReviewedAt: nowMs,
      lapses,
    };
  }

  if (repetitions === 0) {
    intervalDays = 1;
  } else if (repetitions === 1) {
    intervalDays = 6;
  } else {
    intervalDays = Math.max(1, Math.round(intervalDays * easeFactor));
  }
  repetitions += 1;

  // Classic SM-2 ease update
  easeFactor = easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  if (easeFactor < 1.3) easeFactor = 1.3;

  return {
    cardId,
    lang,
    repetitions,
    intervalDays,
    easeFactor: Number(easeFactor.toFixed(3)),
    dueAt: nowMs + intervalDays * DAY_MS,
    lastReviewedAt: nowMs,
    lapses,
  };
}

export class SrsQueueStore {
  private readonly storage: KeyValueStorage;
  private readonly storageKey: string;

  constructor(storage?: KeyValueStorage, storageKey: string = SRS_STORAGE_KEY) {
    this.storage = storage ?? createDefaultStorage();
    this.storageKey = storageKey;
  }

  loadAll(): Record<string, SrsCardState> {
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Record<string, SrsCardState>;
      if (!parsed || typeof parsed !== 'object') return {};
      return parsed;
    } catch {
      return {};
    }
  }

  saveAll(map: Record<string, SrsCardState>): void {
    this.storage.setItem(this.storageKey, JSON.stringify(map));
  }

  recordReview(cardId: string, lang: Lang, quality: number, nowMs: number = Date.now()): SrsCardState {
    const all = this.loadAll();
    const key = `${lang}:${cardId}`;
    const updated = scheduleSm2(all[key] ?? null, cardId, lang, quality, nowMs);
    all[key] = updated;
    this.saveAll(all);
    return updated;
  }

  getDueCards(lang: Lang, nowMs: number = Date.now()): SrsCardState[] {
    const all = this.loadAll();
    return Object.values(all)
      .filter((c) => c.lang === lang && c.dueAt <= nowMs)
      .sort((a, b) => {
        // Prioritize recently lapsed cards, then earliest dueAt
        if (b.lapses !== a.lapses) return b.lapses - a.lapses;
        return a.dueAt - b.dueAt;
      });
  }

  getStats(lang: Lang, nowMs: number = Date.now()): { total: number; due: number; mastered: number } {
    const all = Object.values(this.loadAll()).filter((c) => c.lang === lang);
    const due = all.filter((c) => c.dueAt <= nowMs).length;
    const mastered = all.filter((c) => c.repetitions >= 2 && c.dueAt > nowMs).length;
    return { total: all.length, due, mastered };
  }

  clear(): void {
    this.storage.removeItem(this.storageKey);
  }
}

export class MemoryStorage implements KeyValueStorage {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

function createDefaultStorage(): KeyValueStorage {
  if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
    return globalThis.localStorage;
  }
  return new MemoryStorage();
}
