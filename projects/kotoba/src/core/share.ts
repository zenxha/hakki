import type {
  CentroidScoreResult,
  DialsDraftResult,
  QuickDrawSubmissionResult,
  ShareCardPayload,
  ChallengeParams,
} from '../types.ts';
import { buildChallengeUrl, isDailySeed } from './prng.ts';

function meterBar(score: number, blocks = 5): string {
  const filled = Math.max(0, Math.min(blocks, Math.round((score / 100) * blocks)));
  return '█'.repeat(filled) + '░'.repeat(blocks - filled);
}

function modeLabel(mode: ChallengeParams['mode'], lang: ChallengeParams['lang']): string {
  if (lang === 'ja') {
    if (mode === 'centroid') return '重心＋罠';
    if (mode === 'dials') return '語調ダイヤル';
    return '瞬発ニュアンス';
  }
  if (mode === 'centroid') return 'Centroid+Traps';
  if (mode === 'dials') return 'Pragmatic Dials';
  return 'Quick-Draw Nuance';
}

export function buildCentroidShareCard(
  params: ChallengeParams,
  result: CentroidScoreResult,
  baseUrl: string,
): ShareCardPayload {
  const targetGlyphs = result.targetDetails
    .map((t) => (t.calibrated >= 78 ? '●' : t.calibrated >= 58 ? '◐' : '○'))
    .join('');
  const trapGlyphs = result.trapDetails
    .map((t) => (t.calibrated <= 35 ? '◇' : '◆'))
    .join('');
  const bars = `[${meterBar(result.score)}] T:${targetGlyphs} X:${trapGlyphs}`;
  const summaryLine =
    params.lang === 'ja'
      ? `スコア ${result.score}/100 · 最弱目標 ${Math.round(result.weakestTarget)} · 罠 ${Math.round(result.closestTrap)}`
      : `Score ${result.score}/100 · Weakest ${Math.round(result.weakestTarget)} · Trap ${Math.round(result.closestTrap)}`;

  return {
    mode: params.mode,
    lang: params.lang,
    difficulty: params.difficulty,
    seed: params.seed,
    score: result.score,
    summaryLine,
    bars,
    url: buildChallengeUrl(baseUrl, params),
  };
}

export function buildDialsShareCard(
  params: ChallengeParams,
  bestDraft: DialsDraftResult,
  draftsUsed: number,
  maxDrafts: number,
  baseUrl: string,
): ShareCardPayload {
  const dialGlyphs = bestDraft.readings
    .map((r) => (r.withinTolerance ? '●' : Math.abs(r.delta) <= 22 ? '◐' : '○'))
    .join('');
  const bars = `[${meterBar(bestDraft.totalScore)}] ${dialGlyphs} (${draftsUsed}/${maxDrafts})`;
  const summaryLine =
    params.lang === 'ja'
      ? `スコア ${bestDraft.totalScore}/100 · 精度 ${Math.round(bestDraft.accuracyScore)} · 下書き ${draftsUsed}/${maxDrafts}`
      : `Score ${bestDraft.totalScore}/100 · Accuracy ${Math.round(bestDraft.accuracyScore)} · Drafts ${draftsUsed}/${maxDrafts}`;

  return {
    mode: params.mode,
    lang: params.lang,
    difficulty: params.difficulty,
    seed: params.seed,
    score: bestDraft.totalScore,
    summaryLine,
    bars,
    url: buildChallengeUrl(baseUrl, params),
  };
}

export function buildQuickDrawShareCard(
  params: ChallengeParams,
  result: QuickDrawSubmissionResult,
  baseUrl: string,
): ShareCardPayload {
  const sec = (result.elapsedMs / 1000).toFixed(1);
  const tierGlyph =
    result.tier === 'bullseye'
      ? '◎'
      : result.tier === 'close'
        ? '●'
        : result.tier === 'partial'
          ? '◐'
          : '×';
  const bars = `[${meterBar(result.totalScore)}] ${tierGlyph} ${sec}s/${result.timerSeconds}s`;
  const summaryLine =
    params.lang === 'ja'
      ? `スコア ${result.totalScore}/100 · ${result.tier.toUpperCase()} · ${sec}秒`
      : `Score ${result.totalScore}/100 · ${result.tier.toUpperCase()} · ${sec}s`;

  return {
    mode: params.mode,
    lang: params.lang,
    difficulty: params.difficulty,
    seed: params.seed,
    score: result.totalScore,
    summaryLine,
    bars,
    url: buildChallengeUrl(baseUrl, params),
  };
}

export function formatShareCardText(card: ShareCardPayload): string {
  const tag = isDailySeed(card.seed) ? `Daily ${card.seed}` : `#${card.seed}`;
  const header = `KOTOBA · ${modeLabel(card.mode, card.lang)} [${card.lang.toUpperCase()}/${card.difficulty}] ${tag}`;
  return [header, card.bars, card.summaryLine, card.url].join('\n');
}
