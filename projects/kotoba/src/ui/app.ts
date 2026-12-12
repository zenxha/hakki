import type {
  CalibrationAsset,
  CentroidPuzzle,
  CentroidScoreResult,
  ChallengeParams,
  DialsDraftResult,
  DialsPuzzle,
  Difficulty,
  EmbedderProgress,
  EmbeddingVector,
  GameMode,
  Lang,
  ProbeWeightsAsset,
  QuickDrawCard,
  QuickDrawEmbeddingsAsset,
  QuickDrawSubmissionResult,
  ShareCardPayload,
  SrsCardState,
} from '../types.ts';
import calibrationData from '../data/generated/calibration.json';
import probesData from '../data/generated/probes.json';
import quickdrawEmbData from '../data/generated/quickdraw-emb.json';
import { dequantizeInt8, TransformersE5Embedder } from '../core/embedder.ts';
import {
  formatChallengeSearch,
  getDailySeed,
  isDailySeed,
  makeRandomSeed,
  parseChallengeParams,
} from '../core/prng.ts';
import {
  buildCentroidShareCard,
  buildDialsShareCard,
  buildQuickDrawShareCard,
  formatShareCardText,
} from '../core/share.ts';
import { SrsQueueStore } from '../core/srs.ts';
import { generateCentroidPuzzle, scoreCentroidPhrase } from '../modes/centroid.ts';
import { generateDialsPuzzle, scoreDialsDraft } from '../modes/dials.ts';
import {
  QUICKDRAW_CONFIGS,
  scoreQuickDrawAnswer,
  selectNextDueSrsCard,
  selectQuickDrawCard,
} from '../modes/quickdraw.ts';
import { renderCentroidView } from './centroid-view.ts';
import { renderDialsView } from './dials-view.ts';
import { renderQuickDrawView } from './quickdraw-view.ts';

