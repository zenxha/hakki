import { describe, expect, it } from 'vitest';
import type {
  CalibrationAsset,
  CentroidPuzzle,
  DialsPuzzle,
  EmbeddingVector,
  GameMode,
  Lang,
  ProbeWeightsAsset,
  QuickDrawCard,
  TextEmbedder,
} from '../src/types.ts';
import {
  DEFAULT_DIMENSIONS,
  DEFAULT_MODEL_ID,
  TransformersE5Embedder,
  dequantizeInt8,
} from '../src/core/embedder.ts';
import { normalizeText } from '../src/core/text.ts';
import { GOLDEN_CASES } from '../src/data/golden-cases.ts';
import { scoreCentroidPhrase } from '../src/modes/centroid.ts';
import { scoreDialsDraft } from '../src/modes/dials.ts';
import { QUICKDRAW_CONFIGS, scoreQuickDrawAnswer } from '../src/modes/quickdraw.ts';

import calibrationRaw from '../src/data/generated/calibration.json';
import probesRaw from '../src/data/generated/probes.json';
import goldenEmbRaw from '../src/data/generated/golden-emb.json';

const calibration = calibrationRaw as unknown as CalibrationAsset;
const probes = probesRaw as unknown as ProbeWeightsAsset;
const goldenEmb = goldenEmbRaw as unknown as {
  modelId: string;
  dimensions: number;
  queries: Record<string, number[]>;
  passages: Record<string, number[]>;
};

/**
 * Zero-network snapshot embedder backed by real precomputed Xenova/multilingual-e5-small
 * int8 vectors in `src/data/generated/golden-emb.json`.
 * Indexes both raw trimmed text and NFKC-normalized text so mode scorers always hit cleanly.
 */
class GoldenSnapshotEmbedder implements TextEmbedder {
  readonly modelId = goldenEmb.modelId ?? DEFAULT_MODEL_ID;
  readonly dimensions = goldenEmb.dimensions ?? DEFAULT_DIMENSIONS;
  private readonly queries = new Map<string, Float32Array>();
  private readonly passages = new Map<string, Float32Array>();

  constructor() {
    for (const [k, q] of Object.entries(goldenEmb.queries)) {
      const vec = dequantizeInt8(q);
      this.queries.set(k.trim(), vec);
      this.queries.set(normalizeText(k), vec);
    }
    for (const [k, q] of Object.entries(goldenEmb.passages)) {
      const vec = dequantizeInt8(q);
      this.passages.set(k.trim(), vec);
      this.passages.set(normalizeText(k), vec);
    }
  }

  async embed(text: string, kind: 'query' | 'passage' = 'query'): Promise<EmbeddingVector> {
    const trimmed = text.trim();
    const norm = normalizeText(text);
    const primary = kind === 'passage' ? this.passages : this.queries;
    const secondary = kind === 'passage' ? this.queries : this.passages;
    const hit =
      primary.get(trimmed) ??
      primary.get(norm) ??
      secondary.get(trimmed) ??
      secondary.get(norm);
    if (hit) return hit;
    throw new Error(`GoldenSnapshotEmbedder missing ${kind} vector for: "${trimmed}"`);
  }

  async embedBatch(
    texts: string[],
    kind: 'query' | 'passage' = 'query',
  ): Promise<EmbeddingVector[]> {
    return Promise.all(texts.map((t) => this.embed(t, kind)));
  }
}

interface GoldenEvaluationReport {
  total: number;
  passedCount: number;
  agreement: number;
  byLang: Record<Lang, { passed: number; total: number }>;
  byMode: Record<GameMode, { passed: number; total: number }>;
  failures: Array<{ id: string; scoreA: number; scoreB: number }>;
}

