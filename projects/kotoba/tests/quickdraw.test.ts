import { afterEach, describe, expect, it } from 'vitest';
import type { QuickDrawEmbeddingsAsset } from '../src/types.ts';
import {
  StaticLookupEmbedder,
  dequantizeInt8,
  l2Normalize,
} from '../src/core/embedder.ts';
import {
  MemoryStorage,
  SRS_STORAGE_KEY,
  SrsQueueStore,
  scheduleSm2,
} from '../src/core/srs.ts';
import {
  QUICKDRAW_CONFIGS,
  scoreQuickDrawAnswer,
  selectNextDueSrsCard,
  selectQuickDrawCard,
} from '../src/modes/quickdraw.ts';
import {
  QUICKDRAW_CARDS_EN,
  QUICKDRAW_CARDS_JA,
} from '../src/data/quickdraw-bank.ts';
import quickdrawEmbRaw from '../src/data/generated/quickdraw-emb.json';

const quickdrawEmb = quickdrawEmbRaw as unknown as QuickDrawEmbeddingsAsset;

/** Create a unit vector with a controlled cosine similarity `targetCos` to `base`. */
function vectorWithCosine(base: Float32Array, targetCos: number): Float32Array {
  // Construct unit vector orthogonal to base
  const ortho = new Float32Array(base.length);
  let idx = 0;
  for (let i = 1; i < base.length; i++) {
    if (Math.abs(base[i]) < Math.abs(base[idx])) idx = i;
  }
  ortho[idx] = 1;
  const dot = base[idx];
  for (let i = 0; i < base.length; i++) {
    ortho[i] -= dot * base[i];
  }
  const uOrtho = l2Normalize(ortho);

  const sin = Math.sqrt(Math.max(0, 1 - targetCos * targetCos));
  const out = new Float32Array(base.length);
  for (let i = 0; i < base.length; i++) {
    out[i] = targetCos * base[i] + sin * uOrtho[i];
  }
  return l2Normalize(out);
}

