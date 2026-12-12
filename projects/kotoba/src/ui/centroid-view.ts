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

function getScoreToneClass(score: number): string {
  if (score >= 70) return 'score-big--ok';
  if (score >= 45) return 'score-big--warn';
  return 'score-big--led';
}

function renderMeterRows(
  details: readonly ConceptScoreDetail[],
  kind: 'target' | 'trap',
  highlightIdx: number,
  ja: boolean,
): string {
  return details
    .map((item, idx) => {
      const pct = Math.max(0, Math.min(100, item.calibrated));
      const isHighlighted = idx === highlightIdx;

      let rowMod = '';
      let fillMod = 'meter-fill--ok';
      let tagHtml = '';

      if (kind === 'target') {
        if (isHighlighted) {
          rowMod = ' meter-row--weakest';
          tagHtml = `<span class="meter-tag meter-tag--warn">${ja ? '最弱' : 'WEAKEST'}</span>`;
        }
        fillMod = pct >= 70 ? 'meter-fill--ok' : pct >= 48 ? 'meter-fill--warn' : 'meter-fill--led';
      } else {
        if (isHighlighted && pct > 25) {
          rowMod = ' meter-row--closest-trap';
          tagHtml = `<span class="meter-tag meter-tag--led">${ja ? '最接近' : 'CLOSEST TRAP'}</span>`;
        } else if (isHighlighted) {
          tagHtml = `<span class="meter-tag meter-tag--warn">${ja ? '最大罠' : 'HIGHEST TRAP'}</span>`;
        }
        fillMod = pct <= 25 ? 'meter-fill--ok' : pct <= 55 ? 'meter-fill--warn' : 'meter-fill--led';
      }

      const thresholdHtml =
        kind === 'trap' ? `<span class="meter-threshold" style="left: 25%;" title="25"></span>` : '';

      return `
        <div class="meter-row${rowMod}">
          <div class="meter-row-head">
            <span class="meter-name">
              <span class="led ${kind === 'target' ? 'led--ok' : 'led--led'}"></span>
              ${escapeHtml(item.label)}
              ${tagHtml}
            </span>
            <span class="meter-nums">
              <span>${item.calibrated.toFixed(1)}</span>
              <span class="meter-raw">cos ${item.rawSimilarity.toFixed(2)}</span>
            </span>
          </div>
          <div class="meter-track">
            <div class="meter-fill ${fillMod}" style="width: ${pct}%;"></div>
            ${thresholdHtml}
          </div>
        </div>
      `;
    })
    .join('');
}

