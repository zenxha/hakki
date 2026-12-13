import { describe, expect, it } from 'vitest';
import type {
  CalibrationAsset,
  CentroidPuzzle,
  Difficulty,
  EmbeddingVector,
  Lang,
} from '../src/types.ts';
import {
  StaticLookupEmbedder,
  dequantizeInt8,
  l2Normalize,
} from '../src/core/embedder.ts';
import {
  CENTROID_DIFFICULTY_CONFIGS,
  generateCentroidPuzzle,
  getConceptBank,
  scoreCentroidPhrase,
  scoreCentroidVectors,
  validateCentroidPhrase,
  verifyCentroidPuzzleOffline,
} from '../src/modes/centroid.ts';
import calibrationRaw from '../src/data/generated/calibration.json';

const calibration = calibrationRaw as unknown as CalibrationAsset;

/** Build a controlled 4D unit vector for exact geometric tests. */
function vec4(a: number, b: number, c: number, d: number): Float32Array {
  return l2Normalize([a, b, c, d]);
}

/** Linear 101-point percentile curve spanning [0.0 .. 1.0] for clean controlled math. */
const LINEAR_PERCENTILES = Array.from({ length: 101 }, (_, i) => i / 100);

function makeEnPuzzle(overrides: Partial<CentroidPuzzle> = {}): CentroidPuzzle {
  return {
    id: 'test-en-centroid',
    lang: 'en',
    difficulty: 'medium',
    seed: 'test-seed',
    targets: [
      {
        id: 't1',
        label: 'Coffee',
        description: 'Warm roasted espresso',
        blockedRoots: ['coffee', 'espresso'],
        category: 'sensory',
      },
      {
        id: 't2',
        label: 'Rainstorm',
        description: 'Heavy falling rain on glass',
        blockedRoots: ['rain', 'storm'],
        category: 'atmosphere',
      },
    ],
    traps: [
      {
        id: 'x1',
        label: 'Office',
        description: 'Corporate cubicle workplace',
        blockedRoots: ['office', 'cubicle'],
        category: 'work',
      },
    ],
    budget: 7,
    budgetUnit: 'words',
    trapWeight: 0.55,
    ...overrides,
  };
}

function makeJaPuzzle(overrides: Partial<CentroidPuzzle> = {}): CentroidPuzzle {
  return {
    id: 'test-ja-centroid',
    lang: 'ja',
    difficulty: 'medium',
    seed: 'test-seed-ja',
    targets: [
      {
        id: 'jt1',
        label: '珈琲',
        description: '香り高い焙煎豆の飲み物',
        blockedRoots: ['珈琲', 'コーヒー'],
        category: 'sensory',
      },
      {
        id: 'jt2',
        label: '雨音',
        description: '窓を打つしずく',
        blockedRoots: ['雨', 'あめ'],
        category: 'atmosphere',
      },
    ],
    traps: [
      {
        id: 'jx1',
        label: '残業',
        description: '深夜のオフィス作業',
        blockedRoots: ['残業', 'オフィス'],
        category: 'work',
      },
    ],
    budget: 18,
    budgetUnit: 'chars',
    trapWeight: 0.55,
    ...overrides,
  };
}

