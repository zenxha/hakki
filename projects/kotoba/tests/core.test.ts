import { describe, expect, it } from 'vitest';
import type {
  CalibrationAsset,
  ChallengeParams,
  Difficulty,
  GameMode,
  Lang,
  ProbeWeightsAsset,
  QuickDrawEmbeddingsAsset,
} from '../src/types.ts';
import {
  buildChallengeUrl,
  createPrng,
  formatChallengeSearch,
  getDailyNumber,
  getDailySeed,
  hashString,
  isDailySeed,
  parseChallengeParams,
  randInt,
  shuffleDeterministic,
} from '../src/core/prng.ts';
import {
  assessKeywordSalad,
  countJapaneseChars,
  findBlockedTerm,
  measureLength,
  normalizeText,
  stemEnglishToken,
  tokenizeEnglish,
} from '../src/core/text.ts';
import {
  DEFAULT_DIMENSIONS,
  StaticLookupEmbedder,
  dequantizeInt8,
} from '../src/core/embedder.ts';
import {
  buildCentroidShareCard,
  buildDialsShareCard,
  buildQuickDrawShareCard,
  formatShareCardText,
} from '../src/core/share.ts';
import { generateCentroidPuzzle, scoreCentroidPhrase } from '../src/modes/centroid.ts';
import { generateDialsPuzzle, scoreDialsDraft } from '../src/modes/dials.ts';
import {
  QUICKDRAW_CONFIGS,
  scoreQuickDrawAnswer,
  selectQuickDrawCard,
} from '../src/modes/quickdraw.ts';

import calibrationRaw from '../src/data/generated/calibration.json';
import probesRaw from '../src/data/generated/probes.json';
import quickdrawEmbRaw from '../src/data/generated/quickdraw-emb.json';

const calibration = calibrationRaw as unknown as CalibrationAsset;
const probes = probesRaw as unknown as ProbeWeightsAsset;
const quickdrawEmb = quickdrawEmbRaw as unknown as QuickDrawEmbeddingsAsset;

/** Create a deterministic synthetic unit vector from a string seed for offline scoring tests. */
function makeUnitVector(seed: string, dim = DEFAULT_DIMENSIONS): number[] {
  const rng = createPrng(seed);
  const vec = new Array<number>(dim);
  let normSq = 0;
  for (let i = 0; i < dim; i++) {
    const v = rng() * 2 - 1;
    vec[i] = v;
    normSq += v * v;
  }
  const inv = 1 / Math.sqrt(normSq);
  return vec.map((v) => v * inv);
}

