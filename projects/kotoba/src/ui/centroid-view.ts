import type { CentroidPuzzle, CentroidScoreResult, ConceptScoreDetail } from '../types.ts';
import { validateCentroidPhrase } from '../modes/centroid.ts';

export interface CentroidViewOptions {
  puzzle: CentroidPuzzle;
  lastResult: CentroidScoreResult | null;
  draftText: string;
  isScoring: boolean;
  modelReady: boolean;
  onDraftChange: (text: string) => void;
  onSubmit: (text: string) => void;
  onNewSeed: () => void;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function scoreTone(score: number): string {
  if (score >= 70) return 'tone-ok';
  if (score >= 45) return 'tone-warn';
  return 'tone-led';
}

function renderMeterRow(item: ConceptScoreDetail, kind: 'target' | 'trap'): string {
  const pct = Math.max(0, Math.min(100, item.calibrated));
  const fillMod =
    kind === 'target'
      ? pct >= 70
        ? 'meter-fill--ok'
        : pct >= 48
          ? 'meter-fill--warn'
          : 'meter-fill--led'
      : pct <= 25
        ? 'meter-fill--ok'
        : pct <= 55
          ? 'meter-fill--warn'
          : 'meter-fill--led';

  const threshold =
    kind === 'trap' ? `<span class="meter-threshold" style="left: 25%;" title="25"></span>` : '';

  return `
    <div class="meter-item">
      <span class="meter-name${kind === 'trap' ? ' meter-name--trap' : ''}">${escapeHtml(item.label)}</span>
      <div class="meter-track">
        <div class="meter-fill ${fillMod}" style="width: ${pct}%;"></div>
        ${threshold}
      </div>
      <span class="meter-val">${item.calibrated.toFixed(0)}</span>
    </div>
  `;
}

function renderResult(puzzle: CentroidPuzzle, result: CentroidScoreResult): string {
  const ja = puzzle.lang === 'ja';
  const violationsHtml =
    result.violations.length > 0
      ? `<div class="inline-alert${result.score > 0 ? ' inline-alert--warn' : ''}" role="alert">${result.violations
          .map((v) => escapeHtml(v.message))
          .join(' ')}</div>`
      : '';

  const examplesHtml =
    puzzle.verifiedSolutions && puzzle.verifiedSolutions.length > 0
      ? `
        <ul class="examples-list">
          ${puzzle.verifiedSolutions
            .map(
              (sol) => `
                <li>
                  <span class="examples-phrase">${escapeHtml(sol.phrase)}</span>
                  <span>${sol.score}</span>
                </li>
              `,
            )
            .join('')}
        </ul>
      `
      : '';

  const cosSummary = [...result.targetDetails, ...result.trapDetails]
    .map((d) => `${escapeHtml(d.label)} ${d.rawSimilarity.toFixed(2)}`)
    .join('  ');

  return `
    <section class="result-block">
      ${violationsHtml}

      <div class="score-row">
        <div class="score-main">
          <span class="score-num ${scoreTone(result.score)}">${result.score}</span>
          <span class="score-den">/ 100</span>
        </div>
        <button type="button" class="txt-btn" data-action="new-seed">
          ${ja ? '別の問題' : 'new'}
        </button>
      </div>

      <div class="oled-frame">
        <div class="meter-list">
          ${result.targetDetails.map((d) => renderMeterRow(d, 'target')).join('')}
          ${result.trapDetails.map((d) => renderMeterRow(d, 'trap')).join('')}
        </div>
      </div>

      <details class="details-drawer">
        <summary>${ja ? '詳細 +' : 'details +'}</summary>
        <div class="details-body">
          <div class="stats-line">
            <span>${ja ? '最弱' : 'weakest'} ${result.weakestTarget.toFixed(1)}</span>
            <span>${ja ? '罠' : 'trap'} ${result.closestTrap.toFixed(1)}</span>
            <span>${ja ? '簡潔' : 'brevity'} ×${result.brevityMultiplier.toFixed(2)}</span>
            ${result.saladPenalty < 1 ? `<span class="tone-warn">${ja ? '羅列' : 'salad'} ×${result.saladPenalty.toFixed(2)}</span>` : ''}
          </div>
          <div class="dim">${cosSummary}</div>
          ${examplesHtml}
        </div>
      </details>
    </section>
  `;
}

export function renderCentroidView(container: HTMLElement, opts: CentroidViewOptions): void {
  const { puzzle, lastResult, draftText, isScoring, modelReady } = opts;
  const ja = puzzle.lang === 'ja';
  const unitLabel = puzzle.budgetUnit === 'words' ? (ja ? '語' : 'words') : (ja ? '文字' : 'chars');

  const submitLabel = isScoring
    ? !modelReady
      ? ja
        ? '読込中…'
        : 'loading…'
      : ja
        ? '判定中…'
        : 'scoring…'
    : ja
      ? '判定'
      : 'score';

  container.innerHTML = `
    <div class="view-root" data-view="centroid">
      <div class="centroid-hero">
        <div class="target-list">
          ${puzzle.targets
            .map(
              (t) =>
                `<span class="target-word" title="${escapeHtml(t.description)}">${escapeHtml(t.label)}</span>`,
            )
            .join('')}
        </div>

        <div class="avoid-line">
          <span class="label-quiet">${ja ? '避ける' : 'avoid'}</span>
          ${puzzle.traps
            .map(
              (t) =>
                `<span class="avoid-term" title="${escapeHtml(t.description)}">${escapeHtml(t.label)}</span>`,
            )
            .join('')}
        </div>
      </div>

      <div class="composer">
        <div class="input-row">
          <input
            type="text"
            class="field-input"
            data-role="centroid-input"
            value="${escapeHtml(draftText)}"
            placeholder="${escapeHtml(
              ja
                ? `${puzzle.budget}文字以内、ルート語なし`
                : `say it without saying it (max ${puzzle.budget} ${unitLabel})`,
            )}"
            autocomplete="off"
            spellcheck="false"
            ${isScoring ? 'disabled' : ''}
          />
          <button
            type="button"
            class="submit-btn"
            data-action="submit-centroid"
            ${isScoring ? 'disabled' : ''}
          >${escapeHtml(submitLabel)}</button>
        </div>

        <div class="composer-foot">
          <span class="budget-count" data-role="budget-text">0 / ${puzzle.budget} ${unitLabel}</span>
          ${!lastResult ? `<button type="button" class="txt-btn" data-action="new-seed">${ja ? '別の問題' : 'new'}</button>` : ''}
        </div>

        <div class="inline-alert hidden" data-role="live-validation" role="status" aria-live="polite"></div>
      </div>

      ${lastResult ? renderResult(puzzle, lastResult) : ''}
    </div>
  `;

  const input = container.querySelector<HTMLInputElement>('[data-role="centroid-input"]');
  const submitBtn = container.querySelector<HTMLButtonElement>('[data-action="submit-centroid"]');
  const budgetText = container.querySelector<HTMLElement>('[data-role="budget-text"]');
  const liveValidation = container.querySelector<HTMLElement>('[data-role="live-validation"]');

  const syncLive = (rawText: string): boolean => {
    const check = validateCentroidPhrase(puzzle, rawText);
    const hasText = rawText.trim().length > 0;

    if (budgetText) {
      budgetText.textContent = `${check.lengthUsed} / ${puzzle.budget} ${unitLabel}`;
      budgetText.classList.toggle('is-over', check.lengthUsed > puzzle.budget);
    }

    const hardViolations = check.violations.filter((v) => v.code !== 'keyword_salad');
    const visible = hasText ? check.violations : [];

    if (input) {
      input.classList.toggle('is-invalid', hasText && hardViolations.length > 0);
    }

    if (liveValidation) {
      if (visible.length === 0) {
        liveValidation.className = 'inline-alert hidden';
        liveValidation.textContent = '';
      } else {
        liveValidation.className =
          hardViolations.length > 0 ? 'inline-alert' : 'inline-alert inline-alert--warn';
        liveValidation.textContent = visible.map((v) => v.message).join(' ');
      }
    }

    const canSubmit = !isScoring && check.hardValid;
    if (submitBtn) submitBtn.disabled = !canSubmit;
    return canSubmit;
  };

  syncLive(draftText);

  input?.addEventListener('input', () => {
    opts.onDraftChange(input.value);
    syncLive(input.value);
  });

  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      if (syncLive(input.value)) opts.onSubmit(input.value);
    }
  });

  submitBtn?.addEventListener('click', () => {
    if (input && syncLive(input.value)) opts.onSubmit(input.value);
  });

  container.querySelectorAll<HTMLButtonElement>('[data-action="new-seed"]').forEach((btn) => {
    btn.addEventListener('click', () => opts.onNewSeed());
  });
}
