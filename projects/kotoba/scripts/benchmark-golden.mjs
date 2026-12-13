#!/usr/bin/env node
/**
 * Runs the bilingual (EN + JA) Golden Human-Judgment Pairwise Benchmark
 * across all 3 modes (Centroid + Traps, Pragmatic Dials, Quick-Draw Nuance)
 * using the shared Xenova/multilingual-e5-small embedder and offline-trained probes.
 *
 * Target: > 90% pairwise agreement ("Phrase A clearly beats Phrase B").
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_MODEL_ID, TransformersE5Embedder } from '../src/core/embedder.ts';
import { GOLDEN_CASES } from '../src/data/golden-cases.ts';
import { scoreCentroidPhrase } from '../src/modes/centroid.ts';
import { scoreDialsDraft } from '../src/modes/dials.ts';
import { QUICKDRAW_CONFIGS, scoreQuickDrawAnswer } from '../src/modes/quickdraw.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const CACHE_DIR = path.join(PROJECT_ROOT, '.model-cache');
const GEN_DIR = path.join(PROJECT_ROOT, 'src', 'data', 'generated');

export async function runGoldenBenchmark(options = {}) {
  const calibration = JSON.parse(fs.readFileSync(path.join(GEN_DIR, 'calibration.json'), 'utf8'));
  const probes = JSON.parse(fs.readFileSync(path.join(GEN_DIR, 'probes.json'), 'utf8'));

  const embedder =
    options.embedder ??
    new TransformersE5Embedder({
      modelId: DEFAULT_MODEL_ID,
      dtype: 'q8',
      cacheDir: CACHE_DIR,
      localFilesOnly: fs.existsSync(CACHE_DIR),
    });

  const results = [];

  for (const gc of GOLDEN_CASES) {
    let scoreA = 0;
    let scoreB = 0;
    let detail = '';

    if (gc.mode === 'centroid') {
      const puzzle = {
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
      detail = `A=${scoreA} (weak=${resA.weakestTarget}, trap=${resA.closestTrap}) vs B=${scoreB} (weak=${resB.weakestTarget}, trap=${resB.closestTrap}, viol=${resB.violations.map((v) => v.code).join(',')})`;
    } else if (gc.mode === 'dials') {
      const puzzle = {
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
      detail = `A=${scoreA} (acc=${resA.accuracyScore}, mean=${resA.meaningSimilarity}) vs B=${scoreB} (acc=${resB.accuracyScore}, mean=${resB.meaningSimilarity}, viol=${resB.violations.map((v) => v.code).join(',')})`;
    } else if (gc.mode === 'quickdraw') {
      const card = {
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
      detail = `A=${scoreA} (${resA.tier}, sim=${resA.bestMatchSim}) vs B=${scoreB} (${resB.tier}, sim=${resB.bestMatchSim}, rej=${resB.rejectedReason ?? '-'})`;
    }

    const passed = scoreA > scoreB;
    results.push({
      id: gc.id,
      mode: gc.mode,
      lang: gc.lang,
      passed,
      scoreA,
      scoreB,
      margin: scoreA - scoreB,
      detail,
      rationale: gc.rationale,
    });
  }

  const total = results.length;
  const passedCount = results.filter((r) => r.passed).length;
  const agreement = passedCount / Math.max(1, total);

  const byMode = {};
  const byLang = {};
  for (const r of results) {
    byMode[r.mode] ??= { passed: 0, total: 0 };
    byMode[r.mode].total++;
    if (r.passed) byMode[r.mode].passed++;

    byLang[r.lang] ??= { passed: 0, total: 0 };
    byLang[r.lang].total++;
    if (r.passed) byLang[r.lang].passed++;
  }

  return { total, passedCount, agreement, byMode, byLang, results };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runGoldenBenchmark()
    .then((report) => {
      console.log(`\n=== Golden Pairwise Benchmark (${report.total} bilingual cases) ===`);
      for (const r of report.results) {
        const mark = r.passed ? 'PASS' : 'FAIL';
        console.log(`  [${mark}] ${r.id.padEnd(20)} (${r.mode}/${r.lang}) ${r.detail}`);
      }
      console.log('\nSummary by mode:');
      for (const [m, s] of Object.entries(report.byMode)) {
        console.log(`  - ${m.padEnd(10)}: ${s.passed}/${s.total} (${((s.passed / s.total) * 100).toFixed(1)}%)`);
      }
      console.log('Summary by language:');
      for (const [l, s] of Object.entries(report.byLang)) {
        console.log(`  - ${l.padEnd(10)}: ${s.passed}/${s.total} (${((s.passed / s.total) * 100).toFixed(1)}%)`);
      }
      const pct = (report.agreement * 100).toFixed(1);
      console.log(`\nOverall pairwise agreement: ${report.passedCount}/${report.total} (${pct}%) [target > 90.0%]`);
      if (report.agreement <= 0.9) {
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
