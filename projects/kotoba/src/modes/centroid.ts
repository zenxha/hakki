import type {
  CalibrationAsset,
  CentroidDifficultyConfig,
  CentroidPuzzle,
  CentroidScoreResult,
  CentroidViolation,
  ConceptItem,
  ConceptScoreDetail,
  Difficulty,
  EmbeddingVector,
  Lang,
  TextEmbedder,
} from '../types.ts';
import {
  calibrateSimilarity,
  cosineSimilarity,
  dequantizeInt8,
  l2Normalize,
} from '../core/embedder.ts';
import { createPrng, shuffleDeterministic } from '../core/prng.ts';
import { assessKeywordSalad, findBlockedTerm, measureLength, normalizeText } from '../core/text.ts';
import { EN_CONCEPTS } from '../data/concepts-en.ts';
import { JA_CONCEPTS } from '../data/concepts-ja.ts';

export const CENTROID_DIFFICULTY_CONFIGS: Record<Difficulty, CentroidDifficultyConfig> = {
  easy: {
    difficulty: 'easy',
    targetCount: 2,
    trapCount: 1,
    minTargetDistance: 0.08,
    maxTargetDistance: 0.24,
    minTrapProximity: 0.72,
    maxTrapProximity: 0.87,
    enWordBudget: 9,
    jaCharBudget: 26,
    trapWeight: 0.45,
  },
  medium: {
    difficulty: 'medium',
    targetCount: 3,
    trapCount: 1,
    minTargetDistance: 0.10,
    maxTargetDistance: 0.28,
    minTrapProximity: 0.76,
    maxTrapProximity: 0.90,
    enWordBudget: 7,
    jaCharBudget: 20,
    trapWeight: 0.55,
  },
  hard: {
    difficulty: 'hard',
    targetCount: 4,
    trapCount: 2,
    minTargetDistance: 0.11,
    maxTargetDistance: 0.34,
    minTrapProximity: 0.79,
    maxTrapProximity: 0.93,
    enWordBudget: 6,
    jaCharBudget: 16,
    trapWeight: 0.65,
  },
};

export function getConceptBank(lang: Lang): ConceptItem[] {
  return lang === 'en' ? EN_CONCEPTS : JA_CONCEPTS;
}

export function getCentroidBudget(lang: Lang, difficulty: Difficulty): { budget: number; unit: 'words' | 'chars' } {
  const cfg = CENTROID_DIFFICULTY_CONFIGS[difficulty];
  return lang === 'en'
    ? { budget: cfg.enWordBudget, unit: 'words' }
    : { budget: cfg.jaCharBudget, unit: 'chars' };
}

export function computeCentroidVector(vectors: readonly EmbeddingVector[]): Float32Array {
  if (vectors.length === 0) return new Float32Array(0);
  const dim = vectors[0].length;
  const sum = new Float32Array(dim);
  for (const v of vectors) {
    for (let i = 0; i < dim; i++) sum[i] += v[i];
  }
  return l2Normalize(sum);
}

/**
 * Generate a candidate Centroid + Traps puzzle directly from a concept bank and embedding map,
 * enforcing pairwise target cosine distance and trap proximity to the target centroid.
 */