function renderResultPanel(puzzle: CentroidPuzzle, result: CentroidScoreResult): string {
  const ja = puzzle.lang === 'ja';

  const weakestIdx = result.targetDetails.reduce(
    (minIdx, cur, idx, arr) => (cur.calibrated < arr[minIdx].calibrated ? idx : minIdx),
    0,
  );
  const closestTrapIdx = result.trapDetails.reduce(
    (maxIdx, cur, idx, arr) => (cur.calibrated > arr[maxIdx].calibrated ? idx : maxIdx),
    0,
  );

  const hardRejected = !result.valid && result.score === 0 && result.violations.length > 0;
  const violationBannerHtml =
    result.violations.length > 0
      ? `
        <div class="validation-banner ${hardRejected ? 'validation-banner--error' : 'validation-banner--warn'}" role="alert">
          <span class="led ${hardRejected ? 'led--led' : 'led--warn'} banner-dot"></span>
          <ul class="banner-list">
            ${result.violations.map((v) => `<li>${escapeHtml(v.message)}</li>`).join('')}
          </ul>
        </div>
      `
      : '';

  const hintsHtml =
    puzzle.verifiedSolutions && puzzle.verifiedSolutions.length > 0
      ? `
        <details class="hints-drawer">
          <summary class="hints-summary">
            <span>${ja ? 'オフライン検証済みサンプル解答を表示' : 'REVEAL VERIFIED EXAMPLE PHRASES'} (${puzzle.verifiedSolutions.length})</span>
            <span class="hints-chevron">▸</span>
          </summary>
          <ul class="hints-list">
            ${puzzle.verifiedSolutions
              .map(
                (sol) => `
                  <li class="hint-item">
                    <span class="hint-phrase">${escapeHtml(sol.phrase)}</span>
                    <span class="hint-score">${sol.score} / 100</span>
                  </li>
                `,
              )
              .join('')}
          </ul>
        </details>
      `
      : '';

  const saladClass = result.saladPenalty < 1 ? 'stat-value--warn' : 'stat-value--ok';
  const trapClass =
    result.closestTrap <= 25
      ? 'stat-value--ok'
      : result.closestTrap <= 55
        ? 'stat-value--warn'
        : 'stat-value--led';
  const weakClass =
    result.weakestTarget >= 70
      ? 'stat-value--ok'
      : result.weakestTarget >= 48
        ? 'stat-value--warn'
        : 'stat-value--led';
  const minimaxClass =
    result.rawMinimax >= 65
      ? 'stat-value--ok'
      : result.rawMinimax >= 42
        ? 'stat-value--warn'
        : 'stat-value--led';

  return `
    <section class="panel">
      <div class="section-head">
        <span class="eyebrow">
          <span class="led ${hardRejected ? 'led--led' : result.score >= 70 ? 'led--ok' : 'led--warn'}"></span>
          ${ja ? 'OLED 類似度テレメトリ' : 'OLED CALIBRATED TELEMETRY'}
        </span>
        <span class="mono muted" style="font-size: 11px;">
          ${ja ? `トラップ重み ×${puzzle.trapWeight.toFixed(2)}` : `TRAP WEIGHT ×${puzzle.trapWeight.toFixed(2)}`}
        </span>
      </div>

      ${violationBannerHtml}

      <div class="oled-panel">
        <div class="score-hero">
          <div class="score-readout">
            <span class="score-big ${getScoreToneClass(result.score)}">${result.score}</span>
            <span class="score-unit">/ 100</span>
          </div>

          <div class="breakdown-grid">
            <div class="stat-cell">
              <span class="stat-label">${ja ? 'ミニマックス' : 'Minimax'}</span>
              <span class="stat-value ${minimaxClass}">${result.rawMinimax.toFixed(1)}</span>
            </div>
            <div class="stat-cell">
              <span class="stat-label">${ja ? '最弱ターゲット' : 'Weakest Target'}</span>
              <span class="stat-value ${weakClass}">${result.weakestTarget.toFixed(1)}</span>
            </div>
            <div class="stat-cell">
              <span class="stat-label">${ja ? '最近接トラップ' : 'Closest Trap'}</span>
              <span class="stat-value ${trapClass}">${result.closestTrap.toFixed(1)}</span>
            </div>
            <div class="stat-cell">
              <span class="stat-label">${ja ? '簡潔ボーナス' : 'Brevity'}</span>
              <span class="stat-value">×${result.brevityMultiplier.toFixed(2)}</span>
            </div>
            <div class="stat-cell">
              <span class="stat-label">${ja ? '羅列ペナルティ' : 'Salad Penalty'}</span>
              <span class="stat-value ${saladClass}">×${result.saladPenalty.toFixed(2)}</span>
            </div>
          </div>
        </div>

        <div class="meters-columns">
          <div class="meter-group">
            <span class="eyebrow">
              <span class="led led--ok"></span>
              ${ja ? 'ターゲット類似度 (0–100)' : 'TARGET SIMILARITY (0–100)'}
            </span>
            <div class="meter-list">
              ${renderMeterRows(result.targetDetails, 'target', weakestIdx, ja)}
            </div>
          </div>

          <div class="meter-group">
            <span class="eyebrow">
              <span class="led led--led"></span>
              ${ja ? 'トラップ近接度 (25超で減点)' : 'TRAP PROXIMITY (>25 PENALIZED)'}
            </span>
            <div class="meter-list">
              ${renderMeterRows(result.trapDetails, 'trap', closestTrapIdx, ja)}
            </div>
          </div>
        </div>

        ${hintsHtml}
      </div>
    </section>
  `;
}

