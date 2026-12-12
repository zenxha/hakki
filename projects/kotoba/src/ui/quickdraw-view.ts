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

function tierLabel(tier: QuickDrawSubmissionResult['tier'], ja: boolean): string {
  switch (tier) {
    case 'bullseye':
      return ja ? '◎ ど真ん中 (BULLSEYE)' : '◎ BULLSEYE';
    case 'close':
      return ja ? '● 惜しい・高適合 (CLOSE)' : '● CLOSE HIT';
    case 'partial':
      return ja ? '◐ 部分一致 (PARTIAL)' : '◐ PARTIAL';
    case 'timeout':
      return ja ? '× 時間切れ (TIMEOUT)' : '× TIMEOUT';
    case 'miss':
    default:
      return ja ? '× ミス (MISS)' : '× MISS';
  }
}

function getScoreToneClass(score: number): string {
  if (score >= 75) return 'score-big--ok';
  if (score >= 45) return 'score-big--warn';
  return 'score-big--led';
}

function renderRejectionBanner(result: QuickDrawSubmissionResult, ja: boolean): string {
  if (result.rejectedReason === 'compromise_word') {
    const detail = result.rejectedDetail ?? '';
    return `
      <div class="alert-banner alert-banner--error" role="alert">
        <span class="led led--led banner-dot"></span>
        <span>
          ${
            ja
              ? `禁止された妥協ワード「${escapeHtml(detail)}」が使用されました。より精密な表現を狙いましょう。`
              : `Rejected: banned compromise word "${escapeHtml(detail)}" detected.`
          }
        </span>
      </div>
    `;
  }
  if (result.rejectedReason === 'over_budget') {
    const detail = result.rejectedDetail ?? '';
    return `
      <div class="alert-banner alert-banner--error" role="alert">
        <span class="led led--led banner-dot"></span>
        <span>
          ${
            ja
              ? `文字数オーバー（${escapeHtml(detail)}）。短い的確な語句で答えてください。`
              : `Rejected: over length budget (${escapeHtml(detail)}).`
          }
        </span>
      </div>
    `;
  }
  if (result.tier === 'timeout') {
    return `
      <div class="alert-banner alert-banner--error" role="alert">
        <span class="led led--led banner-dot"></span>
        <span>
          ${ja ? '制限時間に達しました。正解ニュアンスを確認して次へ進みましょう。' : 'Time expired before submission. Review the target nuance below.'}
        </span>
      </div>
    `;
  }
  if (result.rejectedReason === 'empty') {
    return `
      <div class="alert-banner alert-banner--error" role="alert">
        <span class="led led--led banner-dot"></span>
        <span>
          ${ja ? '空欄で送信されました。' : 'Empty answer submitted.'}
        </span>
      </div>
    `;
  }
  return '';
}