export function generateCentroidPuzzleFromVectors(
  lang: Lang,
  difficulty: Difficulty,
  seed: string,
  concepts: readonly ConceptItem[],
  vectorMap: ReadonlyMap<string, EmbeddingVector>,
): CentroidPuzzle {
  const cfg = CENTROID_DIFFICULTY_CONFIGS[difficulty];
  const rng = createPrng(`centroid-gen:${lang}:${difficulty}:${seed}`);
  const { budget, unit } = getCentroidBudget(lang, difficulty);
  const available = concepts.filter((c) => vectorMap.has(c.id));

  let bestTargets: ConceptItem[] | null = null;
  let bestTraps: ConceptItem[] | null = null;
  let bestQuality = -Infinity;

  const attempts = 80;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const shuffled = shuffleDeterministic(available, rng);
    const chosen: ConceptItem[] = [shuffled[0]];

    for (let i = 1; i < shuffled.length && chosen.length < cfg.targetCount; i++) {
      const cand = shuffled[i];
      const candVec = vectorMap.get(cand.id)!;
      let ok = true;
      for (const prev of chosen) {
        const dist = 1 - cosineSimilarity(candVec, vectorMap.get(prev.id)!);
        if (dist < cfg.minTargetDistance || dist > cfg.maxTargetDistance) {
          ok = false;
          break;
        }
      }
      if (ok) chosen.push(cand);
    }

    if (chosen.length < cfg.targetCount) continue;

    const chosenIds = new Set(chosen.map((c) => c.id));
    const centroid = computeCentroidVector(chosen.map((c) => vectorMap.get(c.id)!));

    // Score remaining concepts by proximity to centroid
    const trapCandidates = available
      .filter((c) => !chosenIds.has(c.id))
      .map((c) => ({
        concept: c,
        sim: cosineSimilarity(vectorMap.get(c.id)!, centroid),
      }))
      .filter((x) => x.sim >= cfg.minTrapProximity && x.sim <= cfg.maxTrapProximity);

    if (trapCandidates.length < cfg.trapCount) continue;

    const pickedTraps = shuffleDeterministic(trapCandidates, rng)
      .slice(0, cfg.trapCount)
      .map((x) => x.concept);

    // Measure quality: prefer diverse categories and well-centered distance
    const categories = new Set(chosen.map((c) => c.category)).size;
    const meanTrapSim =
      pickedTraps.reduce((s, t) => s + cosineSimilarity(vectorMap.get(t.id)!, centroid), 0) /
      pickedTraps.length;
    const targetMidTrap = (cfg.minTrapProximity + cfg.maxTrapProximity) / 2;
    const quality = categories * 2 - Math.abs(meanTrapSim - targetMidTrap) * 10;

    if (quality > bestQuality) {
      bestQuality = quality;
      bestTargets = chosen;
      bestTraps = pickedTraps;
    }
  }

  // Fallback if strict distance band didn't match on synthetic tiny banks
  if (!bestTargets || !bestTraps) {
    const shuffled = shuffleDeterministic(available, rng);
    bestTargets = shuffled.slice(0, Math.min(cfg.targetCount, shuffled.length));
    const chosenIds = new Set(bestTargets.map((c) => c.id));
    const rest = shuffled.filter((c) => !chosenIds.has(c.id));
    bestTraps = rest.slice(0, Math.min(cfg.trapCount, rest.length));
  }

  return {
    id: `centroid-${lang}-${difficulty}-${seed}`,
    lang,
    difficulty,
    seed,
    targets: bestTargets,
    traps: bestTraps,
    budget,
    budgetUnit: unit,
    trapWeight: cfg.trapWeight,
  };
}

/**
 * Deterministically select a pre-verified Centroid + Traps puzzle for a given (lang, difficulty, seed).
 * Falls back to dynamic vector-filtered generation if the verified pool is empty.
 */
export function generateCentroidPuzzle(
  lang: Lang,
  difficulty: Difficulty,
  seed: string,
  calibration: CalibrationAsset,
): CentroidPuzzle {
  const bank = getConceptBank(lang);
  const byId = new Map(bank.map((c) => [c.id, c]));
  const langCal = calibration[lang];
  const cfg = CENTROID_DIFFICULTY_CONFIGS[difficulty];
  const { budget, unit } = getCentroidBudget(lang, difficulty);
  const pool = langCal.verifiedPuzzles?.[difficulty] ?? [];

  if (pool.length > 0) {
    const rng = createPrng(`centroid-pool:${lang}:${difficulty}:${seed}`);
    const idx = Math.floor(rng() * pool.length);
    const chosen = pool[idx];
    const targets = chosen.targetIds.map((id) => byId.get(id)).filter((x): x is ConceptItem => Boolean(x));
    const traps = chosen.trapIds.map((id) => byId.get(id)).filter((x): x is ConceptItem => Boolean(x));
    if (targets.length === chosen.targetIds.length && traps.length === chosen.trapIds.length) {
      return {
        id: `centroid-${lang}-${difficulty}-${seed}`,
        lang,
        difficulty,
        seed,
        targets,
        traps,
        budget,
        budgetUnit: unit,
        trapWeight: cfg.trapWeight,
        verifiedSolutions: chosen.topSolutions,
      };
    }
  }

  const vecMap = new Map<string, EmbeddingVector>();
  for (const [id, q] of Object.entries(langCal.conceptVectors)) {
    vecMap.set(id, dequantizeInt8(q));
  }
  return generateCentroidPuzzleFromVectors(lang, difficulty, seed, bank, vecMap);
}

/** Collect all blocked literal root words for a puzzle (both targets and traps). */
export function getPuzzleBlockedRoots(puzzle: CentroidPuzzle): string[] {
  const roots = new Set<string>();
  for (const item of [...puzzle.targets, ...puzzle.traps]) {
    roots.add(item.label);
    for (const r of item.blockedRoots) {
      if (r.trim()) roots.add(r.trim());
    }
  }
  return [...roots];
}

