import type {
  DialsDraftResult,
  DialsPuzzle,
  PragmaticAxisDef,
  PragmaticAxisId,
} from '../types.ts';
import { PRAGMATIC_AXES } from '../data/dials-bank.ts';
import { findBlockedTerm, measureLength } from '../core/text.ts';

export interface DialsViewOptions {
  puzzle: DialsPuzzle;
  drafts: DialsDraftResult[];
  draftText: string;
  isScoring: boolean;
  modelReady: boolean;
  onDraftChange: (text: string) => void;
  onSubmit: (text: string) => void;
  onNewSeed: () => void;
}

const AXIS_BY_ID = new Map<PragmaticAxisId, PragmaticAxisDef>(
  PRAGMATIC_AXES.map((a) => [a.id, a]),
);

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function clampPct(v: number): number {
  return Math.max(0, Math.min(100, v));
}

function needleTone(absDelta: number, radius: number): 'ok' | 'warn' | 'led' {
  if (absDelta <= radius) return 'ok';
  if (absDelta <= radius + 12) return 'warn';
  return 'led';
}

function renderDialGauge(
  puzzle: DialsPuzzle,
  axisId: PragmaticAxisId,
  target: number,
  drafts: readonly DialsDraftResult[],
): string {
  const ja = puzzle.lang === 'ja';
  const axisDef = AXIS_BY_ID.get(axisId);
  const labels = axisDef ? axisDef[puzzle.lang] : { name: axisId, low: '', high: '' };
  const r = puzzle.toleranceRadius;
  const zoneStart = clampPct(target - r);
  const zoneWidth = Math.max(2, clampPct(target + r) - zoneStart);

  const latest = drafts.length > 0 ? drafts[drafts.length - 1] : null;
  const latestReading = latest?.readings.find((rd) => rd.axisId === axisId) ?? null;

  const ghostsHtml = drafts
    .slice(0, Math.max(0, drafts.length - 1))
    .map((d) => {
      const rd = d.readings.find((item) => item.axisId === axisId);
      if (!rd) return '';
      return `<span class="dial-ghost" style="left: ${clampPct(rd.value)}%;" title="#${d.draftIndex}: ${rd.value.toFixed(0)}"></span>`;
    })
    .join('');

  let needleHtml = '';
  let valHtml = `<span class="dim">--</span>`;
  if (latestReading) {
    const tone = needleTone(Math.abs(latestReading.delta), r);
    needleHtml = `<span class="dial-needle dial-needle--${tone}" style="left: ${clampPct(latestReading.value)}%;"></span>`;
    valHtml = `<span class="dial-val tone-${tone}">${latestReading.value.toFixed(0)}</span>`;
  }

  return `
    <div class="dial-row">
      <div class="dial-top">
        <span class="dial-poles" style="flex: 1;">
          <span>${escapeHtml(labels.low)}</span>
          <span class="dial-readout">
            <span>${ja ? '目標' : 'target'} ${target} ±${r}</span>
            ${valHtml}
          </span>
          <span>${escapeHtml(labels.high)}</span>
        </span>
      </div>

      <div class="dial-track" role="img" aria-label="${escapeHtml(`${labels.low} to ${labels.high}, target ${target} plus or minus ${r}`)}">
        <div class="dial-zone" style="left: ${zoneStart}%; width: ${zoneWidth}%;"></div>
        <span class="dial-target-tick" style="left: ${clampPct(target)}%;"></span>
        ${ghostsHtml}
        ${needleHtml}
      </div>
    </div>
  `;
}

