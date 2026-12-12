#!/usr/bin/env node
/**
 * Offline build-time ML pipeline for projects/kotoba:
 *  1. Embeds EN & JA concept banks and verification phrases with Xenova/multilingual-e5-small (q8).
 *  2. Builds empirical 101-point rank-calibration curves per language.
 *  3. Generates & auto-verifies Schema 1 puzzles (confirming >= N real phrases score above threshold).
 *  4. Trains lightweight L2-regularized linear probes on frozen E5 embeddings for all 6 pragmatic axes
 *     using paired bilingual contrastive data, and reports held-out leave-one-pair-out accuracy.
 *  5. Pre-embeds Schema 2 scenario anchors/clichés and Schema 3 bullseyes/close-hits.
 *  6. Writes compact JSON assets (< 1 MiB total) to src/data/generated/.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_DIMENSIONS,
  DEFAULT_MODEL_ID,
  TransformersE5Embedder,
  cosineSimilarity,
  dotProduct,
  quantizeInt8,
} from '../src/core/embedder.ts';
import { EN_CONCEPTS, EN_VERIFICATION_PHRASES } from '../src/data/concepts-en.ts';
import { JA_CONCEPTS, JA_VERIFICATION_PHRASES } from '../src/data/concepts-ja.ts';
import {
  DIALS_SCENARIOS_EN,
  DIALS_SCENARIOS_JA,
  PRAGMATIC_AXES,
  PROBE_TRAINING_PAIRS,
} from '../src/data/dials-bank.ts';
import { QUICKDRAW_CARDS_EN, QUICKDRAW_CARDS_JA } from '../src/data/quickdraw-bank.ts';
import { GOLDEN_CASES } from '../src/data/golden-cases.ts';
import {
  generateCentroidPuzzleFromVectors,
  verifyCentroidPuzzleOffline,
} from '../src/modes/centroid.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const CACHE_DIR = path.join(PROJECT_ROOT, '.model-cache');
const OUT_DIR = path.join(PROJECT_ROOT, 'src', 'data', 'generated');

function computePercentiles(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const out = [];
  for (let p = 0; p <= 100; p++) {
    const idx = (p / 100) * (sorted.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.min(sorted.length - 1, Math.ceil(idx));
    const frac = idx - lo;
    const val = sorted[lo] * (1 - frac) + sorted[hi] * frac;
    out.push(Number(val.toFixed(5)));
  }
  return out;
}

/**
 * Fit an L2-regularized linear probe combining contrastive pair differences (topic-invariant)
 * and individual point targets via deterministic gradient descent.
 */
function fitContrastiveProbe(lowVecs, highVecs, dim, { lambda = 0.08, lr = 0.25, steps = 400 } = {}) {
  const w = new Float64Array(dim);
  let b = 0;
  const n = lowVecs.length;

  // Compute topic-canceled difference vectors d_i = high_i - low_i
  const diffs = [];
  for (let i = 0; i < n; i++) {
    const d = new Float64Array(dim);
    for (let j = 0; j < dim; j++) d[j] = highVecs[i][j] - lowVecs[i][j];
    diffs.push(d);
  }

  for (let step = 0; step < steps; step++) {
    const gw = new Float64Array(dim);
    let gb = 0;

    // 1. Pairwise logistic ranking loss on difference vectors: sigmoid(w · d_i) -> 1
    for (let i = 0; i < n; i++) {
      const d = diffs[i];
      let z = 0;
      for (let j = 0; j < dim; j++) z += w[j] * d[j];
      const err = 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z)))) - 1; // in (-1, 0)
      const weight = 2.0 / n;
      for (let j = 0; j < dim; j++) gw[j] += weight * err * d[j];
    }

    // 2. Pointwise logistic loss on low (0) and high (1) to calibrate bias & scale
    for (let i = 0; i < n; i++) {
      const xl = lowVecs[i];
      const xh = highVecs[i];
      let zl = b;
      let zh = b;
      for (let j = 0; j < dim; j++) {
        zl += w[j] * xl[j];
        zh += w[j] * xh[j];
      }
      const errL = 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, zl)))) - 0;
      const errH = 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, zh)))) - 1;
      const weight = 1.0 / (2 * n);
      for (let j = 0; j < dim; j++) {
        gw[j] += weight * (errL * xl[j] + errH * xh[j]);
      }
      gb += weight * (errL + errH);
    }

    // L2 regularization
    for (let j = 0; j < dim; j++) {
      w[j] -= lr * (gw[j] + lambda * w[j]);
    }
    b -= lr * gb;
  }

  // Calibrate minRaw / maxRaw using 10th / 90th percentile of train projections
  const lows = lowVecs.map((v) => dotProduct(v, w) + b).sort((a, c) => a - c);
  const highs = highVecs.map((v) => dotProduct(v, w) + b).sort((a, c) => a - c);
  const minRaw = lows[Math.floor(lows.length * 0.25)];
  const maxRaw = highs[Math.floor(highs.length * 0.75)];

  return {
    weights: Array.from(w, (x) => Number(x.toFixed(5))),
    bias: Number(b.toFixed(5)),
    minRaw: Number(minRaw.toFixed(5)),
    maxRaw: Number(maxRaw.toFixed(5)),
  };
}