/** Validate phrase constraints synchronously (empty, budget, blocked roots, keyword salad). */
export function validateCentroidPhrase(
  puzzle: CentroidPuzzle,
  phrase: string,
): {
  hardValid: boolean;
  violations: CentroidViolation[];
  lengthUsed: number;
  saladPenalty: number;
} {
  const norm = normalizeText(phrase);
  const { count } = measureLength(norm, puzzle.lang);
  const violations: CentroidViolation[] = [];

  if (!norm || count === 0) {
    violations.push({
      code: 'empty',
      message: puzzle.lang === 'ja' ? 'フレーズを入力してください。' : 'Enter a short phrase.',
    });
    return { hardValid: false, violations, lengthUsed: 0, saladPenalty: 1 };
  }

  if (count > puzzle.budget) {
    violations.push({
      code: 'over_budget',
      message:
        puzzle.lang === 'ja'
          ? `文字数オーバー（${count}/${puzzle.budget}文字）。`
          : `Over word budget (${count}/${puzzle.budget} words).`,
      detail: `${count}/${puzzle.budget}`,
    });
  }

  const blocked = findBlockedTerm(norm, getPuzzleBlockedRoots(puzzle), puzzle.lang);
  if (blocked) {
    violations.push({
      code: 'root_word',
      message:
        puzzle.lang === 'ja'
          ? `禁止ルート語「${blocked}」を含んでいます。言い換えてください。`
          : `Contains blocked root word "${blocked}". Say it without saying it.`,
      detail: blocked,
    });
  }

  const salad = assessKeywordSalad(norm, puzzle.lang);
  if (salad.isSalad) {
    violations.push({
      code: 'keyword_salad',
      message:
        salad.reason ??
        (puzzle.lang === 'ja'
          ? 'キーワードの羅列ではなく自然なフレーズにしてください。'
          : 'Avoid keyword lists; write a natural phrase.'),
    });
  }

  const hardValid = !violations.some((v) => v.code !== 'keyword_salad');
  return {
    hardValid,
    violations,
    lengthUsed: count,
    saladPenalty: salad.isSalad ? salad.penalty : 1,
  };
}

/** Pure vector scoring core (reusable by both runtime UI and offline auto-verifier). */
export function scoreCentroidVectors(
  puzzle: CentroidPuzzle,
  phrase: string,
  phraseVec: EmbeddingVector,
  targetVecs: ReadonlyMap<string, EmbeddingVector>,
  trapVecs: ReadonlyMap<string, EmbeddingVector>,
  percentiles: readonly number[],
): CentroidScoreResult {
  const check = validateCentroidPhrase(puzzle, phrase);

  const targetDetails: ConceptScoreDetail[] = puzzle.targets.map((t) => {
    const vec = targetVecs.get(t.id);
    const raw = vec ? cosineSimilarity(phraseVec, vec) : 0;
    return {
      id: t.id,
      label: t.label,
      rawSimilarity: Number(raw.toFixed(4)),
      calibrated: Number(calibrateSimilarity(raw, percentiles).toFixed(1)),
    };
  });

  const trapDetails: ConceptScoreDetail[] = puzzle.traps.map((t) => {
    const vec = trapVecs.get(t.id);
    const raw = vec ? cosineSimilarity(phraseVec, vec) : 0;
    return {
      id: t.id,
      label: t.label,
      rawSimilarity: Number(raw.toFixed(4)),
      calibrated: Number(calibrateSimilarity(raw, percentiles).toFixed(1)),
    };
  });

  if (!check.hardValid) {
    return {
      valid: false,
      violations: check.violations,
      score: 0,
      weakestTarget: 0,
      closestTrap: 0,
      rawMinimax: 0,
      brevityMultiplier: 1,
      saladPenalty: check.saladPenalty,
      lengthUsed: check.lengthUsed,
      budget: puzzle.budget,
      targetDetails,
      trapDetails,
    };
  }

  const weakestTarget =
    targetDetails.length > 0 ? Math.min(...targetDetails.map((d) => d.calibrated)) : 0;
  const closestTrap =
    trapDetails.length > 0 ? Math.max(...trapDetails.map((d) => d.calibrated)) : 0;

  // Minimax: weakest target minus closest trap penalty (trap penalty kicks in smoothly above 25th pct)
  const trapPenalty = puzzle.trapWeight * Math.max(0, closestTrap - 25);
  const rawMinimax = Math.max(0, weakestTarget - trapPenalty);

  // Brevity bonus: rewards concise phrases within per-language budget (up to 1.12x)
  const ratio = Math.min(1, check.lengthUsed / Math.max(1, puzzle.budget));
  const brevityMultiplier = Number((1.12 - 0.16 * ratio).toFixed(3));

  const score = Math.max(
    0,
    Math.min(100, Math.round(rawMinimax * brevityMultiplier * check.saladPenalty)),
  );

  return {
    valid: check.violations.length === 0,
    violations: check.violations,
    score,
    weakestTarget: Number(weakestTarget.toFixed(1)),
    closestTrap: Number(closestTrap.toFixed(1)),
    rawMinimax: Number(rawMinimax.toFixed(1)),
    brevityMultiplier,
    saladPenalty: check.saladPenalty,
    lengthUsed: check.lengthUsed,
    budget: puzzle.budget,
    targetDetails,
    trapDetails,
  };
}