describe('Quick-Draw Nuance: timeout, compromise words, budget, scoring, and reveal cards', () => {
  const enCard = QUICKDRAW_CARDS_EN[0]; // qd_en_prec_01 (bullseyes: tedious/monotonous/soporific; compromise: boring/dull/bad)
  const jaCard = QUICKDRAW_CARDS_JA[0]; // qd_ja_reg_01 (bullseyes: 恐れ入りますが...; compromise: すみません/ちょっと/すいません)
  const cfg = QUICKDRAW_CONFIGS.medium; // 10s timer, EN 4 words, JA 14 chars

  it('handles countdown timeout with empty answer and populates full reveal card', async () => {
    const emptyEmbedder = new StaticLookupEmbedder({});
    const res = await scoreQuickDrawAnswer(
      enCard,
      '   ',
      cfg.timerSeconds * 1000,
      cfg,
      emptyEmbedder,
      quickdrawEmb,
    );

    expect(res.timedOut).toBe(true);
    expect(res.tier).toBe('timeout');
    expect(res.totalScore).toBe(0);
    expect(res.semanticScore).toBe(0);
    expect(res.speedBonus).toBe(0);
    expect(res.srsQuality).toBe(1);
    expect(res.reveal.bullseyes).toEqual(enCard.bullseyes);
    expect(res.reveal.explanation).toBe(enCard.explanation);
    expect(res.reveal.contrasts).toEqual(enCard.contrasts);
  });

  it('rejects banned compromise words in both EN and JA and still returns full reveal card', async () => {
    const emptyEmbedder = new StaticLookupEmbedder({});

    // EN compromise word (and inflected form)
    const enRes = await scoreQuickDrawAnswer(
      enCard,
      'painfully boring',
      2500,
      cfg,
      emptyEmbedder,
      quickdrawEmb,
    );
    expect(enRes.timedOut).toBe(false);
    expect(enRes.rejectedReason).toBe('compromise_word');
    expect(enRes.rejectedDetail).toBe('boring');
    expect(enRes.totalScore).toBe(0);
    expect(enRes.tier).toBe('miss');
    expect(enRes.srsQuality).toBe(1);
    expect(enRes.reveal.bullseyes.length).toBeGreaterThan(0);
    expect(enRes.reveal.explanation.length).toBeGreaterThan(0);
    expect(enRes.reveal.contrasts.length).toBeGreaterThan(0);

    // JA compromise word
    const jaRes = await scoreQuickDrawAnswer(
      jaCard,
      'すみませんが再送願います',
      2500,
      cfg,
      emptyEmbedder,
      quickdrawEmb,
    );
    expect(jaRes.timedOut).toBe(false);
    expect(jaRes.rejectedReason).toBe('compromise_word');
    expect(jaRes.rejectedDetail).toBe('すみません');
    expect(jaRes.totalScore).toBe(0);
    expect(jaRes.tier).toBe('miss');
    expect(jaRes.srsQuality).toBe(1);
    expect(jaRes.reveal.bullseyes).toEqual(jaCard.bullseyes);
    expect(jaRes.reveal.contrasts).toEqual(jaCard.contrasts);
  });

  it('enforces per-language length budgets (EN word budget, JA content char budget)', async () => {
    const emptyEmbedder = new StaticLookupEmbedder({});

    const enOver = await scoreQuickDrawAnswer(
      enCard,
      'way too many extra words here',
      2000,
      cfg, // enWordBudget = 4
      emptyEmbedder,
      quickdrawEmb,
    );
    expect(enOver.rejectedReason).toBe('over_budget');
    expect(enOver.totalScore).toBe(0);
    expect(enOver.srsQuality).toBe(1);
    expect(enOver.reveal.bullseyes).toEqual(enCard.bullseyes);

    const jaOver = await scoreQuickDrawAnswer(
      jaCard,
      '誠に申し訳ございませんが書類の再送をお願い申し上げます',
      2000,
      cfg, // jaCharBudget = 14
      emptyEmbedder,
      quickdrawEmb,
    );
    expect(jaOver.rejectedReason).toBe('over_budget');
    expect(jaOver.totalScore).toBe(0);
    expect(jaOver.srsQuality).toBe(1);
    expect(jaOver.reveal.bullseyes).toEqual(jaCard.bullseyes);
  });

  it('ranks exact bullseye > close hit > partial > miss and rewards faster answers with speed bonus', async () => {
    const bullseyeTerm = enCard.bullseyes[0];
    const closeTerm = enCard.closeHits[0];
    const bullseyeVec = dequantizeInt8(quickdrawEmb.vectors[`${enCard.id}::${bullseyeTerm}`]);

    // Controlled semantic vectors relative to the real E5 bullseye vector
    const semanticCloseVec = vectorWithCosine(bullseyeVec, 0.89); // ~72% semantic -> close
    const semanticPartialVec = vectorWithCosine(bullseyeVec, 0.845); // ~47% semantic -> partial
    const semanticMissVec = vectorWithCosine(bullseyeVec, 0.72); // 0% semantic -> miss

    const embedder = new StaticLookupEmbedder({
      'droning on': Array.from(semanticCloseVec),
      'sleep inducing': Array.from(semanticPartialVec),
      'vibrant fireworks': Array.from(semanticMissVec),
    });

    const exactFast = await scoreQuickDrawAnswer(
      enCard,
      bullseyeTerm,
      1500,
      cfg,
      embedder,
      quickdrawEmb,
    );
    const exactSlow = await scoreQuickDrawAnswer(
      enCard,
      bullseyeTerm,
      Math.round(cfg.timerSeconds * 1000 * 0.85),
      cfg,
      embedder,
      quickdrawEmb,
    );
    const closeHit = await scoreQuickDrawAnswer(
      enCard,
      closeTerm,
      1500,
      cfg,
      embedder,
      quickdrawEmb,
    );
    const semClose = await scoreQuickDrawAnswer(
      enCard,
      'droning on',
      3000,
      cfg,
      embedder,
      quickdrawEmb,
    );
    const semPartial = await scoreQuickDrawAnswer(
      enCard,
      'sleep inducing',
      3000,
      cfg,
      embedder,
      quickdrawEmb,
    );
    const semMiss = await scoreQuickDrawAnswer(
      enCard,
      'vibrant fireworks',
      3000,
      cfg,
      embedder,
      quickdrawEmb,
    );

    // Tier hierarchy
    expect(exactFast.tier).toBe('bullseye');
    expect(closeHit.tier).toBe('close');
    expect(semClose.tier).toBe('close');
    expect(semPartial.tier).toBe('partial');
    expect(semMiss.tier).toBe('miss');

    expect(exactFast.totalScore).toBeGreaterThan(closeHit.totalScore);
    expect(closeHit.totalScore).toBeGreaterThan(semPartial.totalScore);
    expect(semPartial.totalScore).toBeGreaterThan(semMiss.totalScore);

    // Speed bonus: faster identical answer gets strictly higher speedBonus & totalScore
    expect(exactFast.speedBonus).toBeGreaterThan(exactSlow.speedBonus);
    expect(exactFast.totalScore).toBeGreaterThan(exactSlow.totalScore);

    // SRS quality aligns with accuracy tiers
    expect(exactFast.srsQuality).toBe(5);
    expect(closeHit.srsQuality).toBe(4);
    expect(semPartial.srsQuality).toBe(3);
    expect(semMiss.srsQuality).toBe(1);
  });

  it('ensures every EN and JA card has non-empty bullseyes, explanation, contrasts, and precomputed vectors', () => {
    const allCards = [...QUICKDRAW_CARDS_EN, ...QUICKDRAW_CARDS_JA];
    expect(QUICKDRAW_CARDS_EN.length).toBeGreaterThanOrEqual(20);
    expect(QUICKDRAW_CARDS_JA.length).toBeGreaterThanOrEqual(20);

    for (const card of allCards) {
      expect(card.bullseyes.length).toBeGreaterThan(0);
      expect(card.explanation.trim().length).toBeGreaterThan(0);
      expect(card.contrasts.length).toBeGreaterThan(0);
      for (const c of card.contrasts) {
        expect(c.term.trim().length).toBeGreaterThan(0);
        expect(c.nuance.trim().length).toBeGreaterThan(0);
      }
      for (const term of [...card.bullseyes, ...card.closeHits]) {
        expect(quickdrawEmb.vectors[`${card.id}::${term}`]).toBeDefined();
      }
    }

    // Deterministic card selection
    expect(selectQuickDrawCard('en', 'hard', '2026-12-12', 0)).toEqual(
      selectQuickDrawCard('en', 'hard', '2026-12-12', 0),
    );
    expect(selectQuickDrawCard('ja', 'easy', '2026-12-12', 2)).toEqual(
      selectQuickDrawCard('ja', 'easy', '2026-12-12', 2),
    );
  });
});

