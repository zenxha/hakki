import type {
  QuickDrawCard,
  QuickDrawConfig,
  QuickDrawSubmissionResult,
  SrsCardState,
} from '../types.ts';
import { getQuickDrawBudget } from '../modes/quickdraw.ts';
import { findBlockedTerm, measureLength } from '../core/text.ts';

export interface QuickDrawViewOptions {
  card: QuickDrawCard;
  config: QuickDrawConfig;
  roundIndex: number;
  lastResult: QuickDrawSubmissionResult | null;
  lastSrsState: SrsCardState | null;
  srsDueCount: number;
  srsReviewMode: boolean;
  isScoring: boolean;
  modelReady: boolean;
  frozenElapsedMs: number | null;
  onSubmit: (answer: string, elapsedMs: number) => void;
  onResetTimer: () => void;
  onNextCard: () => void;
  onToggleSrsReview: () => void;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function tierText(tier: QuickDrawSubmissionResult['tier'], ja: boolean): string {
  switch (tier) {
    case 'bullseye':
      return ja ? 'ど真ん中' : 'bullseye';
    case 'close':
      return ja ? '惜しい' : 'close';
    case 'partial':
      return ja ? '近い' : 'partial';
    case 'timeout':
      return ja ? '時間切れ' : 'timeout';
    default:
      return ja ? 'はずれ' : 'miss';
  }
}

function scoreTone(score: number): string {
  if (score >= 75) return 'tone-ok';
  if (score >= 45) return 'tone-warn';
  return 'tone-led';
}

function rejectionText(result: QuickDrawSubmissionResult, ja: boolean): string {
  if (result.rejectedReason === 'compromise_word') {
    const detail = result.rejectedDetail ?? '';
    return ja ? `禁止ワード「${detail}」が入っています。` : `Uses banned word "${detail}".`;
  }
  if (result.rejectedReason === 'over_budget') {
    return ja
      ? `文字数オーバー（${result.rejectedDetail ?? ''}）。`
      : `Over budget (${result.rejectedDetail ?? ''}).`;
  }
  if (result.tier === 'timeout') return ja ? '時間切れ。' : 'Time’s up.';
  if (result.rejectedReason === 'empty') return ja ? '空欄です。' : 'Empty answer.';
  return '';
}

function renderReveal(
  result: QuickDrawSubmissionResult,
  srsState: SrsCardState | null,
  ja: boolean,
): string {
  const sec = (result.elapsedMs / 1000).toFixed(1);
  const reject = rejectionText(result, ja);

  const srsLine = srsState
    ? result.srsQuality < 3
      ? ja
        ? '復習キューに追加'
        : 'queued for review'
      : ja
        ? `次回復習: ${srsState.intervalDays}日後`
        : `next review in ${srsState.intervalDays}d`
    : '';

  return `
    <section class="result-block">
      ${reject ? `<div class="inline-alert" role="alert">${escapeHtml(reject)}</div>` : ''}

      <div class="score-row">
        <div class="score-main">
          <span class="score-num ${scoreTone(result.totalScore)}">${result.totalScore}</span>
          <span class="score-den">/ 100</span>
          <span class="score-note">${escapeHtml(tierText(result.tier, ja))}  ${sec}s</span>
        </div>
        <button type="button" class="txt-btn txt-btn-bright" data-action="next-card">
          ${ja ? '次へ' : 'next'}
        </button>
      </div>

      <div class="bullseye-row">
        ${result.reveal.bullseyes
          .map((b) => `<span class="bullseye-word">${escapeHtml(b)}</span>`)
          .join('')}
      </div>

      <p class="reveal-why">${escapeHtml(result.reveal.explanation)}</p>

      <table class="contrast-table">
        <tbody>
          ${result.reveal.contrasts
            .map(
              (c) => `
                <tr>
                  <td class="contrast-term">${escapeHtml(c.term)}</td>
                  <td class="contrast-nuance">${escapeHtml(c.nuance)}</td>
                </tr>
              `,
            )
            .join('')}
        </tbody>
      </table>

      <details class="details-drawer">
        <summary>${ja ? '詳細 +' : 'details +'}</summary>
        <div class="details-body">
          <div class="stats-line">
            <span>${ja ? '意味' : 'semantic'} ${result.semanticScore}</span>
            <span>${ja ? 'スピード' : 'speed'} +${result.speedBonus}</span>
            ${
              result.bestMatchSim > 0
                ? `<span>${escapeHtml(result.bestMatchTerm)} (${result.bestMatchSim.toFixed(2)})</span>`
                : ''
            }
            ${srsLine ? `<span>${escapeHtml(srsLine)}</span>` : ''}
          </div>
        </div>
      </details>
    </section>
  `;
}

export function renderQuickDrawView(
  container: HTMLElement,
  opts: QuickDrawViewOptions,
): () => void {
  const {
    card,
    config,
    lastResult,
    lastSrsState,
    srsDueCount,
    srsReviewMode,
    isScoring,
    modelReady,
    frozenElapsedMs,
  } = opts;
  const ja = card.lang === 'ja';
  const { budget, unit } = getQuickDrawBudget(card.lang, config.difficulty);
  const unitLabel = unit === 'words' ? (ja ? '語' : 'words') : (ja ? '文字' : 'chars');
  const totalMs = config.timerSeconds * 1000;

  const initialElapsed = lastResult
    ? lastResult.elapsedMs
    : isScoring && frozenElapsedMs !== null
      ? frozenElapsedMs
      : 0;
  const initialRemainingMs = Math.max(0, totalMs - initialElapsed);
  const initialPct = Math.max(0, Math.min(100, (initialRemainingMs / totalMs) * 100));
  const timerTone = initialPct > 50 ? '' : initialPct > 25 ? 'warn' : 'led';
  const isTicking = !lastResult && !isScoring;

  const submitLabel = isScoring
    ? !modelReady
      ? ja
        ? '読込中…'
        : 'loading…'
      : ja
        ? '判定中…'
        : 'scoring…'
    : ja
      ? '回答'
      : 'submit';

  const srsLabel = srsReviewMode
    ? ja
      ? `通常へ (${srsDueCount})`
      : `exit review (${srsDueCount})`
    : ja
      ? `復習 (${srsDueCount})`
      : `review (${srsDueCount})`;

  container.innerHTML = `
    <div class="view-root" data-view="quickdraw">
      <div class="timer-strip">
        <div class="timer-head">
          <div class="timer-left">
            ${isTicking ? '<span class="led led--blink"></span>' : ''}
            <span class="${timerTone ? `tone-${timerTone}` : ''}" data-role="qd-timer-text">${(initialRemainingMs / 1000).toFixed(1)}s</span>
          </div>

          <div class="inline-group">
            ${
              srsDueCount > 0 || srsReviewMode
                ? `<button type="button" class="txt-btn ${srsReviewMode ? 'txt-btn-warn' : ''}" data-action="toggle-srs">${escapeHtml(srsLabel)}</button>`
                : ''
            }
            <button type="button" class="txt-btn" data-action="reset-timer" ${isScoring ? 'disabled' : ''}>
              ${ja ? 'やり直す' : 'reset'}
            </button>
            <button type="button" class="txt-btn" data-action="next-card" ${isScoring ? 'disabled' : ''}>
              ${ja ? '次へ' : 'next'}
            </button>
          </div>
        </div>

        <div class="timer-bar">
          <div
            class="timer-fill${timerTone ? ` timer-fill--${timerTone}` : ''}"
            data-role="qd-timer-fill"
            style="width: ${initialPct.toFixed(1)}%;"
          ></div>
        </div>
      </div>

      <div class="centroid-hero">
        <p class="prose">${escapeHtml(card.prompt)}</p>
        <div class="avoid-line">
          <span class="label-quiet">${ja ? '禁止' : 'don’t use'}</span>
          ${card.compromiseWords.map((w) => `<span class="avoid-term">${escapeHtml(w)}</span>`).join('')}
        </div>
      </div>

      <div class="composer">
        <div class="input-row">
          <input
            type="text"
            class="field-input"
            data-role="qd-input"
            value="${escapeHtml(lastResult?.answer ?? '')}"
            placeholder="${escapeHtml(
              ja
                ? `ぴったりの一語（${budget}文字まで）`
                : `exact word or phrase (max ${budget} ${unitLabel})`,
            )}"
            autocomplete="off"
            spellcheck="false"
            ${lastResult || isScoring ? 'disabled' : ''}
          />
          <button
            type="button"
            class="submit-btn"
            data-action="submit-qd"
            ${lastResult || isScoring ? 'disabled' : ''}
          >${escapeHtml(submitLabel)}</button>
        </div>

        <div class="composer-foot">
          <span class="budget-count" data-role="qd-budget-text">0 / ${budget} ${unitLabel}</span>
        </div>

        <div class="inline-alert hidden" data-role="qd-live-validation" role="status" aria-live="polite"></div>
      </div>

      ${lastResult ? renderReveal(lastResult, lastSrsState, ja) : ''}
    </div>
  `;

  const input = container.querySelector<HTMLInputElement>('[data-role="qd-input"]');
  const submitBtn = container.querySelector<HTMLButtonElement>('[data-action="submit-qd"]');
  const resetBtn = container.querySelector<HTMLButtonElement>('[data-action="reset-timer"]');
  const srsBtn = container.querySelector<HTMLButtonElement>('[data-action="toggle-srs"]');
  const timerText = container.querySelector<HTMLElement>('[data-role="qd-timer-text"]');
  const timerFill = container.querySelector<HTMLElement>('[data-role="qd-timer-fill"]');
  const budgetText = container.querySelector<HTMLElement>('[data-role="qd-budget-text"]');
  const liveValidation = container.querySelector<HTMLElement>('[data-role="qd-live-validation"]');

  let timerId: number | null = null;
  let submitted = Boolean(lastResult) || isScoring;
  const startedAt = performance.now();

  const stopTimer = () => {
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
  };

  const syncLive = (rawText: string) => {
    const { count } = measureLength(rawText, card.lang);
    const hasText = rawText.trim().length > 0;

    if (budgetText) {
      budgetText.textContent = `${count} / ${budget} ${unitLabel}`;
      budgetText.classList.toggle('is-over', count > budget);
    }

    const warnings: string[] = [];
    if (count > budget) {
      warnings.push(
        ja ? `文字数オーバー（${count}/${budget}）。` : `Over budget (${count}/${budget}).`,
      );
    }
    const hit = findBlockedTerm(rawText, card.compromiseWords, card.lang);
    if (hit) {
      warnings.push(ja ? `「${hit}」は使えません。` : `Can’t use "${hit}".`);
    }

    if (input) input.classList.toggle('is-invalid', hasText && warnings.length > 0);
    if (liveValidation) {
      if (!hasText || warnings.length === 0) {
        liveValidation.className = 'inline-alert hidden';
        liveValidation.textContent = '';
      } else {
        liveValidation.className = 'inline-alert';
        liveValidation.textContent = warnings.join(' ');
      }
    }
  };

  syncLive(input?.value ?? '');

  const triggerSubmit = (forcedElapsedMs?: number) => {
    if (submitted) return;
    submitted = true;
    stopTimer();
    const elapsedMs =
      forcedElapsedMs !== undefined
        ? forcedElapsedMs
        : Math.max(0, Math.min(totalMs, Math.round(performance.now() - startedAt)));
    opts.onSubmit(input?.value ?? '', elapsedMs);
  };

  if (isTicking) {
    requestAnimationFrame(() => input?.focus());

    timerId = window.setInterval(() => {
      if (submitted) {
        stopTimer();
        return;
      }
      const elapsed = performance.now() - startedAt;
      const remaining = Math.max(0, totalMs - elapsed);
      const pct = Math.max(0, Math.min(100, (remaining / totalMs) * 100));

      if (timerText) {
        timerText.textContent = `${(remaining / 1000).toFixed(1)}s`;
        timerText.classList.toggle('tone-warn', pct <= 50 && pct > 25);
        timerText.classList.toggle('tone-led', pct <= 25);
      }
      if (timerFill) {
        timerFill.style.width = `${pct.toFixed(1)}%`;
        timerFill.classList.toggle('timer-fill--warn', pct <= 50 && pct > 25);
        timerFill.classList.toggle('timer-fill--led', pct <= 25);
      }

      if (elapsed >= totalMs) {
        triggerSubmit(totalMs);
      }
    }, 50);
  }

  input?.addEventListener('input', () => syncLive(input.value));
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      triggerSubmit();
    }
  });

  submitBtn?.addEventListener('click', () => triggerSubmit());

  resetBtn?.addEventListener('click', () => {
    stopTimer();
    opts.onResetTimer();
  });

  container.querySelectorAll<HTMLButtonElement>('[data-action="next-card"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopTimer();
      opts.onNextCard();
    });
  });

  srsBtn?.addEventListener('click', () => {
    stopTimer();
    opts.onToggleSrsReview();
  });

  return stopTimer;
}