describe('PRNG, daily seeds, and URL challenge parameter roundtrip', () => {
  it('createPrng produces identical sequences for identical seeds and diverges for different seeds', () => {
    const a1 = createPrng('kotoba-seed-42');
    const a2 = createPrng('kotoba-seed-42');
    const b = createPrng('kotoba-seed-43');

    const seqA1 = Array.from({ length: 12 }, () => a1());
    const seqA2 = Array.from({ length: 12 }, () => a2());
    const seqB = Array.from({ length: 12 }, () => b());

    expect(seqA1).toEqual(seqA2);
    expect(seqA1).not.toEqual(seqB);
    for (const v of seqA1) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }

    // Numeric seed including 0 fallback should remain deterministic and valid
    const z1 = createPrng(0);
    const z2 = createPrng(0);
    expect([z1(), z1(), z1()]).toEqual([z2(), z2(), z2()]);
    expect(hashString('abc')).toBe(hashString('abc'));
    expect(hashString('abc')).not.toBe(hashString('abd'));
  });

  it('randInt and shuffleDeterministic are reproducible and preserve elements', () => {
    const rng1 = createPrng('shuffle-seed');
    const rng2 = createPrng('shuffle-seed');
    const items = ['a', 'b', 'c', 'd', 'e', 'f'];

    const s1 = shuffleDeterministic(items, rng1);
    const s2 = shuffleDeterministic(items, rng2);
    expect(s1).toEqual(s2);
    expect([...s1].sort()).toEqual(items);
    // Input array is not mutated
    expect(items).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);

    for (let i = 0; i < 30; i++) {
      const n = randInt(rng1, 10, 20);
      expect(n).toBeGreaterThanOrEqual(10);
      expect(n).toBeLessThanOrEqual(20);
      expect(Number.isInteger(n)).toBe(true);
    }
  });

  it('getDailySeed formats UTC YYYY-MM-DD, isDailySeed validates it, and getDailyNumber counts days since launch', () => {
    const d1 = new Date('2026-12-12T00:05:00Z');
    const d2 = new Date('2026-01-03T23:59:59Z');
    expect(getDailySeed(d1)).toBe('2026-12-12');
    expect(getDailySeed(d2)).toBe('2026-01-03');
    expect(isDailySeed('2026-12-12')).toBe(true);
    expect(isDailySeed('2026-1-2')).toBe(false);
    expect(isDailySeed('custom-seed')).toBe(false);
    expect(getDailyNumber('2026-12-12')).toBe(1);
    expect(getDailyNumber('2026-12-14')).toBe(3);
    expect(getDailyNumber('2026-12-11')).toBeNull();
    expect(getDailyNumber('custom-seed')).toBeNull();
  });

  it('parseChallengeParams, formatChallengeSearch, and buildChallengeUrl roundtrip all params', () => {
    const combos: ChallengeParams[] = [
      { mode: 'centroid', lang: 'en', difficulty: 'easy', seed: '2026-12-12' },
      { mode: 'dials', lang: 'ja', difficulty: 'hard', seed: 'tokyo-99' },
      { mode: 'quickdraw', lang: 'ja', difficulty: 'medium', seed: '2026-05-01' },
    ];

    for (const original of combos) {
      const search = formatChallengeSearch(original);
      expect(search.startsWith('?')).toBe(true);
      expect(parseChallengeParams(search)).toEqual(original);

      const url = buildChallengeUrl('https://kotoba.example/play?old=1#hash', original);
      expect(url.startsWith('https://kotoba.example/play?')).toBe(true);
      expect(url).not.toContain('#hash');
      expect(url).not.toContain('old=1');

      const queryPart = url.slice(url.indexOf('?'));
      expect(parseChallengeParams(queryPart)).toEqual(original);
    }

    // Invalid params fall back to defaults cleanly
    const fallback = parseChallengeParams('?mode=invalid&lang=fr&difficulty=ultra&seed=', {
      mode: 'dials',
      lang: 'ja',
      difficulty: 'hard',
      seed: '2026-12-12',
    });
    expect(fallback).toEqual({
      mode: 'dials',
      lang: 'ja',
      difficulty: 'hard',
      seed: '2026-12-12',
    });
  });
});