function renderRevealCard(
  result: QuickDrawSubmissionResult,
  srsState: SrsCardState | null,
  ja: boolean,
): string {
  const sec = (result.elapsedMs / 1000).toFixed(1);
  const bullseyesHtml = result.reveal.bullseyes
    .map((b) => `<span class="bullseye-pill">${escapeHtml(b)}</span>`)
    .join('');

  const contrastsHtml = result.reveal.contrasts
    .map(
      (c) => `
        <tr>
          <td class="contrast-term">${escapeHtml(c.term)}</td>
          <td class="contrast-nuance">${escapeHtml(c.nuance)}</td>
        </tr>
      `,
    )
    .join('');

  const srsNoteHtml = srsState
    ? `
      <div class="qd-srs-note">
        <span>
          ${
            result.srsQuality < 3
              ? ja
                ? `SRS 復習キューに追加済み（失敗回数 ${srsState.lapses} · 次回すぐ出題）`
                : `QUEUED FOR SRS REVIEW · LAPSES ${srsState.lapses} · RESURFACES IMMEDIATELY`
              : ja
                ? `SRS 記録済み · 次回復習: ${srsState.intervalDays}日後 (EF ${srsState.easeFactor.toFixed(2)})`
                : `SRS UPDATED · NEXT REVIEW IN ${srsState.intervalDays}D (EF ${srsState.easeFactor.toFixed(2)})`
          }
        </span>
        <span class="mono">Q=${result.srsQuality}/5</span>
      </div>
    `
    : '';

  const answerEcho = result.answer
    ? `
      <div class="qd-answer-echo">
        <span class="eyebrow">${ja ? 'あなたの回答' : 'YOUR ANSWER'}</span>
        <strong>${escapeHtml(result.answer)}</strong>
        ${
          result.bestMatchSim > 0
            ? `<span class="mono dim" style="font-size: 11px;">${
                ja ? `最接近: ${escapeHtml(result.bestMatchTerm)}` : `closest: ${escapeHtml(result.bestMatchTerm)}`
              } (cos ${result.bestMatchSim.toFixed(2)})</span>`
            : ''
        }
      </div>
    `
    : '';

  return `
    <section class="panel reveal-card">
      <div class="section-head">
        <span class="eyebrow">
          <span class="led ${
            result.tier === 'bullseye' || result.tier === 'close'
              ? 'led--ok'
              : result.tier === 'partial'
                ? 'led--warn'
                : 'led--led'
          }"></span>
          ${ja ? 'リビールカード · ニュアンス解説' : 'REVEAL CARD · NUANCE TELEMETRY'}
        </span>
        <span class="tier-badge tier-badge--${result.tier}">${escapeHtml(tierLabel(result.tier, ja))}</span>
      </div>

      ${renderRejectionBanner(result, ja)}
      ${answerEcho}

      <div class="oled-panel">
        <div class="score-hero">
          <div class="score-readout">
            <span class="score-big ${getScoreToneClass(result.totalScore)}">${result.totalScore}</span>
            <span class="score-unit">/ 100</span>
          </div>

          <div class="breakdown-grid">
            <div class="stat-cell">
              <span class="stat-label">${ja ? '意味精度' : 'Semantic'}</span>
              <span class="stat-value ${
                result.semanticScore >= 75
                  ? 'stat-value--ok'
                  : result.semanticScore >= 42
                    ? 'stat-value--warn'
                    : 'stat-value--led'
              }">${result.semanticScore}</span>
            </div>
            <div class="stat-cell">
              <span class="stat-label">${ja ? 'スピード加点' : 'Speed Bonus'}</span>
              <span class="stat-value ${result.speedBonus > 0 ? 'stat-value--ok' : ''}">+${result.speedBonus}</span>
            </div>
            <div class="stat-cell">
              <span class="stat-label">${ja ? '回答時間' : 'Elapsed'}</span>
              <span class="stat-value">${sec}s / ${result.timerSeconds}s</span>
            </div>
          </div>
        </div>

        <div style="margin-top: 14px; display: flex; flex-direction: column; gap: 12px;">
          <div>
            <div class="eyebrow" style="margin-bottom: 6px;">
              <span class="led led--ok"></span>
              ${ja ? 'ど真ん中ターゲット (BULLSEYE)' : 'BULLSEYE TARGETS'}
            </div>
            <div class="bullseye-list">${bullseyesHtml}</div>
          </div>

          <p class="reveal-explanation">${escapeHtml(result.reveal.explanation)}</p>

          <div>
            <div class="eyebrow" style="margin-bottom: 6px;">
              ${ja ? 'ニュアンス対比表' : 'NUANCE CONTRASTS'}
            </div>
            <table class="contrast-table">
              <thead>
                <tr>
                  <th>${ja ? '表現' : 'TERM'}</th>
                  <th>${ja ? 'ニュアンスの違い' : 'NUANCE'}</th>
                </tr>
              </thead>
              <tbody>
                ${contrastsHtml}
              </tbody>
            </table>
          </div>

          ${srsNoteHtml}
        </div>
      </div>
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
    roundIndex,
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

  const timerTone =
    initialPct > 50 ? '' : initialPct > 25 ? 'warn' : 'led';

  const compromiseHtml = card.compromiseWords
    .map((w) => `<span class="pill pill--ban pill--sans">${escapeHtml(w)}</span>`)
    .join('');

  const submitLabel = isScoring
    ? !modelReady
      ? ja
        ? 'モデル待機中…'
        : 'LOADING MODEL…'
      : ja
        ? '判定中…'
        : 'SCORING…'
    : ja
      ? '瞬発回答'
      : 'FIRE ANSWER';

  const srsBtnLabel = srsReviewMode
    ? ja
      ? `← 通常シードへ戻る (復習残 ${srsDueCount})`
      : `← EXIT SRS REVIEW (${srsDueCount} DUE)`
    : `SRS DUE: ${srsDueCount}`;

  container.innerHTML = `
    <div class="view-root" data-view="quickdraw">
      <section class="panel qd-card">
        <div class="qd-status-strip">
          <div>
            <div class="eyebrow">
              <span class="led ${srsReviewMode ? 'led--warn' : 'led--ok'}"></span>
              ${
                srsReviewMode
                  ? ja
                    ? 'MODE 03 · 瞬発ニュアンス · SRS復習キュー'
                    : 'MODE 03 · QUICK-DRAW · SRS REVIEW QUEUE'
                  : ja
                    ? `MODE 03 · 瞬発ニュアンス · カード #${roundIndex + 1}`
                    : `MODE 03 · QUICK-DRAW NUANCE · CARD #${roundIndex + 1}`
              }
            </div>
            <h2 class="view-title">
              ${ja ? '妥協ワードを使わず、秒速で最適語を引き抜く' : 'Draw the exact nuance before the tape runs out'}
            </h2>
          </div>

          <div class="qd-srs-cluster">
            <span class="pill">${escapeHtml(card.category.toUpperCase())}</span>
            <button
              type="button"
              class="srs-badge ${srsDueCount > 0 || srsReviewMode ? 'srs-badge--due' : ''}"
              data-action="toggle-srs"
              ${!srsReviewMode && srsDueCount === 0 ? 'disabled' : ''}
            >
              <span class="led ${srsDueCount > 0 ? 'led--warn' : ''}"></span>
              ${escapeHtml(srsBtnLabel)}
            </button>
          </div>
        </div>

        <div class="oled-panel qd-timer-deck">
          <div class="qd-timer-head">
            <span class="eyebrow">
              <span class="led ${
                lastResult ? 'led--ok' : isScoring ? 'led--warn led--pulse' : 'led--led led--pulse'
              }" data-role="qd-timer-led"></span>
              ${
                lastResult
                  ? ja
                    ? 'タイム記録済み'
                    : 'TIMER LOCKED'
                  : isScoring
                    ? ja
                      ? 'タイム固定・判定中'
                      : 'CLOCK FROZEN · SCORING'
                    : ja
                      ? 'カウントダウン'
                      : 'COUNTDOWN'
              }
            </span>
            <span
              class="qd-timer-value${timerTone ? ` qd-timer-value--${timerTone}` : ''}"
              data-role="qd-timer-text"
            >${(initialRemainingMs / 1000).toFixed(1)}s</span>
          </div>
          <div class="qd-timer-bar">
            <div
              class="qd-timer-fill${timerTone ? ` qd-timer-fill--${timerTone}` : ''}"
              data-role="qd-timer-fill"
              style="width: ${initialPct.toFixed(1)}%;"
            ></div>
          </div>
        </div>

        <div class="oled-panel">
          <div class="eyebrow" style="margin-bottom: 6px;">
            ${ja ? 'マイクロ・シチュエーション' : 'MICRO-SCENARIO'}
          </div>
          <p class="qd-prompt">${escapeHtml(card.prompt)}</p>
        </div>

        <div class="qd-compromise-row">
          <span class="eyebrow">
            <span class="led led--led"></span>
            ${ja ? '妥協ワード（禁止）' : 'BANNED COMPROMISE WORDS'}
          </span>
          ${compromiseHtml}
        </div>

        <div class="composer-box">
          <div class="composer-input-row">
            <input
              type="text"
              class="phrase-input"
              data-role="qd-input"
              value="${escapeHtml(lastResult?.answer ?? '')}"
              placeholder="${escapeHtml(
                ja
                  ? `的確な一語・短い句を入力（最大${budget}文字）…`
                  : `Type the exact word or short phrase (max ${budget} words)…`,
              )}"
              autocomplete="off"
              spellcheck="false"
              ${lastResult || isScoring ? 'disabled' : ''}
            />
            <button
              type="button"
              class="btn btn--primary"
              data-action="submit-qd"
              ${lastResult || isScoring ? 'disabled' : ''}
            >
              ${escapeHtml(submitLabel)}
            </button>
          </div>

          <div class="qd-actions-row">
            <div class="budget-meter" data-role="qd-budget-meter">
              <span data-role="qd-budget-text">0 / ${budget} ${unitLabel}</span>
              <span class="budget-meter-bar">
                <span class="budget-meter-fill" data-role="qd-budget-fill"></span>
              </span>
            </div>

            <div class="composer-actions">
              <button
                type="button"
                class="btn btn--ghost btn--sm"
                data-action="reset-timer"
                ${isScoring ? 'disabled' : ''}
              >
                ${ja ? '↺ タイマーリセット' : '↺ RESET TIMER'}
              </button>
              <button
                type="button"
                class="btn ${lastResult ? 'btn--ok' : 'btn--ghost'} btn--sm"
                data-action="next-card"
                ${isScoring ? 'disabled' : ''}
              >
                ${
                  srsReviewMode
                    ? ja
                      ? '次の復習カード →'
                      : 'NEXT DUE CARD →'
                    : ja
                      ? '次のカード →'
                      : 'NEXT CARD →'
                }
              </button>
            </div>
          </div>

          <div class="validation-banner hidden" data-role="qd-live-validation" role="status" aria-live="polite"></div>
        </div>
      </section>

      ${lastResult ? renderRevealCard(lastResult, lastSrsState, ja) : ''}
    </div>
  `;

  const input = container.querySelector<HTMLInputElement>('[data-role="qd-input"]');
  const submitBtn = container.querySelector<HTMLButtonElement>('[data-action="submit-qd"]');
  const resetBtn = container.querySelector<HTMLButtonElement>('[data-action="reset-timer"]');
  const nextBtn = container.querySelector<HTMLButtonElement>('[data-action="next-card"]');
  const srsBtn = container.querySelector<HTMLButtonElement>('[data-action="toggle-srs"]');
  const timerText = container.querySelector<HTMLElement>('[data-role="qd-timer-text"]');
  const timerFill = container.querySelector<HTMLElement>('[data-role="qd-timer-fill"]');
  const budgetMeter = container.querySelector<HTMLElement>('[data-role="qd-budget-meter"]');
  const budgetText = container.querySelector<HTMLElement>('[data-role="qd-budget-text"]');
  const budgetFill = container.querySelector<HTMLElement>('[data-role="qd-budget-fill"]');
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
    const ratio = Math.min(100, (count / Math.max(1, budget)) * 100);

    if (budgetText) budgetText.textContent = `${count} / ${budget} ${unitLabel}`;
    if (budgetFill) budgetFill.style.width = `${ratio}%`;
    if (budgetMeter) {
      budgetMeter.classList.toggle('budget-meter--over', count > budget);
      budgetMeter.classList.toggle('budget-meter--warn', count <= budget && ratio >= 85);
    }

    const warnings: string[] = [];
    if (count > budget) {
      warnings.push(
        ja
          ? `文字数オーバー（${count}/${budget}文字）。`
          : `Over budget (${count}/${budget} words).`,
      );
    }
    const hit = findBlockedTerm(rawText, card.compromiseWords, card.lang);
    if (hit) {
      warnings.push(
        ja
          ? `妥協ワード「${hit}」は禁止されています。`
          : `Compromise word "${hit}" is banned on this card.`,
      );
    }

    if (input) {
      input.classList.toggle('is-invalid', hasText && warnings.length > 0);
    }
    if (liveValidation) {
      if (!hasText || warnings.length === 0) {
        liveValidation.className = 'validation-banner hidden';
        liveValidation.innerHTML = '';
      } else {
        liveValidation.className = 'validation-banner validation-banner--error';
        liveValidation.innerHTML = `
          <span class="led led--led banner-dot"></span>
          <ul class="banner-list">
            ${warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}
          </ul>
        `;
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

  if (!lastResult && !isScoring) {
    requestAnimationFrame(() => {
      input?.focus();
    });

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
        timerText.classList.toggle('qd-timer-value--warn', pct <= 50 && pct > 25);
        timerText.classList.toggle('qd-timer-value--led', pct <= 25);
      }
      if (timerFill) {
        timerFill.style.width = `${pct.toFixed(1)}%`;
        timerFill.classList.toggle('qd-timer-fill--warn', pct <= 50 && pct > 25);
        timerFill.classList.toggle('qd-timer-fill--led', pct <= 25);
      }

      if (elapsed >= totalMs) {
        triggerSubmit(totalMs);
      }
    }, 50);
  }

  input?.addEventListener('input', () => {
    syncLive(input.value);
  });

  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      triggerSubmit();
    }
  });

  submitBtn?.addEventListener('click', () => {
    triggerSubmit();
  });

  resetBtn?.addEventListener('click', () => {
    stopTimer();
    opts.onResetTimer();
  });

  nextBtn?.addEventListener('click', () => {
    stopTimer();
    opts.onNextCard();
  });

  srsBtn?.addEventListener('click', () => {
    stopTimer();
    opts.onToggleSrsReview();
  });

  return stopTimer;
}
