import { describe, expect, it } from 'vitest';
import type {
  DialsPuzzle,
  PragmaticAxisId,
  ProbeWeightsAsset,
} from '../src/types.ts';
import {
  StaticLookupEmbedder,
  dequantizeInt8,
  l2Normalize,
} from '../src/core/embedder.ts';
import { normalizeText } from '../src/core/text.ts';
import {
  generateDialsPuzzle,
  inferPragmaticAxes,
  scoreDialsDraft,
} from '../src/modes/dials.ts';
import { PRAGMATIC_AXES } from '../src/data/dials-bank.ts';
import { GOLDEN_CASES, type GoldenDialsCase } from '../src/data/golden-cases.ts';

import probesRaw from '../src/data/generated/probes.json';
import goldenEmbRaw from '../src/data/generated/golden-emb.json';

const probes = probesRaw as unknown as ProbeWeightsAsset;
const goldenEmb = goldenEmbRaw as unknown as {
  queries: Record<string, number[]>;
  passages: Record<string, number[]>;
};

function getGoldenQueryVec(text: string): Float32Array {
  const q = goldenEmb.queries[text.trim()];
  if (!q) {
    throw new Error(`Missing golden query vector for: ${text}`);
  }
  return dequantizeInt8(q);
}

/** Construct a unit vector orthogonal to a given vector (for guaranteed off-topic tests). */
function makeOrthogonalVector(v: Float32Array): Float32Array {
  const out = new Float32Array(v.length);
  // Pick a basis direction least aligned with v and Gram-Schmidt orthogonalize
  let minIdx = 0;
  let minAbs = Math.abs(v[0]);
  for (let i = 1; i < v.length; i++) {
    const a = Math.abs(v[i]);
    if (a < minAbs) {
      minAbs = a;
      minIdx = i;
    }
  }
  out[minIdx] = 1;
  const dot = v[minIdx];
  for (let i = 0; i < v.length; i++) {
    out[i] -= dot * v[i];
  }
  return l2Normalize(out);
}

/** Blend two unit vectors `a * (1 - t) + b * t` and L2-normalize. */
function blendVectors(a: Float32Array, b: Float32Array, t: number): Float32Array {
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) {
    out[i] = a[i] * (1 - t) + b[i] * t;
  }
  return l2Normalize(out);
}

describe('Bilingual pragmatic probe inference (EN & JA)', () => {
  const dialsGolden = GOLDEN_CASES.filter(
    (c): c is GoldenDialsCase => c.mode === 'dials',
  );

  it('returns 0..100 values for all 6 axes and separates low vs high tones in both EN and JA', () => {
    const allAxisIds = PRAGMATIC_AXES.map((a) => a.id);

    // Check every golden dials phrase produces finite 0..100 readings across all 6 axes
    for (const gc of dialsGolden) {
      const rA = inferPragmaticAxes(getGoldenQueryVec(gc.phraseA), probes);
      const rB = inferPragmaticAxes(getGoldenQueryVec(gc.phraseB), probes);
      for (const axisId of allAxisIds) {
        expect(rA[axisId]).toBeGreaterThanOrEqual(0);
        expect(rA[axisId]).toBeLessThanOrEqual(100);
        expect(rB[axisId]).toBeGreaterThanOrEqual(0);
        expect(rB[axisId]).toBeLessThanOrEqual(100);
      }
    }

    // Verify clear directional separation on all 6 axes in BOTH EN and JA using
    // same-scenario contrastive pairs (holding topic constant) with real E5 vectors
    const byId = new Map(dialsGolden.map((c) => [c.id, c]));
    const axisContrastChecks: Array<{
      axis: PragmaticAxisId;
      enHigh: string;
      enLow: string;
      jaHigh: string;
      jaLow: string;
    }> = [
      {
        axis: 'formality',
        enHigh: byId.get('gd-en-03')!.phraseA, // Corporate vs Casual
        enLow: byId.get('gd-en-03')!.phraseB,
        jaHigh: byId.get('gd-ja-03')!.phraseA,
        jaLow: byId.get('gd-ja-03')!.phraseB,
      },
      {
        axis: 'directness',
        enHigh: byId.get('gd-en-05')!.phraseB, // Blunt vs Hedging
        enLow: byId.get('gd-en-05')!.phraseA,
        jaHigh: byId.get('gd-ja-05')!.phraseB,
        jaLow: byId.get('gd-ja-05')!.phraseA,
      },
      {
        axis: 'warmth',
        enHigh: byId.get('gd-en-01')!.phraseA, // Warm vs Cold
        enLow: byId.get('gd-en-01')!.phraseB,
        jaHigh: byId.get('gd-ja-01')!.phraseA,
        jaLow: byId.get('gd-ja-01')!.phraseB,
      },
      {
        axis: 'urgency',
        enHigh: byId.get('gd-en-02')!.phraseA, // Urgent vs Chill
        enLow: byId.get('gd-en-02')!.phraseB,
        jaHigh: byId.get('gd-ja-02')!.phraseA,
        jaLow: byId.get('gd-ja-02')!.phraseB,
      },
      {
        axis: 'confidence',
        enHigh: byId.get('gd-en-03')!.phraseA, // Confident vs Apologetic
        enLow: byId.get('gd-en-03')!.phraseB,
        jaHigh: byId.get('gd-ja-03')!.phraseA,
        jaLow: byId.get('gd-ja-03')!.phraseB,
      },
      {
        axis: 'drama',
        enHigh: byId.get('gd-en-04')!.phraseA, // Dramatic vs Dry
        enLow: byId.get('gd-en-04')!.phraseB,
        jaHigh: byId.get('gd-ja-04')!.phraseA,
        jaLow: byId.get('gd-ja-04')!.phraseB,
      },
    ];

    for (const check of axisContrastChecks) {
      const enHighVal = inferPragmaticAxes(getGoldenQueryVec(check.enHigh), probes)[check.axis];
      const enLowVal = inferPragmaticAxes(getGoldenQueryVec(check.enLow), probes)[check.axis];
      expect(enHighVal).toBeGreaterThan(enLowVal + 20);

      const jaHighVal = inferPragmaticAxes(getGoldenQueryVec(check.jaHigh), probes)[check.axis];
      const jaLowVal = inferPragmaticAxes(getGoldenQueryVec(check.jaLow), probes)[check.axis];
      expect(jaHighVal).toBeGreaterThan(jaLowVal + 20);
    }
  });
});