describe('Cross-mode determinism for URL seeds, daily seeds, scoring, and share cards', () => {
  const langs: Lang[] = ['en', 'ja'];
  const difficulties: Difficulty[] = ['easy', 'medium', 'hard'];
  const modes: GameMode[] = ['centroid', 'dials', 'quickdraw'];

  it('reproduces identical puzzles across all 3 modes in EN and JA for identical URL params and daily seeds', () => {
    const seeds = ['2026-12-12', 'share-xyz42'];
    for (const seed of seeds) {
      for (const lang of langs) {
        for (const difficulty of difficulties) {
          for (const mode of modes) {
            const url = buildChallengeUrl('https://kotoba.local/', {
              mode,
              lang,
              difficulty,
              seed,
            });
            const p1 = parseChallengeParams(url.slice(url.indexOf('?')));
            const p2 = parseChallengeParams(url.slice(url.indexOf('?')));
            expect(p1).toEqual(p2);

            if (mode === 'centroid') {
              const a = generateCentroidPuzzle(p1.lang, p1.difficulty, p1.seed, calibration);
              const b = generateCentroidPuzzle(p2.lang, p2.difficulty, p2.seed, calibration);
              expect(a).toEqual(b);
            } else if (mode === 'dials') {
              const a = generateDialsPuzzle(p1.lang, p1.difficulty, p1.seed);
              const b = generateDialsPuzzle(p2.lang, p2.difficulty, p2.seed);
              expect(a).toEqual(b);
            } else {
              const a0 = selectQuickDrawCard(p1.lang, p1.difficulty, p1.seed, 0);
              const b0 = selectQuickDrawCard(p2.lang, p2.difficulty, p2.seed, 0);
              const a1 = selectQuickDrawCard(p1.lang, p1.difficulty, p1.seed, 1);
              const b1 = selectQuickDrawCard(p2.lang, p2.difficulty, p2.seed, 1);
              expect(a0).toEqual(b0);
              expect(a1).toEqual(b1);
            }
          }
        }
      }
    }
  });

  it('produces identical deterministic scores and compact share cards across runs in EN and JA', async () => {
    const baseUrl = 'https://kotoba.local/app';

    for (const lang of langs) {
      // 1. Centroid
      const cParams: ChallengeParams = {
        mode: 'centroid',
        lang,
        difficulty: 'medium',
        seed: '2026-12-12',
      };
      const cPuzzle = generateCentroidPuzzle(lang, 'medium', cParams.seed, calibration);
      const phrase = lang === 'en' ? 'amber teacup by the window' : '窓辺に置いた温かい湯呑み';
      const conceptVecs = new Map<string, Float32Array>();
      for (const [id, q] of Object.entries(calibration[lang].conceptVectors)) {
        conceptVecs.set(id, dequantizeInt8(q));
      }
      const cEmbedder = new StaticLookupEmbedder({
        [normalizeText(phrase)]: makeUnitVector(`centroid-${lang}`),
      });
      const cRes1 = await scoreCentroidPhrase(
        cPuzzle,
        phrase,
        cEmbedder,
        calibration[lang].percentiles,
        conceptVecs,
      );
      const cRes2 = await scoreCentroidPhrase(
        cPuzzle,
        phrase,
        cEmbedder,
        calibration[lang].percentiles,
        conceptVecs,
      );
      expect(cRes1).toEqual(cRes2);
      const cPayload1 = buildCentroidShareCard(cParams, cRes1, baseUrl);
      const cShare1 = formatShareCardText(cPayload1);
      const cShare2 = formatShareCardText(buildCentroidShareCard(cParams, cRes2, baseUrl));
      expect(cShare1).toBe(cShare2);
      expect(cShare1).toContain('#1 🧭');
      expect(cShare1).not.toContain('2026-12-12');
      expect(cShare1).not.toContain('http');
      expect(cPayload1.url).toContain(`mode=centroid&lang=${lang}&difficulty=medium&seed=2026-12-12`);

      // 2. Dials
      const dParams: ChallengeParams = {
        mode: 'dials',
        lang,
        difficulty: 'easy',
        seed: 'custom77',
      };
      const dPuzzle = generateDialsPuzzle(lang, 'easy', dParams.seed);
      const draft =
        lang === 'en'
          ? 'Thanks for asking, I have to pass tonight though I appreciate the invite.'
          : 'お誘いありがとうございます、今夜は難しいのでまたの機会にぜひ。';
      const anchorVec = dequantizeInt8(probes.scenarioAnchors[dPuzzle.scenario.id]);
      const dEmbedder = new StaticLookupEmbedder({
        [normalizeText(draft)]: Array.from(anchorVec),
      });
      const dRes1 = await scoreDialsDraft(dPuzzle, draft, 1, dEmbedder, probes);
      const dRes2 = await scoreDialsDraft(dPuzzle, draft, 1, dEmbedder, probes);
      expect(dRes1).toEqual(dRes2);
      const dPayload1 = buildDialsShareCard(dParams, dRes1, 1, dPuzzle.maxDrafts, baseUrl, [dRes1], dPuzzle.toleranceRadius);
      const dShare1 = formatShareCardText(dPayload1);
      const dShare2 = formatShareCardText(
        buildDialsShareCard(dParams, dRes2, 1, dPuzzle.maxDrafts, baseUrl, [dRes2], dPuzzle.toleranceRadius),
      );
      expect(dShare1).toBe(dShare2);
      expect(dShare1).toContain(`#custom77 🎛️\n1/${dPuzzle.maxDrafts}\n`);
      expect(dShare1).not.toContain('http');
      expect(dPayload1.url).toContain(`mode=dials&lang=${lang}&difficulty=easy&seed=custom77`);

      // 3. Quick-Draw
      const qParams: ChallengeParams = {
        mode: 'quickdraw',
        lang,
        difficulty: 'medium',
        seed: '2026-12-12',
      };
      const card = selectQuickDrawCard(lang, 'medium', qParams.seed, 0);
      const answer = card.bullseyes[0];
      const qEmbedder = new StaticLookupEmbedder({});
      const qRes1 = await scoreQuickDrawAnswer(
        card,
        answer,
        2400,
        QUICKDRAW_CONFIGS.medium,
        qEmbedder,
        quickdrawEmb,
      );
      const qRes2 = await scoreQuickDrawAnswer(
        card,
        answer,
        2400,
        QUICKDRAW_CONFIGS.medium,
        qEmbedder,
        quickdrawEmb,
      );
      expect(qRes1).toEqual(qRes2);
      const qPayload1 = buildQuickDrawShareCard(qParams, qRes1, baseUrl);
      const qShare1 = formatShareCardText(qPayload1);
      const qShare2 = formatShareCardText(buildQuickDrawShareCard(qParams, qRes2, baseUrl));
      expect(qShare1).toBe(qShare2);
      expect(qShare1).toContain('#1 ⏱️\n');
      expect(qShare1).toContain('🎯');
      expect(qShare1).not.toContain('http');
      expect(qPayload1.url).toContain(`mode=quickdraw&lang=${lang}&difficulty=medium&seed=2026-12-12`);
    }
  });
});