/**
 * Full async Centroid + Traps scorer using the shared multilingual embedder.
 * Uses precomputed concept vectors when provided, otherwise embeds concept descriptions on the fly.
 */
export async function scoreCentroidPhrase(
  puzzle: CentroidPuzzle,
  phrase: string,
  embedder: TextEmbedder,
  percentiles: readonly number[],
  precomputedConceptVectors?: ReadonlyMap<string, EmbeddingVector>,
): Promise<CentroidScoreResult> {
  const check = validateCentroidPhrase(puzzle, phrase);
  if (!check.hardValid) {
    return {
      valid: false,
      violations: check.violations,
      score: 0,
      weakestTarget: 0,
      closestTrap: 0,
      rawMinimax: 0,
      brevityMultiplier: 1,
      saladPenalty: check.saladPenalty,
      lengthUsed: check.lengthUsed,
      budget: puzzle.budget,
      targetDetails: puzzle.targets.map((t) => ({ id: t.id, label: t.label, rawSimilarity: 0, calibrated: 0 })),
      trapDetails: puzzle.traps.map((t) => ({ id: t.id, label: t.label, rawSimilarity: 0, calibrated: 0 })),
    };
  }

  const targetVecs = new Map<string, EmbeddingVector>();
  const trapVecs = new Map<string, EmbeddingVector>();
  const missingConcepts: ConceptItem[] = [];

  for (const item of [...puzzle.targets, ...puzzle.traps]) {
    const pre = precomputedConceptVectors?.get(item.id);
    if (pre) {
      if (puzzle.targets.some((t) => t.id === item.id)) targetVecs.set(item.id, pre);
      if (puzzle.traps.some((t) => t.id === item.id)) trapVecs.set(item.id, pre);
    } else {
      missingConcepts.push(item);
    }
  }

  const [phraseVec, missingVecs] = await Promise.all([
    embedder.embed(normalizeText(phrase), 'query'),
    missingConcepts.length > 0
      ? embedder.embedBatch(
          missingConcepts.map((c) => `${c.label}: ${c.description}`),
          'passage',
        )
      : Promise.resolve([] as EmbeddingVector[]),
  ]);

  missingConcepts.forEach((c, idx) => {
    const v = missingVecs[idx];
    if (puzzle.targets.some((t) => t.id === c.id)) targetVecs.set(c.id, v);
    if (puzzle.traps.some((t) => t.id === c.id)) trapVecs.set(c.id, v);
  });

  return scoreCentroidVectors(puzzle, phrase, phraseVec, targetVecs, trapVecs, percentiles);
}

/**
 * Offline puzzle auto-verifier: confirms at least `minSolutions` real phrases from the candidate bank
 * satisfy all rules (budget, root-word blocking, no keyword salad) and score >= `minScore`.
 */
export function verifyCentroidPuzzleOffline(
  puzzle: CentroidPuzzle,
  candidatePhrases: readonly string[],
  candidateVectors: readonly EmbeddingVector[],
  conceptVectors: ReadonlyMap<string, EmbeddingVector>,
  percentiles: readonly number[],
  options: { minSolutions?: number; minScore?: number; topK?: number } = {},
): { verified: boolean; qualifyingCount: number; topSolutions: Array<{ phrase: string; score: number }> } {
  const minSolutions = options.minSolutions ?? 3;
  const minScore = options.minScore ?? 45;
  const topK = options.topK ?? 5;

  const targetVecs = new Map<string, EmbeddingVector>();
  const trapVecs = new Map<string, EmbeddingVector>();
  for (const t of puzzle.targets) {
    const v = conceptVectors.get(t.id);
    if (v) targetVecs.set(t.id, v);
  }
  for (const t of puzzle.traps) {
    const v = conceptVectors.get(t.id);
    if (v) trapVecs.set(t.id, v);
  }

  const hits: Array<{ phrase: string; score: number }> = [];
  for (let i = 0; i < candidatePhrases.length; i++) {
    const phrase = candidatePhrases[i];
    const vec = candidateVectors[i];
    if (!vec) continue;
    const res = scoreCentroidVectors(puzzle, phrase, vec, targetVecs, trapVecs, percentiles);
    if (res.valid && res.score >= minScore) {
      hits.push({ phrase, score: res.score });
    }
  }

  hits.sort((a, b) => b.score - a.score);
  return {
    verified: hits.length >= minSolutions,
    qualifyingCount: hits.length,
    topSolutions: hits.slice(0, topK),
  };
}