function evaluateLeaveOnePairOut(pairs, lowVecs, highVecs, dim) {
  let enCorrect = 0;
  let enTotal = 0;
  let jaCorrect = 0;
  let jaTotal = 0;

  for (let hold = 0; hold < pairs.length; hold++) {
    const trLow = lowVecs.filter((_, i) => i !== hold);
    const trHigh = highVecs.filter((_, i) => i !== hold);
    const probe = fitContrastiveProbe(trLow, trHigh, dim, { lambda: 0.08, lr: 0.25, steps: 260 });
    const sLow = dotProduct(lowVecs[hold], probe.weights) + probe.bias;
    const sHigh = dotProduct(highVecs[hold], probe.weights) + probe.bias;
    const ok = sHigh > sLow;
    if (pairs[hold].lang === 'en') {
      enTotal++;
      if (ok) enCorrect++;
    } else {
      jaTotal++;
      if (ok) jaCorrect++;
    }
  }

  return {
    trainAccuracy: Number(((enCorrect + jaCorrect) / Math.max(1, enTotal + jaTotal)).toFixed(4)),
    enAccuracy: Number((enCorrect / Math.max(1, enTotal)).toFixed(4)),
    jaAccuracy: Number((jaCorrect / Math.max(1, jaTotal)).toFixed(4)),
  };
}