describe('Per-language length budgets, blocked terms, and keyword-salad detection', () => {
  it('measureLength counts words in EN and content characters (excluding spaces/punctuation) in JA', () => {
    expect(tokenizeEnglish("Don't stop, keep moving—now!")).toEqual([
      "don't",
      'stop',
      'keep',
      'moving',
      'now',
    ]);
    expect(measureLength("Don't stop, keep moving!", 'en')).toEqual({ count: 4, unit: 'words' });
    expect(measureLength('   steaming   dark   roast  ', 'en')).toEqual({
      count: 3,
      unit: 'words',
    });

    // Japanese ignores spaces (ASCII & fullwidth) and punctuation
    expect(countJapaneseChars('窓辺の珈琲、静かな朝。')).toBe(9);
    expect(measureLength('「窓辺の珈琲」、　静かな朝！？', 'ja')).toEqual({
      count: 9,
      unit: 'chars',
    });
    expect(measureLength('   、。！？  ', 'ja')).toEqual({ count: 0, unit: 'chars' });
  });

  it('findBlockedTerm catches EN inflections/stems/multi-word phrases and JA substrings', () => {
    expect(stemEnglishToken('running')).toBe('run');
    expect(stemEnglishToken('memories')).toBe('memory');
    expect(stemEnglishToken('happiness')).toBe('happy');

    // EN exact, inflection, prefix stem, and multi-word
    expect(findBlockedTerm('A nostalgic glow in July', ['nostalg'], 'en')).toBe('nostalg');
    expect(findBlockedTerm('She was running through rainstorms', ['run'], 'en')).toBe('run');
    expect(findBlockedTerm('Quietly remembering old times', ['remember'], 'en')).toBe('remember');
    expect(findBlockedTerm('Just checking in on this', ['checking in'], 'en')).toBe('checking in');
    expect(findBlockedTerm('steaming dark roast by drenched glass', ['coffee', 'rain'], 'en')).toBeNull();

    // JA kanji/kana substrings and whitespace-insensitive matching
    expect(findBlockedTerm('夏の懐かしさが蘇る', ['懐かし'], 'ja')).toBe('懐かし');
    expect(findBlockedTerm('少し お 忙しい ところ 失礼', ['お忙しいところ'], 'ja')).toBe('お忙しいところ');
    expect(findBlockedTerm('提灯揺れる夕暮れのラムネ', ['夏', '祭り', '懐かし'], 'ja')).toBeNull();
  });

  it('assessKeywordSalad catches EN/JA keyword dumps while allowing natural phrases', () => {
    // EN keyword dumps caught
    expect(assessKeywordSalad('books, shelves, reading, dark, late, quiet', 'en').isSalad).toBe(true);
    expect(assessKeywordSalad('coffee / rain / cozy / warm', 'en').isSalad).toBe(true);
    expect(assessKeywordSalad('warm warm warm cozy cozy', 'en').isSalad).toBe(true);
    expect(assessKeywordSalad('coffee rain warm cozy window dusk', 'en').isSalad).toBe(true);

    // EN natural phrases allowed
    expect(assessKeywordSalad('steaming dark roast beside a drenched window', 'en')).toEqual({
      isSalad: false,
      penalty: 1,
    });
    expect(assessKeywordSalad('faded polaroids of warm firefly evenings', 'en')).toEqual({
      isSalad: false,
      penalty: 1,
    });

    // JA keyword dumps caught
    expect(assessKeywordSalad('古書、静か、ページ、棚、読書、無音', 'ja').isSalad).toBe(true);
    expect(assessKeywordSalad('雨 珈琲 温かい 窓辺', 'ja').isSalad).toBe(true);
    expect(assessKeywordSalad('珈琲雨音静寂窓辺読書深夜', 'ja').isSalad).toBe(true);

    // JA natural phrases allowed
    expect(assessKeywordSalad('窓を叩くしずくと立ち上る焙煎の香り', 'ja')).toEqual({
      isSalad: false,
      penalty: 1,
    });
    expect(assessKeywordSalad('提灯揺れる夕暮れとラムネの甘い記憶', 'ja')).toEqual({
      isSalad: false,
      penalty: 1,
    });
  });
});