describe('Centroid + Traps calibrated minimax + brevity scoring (EN & JA)', () => {
  it('scores deterministically in 0..100 and rewards brevity, strong weakest target, and trap avoidance in EN', () => {
    const puzzle = makeEnPuzzle();
    const targetVecs = new Map<string, EmbeddingVector>([
      ['t1', vec4(1, 0, 0, 0)],
      ['t2', vec4(0, 1, 0, 0)],
    ]);
    const trapVecs = new Map<string, EmbeddingVector>([['x1', vec4(0, 0, 1, 0)]]);

    // Balanced phrase vector hitting both targets equally (~0.707) with 0 trap similarity
    const balancedVec = vec4(1, 1, 0, 0);
    const shortRes = scoreCentroidVectors(
      puzzle,
      'dark roast window',
      balancedVec,
      targetVecs,
      trapVecs,
      LINEAR_PERCENTILES,
    );
    const shortResRepeat = scoreCentroidVectors(
      puzzle,
      'dark roast window',
      balancedVec,
      targetVecs,
      trapVecs,
      LINEAR_PERCENTILES,
    );
    const longRes = scoreCentroidVectors(
      puzzle,
      'steaming dark roast beside a drenched window',
      balancedVec,
      targetVecs,
      trapVecs,
      LINEAR_PERCENTILES,
    );

    expect(shortRes).toEqual(shortResRepeat);
    expect(shortRes.valid).toBe(true);
    expect(shortRes.score).toBeGreaterThanOrEqual(0);
    expect(shortRes.score).toBeLessThanOrEqual(100);
    // Shorter phrase gets strictly higher brevityMultiplier and score than longer phrase with identical vector
    expect(shortRes.brevityMultiplier).toBeGreaterThan(longRes.brevityMultiplier);
    expect(shortRes.score).toBeGreaterThan(longRes.score);

    // Higher trap similarity lowers score
    const trapLeaningVec = vec4(1, 1, 1.2, 0);
    const trapRes = scoreCentroidVectors(
      puzzle,
      'dark roast window',
      trapLeaningVec,
      targetVecs,
      trapVecs,
      LINEAR_PERCENTILES,
    );
    expect(trapRes.closestTrap).toBeGreaterThan(shortRes.closestTrap);
    expect(trapRes.score).toBeLessThan(shortRes.score);

    // Weaker target lowers score (minimax bottleneck)
    const unbalancedVec = vec4(0.98, 0.2, 0, 0);
    const weakRes = scoreCentroidVectors(
      puzzle,
      'dark roast window',
      unbalancedVec,
      targetVecs,
      trapVecs,
      LINEAR_PERCENTILES,
    );
    expect(weakRes.weakestTarget).toBeLessThan(shortRes.weakestTarget);
    expect(weakRes.score).toBeLessThan(shortRes.score);
  });

  it('scores deterministically with brevity, trap penalty, and minimax in JA', () => {
    const puzzle = makeJaPuzzle();
    const targetVecs = new Map<string, EmbeddingVector>([
      ['jt1', vec4(1, 0, 0, 0)],
      ['jt2', vec4(0, 1, 0, 0)],
    ]);
    const trapVecs = new Map<string, EmbeddingVector>([['jx1', vec4(0, 0, 1, 0)]]);

    const balancedVec = vec4(1, 1, 0, 0);
    const shortJa = scoreCentroidVectors(
      puzzle,
      '窓のしずくと焙煎',
      balancedVec,
      targetVecs,
      trapVecs,
      LINEAR_PERCENTILES,
    );
    const longJa = scoreCentroidVectors(
      puzzle,
      '窓を叩くしずくと立ち上る焙煎の香り',
      balancedVec,
      targetVecs,
      trapVecs,
      LINEAR_PERCENTILES,
    );

    expect(shortJa.valid).toBe(true);
    expect(longJa.valid).toBe(true);
    expect(shortJa.brevityMultiplier).toBeGreaterThan(longJa.brevityMultiplier);
    expect(shortJa.score).toBeGreaterThan(longJa.score);

    // Trap proximity lowers JA score
    const trapJa = scoreCentroidVectors(
      puzzle,
      '窓のしずくと焙煎',
      vec4(1, 1, 1.2, 0),
      targetVecs,
      trapVecs,
      LINEAR_PERCENTILES,
    );
    expect(trapJa.score).toBeLessThan(shortJa.score);

    // Weak target lowers JA score
    const weakJa = scoreCentroidVectors(
      puzzle,
      '窓のしずくと焙煎',
      vec4(0.98, 0.2, 0, 0),
      targetVecs,
      trapVecs,
      LINEAR_PERCENTILES,
    );
    expect(weakJa.score).toBeLessThan(shortJa.score);
  });
});

