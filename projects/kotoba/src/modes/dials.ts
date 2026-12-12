import type {
  DialReading,
  DialTarget,
  DialsDifficultyConfig,
  DialsDraftResult,
  DialsPuzzle,
  DialsViolation,
  Difficulty,
  EmbeddingVector,
  Lang,
  PragmaticAxisId,
  ProbeWeightsAsset,
  TextEmbedder,
} from '../types.ts';
import {
  cosineSimilarity,
  dequantizeInt8,
  dotProduct,
} from '../core/embedder.ts';
import { createPrng, randInt, shuffleDeterministic } from '../core/prng.ts';
import { assessKeywordSalad, findBlockedTerm, measureLength, normalizeText } from '../core/text.ts';
import { getDialsScenarios, PRAGMATIC_AXES } from '../data/dials-bank.ts';

export const DIALS_DIFFICULTY_CONFIGS: Record<Difficulty, DialsDifficultyConfig> = {
  easy: {
    difficulty: 'easy',
    axisCount: 2,
    toleranceRadius: 20,
    maxDrafts: 5,
    requireConflict: false,
    includeBannedWords: false,
    enWordBudget: 30,
    jaCharBudget: 80,
    meaningFloor: 0.75,
  },
  medium: {
    difficulty: 'medium',
    axisCount: 3,
    toleranceRadius: 15,
    maxDrafts: 4,
    requireConflict: true,
    includeBannedWords: true,
    enWordBudget: 25,
    jaCharBudget: 68,
    meaningFloor: 0.77,
  },
  hard: {
    difficulty: 'hard',
    axisCount: 4,
    toleranceRadius: 12,
    maxDrafts: 3,
    requireConflict: true,
    includeBannedWords: true,
    enWordBudget: 22,
    jaCharBudget: 56,
    meaningFloor: 0.79,
  },
};

export function getDialsBudget(lang: Lang, difficulty: Difficulty): { budget: number; unit: 'words' | 'chars' } {
  const cfg = DIALS_DIFFICULTY_CONFIGS[difficulty];
  return lang === 'en'
    ? { budget: cfg.enWordBudget, unit: 'words' }
    : { budget: cfg.jaCharBudget, unit: 'chars' };
}

/**
 * Run lightweight offline-trained linear probes over a frozen multilingual sentence embedding
 * to produce smooth 0..100 readings for all 6 pragmatic axes.
 */
export function inferPragmaticAxes(
  vec: EmbeddingVector,
  probes: ProbeWeightsAsset,
): Record<PragmaticAxisId, number> {
  const out = {} as Record<PragmaticAxisId, number>;
  for (const axis of PRAGMATIC_AXES) {
    const p = probes.axes[axis.id];
    const raw = dotProduct(vec, p.weights) + p.bias;
    const mid = (p.minRaw + p.maxRaw) / 2;
    const halfSpan = Math.max(0.05, (p.maxRaw - p.minRaw) / 2);
    const z = (raw - mid) / halfSpan;
    // Smooth logistic calibration: z=-1 -> ~10, z=0 -> 50, z=+1 -> ~90
    const score = 100 / (1 + Math.exp(-2.2 * z));
    out[axis.id] = Number(Math.max(0, Math.min(100, score)).toFixed(1));
  }
  return out;
}

/**
 * Deterministically generate a Pragmatic Dials puzzle from (lang, difficulty, seed).
 */