const CALIBRATION = calibrationData as unknown as CalibrationAsset;
const PROBES = probesData as unknown as ProbeWeightsAsset;
const QUICKDRAW_EMB = quickdrawEmbData as unknown as QuickDrawEmbeddingsAsset;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function mountKotobaApp(root: HTMLElement): void {
  const srsStore = new SrsQueueStore();
  const conceptVectorCache = new Map<Lang, Map<string, EmbeddingVector>>();

  const getConceptVectors = (lang: Lang): Map<string, EmbeddingVector> => {
    const hit = conceptVectorCache.get(lang);
    if (hit) return hit;
    const map = new Map<string, EmbeddingVector>();
    for (const [id, q] of Object.entries(CALIBRATION[lang].conceptVectors)) {
      map.set(id, dequantizeInt8(q));
    }
    conceptVectorCache.set(lang, map);
    return map;
  };

  let params: ChallengeParams = parseChallengeParams(window.location.search);
  let embedderProgress: EmbedderProgress = {
    status: 'idle',
    progress: 0,
    message: 'Initializing model...',
  };
  let modelReady = false;
  let isScoring = false;
  let runEpoch = 0;

  // Mode 1: Centroid + Traps state
  let centroidPuzzle: CentroidPuzzle = generateCentroidPuzzle(
    params.lang,
    params.difficulty,
    params.seed,
    CALIBRATION,
  );
  let centroidDraft = '';
  let centroidResult: CentroidScoreResult | null = null;

  // Mode 2: Pragmatic Dials state
  let dialsPuzzle: DialsPuzzle = generateDialsPuzzle(
    params.lang,
    params.difficulty,
    params.seed,
  );
  let dialsDraft = '';
  let dialsDrafts: DialsDraftResult[] = [];

  // Mode 3: Quick-Draw Nuance state
  let qdRoundIndex = 0;
  let qdSrsMode = false;
  let qdCard: QuickDrawCard = selectQuickDrawCard(
    params.lang,
    params.difficulty,
    params.seed,
    qdRoundIndex,
  );
  let qdResult: QuickDrawSubmissionResult | null = null;
  let qdLastSrs: SrsCardState | null = null;
  let qdFrozenElapsedMs: number | null = null;

  // Share Card state
  let sharePayload: ShareCardPayload | null = null;

  // Active cleanup for Quick-Draw timer
  let activeViewCleanup: (() => void) | null = null;
  let toastTimer: number | null = null;

  // Build stable shell once so model progress updates never clobber focused inputs or timers
  root.innerHTML = `
    <div class="kotoba-shell">
      <header class="topbar" data-role="topbar"></header>
      <main data-role="stage"></main>
      <section class="share-card hidden" data-role="share-slot" aria-live="polite"></section>
      <div class="toast hidden" data-role="toast" role="status" aria-live="polite"></div>
    </div>
  `;

  const topbarEl = root.querySelector<HTMLElement>('[data-role="topbar"]')!;
  const stageEl = root.querySelector<HTMLElement>('[data-role="stage"]')!;
  const shareSlotEl = root.querySelector<HTMLElement>('[data-role="share-slot"]')!;
  const toastEl = root.querySelector<HTMLElement>('[data-role="toast"]')!;

  const showToast = (message: string) => {
    toastEl.textContent = message;
    toastEl.classList.remove('hidden');
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.classList.add('hidden');
      toastTimer = null;
    }, 2200);
  };

  const syncUrl = () => {
    const nextSearch = formatChallengeSearch(params);
    if (window.location.search !== nextSearch) {
      window.history.replaceState(null, '', `${window.location.pathname}${nextSearch}${window.location.hash}`);
    }
    document.documentElement.lang = params.lang;
  };

  const getBaseUrl = (): string => `${window.location.origin}${window.location.pathname}`;

  const updateModelStatusDom = () => {
    const led = topbarEl.querySelector<HTMLElement>('[data-role="model-led"]');
    const text = topbarEl.querySelector<HTMLElement>('[data-role="model-text"]');
    const fill = topbarEl.querySelector<HTMLElement>('[data-role="model-fill"]');
    const pct = topbarEl.querySelector<HTMLElement>('[data-role="model-pct"]');
    const retryBtn = topbarEl.querySelector<HTMLButtonElement>('[data-action="retry-model"]');
    const ja = params.lang === 'ja';

    if (led) {
      led.className = 'led';
      if (embedderProgress.status === 'ready') {
        led.classList.add('led--ready');
      } else if (embedderProgress.status === 'error') {
        led.classList.add('led--error');
      } else {
        led.classList.add('led--loading', 'led--pulse');
      }
    }

    if (text) {
      if (embedderProgress.status === 'ready') {
        text.textContent = ja ? 'E5 ローカル準備完了' : 'E5 LOCAL READY';
      } else if (embedderProgress.status === 'error') {
        text.textContent = ja ? 'モデル読込エラー' : 'MODEL ERROR';
      } else if (embedderProgress.status === 'loading') {
        text.textContent = ja ? 'E5 モデル読込中' : 'LOADING E5-SMALL';
      } else {
        text.textContent = ja ? 'E5 待機中' : 'E5 STANDBY';
      }
      text.title = embedderProgress.message ?? '';
    }

    if (fill) {
      const p = Math.max(0, Math.min(100, embedderProgress.progress));
      fill.style.width = `${p}%`;
      fill.classList.toggle('is-ready', embedderProgress.status === 'ready');
      fill.classList.toggle('is-error', embedderProgress.status === 'error');
    }

    if (pct) {
      pct.textContent = `${Math.round(embedderProgress.progress)}%`;
    }

    if (retryBtn) {
      retryBtn.classList.toggle('hidden', embedderProgress.status !== 'error');
    }
  };

  const embedder = new TransformersE5Embedder({
    dtype: 'q8',
    onProgress: (prog) => {
      embedderProgress = prog;
      modelReady = prog.status === 'ready';
      updateModelStatusDom();
    },
  });

  const startWarmup = () => {
    void embedder.warmUp().catch(() => {
      // Error surfaced cleanly via onProgress status LED & retry button
    });
  };

  const cleanupActiveView = () => {
    if (activeViewCleanup) {
      activeViewCleanup();
      activeViewCleanup = null;
    }
  };

  const rebuildPuzzlesForParams = () => {
    runEpoch += 1;
    isScoring = false;
    sharePayload = null;

    centroidPuzzle = generateCentroidPuzzle(
      params.lang,
      params.difficulty,
      params.seed,
      CALIBRATION,
    );
    centroidDraft = '';
    centroidResult = null;

    dialsPuzzle = generateDialsPuzzle(params.lang, params.difficulty, params.seed);
    dialsDraft = '';
    dialsDrafts = [];

    qdRoundIndex = 0;
    qdSrsMode = false;
    qdCard = selectQuickDrawCard(params.lang, params.difficulty, params.seed, qdRoundIndex);
    qdResult = null;
    qdLastSrs = null;
    qdFrozenElapsedMs = null;
  };

  const renderSharePanel = () => {
    if (!sharePayload) {
      shareSlotEl.classList.add('hidden');
      shareSlotEl.innerHTML = '';
      return;
    }

    const ja = params.lang === 'ja';
    const cardText = formatShareCardText(sharePayload);
    const shareUrl = sharePayload.url;

    shareSlotEl.classList.remove('hidden');
    shareSlotEl.innerHTML = `
      <div class="section-head">
        <span class="eyebrow">
          <span class="led led--ok"></span>
          ${ja ? 'シェアカード · チャレンジ共有' : 'SHARE CARD · DETERMINISTIC CHALLENGE'}
        </span>
        <span class="mono muted" style="font-size: 10.5px;">
          ${isDailySeed(sharePayload.seed) ? `DAILY ${escapeHtml(sharePayload.seed)}` : `SEED #${escapeHtml(sharePayload.seed)}`}
        </span>
      </div>
      <pre class="share-pre">${escapeHtml(cardText)}</pre>
      <div class="share-actions">
        <button type="button" class="btn btn--sm btn--primary" data-action="copy-card">
          ${ja ? 'スコアカードをコピー' : 'COPY CARD'}
        </button>
        <button type="button" class="btn btn--sm btn--ghost" data-action="copy-link">
          ${ja ? 'チャレンジURLをコピー' : 'COPY CHALLENGE LINK'}
        </button>
      </div>
    `;

    shareSlotEl.querySelector('[data-action="copy-card"]')?.addEventListener('click', async () => {
      const ok = await copyTextToClipboard(cardText);
      showToast(
        ok
          ? ja
            ? 'シェアカードをコピーしました'
            : 'SHARE CARD COPIED'
          : ja
            ? 'コピーに失敗しました'
            : 'CLIPBOARD COPY FAILED',
      );
    });

    shareSlotEl.querySelector('[data-action="copy-link"]')?.addEventListener('click', async () => {
      const ok = await copyTextToClipboard(shareUrl);
      showToast(
        ok
          ? ja
            ? 'チャレンジリンクをコピーしました'
            : 'CHALLENGE LINK COPIED'
          : ja
            ? 'コピーに失敗しました'
            : 'CLIPBOARD COPY FAILED',
      );
    });
  };

  const renderTopbar = () => {
    const ja = params.lang === 'ja';
    const todaySeed = getDailySeed();
    const isToday = params.seed === todaySeed;

    const modes: Array<{ id: GameMode; en: string; ja: string }> = [
      { id: 'centroid', en: 'Centroid + Traps', ja: '重心＋罠' },
      { id: 'dials', en: 'Pragmatic Dials', ja: '語調ダイヤル' },
      { id: 'quickdraw', en: 'Quick-Draw Nuance', ja: '瞬発ニュアンス' },
    ];

    const diffs: Array<{ id: Difficulty; en: string; ja: string }> = [
      { id: 'easy', en: 'Easy', ja: '初級' },
      { id: 'medium', en: 'Medium', ja: '中級' },
      { id: 'hard', en: 'Hard', ja: '上級' },
    ];

    topbarEl.innerHTML = `
      <div class="topbar-row">
        <div class="brand">
          <div class="brand-mark">
            <a href="../" class="brand-link">HAKKI</a>
            <span class="brand-slash">/</span>
            <span>KOTOBA</span>
          </div>
          <span class="brand-sub">
            ${ja ? 'ローカル意味空間パズル' : 'BILINGUAL SEMANTIC DECK'}
          </span>
        </div>

        <div class="model-status">
          <span class="led led--loading led--pulse" data-role="model-led"></span>
          <span class="model-status-text" data-role="model-text"></span>
          <span class="model-progress-track">
            <span class="model-progress-fill" data-role="model-fill"></span>
          </span>
          <span class="model-pct" data-role="model-pct">0%</span>
          <button type="button" class="btn btn--sm btn--led hidden" data-action="retry-model">
            ${ja ? '再試行' : 'RETRY'}
          </button>
        </div>
      </div>

      <div class="topbar-row">
        <nav class="mode-tabs" role="tablist" aria-label="${ja ? 'ゲームモード' : 'Game modes'}">
          ${modes
            .map(
              (m) => `
                <button
                  type="button"
                  role="tab"
                  class="mode-tab${params.mode === m.id ? ' active' : ''}"
                  aria-selected="${params.mode === m.id ? 'true' : 'false'}"
                  data-mode="${m.id}"
                >
                  <span class="led ${params.mode === m.id ? 'led--led' : ''}"></span>
                  ${escapeHtml(ja ? m.ja : m.en)}
                </button>
              `,
            )
            .join('')}
        </nav>

        <div class="control-group">
          <span class="control-label">${ja ? '言語' : 'LANG'}</span>
          <div class="seg-group" role="group" aria-label="Language">
            <button type="button" class="seg-btn${params.lang === 'en' ? ' active' : ''}" aria-pressed="${params.lang === 'en'}" data-lang="en">EN</button>
            <button type="button" class="seg-btn${params.lang === 'ja' ? ' active' : ''}" aria-pressed="${params.lang === 'ja'}" data-lang="ja">JA</button>
          </div>
        </div>
      </div>

      <div class="controls-bar">
        <div class="control-group">
          <span class="control-label">${ja ? '難易度' : 'DIFF'}</span>
          <div class="seg-group" role="group" aria-label="${ja ? '難易度' : 'Difficulty'}">
            ${diffs
              .map(
                (d) => `
                  <button
                    type="button"
                    class="seg-btn${params.difficulty === d.id ? ' active' : ''}"
                    aria-pressed="${params.difficulty === d.id}"
                    data-difficulty="${d.id}"
                  >${escapeHtml(ja ? d.ja : d.en)}</button>
                `,
              )
              .join('')}
          </div>
        </div>

        <div class="seed-controls">
          <span class="control-label">${ja ? 'シード' : 'SEED'}</span>
          <button
            type="button"
            class="btn btn--sm ${isToday ? 'btn--ok' : 'btn--ghost'}"
            data-action="daily-seed"
            title="${escapeHtml(todaySeed)}"
          >
            ${ja ? `デイリー ${todaySeed}` : `DAILY ${todaySeed}`}
          </button>
          <button type="button" class="btn btn--sm btn--ghost" data-action="random-seed">
            ${ja ? 'ランダム' : 'RANDOM'}
          </button>
          <form class="seed-form" data-role="seed-form">
            <input
              type="text"
              class="seed-input"
              data-role="seed-input"
              value="${escapeHtml(params.seed)}"
              maxlength="40"
              aria-label="${ja ? 'カスタムシード' : 'Custom seed'}"
              placeholder="seed…"
              autocomplete="off"
              spellcheck="false"
            />
            <button type="submit" class="btn btn--sm btn--ghost">${ja ? '適用' : 'GO'}</button>
          </form>
        </div>
      </div>
    `;

    updateModelStatusDom();

    topbarEl.querySelector('[data-action="retry-model"]')?.addEventListener('click', () => {
      startWarmup();
    });

    topbarEl.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.mode as GameMode;
        if (nextMode && nextMode !== params.mode) {
          applyParams({ ...params, mode: nextMode });
        }
      });
    });

    topbarEl.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextLang = btn.dataset.lang as Lang;
        if (nextLang && nextLang !== params.lang) {
          applyParams({ ...params, lang: nextLang });
        }
      });
    });

    topbarEl.querySelectorAll<HTMLButtonElement>('[data-difficulty]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextDiff = btn.dataset.difficulty as Difficulty;
        if (nextDiff && nextDiff !== params.difficulty) {
          applyParams({ ...params, difficulty: nextDiff });
        }
      });
    });

    topbarEl.querySelector('[data-action="daily-seed"]')?.addEventListener('click', () => {
      applyParams({ ...params, seed: getDailySeed() });
    });

    topbarEl.querySelector('[data-action="random-seed"]')?.addEventListener('click', () => {
      applyParams({ ...params, seed: makeRandomSeed() });
    });

    topbarEl.querySelector<HTMLFormElement>('[data-role="seed-form"]')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = topbarEl.querySelector<HTMLInputElement>('[data-role="seed-input"]');
      const raw = input?.value.trim().slice(0, 40);
      if (raw) {
        applyParams({ ...params, seed: raw });
      }
    });
  };

  const renderActiveView = () => {
    cleanupActiveView();

    if (params.mode === 'centroid') {
      renderCentroidView(stageEl, {
        puzzle: centroidPuzzle,
        lastResult: centroidResult,
        draftText: centroidDraft,
        isScoring,
        modelReady,
        onDraftChange: (text) => {
          centroidDraft = text;
        },
        onSubmit: async (text) => {
          const epoch = runEpoch;
          centroidDraft = text;
          isScoring = true;
          renderActiveView();

          try {
            const res = await scoreCentroidPhrase(
              centroidPuzzle,
              text,
              embedder,
              CALIBRATION[params.lang].percentiles,
              getConceptVectors(params.lang),
            );
            if (epoch !== runEpoch) return;
            centroidResult = res;
            sharePayload = buildCentroidShareCard(params, res, getBaseUrl());
          } catch (err) {
            if (epoch !== runEpoch) return;
            showToast(
              params.lang === 'ja'
                ? `判定エラー: ${err instanceof Error ? err.message : String(err)}`
                : `Scoring error: ${err instanceof Error ? err.message : String(err)}`,
            );
          } finally {
            if (epoch === runEpoch) {
              isScoring = false;
              renderActiveView();
              renderSharePanel();
            }
          }
        },
        onNewSeed: () => {
          applyParams({ ...params, seed: makeRandomSeed() });
        },
      });
      return;
    }

    if (params.mode === 'dials') {
      renderDialsView(stageEl, {
        puzzle: dialsPuzzle,
        drafts: dialsDrafts,
        draftText: dialsDraft,
        isScoring,
        modelReady,
        onDraftChange: (text) => {
          dialsDraft = text;
        },
        onSubmit: async (text) => {
          const epoch = runEpoch;
          dialsDraft = text;
          isScoring = true;
          renderActiveView();

          try {
            const draftIndex = dialsDrafts.length + 1;
            const res = await scoreDialsDraft(
              dialsPuzzle,
              text,
              draftIndex,
              embedder,
              PROBES,
            );
            if (epoch !== runEpoch) return;
            dialsDrafts = [...dialsDrafts, res];
            const best =
              dialsDrafts
                .filter((d) => d.valid)
                .reduce<DialsDraftResult | null>(
                  (acc, cur) => (!acc || cur.totalScore > acc.totalScore ? cur : acc),
                  null,
                ) ?? res;
            sharePayload = buildDialsShareCard(
              params,
              best,
              dialsDrafts.length,
              dialsPuzzle.maxDrafts,
              getBaseUrl(),
            );
          } catch (err) {
            if (epoch !== runEpoch) return;
            showToast(
              params.lang === 'ja'
                ? `計測エラー: ${err instanceof Error ? err.message : String(err)}`
                : `Scoring error: ${err instanceof Error ? err.message : String(err)}`,
            );
          } finally {
            if (epoch === runEpoch) {
              isScoring = false;
              renderActiveView();
              renderSharePanel();
            }
          }
        },
        onNewSeed: () => {
          applyParams({ ...params, seed: makeRandomSeed() });
        },
      });
      return;
    }

    // Mode 3: Quick-Draw Nuance
    const qdConfig = QUICKDRAW_CONFIGS[params.difficulty];
    const srsDueCount = srsStore.getDueCards(params.lang).length;

    activeViewCleanup = renderQuickDrawView(stageEl, {
      card: qdCard,
      config: qdConfig,
      roundIndex: qdRoundIndex,
      lastResult: qdResult,
      lastSrsState: qdLastSrs,
      srsDueCount,
      srsReviewMode: qdSrsMode,
      isScoring,
      modelReady,
      frozenElapsedMs: qdFrozenElapsedMs,
      onSubmit: async (answer, elapsedMs) => {
        const epoch = runEpoch;
        isScoring = true;
        qdFrozenElapsedMs = elapsedMs;
        renderActiveView();

        try {
          const res = await scoreQuickDrawAnswer(
            qdCard,
            answer,
            elapsedMs,
            qdConfig,
            embedder,
            QUICKDRAW_EMB,
          );
          if (epoch !== runEpoch) return;
          qdResult = res;
          qdLastSrs = srsStore.recordReview(qdCard.id, params.lang, res.srsQuality);
          sharePayload = buildQuickDrawShareCard(params, res, getBaseUrl());
        } catch (err) {
          if (epoch !== runEpoch) return;
          showToast(
            params.lang === 'ja'
              ? `判定エラー: ${err instanceof Error ? err.message : String(err)}`
              : `Scoring error: ${err instanceof Error ? err.message : String(err)}`,
          );
        } finally {
          if (epoch === runEpoch) {
            isScoring = false;
            qdFrozenElapsedMs = null;
            renderActiveView();
            renderSharePanel();
          }
        }
      },
      onResetTimer: () => {
        runEpoch += 1;
        isScoring = false;
        qdResult = null;
        qdLastSrs = null;
        qdFrozenElapsedMs = null;
        sharePayload = null;
        renderActiveView();
        renderSharePanel();
      },
      onNextCard: () => {
        runEpoch += 1;
        isScoring = false;
        qdResult = null;
        qdLastSrs = null;
        qdFrozenElapsedMs = null;
        sharePayload = null;

        if (qdSrsMode) {
          const nextDue = selectNextDueSrsCard(params.lang, srsStore);
          if (nextDue) {
            qdCard = nextDue;
          } else {
            qdSrsMode = false;
            qdCard = selectQuickDrawCard(
              params.lang,
              params.difficulty,
              params.seed,
              qdRoundIndex,
            );
            showToast(
              params.lang === 'ja'
                ? 'SRS 復習キューをすべて完了しました'
                : 'SRS REVIEW QUEUE CLEARED',
            );
          }
        } else {
          qdRoundIndex += 1;
          qdCard = selectQuickDrawCard(
            params.lang,
            params.difficulty,
            params.seed,
            qdRoundIndex,
          );
        }

        renderActiveView();
        renderSharePanel();
      },
      onToggleSrsReview: () => {
        runEpoch += 1;
        isScoring = false;
        qdResult = null;
        qdLastSrs = null;
        qdFrozenElapsedMs = null;
        sharePayload = null;

        if (qdSrsMode) {
          qdSrsMode = false;
          qdCard = selectQuickDrawCard(
            params.lang,
            params.difficulty,
            params.seed,
            qdRoundIndex,
          );
        } else {
          const dueCard = selectNextDueSrsCard(params.lang, srsStore);
          if (dueCard) {
            qdSrsMode = true;
            qdCard = dueCard;
          } else {
            showToast(
              params.lang === 'ja' ? '復習待ちのカードはありません' : 'NO SRS CARDS DUE',
            );
          }
        }

        renderActiveView();
        renderSharePanel();
      },
    });
  };

  const applyParams = (next: ChallengeParams) => {
    const modeChangedOnly =
      next.lang === params.lang &&
      next.difficulty === params.difficulty &&
      next.seed === params.seed &&
      next.mode !== params.mode;

    params = next;
    syncUrl();

    if (modeChangedOnly) {
      runEpoch += 1;
      isScoring = false;
      // Refresh share card for the selected mode if it already has a result
      if (params.mode === 'centroid') {
        sharePayload = centroidResult
          ? buildCentroidShareCard(params, centroidResult, getBaseUrl())
          : null;
      } else if (params.mode === 'dials') {
        const best =
          dialsDrafts
            .filter((d) => d.valid)
            .reduce<DialsDraftResult | null>(
              (acc, cur) => (!acc || cur.totalScore > acc.totalScore ? cur : acc),
              null,
            ) ?? (dialsDrafts.length > 0 ? dialsDrafts[dialsDrafts.length - 1] : null);
        sharePayload = best
          ? buildDialsShareCard(params, best, dialsDrafts.length, dialsPuzzle.maxDrafts, getBaseUrl())
          : null;
      } else {
        sharePayload = qdResult
          ? buildQuickDrawShareCard(params, qdResult, getBaseUrl())
          : null;
      }
    } else {
      rebuildPuzzlesForParams();
    }

    renderTopbar();
    renderActiveView();
    renderSharePanel();
  };

  // Initial sync & render
  syncUrl();
  renderTopbar();
  renderActiveView();
  renderSharePanel();

  // Warm up local multilingual-e5-small model lazily in background
  startWarmup();
}
