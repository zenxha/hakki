import type {
  Difficulty,
  EmbeddingVector,
  Lang,
  QuickDrawCard,
  QuickDrawConfig,
  QuickDrawEmbeddingsAsset,
  QuickDrawSubmissionResult,
  TextEmbedder,
} from '../types.ts';
import { cosineSimilarity, dequantizeInt8 } from '../core/embedder.ts';
import { createPrng, shuffleDeterministic } from '../core/prng.ts';
import type { SrsQueueStore } from '../core/srs.ts';
import { findBlockedTerm, measureLength, normalizeText } from '../core/text.ts';
import { getQuickDrawCards } from '../data/quickdraw-bank.ts';

export const QUICKDRAW_CONFIGS: Record<Difficulty, QuickDrawConfig> = {
  easy: {
    difficulty: 'easy',
    timerSeconds: 60,
    enWordBudget: 5,
    jaCharBudget: 16,
  },
  medium: {
    difficulty: 'medium',
    timerSeconds: 60,
    enWordBudget: 4,
    jaCharBudget: 14,
  },
  hard: {
    difficulty: 'hard',
    timerSeconds: 60,
    enWordBudget: 4,
    jaCharBudget: 12,
  },
};

export function getQuickDrawBudget(lang: Lang, difficulty: Difficulty): { budget: number; unit: 'words' | 'chars' } {
  const cfg = QUICKDRAW_CONFIGS[difficulty];
  return lang === 'en'
    ? { budget: cfg.enWordBudget, unit: 'words' }
    : { budget: cfg.jaCharBudget, unit: 'chars' };
}

/**
 * Deterministically select a Quick-Draw card for a given (lang, difficulty, seed, roundIndex).
 * Identical ?seed=...&difficulty=... always produces the same card sequence.
 */
export function selectQuickDrawCard(
  lang: Lang,
  difficulty: Difficulty,
  seed: string,
  roundIndex = 0,
): QuickDrawCard {
  const all = getQuickDrawCards(lang);
  const tierCards = all.filter((c) => c.difficultyTier === difficulty);
  const pool = tierCards.length > 0 ? tierCards : all;
  const rng = createPrng(`quickdraw:${lang}:${difficulty}:${seed}`);
  const order = shuffleDeterministic(pool, rng);
  return order[Math.abs(roundIndex) % order.length];
}

/**
 * Pull the next due card from the localStorage SRS review queue, if any missed word is due.
 */
export function selectNextDueSrsCard(
  lang: Lang,
  srsStore: SrsQueueStore,
  nowMs: number = Date.now(),
): QuickDrawCard | null {
  const due = srsStore.getDueCards(lang, nowMs);
  if (due.length === 0) return null;
  const all = getQuickDrawCards(lang);
  const byId = new Map(all.map((c) => [c.id, c]));
  for (const state of due) {
    const card = byId.get(state.cardId);
    if (card) return card;
  }
  return null;
}

