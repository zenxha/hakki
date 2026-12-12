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

function getNeedleTone(absDelta: number, radius: number): 'ok' | 'warn' | 'led' {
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
  const labels = axisDef ? axisDef[puzzle.lang] : { name: axisId, low: '0', high: '100' };
  const r = puzzle.toleranceRadius;
  const zoneStart = clampPct(target - r);
  const zoneEnd = clampPct(target + r);
  const zoneWidth = Math.max(2, zoneEnd - zoneStart);

  const latest = drafts.length > 0 ? drafts[drafts.length - 1] : null;
  const latestReading = latest?.readings.find((rd) => rd.axisId === axisId) ?? null;

  const ghostsHtml = drafts
    .slice(0, Math.max(0, drafts.length - 1))
    .map((d) => {
      const rd = d.readings.find((item) => item.axisId === axisId);
      if (!rd) return '';
      const left = clampPct(rd.value);
      const tip = ja
        ? `下書き #${d.draftIndex}: ${rd.value.toFixed(1)}`
        : `Draft #${d.draftIndex}: ${rd.value.toFixed(1)}`;
      return `<span class="dial-ghost" style="left: ${left}%;" title="${escapeHtml(tip)}"></span>`;
    })
    .join('');

  let needleHtml = '';
  let readoutBadgeHtml = `<span class="dial-val-badge">--</span>`;
  let deltaHtml = '';

  if (latestReading) {
    const absDelta = Math.abs(latestReading.delta);
    const tone = getNeedleTone(absDelta, r);
    const left = clampPct(latestReading.value);
    const sign = latestReading.delta >= 0 ? '+' : '';
    const deltaText = latestReading.withinTolerance
      ? ja
        ? '許容内'
        : 'IN ZONE'
      : `${sign}${latestReading.delta.toFixed(1)}`;

    needleHtml = `<span class="dial-needle dial-needle--${tone}" style="left: ${left}%;"></span>`;
    readoutBadgeHtml = `<span class="dial-val-badge dial-val-badge--${tone}">${latestReading.value.toFixed(1)}</span>`;
    deltaHtml = `<span class="dial-delta dial-delta--${tone}">${escapeHtml(deltaText)}</span>`;
  }

  return `
    <div class="dial-row">
      <div class="dial-head">
        <span class="dial-name">${escapeHtml(labels.name)}</span>
        <div class="dial-readout">
          <span class="dial-target-label">${ja ? '目標' : 'TGT'} ${target} ±${r}</span>
          ${readoutBadgeHtml}
          ${deltaHtml}
        </div>
      </div>

      <div class="dial-track-wrap">
        <div class="dial-track" role="img" aria-label="${escapeHtml(
          `${labels.name}: target ${target} plus or minus ${r}${latestReading ? `, current ${latestReading.value.toFixed(1)}` : ''}`,
        )}">
          <div class="dial-scale-ticks"></div>
          <div class="dial-zone" style="left: ${zoneStart}%; width: ${zoneWidth}%;"></div>
          <span class="dial-target-tick" style="left: ${clampPct(target)}%;" title="${ja ? '目標' : 'Target'}: ${target}"></span>
          ${ghostsHtml}
          ${needleHtml}
        </div>
      </div>

      <div class="dial-poles">
        <span>0 · ${escapeHtml(labels.low)}</span>
        <span>50</span>
        <span>${escapeHtml(labels.high)} · 100</span>
      </div>
    </div>
  `;
}