function renderDraftHistory(puzzle: DialsPuzzle, drafts: readonly DialsDraftResult[]): string {
  if (drafts.length === 0) return '';
  const ja = puzzle.lang === 'ja';
  const ordered = [...drafts].reverse();

  return `
    <div class="history-list">
      ${ordered
        .map((d) => {
          const scoreCls = !d.valid
            ? 'tone-led'
            : d.totalScore >= 75
              ? 'tone-ok'
              : d.totalScore >= 50
                ? 'tone-warn'
                : 'tone-led';

          const metaLine = d.valid
            ? ja
              ? `精度 ${d.accuracyScore.toFixed(0)}  手数 +${d.parBonus.toFixed(0)}  脱定型 +${d.clicheOriginalityBonus.toFixed(0)}  意味 ${Math.round(d.meaningSimilarity * 100)}%`
              : `acc ${d.accuracyScore.toFixed(0)}  par +${d.parBonus.toFixed(0)}  orig +${d.clicheOriginalityBonus.toFixed(0)}  meaning ${Math.round(d.meaningSimilarity * 100)}%`
            : d.violations.map((v) => v.message).join(' ');

          return `
            <div class="history-row">
              <div class="history-head">
                <span>#${d.draftIndex}</span>
                <span class="${scoreCls}">${d.valid ? d.totalScore : 0} / 100</span>
              </div>
              <p class="history-text">${escapeHtml(d.text)}</p>
              <div class="${d.valid ? 'history-meta' : 'inline-alert'}">${escapeHtml(metaLine)}</div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

export function renderDialsView(container: HTMLElement, opts: DialsViewOptions): void {
  const { puzzle, drafts, draftText, isScoring, modelReady } = opts;
  const ja = puzzle.lang === 'ja';
  const unitLabel = puzzle.budgetUnit === 'words' ? (ja ? '語' : 'words') : (ja ? '文字' : 'chars');

  const draftsUsed = drafts.length;
  const draftsExhausted = draftsUsed >= puzzle.maxDrafts;
  const activeDraftNum = Math.min(draftsUsed + 1, puzzle.maxDrafts);
  const bestValid = drafts
    .filter((d) => d.valid)
    .reduce<DialsDraftResult | null>((best, cur) => (!best || cur.totalScore > best.totalScore ? cur : best), null);

  const bannedHtml =
    puzzle.bannedWords.length > 0
      ? `
        <div class="avoid-line">
          <span class="label-quiet">${ja ? '禁止語' : 'avoid'}</span>
          ${puzzle.bannedWords.map((w) => `<span class="avoid-term">${escapeHtml(w)}</span>`).join('')}
        </div>
      `
      : '';

  const submitLabel = isScoring
    ? !modelReady
      ? ja
        ? '読込中…'
        : 'loading…'
      : ja
        ? '計測中…'
        : 'checking…'
    : ja
      ? `計測 #${activeDraftNum}`
      : `draft #${activeDraftNum}`;

  container.innerHTML = `
    <div class="view-root" data-view="dials">
      <div class="centroid-hero">
        <p class="prose">${escapeHtml(puzzle.scenario.prompt)}</p>
        ${bannedHtml}
      </div>

      <div class="oled-frame">
        <div class="dials-rack">
          ${puzzle.dials.map((d) => renderDialGauge(puzzle, d.axisId, d.target, drafts)).join('')}
        </div>
      </div>

      ${
        draftsExhausted
          ? `<div class="score-row">
              <div class="score-main">
                <span class="score-num ${bestValid && bestValid.totalScore >= 70 ? 'tone-ok' : 'tone-warn'}">${bestValid ? bestValid.totalScore : 0}</span>
                <span class="score-den">/ 100</span>
                <span class="score-note">${ja ? '終了' : 'done'}</span>
              </div>
              <button type="button" class="txt-btn txt-btn-bright" data-action="new-seed">${ja ? '別の問題' : 'new'}</button>
            </div>`
          : `
            <div class="composer">
              <textarea
                class="field-textarea"
                data-role="dials-input"
                rows="3"
                placeholder="${escapeHtml(
                  ja
                    ? `返事を書く（${puzzle.budget}文字まで）`
                    : `draft a reply (max ${puzzle.budget} ${unitLabel})`,
                )}"
                ${isScoring ? 'disabled' : ''}
              >${escapeHtml(draftText)}</textarea>

              <div class="composer-foot">
                <div class="inline-group">
                  <span class="budget-count" data-role="dials-budget-text">0 / ${puzzle.budget} ${unitLabel}</span>
                  <span class="dim">${ja ? `下書き ${activeDraftNum}/${puzzle.maxDrafts}` : `draft ${activeDraftNum}/${puzzle.maxDrafts}`}</span>
                </div>

                <div class="inline-group">
                  <button type="button" class="txt-btn" data-action="new-seed">${ja ? '別の問題' : 'new'}</button>
                  <button
                    type="button"
                    class="submit-btn submit-btn--inline"
                    data-action="submit-dials"
                    ${isScoring ? 'disabled' : ''}
                  >${escapeHtml(submitLabel)}</button>
                </div>
              </div>

              <div class="inline-alert hidden" data-role="dials-live-validation" role="status" aria-live="polite"></div>
            </div>
          `
      }

      ${renderDraftHistory(puzzle, drafts)}
    </div>
  `;

  const textarea = container.querySelector<HTMLTextAreaElement>('[data-role="dials-input"]');
  const submitBtn = container.querySelector<HTMLButtonElement>('[data-action="submit-dials"]');
  const budgetText = container.querySelector<HTMLElement>('[data-role="dials-budget-text"]');
  const liveValidation = container.querySelector<HTMLElement>('[data-role="dials-live-validation"]');

  const syncLive = (rawText: string): boolean => {
    const { count } = measureLength(rawText, puzzle.lang);
    const hasText = rawText.trim().length > 0;

    if (budgetText) {
      budgetText.textContent = `${count} / ${puzzle.budget} ${unitLabel}`;
      budgetText.classList.toggle('is-over', count > puzzle.budget);
    }

    const alerts: string[] = [];
    if (count > puzzle.budget) {
      alerts.push(
        ja
          ? `文字数オーバー（${count}/${puzzle.budget}）。`
          : `Over budget (${count}/${puzzle.budget}).`,
      );
    }
    const banned = findBlockedTerm(rawText, puzzle.bannedWords, puzzle.lang);
    if (banned) {
      alerts.push(ja ? `「${banned}」は使えません。` : `Can’t use "${banned}".`);
    }

    if (textarea) textarea.classList.toggle('is-invalid', hasText && alerts.length > 0);
    if (liveValidation) {
      if (!hasText || alerts.length === 0) {
        liveValidation.className = 'inline-alert hidden';
        liveValidation.textContent = '';
      } else {
        liveValidation.className = 'inline-alert';
        liveValidation.textContent = alerts.join(' ');
      }
    }

    const canSubmit = !isScoring && !draftsExhausted && hasText;
    if (submitBtn) submitBtn.disabled = !canSubmit;
    return canSubmit;
  };

  syncLive(draftText);

  textarea?.addEventListener('input', () => {
    opts.onDraftChange(textarea.value);
    syncLive(textarea.value);
  });

  textarea?.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      if (syncLive(textarea.value)) opts.onSubmit(textarea.value);
    }
  });

  submitBtn?.addEventListener('click', () => {
    if (textarea && syncLive(textarea.value)) opts.onSubmit(textarea.value);
  });

  container.querySelectorAll<HTMLButtonElement>('[data-action="new-seed"]').forEach((btn) => {
    btn.addEventListener('click', () => opts.onNewSeed());
  });
}