export function generateDialsPuzzle(
  lang: Lang,
  difficulty: Difficulty,
  seed: string,
): DialsPuzzle {
  const cfg = DIALS_DIFFICULTY_CONFIGS[difficulty];
  const rng = createPrng(`dials:${lang}:${difficulty}:${seed}`);
  const scenarios = getDialsScenarios(lang);
  const scenario = scenarios[Math.floor(rng() * scenarios.length)];
  const { budget, unit } = getDialsBudget(lang, difficulty);

  const selectedAxes: PragmaticAxisId[] = [];
  const allAxes = PRAGMATIC_AXES.map((a) => a.id);

  // If conflicting axis pairing is enabled, start with a conflict pair from the scenario
  if (cfg.requireConflict && scenario.conflictPairs && scenario.conflictPairs.length > 0) {
    const pair = scenario.conflictPairs[Math.floor(rng() * scenario.conflictPairs.length)];
    selectedAxes.push(pair[0], pair[1]);
  }

  const remainingPreferred = shuffleDeterministic(
    scenario.preferredAxes.filter((a) => !selectedAxes.includes(a)),
    rng,
  );
  for (const a of remainingPreferred) {
    if (selectedAxes.length >= cfg.axisCount) break;
    selectedAxes.push(a);
  }

  const remainingAll = shuffleDeterministic(
    allAxes.filter((a) => !selectedAxes.includes(a)),
    rng,
  );
  for (const a of remainingAll) {
    if (selectedAxes.length >= cfg.axisCount) break;
    selectedAxes.push(a);
  }

  // Sample distinct, punchy target levels (avoiding boring dead-center 50 on every dial)
  const dials: DialTarget[] = selectedAxes.map((axisId, idx) => {
    if (cfg.requireConflict && idx < 2) {
      // Push conflict pair to opposing extremes (e.g. Blunt=82 + Warm=78 or Formal=82 + Chill=20)
      const high = idx === 0 ? rng() > 0.35 : rng() > 0.45;
      const target = high ? randInt(rng, 72, 88) : randInt(rng, 14, 30);
      return { axisId, target };
    }
    const band = rng();
    const target =
      band < 0.42
        ? randInt(rng, 14, 32)
        : band < 0.84
          ? randInt(rng, 68, 86)
          : randInt(rng, 42, 58);
    return { axisId, target };
  });

  const bannedWords = cfg.includeBannedWords
    ? scenario.bannedWords.slice(0, difficulty === 'hard' ? 4 : 2)
    : [];

  return {
    id: `dials-${lang}-${difficulty}-${seed}`,
    lang,
    difficulty,
    seed,
    scenario,
    dials,
    toleranceRadius: cfg.toleranceRadius,
    maxDrafts: cfg.maxDrafts,
    bannedWords,
    budget,
    budgetUnit: unit,
    meaningFloor: cfg.meaningFloor,
  };
}

/**
 * Evaluate a player draft on a Pragmatic Dials puzzle.
 * Enforces draft limit, length budget, banned words, meaning-preservation floor, and keyword-stuffing guard.
 */