export function renderCentroidView(container: HTMLElement, opts: CentroidViewOptions): void {
  const { puzzle, lastResult, draftText, isScoring, modelReady } = opts;
  const ja = puzzle.lang === 'ja';
  const unitLabel = puzzle.budgetUnit === 'words' ? (ja ? '語' : 'words') : (ja ? '文字' : 'chars');

  const targetsHtml = puzzle.targets
    .map(
      (t) => `
        <article class="concept-card concept-card--target">
          <div class="concept-card-head">
            <h3 class="concept-label">
              <span class="led led--ok"></span>
              ${escapeHtml(t.label)}
            </h3>
            <span class="concept-cat">${escapeHtml(t.category)}</span>
          </div>
          <p class="concept-desc">${escapeHtml(t.description)}</p>
        </article>
      `,
    )
    .join('');

  const trapsHtml = puzzle.traps
    .map(
      (t) => `
        <article class="concept-card concept-card--trap">
          <div class="concept-card-head">
            <h3 class="concept-label">
              <span class="led led--led"></span>
              ${escapeHtml(t.label)}
            </h3>
            <span class="concept-cat">${escapeHtml(t.category)}</span>
          </div>
          <p class="concept-desc">${escapeHtml(t.description)}</p>
        </article>
      `,
    )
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
      ? 'フレーズを判定'
      : 'SCORE PHRASE';

  container.innerHTML = `
    <div class="view-root" data-view="centroid">
      <section class="panel">
        <div class="section-head">
          <div>
            <div class="eyebrow">
              <span class="led led--ok"></span>
              ${ja ? 'MODE 01 · 重心＋罠 (CENTROID + TRAPS)' : 'MODE 01 · CENTROID + TRAPS'}
            </div>
            <h2 class="view-title">
              ${ja ? 'すべてのターゲットの重心に立ち、罠を避けるひと言' : 'Bridge every target concept while steering clear of traps'}
            </h2>
          </div>
          <button type="button" class="btn btn--ghost btn--sm" data-action="new-seed">
            ${ja ? '↻ 別の問題' : '↻ NEW SEED'}
          </button>
        </div>

        <p class="view-subtitle">
          ${
            ja
              ? `各ターゲットとトラップのルート語を直接使わず、${puzzle.budget}文字以内の自然なフレーズで表現してください。スコアは「最弱ターゲット − トラップ減点」のミニマックス方式です。`
              : `Write a natural phrase within ${puzzle.budget} ${unitLabel} without using any literal target or trap root words. Scored minimax: weakest target minus closest trap penalty.`
          }
        </p>

        <div class="centroid-concepts">
          <div class="concept-column">
            <div class="eyebrow">
              <span class="led led--ok"></span>
              ${ja ? `ターゲット概念 (${puzzle.targets.length})` : `TARGET CONCEPTS (${puzzle.targets.length})`}
            </div>
            <div class="concept-grid">${targetsHtml}</div>
          </div>

          <div class="concept-column">
            <div class="eyebrow">
              <span class="led led--led"></span>
              ${ja ? `トラップ・回避 (${puzzle.traps.length})` : `TRAP CONCEPTS · AVOID (${puzzle.traps.length})`}
            </div>
            <div class="concept-grid">${trapsHtml}</div>
          </div>
        </div>

        <div class="composer-box">
          <div class="composer-input-row">
            <input
              type="text"
              class="phrase-input"
              data-role="centroid-input"
              value="${escapeHtml(draftText)}"
              placeholder="${escapeHtml(
                ja
                  ? `自然な日本語フレーズを入力（最大${puzzle.budget}文字・ルート語禁止）`
                  : `Type a concise natural phrase (max ${puzzle.budget} words, no root words)…`,
              )}"
              autocomplete="off"
              spellcheck="false"
              ${isScoring ? 'disabled' : ''}
            />
            <button
              type="button"
              class="btn btn--primary"
              data-action="submit-centroid"
              ${isScoring ? 'disabled' : ''}
            >
              ${escapeHtml(submitLabel)}
            </button>
          </div>

          <div class="composer-meta">
            <div class="budget-meter" data-role="budget-meter">
              <span data-role="budget-text">0 / ${puzzle.budget} ${unitLabel}</span>
              <span class="budget-meter-bar">
                <span class="budget-meter-fill" data-role="budget-fill"></span>
              </span>
            </div>
            <span class="mono dim" style="font-size: 10.5px;">
              ${ja ? 'Enter で送信 · 助詞のある自然な文が有利' : 'Press Enter to score · concise natural phrases earn brevity bonus'}
            </span>
          </div>

          <div class="validation-banner hidden" data-role="live-validation" role="status" aria-live="polite"></div>
        </div>
      </section>

      ${lastResult ? renderResultPanel(puzzle, lastResult) : ''}
    </div>
  `;

  const input = container.querySelector<HTMLInputElement>('[data-role="centroid-input"]');
  const submitBtn = container.querySelector<HTMLButtonElement>('[data-action="submit-centroid"]');
  const newSeedBtn = container.querySelector<HTMLButtonElement>('[data-action="new-seed"]');
  const budgetMeter = container.querySelector<HTMLElement>('[data-role="budget-meter"]');
  const budgetText = container.querySelector<HTMLElement>('[data-role="budget-text"]');
  const budgetFill = container.querySelector<HTMLElement>('[data-role="budget-fill"]');
  const liveValidation = container.querySelector<HTMLElement>('[data-role="live-validation"]');

  const syncLiveValidation = (rawText: string): boolean => {
    const check = validateCentroidPhrase(puzzle, rawText);
    const hasText = rawText.trim().length > 0;
    const ratio = Math.min(100, (check.lengthUsed / Math.max(1, puzzle.budget)) * 100);

    if (budgetText) {
      budgetText.textContent = `${check.lengthUsed} / ${puzzle.budget} ${unitLabel}`;
    }
    if (budgetFill) {
      budgetFill.style.width = `${ratio}%`;
    }
    if (budgetMeter) {
      budgetMeter.classList.toggle('budget-meter--over', check.lengthUsed > puzzle.budget);
      budgetMeter.classList.toggle(
        'budget-meter--warn',
        check.lengthUsed <= puzzle.budget && ratio >= 85,
      );
    }

    const hardViolations = check.violations.filter((v) => v.code !== 'keyword_salad');
    const visibleViolations = hasText ? check.violations : [];

    if (input) {
      input.classList.toggle('is-invalid', hasText && hardViolations.length > 0);
    }

    if (liveValidation) {
      if (visibleViolations.length === 0) {
        liveValidation.className = 'validation-banner hidden';
        liveValidation.innerHTML = '';
      } else {
        const isHard = hardViolations.length > 0;
        liveValidation.className = `validation-banner ${
          isHard ? 'validation-banner--error' : 'validation-banner--warn'
        }`;
        liveValidation.innerHTML = `
          <span class="led ${isHard ? 'led--led' : 'led--warn'} banner-dot"></span>
          <ul class="banner-list">
            ${visibleViolations.map((v) => `<li>${escapeHtml(v.message)}</li>`).join('')}
          </ul>
        `;
      }
    }

    const canSubmit = !isScoring && check.hardValid;
    if (submitBtn) {
      submitBtn.disabled = !canSubmit;
    }
    return canSubmit;
  };

  syncLiveValidation(draftText);

  input?.addEventListener('input', () => {
    const value = input.value;
    opts.onDraftChange(value);
    syncLiveValidation(value);
  });

  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      if (syncLiveValidation(input.value)) {
        opts.onSubmit(input.value);
      }
    }
  });

  submitBtn?.addEventListener('click', () => {
    if (!input) return;
    if (syncLiveValidation(input.value)) {
      opts.onSubmit(input.value);
    }
  });

  newSeedBtn?.addEventListener('click', () => {
    opts.onNewSeed();
  });
}