describe('Centroid + Traps constraints: root-word blocking, length budgets, and keyword salad', () => {
  it('blocks literal target/trap labels and inflected stems in EN and substrings in JA', async () => {
    const enPuzzle = makeEnPuzzle();
    const emptyEmbedder = new StaticLookupEmbedder({}, 4);

    // Literal label, inflected root ("raining", "stormy"), and trap label ("cubicles")
    for (const bad of [
      'hot coffee by the window',
      'steaming mug while raining outside',
      'stormy clouds over a warm mug',
      'quiet mug near the cubicles',
    ]) {
      const res = await scoreCentroidPhrase(enPuzzle, bad, emptyEmbedder, LINEAR_PERCENTILES);
      expect(res.valid).toBe(false);
      expect(res.score).toBe(0);
      expect(res.violations.some((v) => v.code === 'root_word')).toBe(true);
    }

    const jaPuzzle = makeJaPuzzle();
    for (const bad of [
      '温かい珈琲と窓のしずく',
      '静かに降る雨と焙煎の香り',
      '深夜のオフィスで飲む熱い湯気',
    ]) {
      const res = await scoreCentroidPhrase(jaPuzzle, bad, emptyEmbedder, LINEAR_PERCENTILES);
      expect(res.valid).toBe(false);
      expect(res.score).toBe(0);
      expect(res.violations.some((v) => v.code === 'root_word')).toBe(true);
    }
  });

  it('enforces per-language budgets (words in EN, content chars in JA)', async () => {
    const enPuzzle = makeEnPuzzle({ budget: 5 });
    const emptyEmbedder = new StaticLookupEmbedder({}, 4);

    const enOver = await scoreCentroidPhrase(
      enPuzzle,
      'steaming dark roast beside a drenched glass window',
      emptyEmbedder,
      LINEAR_PERCENTILES,
    );
    expect(enOver.valid).toBe(false);
    expect(enOver.score).toBe(0);
    expect(enOver.violations.some((v) => v.code === 'over_budget')).toBe(true);
    expect(enOver.lengthUsed).toBe(8);

    const jaPuzzle = makeJaPuzzle({ budget: 10 });
    const jaOver = await scoreCentroidPhrase(
      jaPuzzle,
      '窓を叩くしずくと立ち上る焙煎の香り',
      emptyEmbedder,
      LINEAR_PERCENTILES,
    );
    expect(jaOver.valid).toBe(false);
    expect(jaOver.score).toBe(0);
    expect(jaOver.violations.some((v) => v.code === 'over_budget')).toBe(true);
    expect(jaOver.lengthUsed).toBe(17);

    // Punctuation and spaces in JA do not push a 9-char phrase over budget (10)
    const jaPunctCheck = validateCentroidPhrase(jaPuzzle, '「窓のしずく」、　焙煎の香。');
    expect(jaPunctCheck.hardValid).toBe(true);
    expect(jaPunctCheck.lengthUsed).toBe(9);
  });

  it('penalizes keyword-salad dumps so cohesive phrases strictly outscore them in EN and JA', () => {
    const vec = vec4(1, 1, 0, 0);

    // EN
    const enPuzzle = makeEnPuzzle({ budget: 8 });
    const enTargets = new Map<string, EmbeddingVector>([
      ['t1', vec4(1, 0, 0, 0)],
      ['t2', vec4(0, 1, 0, 0)],
    ]);
    const enTraps = new Map<string, EmbeddingVector>([['x1', vec4(0, 0, 1, 0)]]);

    const enCohesive = scoreCentroidVectors(
      enPuzzle,
      'steaming dark roast beside a drenched window',
      vec,
      enTargets,
      enTraps,
      LINEAR_PERCENTILES,
    );
    const enSalad = scoreCentroidVectors(
      enPuzzle,
      'roast, mug, drenched, glass, aroma, clouds',
      vec,
      enTargets,
      enTraps,
      LINEAR_PERCENTILES,
    );
    expect(enCohesive.valid).toBe(true);
    expect(enSalad.valid).toBe(false);
    expect(enSalad.violations.some((v) => v.code === 'keyword_salad')).toBe(true);
    expect(enSalad.saladPenalty).toBeLessThan(0.6);
    expect(enCohesive.score).toBeGreaterThan(enSalad.score + 20);

    // JA
    const jaPuzzle = makeJaPuzzle({ budget: 20 });
    const jaTargets = new Map<string, EmbeddingVector>([
      ['jt1', vec4(1, 0, 0, 0)],
      ['jt2', vec4(0, 1, 0, 0)],
    ]);
    const jaTraps = new Map<string, EmbeddingVector>([['jx1', vec4(0, 0, 1, 0)]]);

    const jaCohesive = scoreCentroidVectors(
      jaPuzzle,
      '窓を叩くしずくと立ち上る焙煎の香り',
      vec,
      jaTargets,
      jaTraps,
      LINEAR_PERCENTILES,
    );
    const jaSalad = scoreCentroidVectors(
      jaPuzzle,
      '窓辺、しずく、焙煎、湯気、香り、曇り',
      vec,
      jaTargets,
      jaTraps,
      LINEAR_PERCENTILES,
    );
    expect(jaCohesive.valid).toBe(true);
    expect(jaSalad.valid).toBe(false);
    expect(jaSalad.violations.some((v) => v.code === 'keyword_salad')).toBe(true);
    expect(jaSalad.saladPenalty).toBeLessThan(0.6);
    expect(jaCohesive.score).toBeGreaterThan(jaSalad.score + 20);
  });
});