export async function scoreDialsDraft(
  puzzle: DialsPuzzle,
  text: string,
  draftIndex: number,
  embedder: TextEmbedder,
  probes: ProbeWeightsAsset,
  overrideAnchors?: { anchorVec?: EmbeddingVector; clicheVec?: EmbeddingVector },
): Promise<DialsDraftResult> {
  const norm = normalizeText(text);
  const violations: DialsViolation[] = [];

  if (draftIndex > puzzle.maxDrafts) {
    violations.push({
      code: 'no_drafts_left',
      message:
        puzzle.lang === 'ja'
          ? `下書きの上限（${puzzle.maxDrafts}回）に達しました。`
          : `Draft limit reached (${puzzle.maxDrafts} max).`,
    });
  }

  const { count } = measureLength(norm, puzzle.lang);
  if (!norm || count === 0) {
    violations.push({
      code: 'empty',
      message: puzzle.lang === 'ja' ? 'メッセージを入力してください。' : 'Write a message draft first.',
    });
  } else if (count > puzzle.budget) {
    violations.push({
      code: 'over_budget',
      message:
        puzzle.lang === 'ja'
          ? `文字数オーバー（${count}/${puzzle.budget}文字）。`
          : `Over word budget (${count}/${puzzle.budget} words).`,
      detail: `${count}/${puzzle.budget}`,
    });
  }

  const banned = findBlockedTerm(norm, puzzle.bannedWords, puzzle.lang);
  if (banned) {
    violations.push({
      code: 'banned_word',
      message:
        puzzle.lang === 'ja'
          ? `禁止語「${banned}」が使われています。別の表現にしてください。`
          : `Banned word "${banned}" detected. Rephrase without it.`,
      detail: banned,
    });
  }

  // If empty or no drafts left, bail before embedding
  if (violations.some((v) => v.code === 'empty' || v.code === 'no_drafts_left')) {
    return {
      draftIndex,
      text: norm,
      valid: false,
      violations,
      readings: puzzle.dials.map((d) => ({
        axisId: d.axisId,
        value: 50,
        target: d.target,
        delta: 50 - d.target,
        withinTolerance: false,
      })),
      accuracyScore: 0,
      parBonus: 0,
      clicheOriginalityBonus: 0,
      clicheDistance: 0,
      meaningSimilarity: 0,
      totalScore: 0,
      allWithinTolerance: false,
    };
  }

  // Resolve scenario anchor & cliché baseline vectors (preferring precomputed offline vectors)
  const preAnchor = overrideAnchors?.anchorVec ??
    (probes.scenarioAnchors[puzzle.scenario.id]
      ? dequantizeInt8(probes.scenarioAnchors[puzzle.scenario.id])
      : undefined);
  const preCliche = overrideAnchors?.clicheVec ??
    (probes.clicheBaselines[puzzle.scenario.id]
      ? dequantizeInt8(probes.clicheBaselines[puzzle.scenario.id])
      : undefined);

  const [draftVec, anchorVec, clicheVec] = await Promise.all([
    embedder.embed(norm, 'query'),
    preAnchor
      ? Promise.resolve(preAnchor)
      : embedder.embed(`${puzzle.scenario.prompt} ${puzzle.scenario.contextAnchor}`, 'passage'),
    preCliche
      ? Promise.resolve(preCliche)
      : embedder.embed(puzzle.scenario.clicheBaseline, 'passage'),
  ]);

  const axisValues = inferPragmaticAxes(draftVec, probes);
  const readings: DialReading[] = puzzle.dials.map((d) => {
    const val = axisValues[d.axisId];
    const delta = Number((val - d.target).toFixed(1));
    return {
      axisId: d.axisId,
      value: val,
      target: d.target,
      delta,
      withinTolerance: Math.abs(delta) <= puzzle.toleranceRadius,
    };
  });

  const meaningSimilarity = Number(cosineSimilarity(draftVec, anchorVec).toFixed(4));
  const salad = assessKeywordSalad(norm, puzzle.lang);

  // Meaning-preservation floor against off-topic keyword stuffing
  if (meaningSimilarity < puzzle.meaningFloor || salad.isSalad) {
    violations.push({
      code: 'off_topic',
      message: salad.isSalad
        ? (salad.reason ??
          (puzzle.lang === 'ja'
            ? '語調キーワードの羅列ではなく、シチュエーションに沿った自然な文にしてください。'
            : 'Avoid tone-keyword stuffing; write a natural response that fits the scenario.'))
        : puzzle.lang === 'ja'
          ? `シチュエーションの意味から外れています（意味保持 ${(meaningSimilarity * 100).toFixed(0)}% < ${(puzzle.meaningFloor * 100).toFixed(0)}%）。`
          : `Off-topic for this scenario (meaning similarity ${(meaningSimilarity * 100).toFixed(0)}% < ${(puzzle.meaningFloor * 100).toFixed(0)}%).`,
      detail: `${meaningSimilarity.toFixed(3)}`,
    });
  }

  const allWithinTolerance = readings.every((r) => r.withinTolerance);
  const clicheSim = Math.max(0, Math.min(1, cosineSimilarity(draftVec, clicheVec)));
  const clicheDistance = Number((1 - clicheSim).toFixed(4));

  if (violations.length > 0) {
    return {
      draftIndex,
      text: norm,
      valid: false,
      violations,
      readings,
      accuracyScore: 0,
      parBonus: 0,
      clicheOriginalityBonus: 0,
      clicheDistance,
      meaningSimilarity,
      totalScore: 0,
      allWithinTolerance: false,
    };
  }

  // Accuracy score across target dials (0..100)
  const dialScores = readings.map((r) => {
    const err = Math.abs(r.delta);
    if (err <= puzzle.toleranceRadius) {
      // High reward inside tolerance zone: 82..100
      return 100 - (err / Math.max(1, puzzle.toleranceRadius)) * 18;
    }
    const over = err - puzzle.toleranceRadius;
    return Math.max(0, 82 - over * 1.65);
  });
  const accuracyScore = Number(
    (dialScores.reduce((s, x) => s + x, 0) / Math.max(1, dialScores.length)).toFixed(1),
  );

  // Cliché originality bonus (0..10): penalizes copying/paraphrasing the cliché baseline
  const clicheOriginalityBonus = Number(
    Math.max(0, Math.min(10, (clicheDistance - 0.03) * 65)).toFixed(1),
  );

  // Par bonus (0..12): rewards hitting the target vibe in fewer drafts
  const qualifiedForPar = allWithinTolerance || accuracyScore >= 76;
  const parRatio =
    puzzle.maxDrafts > 1
      ? Math.max(0, (puzzle.maxDrafts - draftIndex) / (puzzle.maxDrafts - 1))
      : 1;
  const parBonus = qualifiedForPar ? Number((parRatio * 12).toFixed(1)) : 0;

  const totalScore = Math.max(
    0,
    Math.min(100, Math.round(accuracyScore * 0.84 + clicheOriginalityBonus + parBonus)),
  );

  return {
    draftIndex,
    text: norm,
    valid: true,
    violations: [],
    readings,
    accuracyScore,
    parBonus,
    clicheOriginalityBonus,
    clicheDistance,
    meaningSimilarity,
    totalScore,
    allWithinTolerance,
  };
}
