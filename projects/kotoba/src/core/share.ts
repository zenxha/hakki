import type {
  CentroidScoreResult,
  ChallengeParams,
  DialsDraftResult,
  QuickDrawSubmissionResult,
  ShareCardPayload,
} from '../types.ts';
import { buildChallengeUrl, getDailyNumber } from './prng.ts';

function modeTag(mode: ChallengeParams['mode'], lang: ChallengeParams['lang']): string {
  if (lang === 'ja') {
    if (mode === 'centroid') return '重心';
    if (mode === 'dials') return '語調';
    return '瞬発';
  }
  if (mode === 'centroid') return 'centroid';
  if (mode === 'dials') return 'dials';
  return 'quick-draw';
}

function seedTag(seed: string): string {
  const dayNum = getDailyNumber(seed);
  if (dayNum !== null) return `#${dayNum}`;
  return `#${seed}`;
}

export function buildCentroidShareCard(
  params: ChallengeParams,
  result: CentroidScoreResult,
  baseUrl: string,
): ShareCardPayload {
  const targets = result.targetDetails
    .map((t) => (t.calibrated >= 70 ? '🟩' : t.calibrated >= 48 ? '🟨' : '⬛'))
    .join('');
  const traps = result.trapDetails
    .map((t) => (t.calibrated <= 25 ? '⬜' : t.calibrated <= 55 ? '🟧' : '🟥'))
    .join('');

  const bars = `${targets} ${traps} ${result.score}/100`;

  return {
    mode: params.mode,
    lang: params.lang,
    difficulty: params.difficulty,
    seed: params.seed,
    score: result.score,
    summaryLine: '',
    bars,
    url: buildChallengeUrl(baseUrl, params),
  };
}

function formatDialDraftRow(draft: DialsDraftResult, toleranceRadius?: number): string {
  if (!draft.valid) {
    return draft.readings.map(() => '🟥').join('');
  }
  return draft.readings
    .map((r) => {
      if (r.withinTolerance) return '🟩';
      const near = toleranceRadius !== undefined ? toleranceRadius + 12 : 25;
      return Math.abs(r.delta) <= near ? '🟨' : '⬛';
    })
    .join('');
}

export function buildDialsShareCard(
  params: ChallengeParams,
  bestDraft: DialsDraftResult,
  draftsUsed: number,
  maxDrafts: number,
  baseUrl: string,
  allDrafts?: readonly DialsDraftResult[],
  toleranceRadius?: number,
): ShareCardPayload {
  const history = allDrafts && allDrafts.length > 0 ? allDrafts : [bestDraft];
  const rows = history.map((d) => formatDialDraftRow(d, toleranceRadius));
  rows[rows.length - 1] = `${rows[rows.length - 1]} ${bestDraft.totalScore}/100`;

  return {
    mode: params.mode,
    lang: params.lang,
    difficulty: params.difficulty,
    seed: params.seed,
    score: bestDraft.totalScore,
    summaryLine: `${draftsUsed}/${maxDrafts}`,
    bars: rows.join('\n'),
    url: buildChallengeUrl(baseUrl, params),
  };
}

export function buildQuickDrawShareCard(
  params: ChallengeParams,
  result: QuickDrawSubmissionResult,
  baseUrl: string,
): ShareCardPayload {
  const sec = (result.elapsedMs / 1000).toFixed(1);
  const glyph =
    result.tier === 'bullseye'
      ? '🎯'
      : result.tier === 'close'
        ? '🟩'
        : result.tier === 'partial'
          ? '🟨'
          : '⬛';
  const bolt = result.speedBonus >= 10 ? '⚡' : '';
  const bars = `${glyph}${bolt} ${sec}s ${result.totalScore}/100`;

  return {
    mode: params.mode,
    lang: params.lang,
    difficulty: params.difficulty,
    seed: params.seed,
    score: result.totalScore,
    summaryLine: '',
    bars,
    url: buildChallengeUrl(baseUrl, params),
  };
}

export function formatShareCardText(card: ShareCardPayload): string {
  const headerParts = ['kotoba', modeTag(card.mode, card.lang), seedTag(card.seed)];
  if (card.summaryLine) headerParts.push(card.summaryLine);
  return `${headerParts.join(' ')}\n${card.bars}`;
}