async function evaluateGoldenCases(embedder: TextEmbedder): Promise<GoldenEvaluationReport> {
  const byLang: Record<Lang, { passed: number; total: number }> = {
    en: { passed: 0, total: 0 },
    ja: { passed: 0, total: 0 },
  };
  const byMode: Record<GameMode, { passed: number; total: number }> = {
    centroid: { passed: 0, total: 0 },
    dials: { passed: 0, total: 0 },
    quickdraw: { passed: 0, total: 0 },
  };
  const failures: Array<{ id: string; scoreA: number; scoreB: number }> = [];
  let passedCount = 0;

  for (const gc of GOLDEN_CASES) {
    let scoreA = 0;
    let scoreB = 0;

    if (gc.mode === 'centroid') {
      const puzzle: CentroidPuzzle = {
        id: gc.id,
        lang: gc.lang,
        difficulty: 'medium',
        seed: gc.id,
        targets: gc.targets.map((t) => ({ ...t, category: 'golden' })),
        traps: gc.traps.map((t) => ({ ...t, category: 'golden' })),
        budget: gc.budget,
        budgetUnit: gc.lang === 'en' ? 'words' : 'chars',
        trapWeight: 0.55,
      };
      const pcts = calibration[gc.lang].percentiles;
      const resA = await scoreCentroidPhrase(puzzle, gc.phraseA, embedder, pcts);
      const resB = await scoreCentroidPhrase(puzzle, gc.phraseB, embedder, pcts);
      scoreA = resA.score;
      scoreB = resB.score;
    } else if (gc.mode === 'dials') {
      const puzzle: DialsPuzzle = {
        id: gc.id,
        lang: gc.lang,
        difficulty: 'medium',
        seed: gc.id,
        scenario: {
          id: gc.id,
          lang: gc.lang,
          prompt: gc.scenarioPrompt,
          contextAnchor: gc.contextAnchor,
          clicheBaseline: gc.clicheBaseline,
          bannedWords: [],
          preferredAxes: gc.dials.map((d) => d.axisId),
        },
        dials: gc.dials,
        toleranceRadius: 15,
        maxDrafts: 4,
        bannedWords: [],
        budget: gc.lang === 'en' ? 40 : 100,
        budgetUnit: gc.lang === 'en' ? 'words' : 'chars',
        meaningFloor: 0.76,
      };
      const resA = await scoreDialsDraft(puzzle, gc.phraseA, 1, embedder, probes);
      const resB = await scoreDialsDraft(puzzle, gc.phraseB, 1, embedder, probes);
      scoreA = resA.totalScore;
      scoreB = resB.totalScore;
    } else {
      const card: QuickDrawCard = {
        id: gc.id,
        lang: gc.lang,
        category: 'golden',
        prompt: gc.prompt,
        compromiseWords: gc.compromiseWords,
        bullseyes: gc.bullseyes,
        closeHits: gc.closeHits,
        explanation: gc.rationale,
        contrasts: [],
        difficultyTier: 'medium',
      };
      const cfg = QUICKDRAW_CONFIGS.medium;
      const resA = await scoreQuickDrawAnswer(card, gc.phraseA, 3200, cfg, embedder);
      const resB = await scoreQuickDrawAnswer(card, gc.phraseB, 3200, cfg, embedder);
      scoreA = resA.totalScore;
      scoreB = resB.totalScore;
    }

    const passed = scoreA > scoreB;
    byLang[gc.lang].total += 1;
    byMode[gc.mode].total += 1;
    if (passed) {
      passedCount += 1;
      byLang[gc.lang].passed += 1;
      byMode[gc.mode].passed += 1;
    } else {
      failures.push({ id: gc.id, scoreA, scoreB });
    }
  }

  return {
    total: GOLDEN_CASES.length,
    passedCount,
    agreement: passedCount / Math.max(1, GOLDEN_CASES.length),
    byLang,
    byMode,
    failures,
  };
}