function normalizedExactMatch(a: string, b: string, lang: Lang): boolean {
  const na = normalizeText(a).toLowerCase().replace(/[\s\u3000、。,.!?！？「」"'’]/g, '');
  const nb = normalizeText(b).toLowerCase().replace(/[\s\u3000、。,.!?！？「」"'’]/g, '');
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (lang === 'en') {
    // Allow minor leading article differences ("a ..." / "the ...")
    const sa = na.replace(/^(a|an|the)/, '');
    const sb = nb.replace(/^(a|an|the)/, '');
    return sa.length >= 3 && sa === sb;
  }
  return false;
}

/**
 * Score a Quick-Draw Nuance answer deterministically:
 * - Enforces countdown timeout, per-language budget, and banned compromise words.
 * - Scores semantic precision against curated bullseye targets + close hits (partial credit) + speed bonus.
 * - Immediately returns reveal card fields (bullseyes, 1-line explanation, nuance contrasts) + SM-2 quality.
 */
export async function scoreQuickDrawAnswer(
  card: QuickDrawCard,
  answer: string,
  elapsedMs: number,
  config: QuickDrawConfig,
  embedder: TextEmbedder,
  precomputedAsset?: QuickDrawEmbeddingsAsset,
): Promise<QuickDrawSubmissionResult> {
  const norm = normalizeText(answer);
  const clampedElapsed = Math.max(0, Math.min(config.timerSeconds * 1000, Math.round(elapsedMs)));
  const reveal = {
    bullseyes: card.bullseyes,
    explanation: card.explanation,
    contrasts: card.contrasts,
  };

  // 1. Timeout check
  const timedOut = elapsedMs >= config.timerSeconds * 1000 || (!norm && elapsedMs > 0);
  if (elapsedMs >= config.timerSeconds * 1000 && !norm) {
    return {
      cardId: card.id,
      timedOut: true,
      answer: '',
      elapsedMs: config.timerSeconds * 1000,
      timerSeconds: config.timerSeconds,
      tier: 'timeout',
      semanticScore: 0,
      speedBonus: 0,
      totalScore: 0,
      bestMatchTerm: card.bullseyes[0] ?? '',
      bestMatchSim: 0,
      reveal,
      srsQuality: 1,
    };
  }

  if (!norm) {
    return {
      cardId: card.id,
      timedOut,
      rejectedReason: 'empty',
      answer: '',
      elapsedMs: clampedElapsed,
      timerSeconds: config.timerSeconds,
      tier: 'miss',
      semanticScore: 0,
      speedBonus: 0,
      totalScore: 0,
      bestMatchTerm: card.bullseyes[0] ?? '',
      bestMatchSim: 0,
      reveal,
      srsQuality: 1,
    };
  }

  // 2. Per-language budget check
  const { count } = measureLength(norm, card.lang);
  const budget = card.lang === 'en' ? config.enWordBudget : config.jaCharBudget;
  if (count > budget) {
    return {
      cardId: card.id,
      timedOut: false,
      rejectedReason: 'over_budget',
      rejectedDetail: `${count}/${budget}`,
      answer: norm,
      elapsedMs: clampedElapsed,
      timerSeconds: config.timerSeconds,
      tier: 'miss',
      semanticScore: 0,
      speedBonus: 0,
      totalScore: 0,
      bestMatchTerm: card.bullseyes[0] ?? '',
      bestMatchSim: 0,
      reveal,
      srsQuality: 1,
    };
  }

  // 3. Banned compromise-word check
  const compromiseHit = findBlockedTerm(norm, card.compromiseWords, card.lang);
  if (compromiseHit) {
    return {
      cardId: card.id,
      timedOut: false,
      rejectedReason: 'compromise_word',
      rejectedDetail: compromiseHit,
      answer: norm,
      elapsedMs: clampedElapsed,
      timerSeconds: config.timerSeconds,
      tier: 'miss',
      semanticScore: 0,
      speedBonus: 0,
      totalScore: 0,
      bestMatchTerm: card.bullseyes[0] ?? '',
      bestMatchSim: 0,
      reveal,
      srsQuality: 1,
    };
  }

  // 4. Exact lexical bullseye / close-hit check
  const speedRatio = Math.max(0, 1 - clampedElapsed / (config.timerSeconds * 1000));
  const computeSpeedBonus = (eligible: boolean) =>
    eligible ? Math.round(speedRatio * 15) : 0;

  for (const b of card.bullseyes) {
    if (normalizedExactMatch(norm, b, card.lang)) {
      const speedBonus = computeSpeedBonus(true);
      return {
        cardId: card.id,
        timedOut: false,
        answer: norm,
        elapsedMs: clampedElapsed,
        timerSeconds: config.timerSeconds,
        tier: 'bullseye',
        semanticScore: 100,
        speedBonus,
        totalScore: Math.min(100, 88 + speedBonus),
        bestMatchTerm: b,
        bestMatchSim: 1,
        reveal,
        srsQuality: 5,
      };
    }
  }

  for (const c of card.closeHits) {
    if (normalizedExactMatch(norm, c, card.lang)) {
      const speedBonus = computeSpeedBonus(true);
      return {
        cardId: card.id,
        timedOut: false,
        answer: norm,
        elapsedMs: clampedElapsed,
        timerSeconds: config.timerSeconds,
        tier: 'close',
        semanticScore: 84,
        speedBonus,
        totalScore: Math.min(96, Math.round(84 * 0.88 + speedBonus)),
        bestMatchTerm: c,
        bestMatchSim: 0.94,
        reveal,
        srsQuality: 4,
      };
    }
  }

  // 5. Semantic embedding precision scoring against bullseyes + close hits
  const allTargets = [...card.bullseyes, ...card.closeHits];
  const targetVecs = new Map<string, EmbeddingVector>();
  const missingTerms: string[] = [];

  for (const term of allTargets) {
    const key = `${card.id}::${term}`;
    const q = precomputedAsset?.vectors[key];
    if (q) {
      targetVecs.set(term, dequantizeInt8(q));
    } else {
      missingTerms.push(term);
    }
  }

  const [answerVec, missingVecs] = await Promise.all([
    embedder.embed(norm, 'query'),
    missingTerms.length > 0
      ? embedder.embedBatch(missingTerms, 'passage')
      : Promise.resolve([] as EmbeddingVector[]),
  ]);

  missingTerms.forEach((term, idx) => {
    targetVecs.set(term, missingVecs[idx]);
  });

  let bestBullseyeTerm = card.bullseyes[0] ?? '';
  let bestBullseyeSim = -1;
  for (const b of card.bullseyes) {
    const sim = cosineSimilarity(answerVec, targetVecs.get(b)!);
    if (sim > bestBullseyeSim) {
      bestBullseyeSim = sim;
      bestBullseyeTerm = b;
    }
  }

  let bestCloseTerm = card.closeHits[0] ?? '';
  let bestCloseSim = -1;
  for (const c of card.closeHits) {
    const sim = cosineSimilarity(answerVec, targetVecs.get(c)!);
    if (sim > bestCloseSim) {
      bestCloseSim = sim;
      bestCloseTerm = c;
    }
  }

  // Map multilingual-e5-small cosine similarity into calibrated precision score (0..100)
  // For E5-small, unrelated terms sit around 0.72-0.78, related ~0.82-0.88, near-synonyms >= 0.89.
  const bullseyeNorm = Math.max(0, Math.min(1, (bestBullseyeSim - 0.76) / (0.94 - 0.76)));
  const closeNorm = Math.max(0, Math.min(1, (bestCloseSim - 0.76) / (0.94 - 0.76))) * 0.90;

  const useBullseye = bullseyeNorm >= closeNorm;
  const bestMatchTerm = useBullseye ? bestBullseyeTerm : bestCloseTerm;
  const bestMatchSim = Number((useBullseye ? bestBullseyeSim : bestCloseSim).toFixed(4));
  const semanticScore = Math.round(Math.max(bullseyeNorm, closeNorm) * 100);

  let tier: QuickDrawSubmissionResult['tier'];
  let srsQuality: number;
  if (bestBullseyeSim >= 0.915 || semanticScore >= 88) {
    tier = 'bullseye';
    srsQuality = 5;
  } else if (semanticScore >= 68) {
    tier = 'close';
    srsQuality = 4;
  } else if (semanticScore >= 42) {
    tier = 'partial';
    srsQuality = 3;
  } else {
    tier = 'miss';
    srsQuality = 1;
  }

  const speedBonus = computeSpeedBonus(tier === 'bullseye' || tier === 'close' || semanticScore >= 55);
  const totalScore = Math.max(0, Math.min(100, Math.round(semanticScore * 0.88 + speedBonus)));

  return {
    cardId: card.id,
    timedOut: false,
    answer: norm,
    elapsedMs: clampedElapsed,
    timerSeconds: config.timerSeconds,
    tier,
    semanticScore,
    speedBonus,
    totalScore,
    bestMatchTerm,
    bestMatchSim,
    reveal,
    srsQuality,
  };
}