describe('Pragmatic Dials scoring: gauge feedback, par bonus, limits, banned words, cliché, off-topic', () => {
  function makeControlledPuzzle(lang: 'en' | 'ja'): {
    puzzle: DialsPuzzle;
    goodText: string;
    goodVec: Float32Array;
    anchorVec: Float32Array;
    clicheVec: Float32Array;
  } {
    const gc = GOLDEN_CASES.find(
      (c): c is GoldenDialsCase => c.mode === 'dials' && c.id === (lang === 'en' ? 'gd-en-01' : 'gd-ja-01'),
    )!;
    const goodVec = getGoldenQueryVec(gc.phraseA);
    const basePuzzle = generateDialsPuzzle(lang, 'medium', '2026-12-12');
    const readings = inferPragmaticAxes(goodVec, probes);

    // Build a puzzle whose targets sit right on goodVec's readings so goodVec qualifies for par bonus
    const puzzle: DialsPuzzle = {
      ...basePuzzle,
      dials: gc.dials.map((d) => ({
        axisId: d.axisId,
        target: Math.round(readings[d.axisId]),
      })),
      toleranceRadius: 15,
      maxDrafts: 4,
      bannedWords: lang === 'en' ? ['sorry', 'raincheck'] : ['すみません', '予定'],
      budget: lang === 'en' ? 35 : 80,
      meaningFloor: 0.75,
    };

    const anchorVec = dequantizeInt8(
      goldenEmb.passages[`${gc.scenarioPrompt} ${gc.contextAnchor}`.trim()],
    );
    const clicheVec = dequantizeInt8(goldenEmb.passages[gc.clicheBaseline.trim()]);

    return { puzzle, goodText: gc.phraseA, goodVec, anchorVec, clicheVec };
  }

  it('provides draft-by-draft gauge readings and awards higher par bonus to earlier accurate drafts', async () => {
    const { puzzle, goodText, goodVec, anchorVec, clicheVec } = makeControlledPuzzle('en');
    const embedder = new StaticLookupEmbedder({
      [normalizeText(goodText)]: Array.from(goodVec),
    });

    const draft1 = await scoreDialsDraft(puzzle, goodText, 1, embedder, probes, {
      anchorVec,
      clicheVec,
    });
    const draft2 = await scoreDialsDraft(puzzle, goodText, 2, embedder, probes, {
      anchorVec,
      clicheVec,
    });
    const draft4 = await scoreDialsDraft(puzzle, goodText, 4, embedder, probes, {
      anchorVec,
      clicheVec,
    });

    expect(draft1.valid).toBe(true);
    expect(draft1.allWithinTolerance).toBe(true);
    expect(draft1.readings).toHaveLength(puzzle.dials.length);
    for (const r of draft1.readings) {
      expect(r.delta).toBeCloseTo(r.value - r.target, 1);
      expect(r.withinTolerance).toBe(Math.abs(r.delta) <= puzzle.toleranceRadius);
    }

    // Identical accuracy, strictly decreasing parBonus across drafts 1 -> 2 -> 4
    expect(draft1.accuracyScore).toBe(draft2.accuracyScore);
    expect(draft1.parBonus).toBeGreaterThan(draft2.parBonus);
    expect(draft2.parBonus).toBeGreaterThan(draft4.parBonus);
    expect(draft4.parBonus).toBe(0);
    expect(draft1.totalScore).toBeGreaterThan(draft4.totalScore);
  });

  it('enforces draft limit (draftIndex > maxDrafts -> no_drafts_left, valid: false, score: 0)', async () => {
    const { puzzle, goodText } = makeControlledPuzzle('en');
    const emptyEmbedder = new StaticLookupEmbedder({});

    const res = await scoreDialsDraft(puzzle, goodText, puzzle.maxDrafts + 1, emptyEmbedder, probes);
    expect(res.valid).toBe(false);
    expect(res.totalScore).toBe(0);
    expect(res.violations.some((v) => v.code === 'no_drafts_left')).toBe(true);
  });

  it('enforces banned words in both EN and JA', async () => {
    // EN banned word
    const enCtx = makeControlledPuzzle('en');
    const enBannedText = 'Sorry guys, I have to pass on drinks tonight!';
    const enEmbedder = new StaticLookupEmbedder({
      [normalizeText(enBannedText)]: Array.from(enCtx.goodVec),
    });
    const enRes = await scoreDialsDraft(enCtx.puzzle, enBannedText, 1, enEmbedder, probes, {
      anchorVec: enCtx.anchorVec,
      clicheVec: enCtx.clicheVec,
    });
    expect(enRes.valid).toBe(false);
    expect(enRes.totalScore).toBe(0);
    expect(enRes.violations.some((v) => v.code === 'banned_word' && v.detail === 'sorry')).toBe(true);

    // JA banned word
    const jaCtx = makeControlledPuzzle('ja');
    const jaBannedText = 'すみません、今日は体力が限界だから飲み会はパスするね！';
    const jaEmbedder = new StaticLookupEmbedder({
      [normalizeText(jaBannedText)]: Array.from(jaCtx.goodVec),
    });
    const jaRes = await scoreDialsDraft(jaCtx.puzzle, jaBannedText, 1, jaEmbedder, probes, {
      anchorVec: jaCtx.anchorVec,
      clicheVec: jaCtx.clicheVec,
    });
    expect(jaRes.valid).toBe(false);
    expect(jaRes.totalScore).toBe(0);
    expect(jaRes.violations.some((v) => v.code === 'banned_word' && v.detail === 'すみません')).toBe(true);
  });

  it('awards higher cliché originality bonus to fresh on-vibe drafts than copying clicheBaseline', async () => {
    const { puzzle, goodText, goodVec, anchorVec, clicheVec } = makeControlledPuzzle('en');
    const clicheCopyText = 'I cannot make it to drinks tonight, maybe next round!';
    // Blend near clicheVec (distance ~0.01) vs fresh goodVec (further from cliché while still on-topic)
    const nearClicheVec = blendVectors(clicheVec, goodVec, 0.05);

    const embedder = new StaticLookupEmbedder({
      [normalizeText(goodText)]: Array.from(goodVec),
      [normalizeText(clicheCopyText)]: Array.from(nearClicheVec),
    });

    const freshRes = await scoreDialsDraft(puzzle, goodText, 1, embedder, probes, {
      anchorVec,
      clicheVec,
    });
    const clicheRes = await scoreDialsDraft(puzzle, clicheCopyText, 1, embedder, probes, {
      anchorVec,
      clicheVec,
    });

    expect(freshRes.valid).toBe(true);
    expect(clicheRes.valid).toBe(true);
    expect(freshRes.clicheDistance).toBeGreaterThan(clicheRes.clicheDistance);
    expect(freshRes.clicheOriginalityBonus).toBeGreaterThan(clicheRes.clicheOriginalityBonus);
  });

  it('rejects off-topic drafts and keyword-stuffed tone dumps while still returning gauge readings', async () => {
    const { puzzle, goodVec, anchorVec, clicheVec } = makeControlledPuzzle('en');
    const offTopicText = 'Photosynthesis converts sunlight into glucose inside plant chloroplasts.';
    const stuffedText = 'casual, warm, blunt, friendly, direct, upbeat';
    const orthoVec = makeOrthogonalVector(anchorVec);

    const embedder = new StaticLookupEmbedder({
      [normalizeText(offTopicText)]: Array.from(orthoVec),
      [normalizeText(stuffedText)]: Array.from(goodVec),
    });

    // 1. Semantic off-topic (similarity ~0 < meaningFloor)
    const offRes = await scoreDialsDraft(puzzle, offTopicText, 1, embedder, probes, {
      anchorVec,
      clicheVec,
    });
    expect(offRes.valid).toBe(false);
    expect(offRes.totalScore).toBe(0);
    expect(offRes.violations.some((v) => v.code === 'off_topic')).toBe(true);
    expect(offRes.meaningSimilarity).toBeLessThan(puzzle.meaningFloor);
    expect(offRes.readings).toHaveLength(puzzle.dials.length);
    for (const r of offRes.readings) {
      expect(r.value).toBeGreaterThanOrEqual(0);
      expect(r.value).toBeLessThanOrEqual(100);
    }

    // 2. Keyword-stuffed tone list rejected as off_topic even with high vector similarity
    const stuffedRes = await scoreDialsDraft(puzzle, stuffedText, 1, embedder, probes, {
      anchorVec,
      clicheVec,
    });
    expect(stuffedRes.valid).toBe(false);
    expect(stuffedRes.totalScore).toBe(0);
    expect(stuffedRes.violations.some((v) => v.code === 'off_topic')).toBe(true);
    expect(stuffedRes.readings).toHaveLength(puzzle.dials.length);
  });
});