describe('Offline puzzle auto-verification and generated calibration.json pools', () => {
  it('verifyCentroidPuzzleOffline accepts solvable puzzles and rejects unsolvable puzzles', () => {
    const puzzle = makeEnPuzzle();
    const conceptVecs = new Map<string, EmbeddingVector>([
      ['t1', vec4(1, 0, 0, 0)],
      ['t2', vec4(0, 1, 0, 0)],
      ['x1', vec4(0, 0, 1, 0)],
    ]);

    const goodCandidates = [
      'warm mug by wet glass',
      'steaming roast on a damp sill',
      'dark brew watching drenched streets',
      'coffee in a rainy cubicle', // blocked root words -> must be ignored
    ];
    const goodVectors = [
      vec4(0.75, 0.72, 0.05, 0),
      vec4(0.70, 0.74, 0.08, 0),
      vec4(0.68, 0.70, 0.10, 0),
      vec4(0.75, 0.75, 0.0, 0),
    ];

    const ok = verifyCentroidPuzzleOffline(
      puzzle,
      goodCandidates,
      goodVectors,
      conceptVecs,
      LINEAR_PERCENTILES,
      { minSolutions: 3, minScore: 60 },
    );
    expect(ok.verified).toBe(true);
    expect(ok.qualifyingCount).toBe(3);
    expect(ok.topSolutions).toHaveLength(3);
    expect(ok.topSolutions[0].score).toBeGreaterThanOrEqual(ok.topSolutions[1].score);
    expect(ok.topSolutions.every((s) => !s.phrase.includes('coffee'))).toBe(true);

    // Unsolvable: candidate vectors are orthogonal to targets or squarely on the trap
    const badVectors = [
      vec4(0, 0, 1, 0),
      vec4(0, 0, 0, 1),
      vec4(0.1, 0.1, 0.98, 0),
      vec4(0, 0, 0, 1),
    ];
    const fail = verifyCentroidPuzzleOffline(
      puzzle,
      goodCandidates,
      badVectors,
      conceptVecs,
      LINEAR_PERCENTILES,
      { minSolutions: 3, minScore: 45 },
    );
    expect(fail.verified).toBe(false);
    expect(fail.qualifyingCount).toBe(0);
  });

  it('calibration.json contains verified pools for easy/medium/hard in EN & JA and deterministic generation', () => {
    const langs: Lang[] = ['en', 'ja'];
    const diffs: Difficulty[] = ['easy', 'medium', 'hard'];

    for (const lang of langs) {
      const cal = calibration[lang];
      expect(cal.percentiles).toHaveLength(101);
      for (let i = 1; i < cal.percentiles.length; i++) {
        expect(cal.percentiles[i]).toBeGreaterThanOrEqual(cal.percentiles[i - 1]);
      }

      const bankIds = new Set(getConceptBank(lang).map((c) => c.id));
      for (const diff of diffs) {
        const pool = cal.verifiedPuzzles[diff];
        expect(pool.length).toBeGreaterThan(0);
        const cfg = CENTROID_DIFFICULTY_CONFIGS[diff];

        for (const entry of pool) {
          expect(entry.targetIds).toHaveLength(cfg.targetCount);
          expect(entry.trapIds).toHaveLength(cfg.trapCount);
          expect(entry.topSolutions.length).toBeGreaterThan(0);
          for (const id of [...entry.targetIds, ...entry.trapIds]) {
            expect(bankIds.has(id)).toBe(true);
            expect(cal.conceptVectors[id]).toBeDefined();
            expect(dequantizeInt8(cal.conceptVectors[id]).length).toBe(calibration.dimensions);
          }
        }

        // Deterministic generation for identical (lang, difficulty, seed)
        const p1 = generateCentroidPuzzle(lang, diff, '2026-12-12', calibration);
        const p2 = generateCentroidPuzzle(lang, diff, '2026-12-12', calibration);
        expect(p1).toEqual(p2);
        expect(p1.targets).toHaveLength(cfg.targetCount);
        expect(p1.traps).toHaveLength(cfg.trapCount);
        expect(p1.verifiedSolutions && p1.verifiedSolutions.length).toBeGreaterThan(0);
      }
    }
  });
});