async function buildCalibrationForLang(lang, concepts, phrases, embedder) {
  console.log(`\n[Calibration:${lang}] Embedding ${concepts.length} concepts & ${phrases.length} verification phrases...`);
  const conceptTexts = concepts.map((c) => `${c.label}: ${c.description}`);
  const conceptVecsArr = await embedder.embedBatch(conceptTexts, 'passage');
  const phraseVecs = await embedder.embedBatch(phrases, 'query');

  const conceptMap = new Map();
  const conceptVectorsQuantized = {};
  for (let i = 0; i < concepts.length; i++) {
    conceptMap.set(concepts[i].id, conceptVecsArr[i]);
    conceptVectorsQuantized[concepts[i].id] = quantizeInt8(conceptVecsArr[i]);
  }

  // Empirical distribution of phrase-to-concept similarities for rank calibration
  const sims = [];
  for (const pv of phraseVecs) {
    for (const cv of conceptVecsArr) {
      sims.push(cosineSimilarity(pv, cv));
    }
  }
  const percentiles = computePercentiles(sims);
  console.log(
    `[Calibration:${lang}] Cosine percentiles p0=${percentiles[0]} p25=${percentiles[25]} p50=${percentiles[50]} p75=${percentiles[75]} p95=${percentiles[95]} p100=${percentiles[100]}`,
  );

  // Generate & auto-verify a pool of puzzles per difficulty
  const verifiedPuzzles = { easy: [], medium: [], hard: [] };
  const targetPoolSize = 24;
  const thresholds = { easy: { minSolutions: 4, minScore: 54 }, medium: { minSolutions: 3, minScore: 44 }, hard: { minSolutions: 2, minScore: 34 } };

  for (const difficulty of ['easy', 'medium', 'hard']) {
    const seen = new Set();
    let scanned = 0;
    for (let k = 0; k < 280 && verifiedPuzzles[difficulty].length < targetPoolSize; k++) {
      scanned++;
      const seed = `pool-${lang}-${difficulty}-${k}`;
      const candidate = generateCentroidPuzzleFromVectors(lang, difficulty, seed, concepts, conceptMap);
      const key = `${candidate.targets.map((t) => t.id).sort().join('+')}|${candidate.traps.map((t) => t.id).sort().join('+')}`;
      if (seen.has(key)) continue;

      const check = verifyCentroidPuzzleOffline(
        candidate,
        phrases,
        phraseVecs,
        conceptMap,
        percentiles,
        {
          minSolutions: thresholds[difficulty].minSolutions,
          minScore: thresholds[difficulty].minScore,
          topK: 4,
        },
      );

      if (check.verified) {
        seen.add(key);
        verifiedPuzzles[difficulty].push({
          targetIds: candidate.targets.map((t) => t.id),
          trapIds: candidate.traps.map((t) => t.id),
          topSolutions: check.topSolutions,
        });
      }
    }
    console.log(
      `[Calibration:${lang}] Verified ${verifiedPuzzles[difficulty].length} ${difficulty} puzzles (scanned ${scanned})`,
    );
  }

  return {
    percentiles,
    conceptVectors: conceptVectorsQuantized,
    verifiedPuzzles,
  };
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const localOnly = fs.existsSync(CACHE_DIR);
  const embedder = new TransformersE5Embedder({
    modelId: DEFAULT_MODEL_ID,
    dtype: 'q8',
    cacheDir: CACHE_DIR,
    localFilesOnly: localOnly,
  });

  console.log(`Loading ${DEFAULT_MODEL_ID} (localFilesOnly=${localOnly})...`);
  await embedder.warmUp();

  // 1. Calibration + Schema 1 verified puzzles
  const enCal = await buildCalibrationForLang('en', EN_CONCEPTS, EN_VERIFICATION_PHRASES, embedder);
  const jaCal = await buildCalibrationForLang('ja', JA_CONCEPTS, JA_VERIFICATION_PHRASES, embedder);

  const calibrationAsset = {
    modelId: DEFAULT_MODEL_ID,
    dimensions: DEFAULT_DIMENSIONS,
    generatedAt: new Date().toISOString(),
    en: enCal,
    ja: jaCal,
  };

  // 2. Schema 2 Pragmatic Probes + Scenario Anchors & Clichés
  console.log(`\n[Probes] Training 6 bilingual contrastive linear probes (${PROBE_TRAINING_PAIRS.length} pairs)...`);
  const axesOut = {};
  for (const axis of PRAGMATIC_AXES) {
    const pairs = PROBE_TRAINING_PAIRS.filter((p) => p.axis === axis.id);
    const lowVecs = await embedder.embedBatch(pairs.map((p) => p.lowText), 'query');
    const highVecs = await embedder.embedBatch(pairs.map((p) => p.highText), 'query');
    const probe = fitContrastiveProbe(lowVecs, highVecs, DEFAULT_DIMENSIONS);
    const cv = evaluateLeaveOnePairOut(pairs, lowVecs, highVecs, DEFAULT_DIMENSIONS);
    axesOut[axis.id] = {
      ...probe,
      ...cv,
    };
    console.log(
      `  Axis ${axis.id.padEnd(10)} | LOPO acc=${(cv.trainAccuracy * 100).toFixed(1)}% (EN ${(cv.enAccuracy * 100).toFixed(1)}%, JA ${(cv.jaAccuracy * 100).toFixed(1)}%) | span=[${probe.minRaw}, ${probe.maxRaw}]`,
    );
  }

  const allScenarios = [...DIALS_SCENARIOS_EN, ...DIALS_SCENARIOS_JA];
  const anchorVecs = await embedder.embedBatch(
    allScenarios.map((s) => `${s.prompt} ${s.contextAnchor}`),
    'passage',
  );
  const clicheVecs = await embedder.embedBatch(
    allScenarios.map((s) => s.clicheBaseline),
    'passage',
  );

  const scenarioAnchors = {};
  const clicheBaselines = {};
  for (let i = 0; i < allScenarios.length; i++) {
    scenarioAnchors[allScenarios[i].id] = quantizeInt8(anchorVecs[i]);
    clicheBaselines[allScenarios[i].id] = quantizeInt8(clicheVecs[i]);
  }

  const probesAsset = {
    modelId: DEFAULT_MODEL_ID,
    dimensions: DEFAULT_DIMENSIONS,
    generatedAt: new Date().toISOString(),
    axes: axesOut,
    scenarioAnchors,
    clicheBaselines,
  };

  // 3. Schema 3 Quick-Draw Nuance pre-embedded bullseyes & close hits
  const allCards = [...QUICKDRAW_CARDS_EN, ...QUICKDRAW_CARDS_JA];
  const termEntries = [];
  for (const card of allCards) {
    for (const term of [...card.bullseyes, ...card.closeHits]) {
      termEntries.push({ key: `${card.id}::${term}`, term });
    }
  }
  console.log(`\n[QuickDraw] Embedding ${termEntries.length} curated bullseye & close-hit terms...`);
  const termVecs = await embedder.embedBatch(termEntries.map((t) => t.term), 'passage');
  const qdVectors = {};
  for (let i = 0; i < termEntries.length; i++) {
    qdVectors[termEntries[i].key] = quantizeInt8(termVecs[i]);
  }

  const quickdrawAsset = {
    modelId: DEFAULT_MODEL_ID,
    dimensions: DEFAULT_DIMENSIONS,
    generatedAt: new Date().toISOString(),
    vectors: qdVectors,
  };

  const calPath = path.join(OUT_DIR, 'calibration.json');
  const probesPath = path.join(OUT_DIR, 'probes.json');
  const qdPath = path.join(OUT_DIR, 'quickdraw-emb.json');
  const goldenEmbPath = path.join(OUT_DIR, 'golden-emb.json');

  // 4. Pre-embed golden benchmark texts (real E5 vectors for deterministic offline CI fallback)
  const goldenQuerySet = new Set();
  const goldenPassageSet = new Set();
  for (const gc of GOLDEN_CASES) {
    goldenQuerySet.add(gc.phraseA.trim());
    goldenQuerySet.add(gc.phraseB.trim());
    if (gc.mode === 'centroid') {
      for (const c of [...gc.targets, ...gc.traps]) {
        goldenPassageSet.add(`${c.label}: ${c.description}`.trim());
      }
    } else if (gc.mode === 'dials') {
      goldenPassageSet.add(`${gc.scenarioPrompt} ${gc.contextAnchor}`.trim());
      goldenPassageSet.add(gc.clicheBaseline.trim());
    } else if (gc.mode === 'quickdraw') {
      for (const term of [...gc.bullseyes, ...gc.closeHits]) {
        goldenPassageSet.add(term.trim());
      }
    }
  }
  const goldenQueries = [...goldenQuerySet];
  const goldenPassages = [...goldenPassageSet];
  console.log(`\n[Golden] Embedding ${goldenQueries.length} queries & ${goldenPassages.length} passages for CI snapshot...`);
  const gqVecs = await embedder.embedBatch(goldenQueries, 'query');
  const gpVecs = await embedder.embedBatch(goldenPassages, 'passage');
  const goldenSnapshot = {
    modelId: DEFAULT_MODEL_ID,
    dimensions: DEFAULT_DIMENSIONS,
    generatedAt: new Date().toISOString(),
    queries: Object.fromEntries(goldenQueries.map((t, i) => [t, quantizeInt8(gqVecs[i])])),
    passages: Object.fromEntries(goldenPassages.map((t, i) => [t, quantizeInt8(gpVecs[i])])),
  };

  fs.writeFileSync(calPath, JSON.stringify(calibrationAsset));
  fs.writeFileSync(probesPath, JSON.stringify(probesAsset));
  fs.writeFileSync(qdPath, JSON.stringify(quickdrawAsset));
  fs.writeFileSync(goldenEmbPath, JSON.stringify(goldenSnapshot));

  const kb = (p) => (fs.statSync(p).size / 1024).toFixed(1);
  console.log(`\n✓ Generated offline ML assets in src/data/generated/:`);
  console.log(`  - calibration.json   (${kb(calPath)} KiB)`);
  console.log(`  - probes.json        (${kb(probesPath)} KiB)`);
  console.log(`  - quickdraw-emb.json (${kb(qdPath)} KiB)`);
  console.log(`  - golden-emb.json    (${kb(goldenEmbPath)} KiB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