/** Detect local `.model-cache` without requiring `@types/node` during `tsc --noEmit`. */
async function resolveLocalModelCacheDir(): Promise<string | null> {
  try {
    const fsSpecifier = 'node:' + 'fs';
    const urlSpecifier = 'node:' + 'url';
    const fsMod = (await import(/* @vite-ignore */ fsSpecifier)) as {
      existsSync(p: string): boolean;
    };
    const urlMod = (await import(/* @vite-ignore */ urlSpecifier)) as {
      fileURLToPath(u: URL): string;
    };
    const cacheDir = urlMod.fileURLToPath(new URL('../.model-cache', import.meta.url));
    const onnxPath = urlMod.fileURLToPath(
      new URL(
        '../.model-cache/Xenova/multilingual-e5-small/onnx/model_quantized.onnx',
        import.meta.url,
      ),
    );
    return fsMod.existsSync(onnxPath) ? cacheDir : null;
  } catch {
    return null;
  }
}

describe('Bilingual Golden Pairwise Benchmark (42 EN/JA cases across all 3 modes)', () => {
  it('contains 30–50 curated cases (42 total) spanning EN & JA and all 3 modes', () => {
    expect(GOLDEN_CASES.length).toBeGreaterThanOrEqual(30);
    expect(GOLDEN_CASES.length).toBeLessThanOrEqual(50);
    expect(GOLDEN_CASES).toHaveLength(42);

    const ids = new Set<string>();
    const countsByLang: Record<Lang, number> = { en: 0, ja: 0 };
    const countsByMode: Record<GameMode, number> = { centroid: 0, dials: 0, quickdraw: 0 };

    for (const gc of GOLDEN_CASES) {
      expect(ids.has(gc.id)).toBe(false);
      ids.add(gc.id);
      expect(gc.phraseA.trim().length).toBeGreaterThan(0);
      expect(gc.phraseB.trim().length).toBeGreaterThan(0);
      expect(gc.rationale.trim().length).toBeGreaterThan(0);
      countsByLang[gc.lang] += 1;
      countsByMode[gc.mode] += 1;
    }

    expect(countsByLang.en).toBe(21);
    expect(countsByLang.ja).toBe(21);
    expect(countsByMode.centroid).toBe(14);
    expect(countsByMode.dials).toBe(14);
    expect(countsByMode.quickdraw).toBe(14);
  });

  it('achieves >90% overall agreement and >85% per language & per mode using offline E5 snapshot', async () => {
    const snapshotEmbedder = new GoldenSnapshotEmbedder();
    const report = await evaluateGoldenCases(snapshotEmbedder);

    expect(report.total).toBe(42);
    expect(report.agreement).toBeGreaterThan(0.9);
    expect(report.byLang.en.passed / report.byLang.en.total).toBeGreaterThan(0.85);
    expect(report.byLang.ja.passed / report.byLang.ja.total).toBeGreaterThan(0.85);
    expect(report.byMode.centroid.passed / report.byMode.centroid.total).toBeGreaterThan(0.85);
    expect(report.byMode.dials.passed / report.byMode.dials.total).toBeGreaterThan(0.85);
    expect(report.byMode.quickdraw.passed / report.byMode.quickdraw.total).toBeGreaterThan(0.85);
  });

  it('achieves >90% overall agreement and >85% per language & per mode with live local E5 when .model-cache exists (or snapshot fallback in offline CI)', async () => {
    const cacheDir = await resolveLocalModelCacheDir();
    const embedder: TextEmbedder = cacheDir
      ? new TransformersE5Embedder({
          modelId: DEFAULT_MODEL_ID,
          dtype: 'q8',
          cacheDir,
          localFilesOnly: true,
        })
      : new GoldenSnapshotEmbedder();

    const report = await evaluateGoldenCases(embedder);

    expect(report.total).toBe(42);
    expect(report.agreement).toBeGreaterThan(0.9);
    expect(report.byLang.en.passed / report.byLang.en.total).toBeGreaterThan(0.85);
    expect(report.byLang.ja.passed / report.byLang.ja.total).toBeGreaterThan(0.85);
    expect(report.byMode.centroid.passed / report.byMode.centroid.total).toBeGreaterThan(0.85);
    expect(report.byMode.dials.passed / report.byMode.dials.total).toBeGreaterThan(0.85);
    expect(report.byMode.quickdraw.passed / report.byMode.quickdraw.total).toBeGreaterThan(0.85);
  }, 60_000);
});