describe('SrsQueueStore persistence, missed-card resurfacing, and mastery progression', () => {
  const originalLocalStorageDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'localStorage',
  );

  afterEach(() => {
    if (originalLocalStorageDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorageDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  it('persists across store instances with MemoryStorage, resurfaces missed cards, and advances mastered cards', () => {
    const backing = new MemoryStorage();
    const store1 = new SrsQueueStore(backing);
    const t0 = 1_700_000_000_000;

    const missedCard = QUICKDRAW_CARDS_EN[0];
    const masteredCard = QUICKDRAW_CARDS_EN[1];

    // Record a miss (quality: 1) -> resurfaces immediately (+1000ms)
    const lapseState = store1.recordReview(missedCard.id, 'en', 1, t0);
    expect(lapseState.repetitions).toBe(0);
    expect(lapseState.intervalDays).toBe(0);
    expect(lapseState.lapses).toBe(1);

    // Record repeated mastery (quality: 5 twice -> interval advances 1d -> 6d)
    const firstPass = store1.recordReview(masteredCard.id, 'en', 5, t0);
    expect(firstPass.repetitions).toBe(1);
    expect(firstPass.intervalDays).toBe(1);
    const secondPass = store1.recordReview(masteredCard.id, 'en', 5, t0 + 1000);
    expect(secondPass.repetitions).toBe(2);
    expect(secondPass.intervalDays).toBe(6);

    // New store instance reading the same storage sees persisted state
    const store2 = new SrsQueueStore(backing);
    const checkTime = t0 + 2000;
    const due = store2.getDueCards('en', checkTime);
    expect(due.map((c) => c.cardId)).toEqual([missedCard.id]);

    const nextDue = selectNextDueSrsCard('en', store2, checkTime);
    expect(nextDue?.id).toBe(missedCard.id);

    const stats = store2.getStats('en', checkTime);
    expect(stats).toEqual({ total: 2, due: 1, mastered: 1 });

    // Once the missed card is answered with quality 5, it leaves the immediate due queue
    store2.recordReview(missedCard.id, 'en', 5, checkTime);
    expect(store2.getDueCards('en', checkTime + 5000)).toEqual([]);
    expect(selectNextDueSrsCard('en', store2, checkTime + 5000)).toBeNull();

    // Direct SM-2 check: third mastery review grows interval past 6 days
    const thirdPass = scheduleSm2(secondPass, masteredCard.id, 'en', 5, checkTime);
    expect(thirdPass.intervalDays).toBeGreaterThan(6);
  });

  it('integrates transparently with globalThis.localStorage when no custom storage is passed', () => {
    const mockBacking = new MemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: mockBacking,
      configurable: true,
      writable: true,
    });

    const t0 = 1_700_000_000_000;
    const jaCard = QUICKDRAW_CARDS_JA[2];

    const writerStore = new SrsQueueStore();
    writerStore.recordReview(jaCard.id, 'ja', 1, t0);
    expect(mockBacking.getItem(SRS_STORAGE_KEY)).toContain(jaCard.id);

    const readerStore = new SrsQueueStore();
    const nextDue = selectNextDueSrsCard('ja', readerStore, t0 + 2000);
    expect(nextDue?.id).toBe(jaCard.id);

    readerStore.clear();
    expect(readerStore.getDueCards('ja', t0 + 2000)).toEqual([]);
  });
});