function renderDraftHistory(puzzle: DialsPuzzle, drafts: readonly DialsDraftResult[]): string {
  if (drafts.length === 0) return '';
  const ja = puzzle.lang === 'ja';
  const ordered = [...drafts].reverse();

  const itemsHtml = ordered
    .map((d) => {
      const itemClass = !d.valid
        ? 'history-item history-item--invalid'
        : d.allWithinTolerance
          ? 'history-item history-item--hit'
          : 'history-item';

      const statusLed = !d.valid ? 'led--led' : d.allWithinTolerance ? 'led--ok' : 'led--warn';
      const statusBadge = !d.valid
        ? `<span class="pill pill--led">${ja ? '違反あり' : 'VIOLATION'}</span>`
        : d.allWithinTolerance
          ? `<span class="pill pill--ok">${ja ? '全ダイヤル的中' : 'ALL IN ZONE'}</span>`
          : '';

      const violationHtml =
        d.violations.length > 0
          ? `
            <div class="alert-banner alert-banner--error" role="alert">
              <span class="led led--led banner-dot"></span>
              <ul class="banner-list">
                ${d.violations.map((v) => `<li>${escapeHtml(v.message)}</li>`).join('')}
              </ul>
            </div>
          `
          : '';

      const metricsHtml = d.valid
        ? `
          <div class="history-metrics">
            <span class="pill">${ja ? '精度' : 'ACC'} ${d.accuracyScore.toFixed(1)}</span>
            <span class="pill ${d.parBonus > 0 ? 'pill--ok' : ''}">${ja ? '手数ボーナス' : 'PAR'} +${d.parBonus.toFixed(1)}</span>
            <span class="pill ${d.clicheOriginalityBonus >= 5 ? 'pill--ok' : ''}">${ja ? '脱テンプレ' : 'ORIG'} +${d.clicheOriginalityBonus.toFixed(1)}</span>
            <span class="pill">${ja ? '意味保持' : 'MEANING'} ${Math.round(d.meaningSimilarity * 100)}%</span>
          </div>
        `
        : `
          <div class="history-metrics">
            <span class="pill ${d.meaningSimilarity < puzzle.meaningFloor ? 'pill--led' : ''}">${ja ? '意味保持' : 'MEANING'} ${Math.round(d.meaningSimilarity * 100)}% / ${Math.round(puzzle.meaningFloor * 100)}%</span>
          </div>
        `;

      const scoreTone = !d.valid
        ? 'stat-value--led'
        : d.totalScore >= 75
          ? 'stat-value--ok'
          : d.totalScore >= 50
            ? 'stat-value--warn'
            : 'stat-value--led';

      return `
        <article class="${itemClass}">
          <div class="history-head">
            <span class="history-title">
              <span class="led ${statusLed}"></span>
              ${ja ? `下書き #${d.draftIndex}` : `DRAFT #${d.draftIndex}`}
              ${statusBadge}
            </span>
            <span class="history-score ${scoreTone}">${d.valid ? `${d.totalScore} / 100` : '0 / 100'}</span>
          </div>
          <p class="history-text">${escapeHtml(d.text)}</p>
          ${violationHtml}
          ${metricsHtml}
        </article>
      `;
    })
    .join('');

  return `
    <section class="panel">
      <div class="section-head">
        <span class="eyebrow">
          <span class="led led--ok"></span>
          ${ja ? `下書き履歴ログ (${drafts.length} / ${puzzle.maxDrafts})` : `DRAFT HISTORY LOG (${drafts.length} / ${puzzle.maxDrafts})`}
        </span>
      </div>
      <div class="history-list">
        ${itemsHtml}
      </div>
    </section>
  `;
}

export function renderDialsView(container: HTMLElement, opts: DialsViewOptions): void {
  const { puzzle, drafts, draftText, isScoring, modelReady } = opts;
  const ja = puzzle.lang === 'ja';
  const unitLabel = puzzle.budgetUnit === 'words' ? (ja ? '語' : 'words') : (ja ? '文字' : 'chars');

  const draftsUsed = drafts.length;
  const draftsExhausted = draftsUsed >= puzzle.maxDrafts;
  const activeDraftNum = Math.min(draftsUsed + 1, puzzle.maxDrafts);
  const latest = draftsUsed > 0 ? drafts[draftsUsed - 1] : null;
  const bestValid = drafts
    .filter((d) => d.valid)
    .reduce<DialsDraftResult | null>((best, cur) => (!best || cur.totalScore > best.totalScore ? cur : best), null);

  const bannedHtml =
    puzzle.bannedWords.length > 0
      ? `
        <div class="banned-row">
          <span class="eyebrow">
            <span class="led led--led"></span>
            ${ja ? '禁止語' : 'BANNED WORDS'}
          </span>
          ${puzzle.bannedWords
            .map((w) => `<span class="pill pill--ban pill--sans">${escapeHtml(w)}</span>`)
            .join('')}
        </div>
      `
      : '';

  const latestViolationBanner =
    latest && !latest.valid && latest.violations.length > 0
      ? `
        <div class="alert-banner alert-banner--error" role="alert">
          <span class="led led--led banner-dot"></span>
          <ul class="banner-list">
            ${latest.violations.map((v) => `<li>${escapeHtml(v.message)}</li>`).join('')}
          </ul>
        </div>
      `
      : '';

  const completionBanner = draftsExhausted
    ? `
      <div class="alert-banner ${bestValid && bestValid.totalScore >= 70 ? 'alert-banner--ok' : 'alert-banner--warn'}">
        <span class="led ${bestValid && bestValid.totalScore >= 70 ? 'led--ok' : 'led--warn'} banner-dot"></span>
        <span>
          ${
            ja
              ? `全 ${puzzle.maxDrafts} 回のドラフトが完了しました。最高スコア: ${bestValid ? `${bestValid.totalScore} / 100` : '0 / 100'}。「別の問題」で次へ進めます。`
              : `All ${puzzle.maxDrafts} drafts completed. Best score: ${bestValid ? `${bestValid.totalScore} / 100` : '0 / 100'}. Start a new seed to play again.`
          }
        </span>
      </div>
    `
    : '';

  const submitLabel = isScoring
    ? !modelReady
      ? ja
        ? 'モデル待機中…'
        : 'LOADING MODEL…'
      : ja
        ? '計測中…'
        : 'MEASURING…'
    : ja
      ? `下書き #${activeDraftNum} を計測`
      : `SCORE DRAFT #${activeDraftNum}`;

  const gaugesHtml = puzzle.dials
    .map((d) => renderDialGauge(puzzle, d.axisId, d.target, drafts))
    .join('');

  container.innerHTML = `
    <div class="view-root" data-view="dials">
      <section class="panel scenario-card">
        <div class="scenario-header">
          <div>
            <div class="eyebrow">
              <span class="led led--warn"></span>
              ${ja ? 'MODE 02 · 語調ダイヤル (PRAGMATIC DIALS)' : 'MODE 02 · PRAGMATIC DIALS'}
            </div>
            <h2 class="view-title">
              ${ja ? '指定されたトーンの許容帯に針を合わせる' : 'Tune every pragmatic dial inside the target tolerance band'}
            </h2>
          </div>
          <div class="composer-actions">
            <span class="draft-counter">
              ${
                draftsExhausted
                  ? ja
                    ? `下書き ${draftsUsed} / ${puzzle.maxDrafts} · 終了`
                    : `DRAFT ${draftsUsed} / ${puzzle.maxDrafts} · DONE`
                  : ja
                    ? `下書き ${activeDraftNum} / ${puzzle.maxDrafts}`
                    : `DRAFT ${activeDraftNum} / ${puzzle.maxDrafts}`
              }
            </span>
            <button type="button" class="btn btn--ghost btn--sm" data-action="new-seed">
              ${ja ? '↻ 別の問題' : '↻ NEW SEED'}
            </button>
          </div>
        </div>

        <div class="oled-panel">
          <div class="eyebrow" style="margin-bottom: 6px;">
            ${ja ? 'シチュエーション' : 'SCENARIO BRIEF'}
          </div>
          <p class="scenario-prompt">${escapeHtml(puzzle.scenario.prompt)}</p>
        </div>

        ${bannedHtml}

        <div class="oled-panel">
          <div class="section-head" style="margin-bottom: 10px;">
            <span class="eyebrow">
              <span class="led ${latest?.allWithinTolerance ? 'led--ok' : 'led--warn'}"></span>
              ${ja ? 'アナログ語調メーター' : 'ANALOG PRAGMATIC GAUGES'}
            </span>
            <span class="mono muted" style="font-size: 10.5px;">
              ${
                ja
                  ? `許容半径 ±${puzzle.toleranceRadius} · 意味保持下限 ${Math.round(puzzle.meaningFloor * 100)}%`
                  : `TOLERANCE ±${puzzle.toleranceRadius} · MEANING FLOOR ${Math.round(puzzle.meaningFloor * 100)}%`
              }
            </span>
          </div>

          <div class="dials-rack">
            ${gaugesHtml}
          </div>
        </div>

        ${latestViolationBanner}
        ${completionBanner}

        <div class="composer-box">
          <textarea
            class="dials-textarea"
            data-role="dials-input"
            rows="3"
            placeholder="${escapeHtml(
              ja
                ? `シチュエーションに沿った自然なメッセージを入力（最大${puzzle.budget}文字）…`
                : `Write your response for this scenario (max ${puzzle.budget} words)…`,
            )}"
            ${isScoring || draftsExhausted ? 'disabled' : ''}
          >${escapeHtml(draftText)}</textarea>

          <div class="composer-meta">
            <div class="budget-meter" data-role="dials-budget-meter">
              <span data-role="dials-budget-text">0 / ${puzzle.budget} ${unitLabel}</span>
              <span class="budget-meter-bar">
                <span class="budget-meter-fill" data-role="dials-budget-fill"></span>
              </span>
            </div>

            <div class="composer-actions">
              <span class="mono dim" style="font-size: 10.5px;">
                ${ja ? '⌘/Ctrl + Enter で送信' : '⌘/Ctrl + Enter to submit'}
              </span>
              <button
                type="button"
                class="btn btn--primary"
                data-action="submit-dials"
                ${isScoring || draftsExhausted ? 'disabled' : ''}
              >
                ${escapeHtml(submitLabel)}
              </button>
            </div>
          </div>

          <div class="validation-banner hidden" data-role="dials-live-validation" role="status" aria-live="polite"></div>
        </div>
      </section>

      ${renderDraftHistory(puzzle, drafts)}
    </div>
  `;

  const textarea = container.querySelector<HTMLTextAreaElement>('[data-role="dials-input"]');
  const submitBtn = container.querySelector<HTMLButtonElement>('[data-action="submit-dials"]');
  const newSeedBtn = container.querySelector<HTMLButtonElement>('[data-action="new-seed"]');
  const budgetMeter = container.querySelector<HTMLElement>('[data-role="dials-budget-meter"]');
  const budgetText = container.querySelector<HTMLElement>('[data-role="dials-budget-text"]');
  const budgetFill = container.querySelector<HTMLElement>('[data-role="dials-budget-fill"]');
  const liveValidation = container.querySelector<HTMLElement>('[data-role="dials-live-validation"]');

  const syncLive = (rawText: string): boolean => {
    const { count } = measureLength(rawText, puzzle.lang);
    const hasText = rawText.trim().length > 0;
    const ratio = Math.min(100, (count / Math.max(1, puzzle.budget)) * 100);

    if (budgetText) {
      budgetText.textContent = `${count} / ${puzzle.budget} ${unitLabel}`;
    }
    if (budgetFill) {
      budgetFill.style.width = `${ratio}%`;
    }
    if (budgetMeter) {
      budgetMeter.classList.toggle('budget-meter--over', count > puzzle.budget);
      budgetMeter.classList.toggle('budget-meter--warn', count <= puzzle.budget && ratio >= 85);
    }

    const alerts: string[] = [];
    if (count > puzzle.budget) {
      alerts.push(
        ja
          ? `文字数オーバー（${count}/${puzzle.budget}文字）。`
          : `Over word budget (${count}/${puzzle.budget} words).`,
      );
    }
    const banned = findBlockedTerm(rawText, puzzle.bannedWords, puzzle.lang);
    if (banned) {
      alerts.push(
        ja
          ? `禁止語「${banned}」が含まれています。言い換えてください。`
          : `Banned word "${banned}" detected. Rephrase without it.`,
      );
    }

    if (textarea) {
      textarea.classList.toggle('is-invalid', hasText && alerts.length > 0);
    }

    if (liveValidation) {
      if (!hasText || alerts.length === 0) {
        liveValidation.className = 'validation-banner hidden';
        liveValidation.innerHTML = '';
      } else {
        liveValidation.className = 'validation-banner validation-banner--error';
        liveValidation.innerHTML = `
          <span class="led led--led banner-dot"></span>
          <ul class="banner-list">
            ${alerts.map((msg) => `<li>${escapeHtml(msg)}</li>`).join('')}
          </ul>
        `;
      }
    }

    const canSubmit = !isScoring && !draftsExhausted && hasText;
    if (submitBtn) {
      submitBtn.disabled = !canSubmit;
    }
    return canSubmit;
  };

  syncLive(draftText);

  textarea?.addEventListener('input', () => {
    const value = textarea.value;
    opts.onDraftChange(value);
    syncLive(value);
  });

  textarea?.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      if (syncLive(textarea.value)) {
        opts.onSubmit(textarea.value);
      }
    }
  });

  submitBtn?.addEventListener('click', () => {
    if (!textarea) return;
    if (syncLive(textarea.value)) {
      opts.onSubmit(textarea.value);
    }
  });

  newSeedBtn?.addEventListener('click', () => {
    opts.onNewSeed();
  });
}
