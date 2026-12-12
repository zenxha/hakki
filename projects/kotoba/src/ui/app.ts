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
  let embedderProgress: EmbedderProgress = { status: 'idle', progress: 0 };
  let modelReady = false;
  let isScoring = false;
  let runEpoch = 0;

  let centroidPuzzle: CentroidPuzzle = generateCentroidPuzzle(
    params.lang,
    params.difficulty,
    params.seed,
    CALIBRATION,
  );
  let centroidDraft = '';
  let centroidResult: CentroidScoreResult | null = null;

  let dialsPuzzle: DialsPuzzle = generateDialsPuzzle(
    params.lang,
    params.difficulty,
    params.seed,
  );
  let dialsDraft = '';
  let dialsDrafts: DialsDraftResult[] = [];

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

  let sharePayload: ShareCardPayload | null = null;
  let activeViewCleanup: (() => void) | null = null;
  let toastTimer: number | null = null;

  // Stable shell matching projects/ear: quiet topbar, open stage, whisper-quiet footbar
  root.innerHTML = `
    <div class="shell">
      <header class="topbar" data-role="topbar"></header>
      <main class="stage">
        <div data-role="stage"></div>
        <div class="share-strip hidden" data-role="share-slot" aria-live="polite"></div>
      </main>
      <footer class="footbar" data-role="footbar"></footer>
      <div class="toast hidden" data-role="toast" role="status" aria-live="polite"></div>
    </div>
  `;

  const topbarEl = root.querySelector<HTMLElement>('[data-role="topbar"]')!;
  const stageEl = root.querySelector<HTMLElement>('[data-role="stage"]')!;
  const shareSlotEl = root.querySelector<HTMLElement>('[data-role="share-slot"]')!;
  const footbarEl = root.querySelector<HTMLElement>('[data-role="footbar"]')!;
  const toastEl = root.querySelector<HTMLElement>('[data-role="toast"]')!;

  const showToast = (message: string) => {
    toastEl.textContent = message;
    toastEl.classList.remove('hidden');
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.classList.add('hidden');
      toastTimer = null;
    }, 2000);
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
    const slot = footbarEl.querySelector<HTMLElement>('[data-role="model-foot"]');
    if (!slot) return;
    const ja = params.lang === 'ja';
    if (embedderProgress.status === 'ready') {
      slot.innerHTML = `<span class="dim">${ja ? 'e5 準備完了' : 'e5 ready'}</span>`;
    } else if (embedderProgress.status === 'error') {
      slot.innerHTML = `
        <span class="tone-led">${ja ? 'モデル読込失敗' : 'model error'}</span>
        <button type="button" class="txt-btn txt-btn-bright" data-action="retry-model">${ja ? '再試行' : 'retry'}</button>
      `;
      slot.querySelector('[data-action="retry-model"]')?.addEventListener('click', startWarmup);
    } else {
      const pct = Math.round(embedderProgress.progress);
      slot.innerHTML = `
        <span class="led led--warn led--blink"></span>
        <span>${ja ? `読込中 ${pct}%` : `loading ${pct}%`}</span>
      `;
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
      // Surfaced via model-foot status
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
      <pre class="share-pre">${escapeHtml(cardText)}</pre>
      <div class="share-actions">
        <button type="button" class="txt-btn txt-btn-accent" data-action="copy-card">
          ${ja ? 'シェアをコピー' : 'share'}
        </button>
        <button type="button" class="txt-btn" data-action="copy-link">
          ${ja ? 'リンク' : 'copy link'}
        </button>
      </div>
    `;

    shareSlotEl.querySelector('[data-action="copy-card"]')?.addEventListener('click', async () => {
      const ok = await copyTextToClipboard(cardText);
      showToast(ok ? (ja ? 'コピーしました' : 'copied') : ja ? 'コピー失敗' : 'copy failed');
    });

    shareSlotEl.querySelector('[data-action="copy-link"]')?.addEventListener('click', async () => {
      const ok = await copyTextToClipboard(shareUrl);
      showToast(ok ? (ja ? 'リンクをコピーしました' : 'link copied') : ja ? 'コピー失敗' : 'copy failed');
    });
  };

  const renderTopbar = () => {
    const ja = params.lang === 'ja';
    const modes: Array<{ id: GameMode; en: string; ja: string }> = [
      { id: 'centroid', en: 'centroid', ja: '重心' },
      { id: 'dials', en: 'dials', ja: '語調' },
      { id: 'quickdraw', en: 'quick-draw', ja: '瞬発' },
    ];

    topbarEl.innerHTML = `
      <div class="brand">
        <a href="../" class="brand-home">HAKKI</a>
        <span class="slash">/</span>
        <span class="brand-sub">kotoba</span>
      </div>

      <nav class="nav-bar" aria-label="${ja ? 'モードと設定' : 'Modes and language'}">
        <div class="inline-group" role="tablist">
          ${modes
            .map(
              (m) => `
                <button
                  type="button"
                  role="tab"
                  class="txt-btn${params.mode === m.id ? ' active' : ''}"
                  aria-selected="${params.mode === m.id ? 'true' : 'false'}"
                  data-mode="${m.id}"
                >${escapeHtml(ja ? m.ja : m.en)}</button>
              `,
            )
            .join('')}
        </div>

        <div class="inline-group" role="group" aria-label="Language">
          <button type="button" class="txt-btn${params.lang === 'en' ? ' active' : ''}" aria-pressed="${params.lang === 'en'}" data-lang="en">en</button>
          <button type="button" class="txt-btn${params.lang === 'ja' ? ' active' : ''}" aria-pressed="${params.lang === 'ja'}" data-lang="ja">ja</button>
        </div>
      </nav>
    `;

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
  };

  const renderFootbar = () => {
    const ja = params.lang === 'ja';
    const todaySeed = getDailySeed();
    const isToday = params.seed === todaySeed;

    const diffs: Array<{ id: Difficulty; en: string; ja: string }> = [
      { id: 'easy', en: 'easy', ja: '初級' },
      { id: 'medium', en: 'medium', ja: '中級' },
      { id: 'hard', en: 'hard', ja: '上級' },
    ];

    footbarEl.innerHTML = `
      <div class="foot-left">
        <div class="inline-group" role="group" aria-label="${ja ? '難易度' : 'Difficulty'}">
          ${diffs
            .map(
              (d) => `
                <button
                  type="button"
                  class="txt-btn${params.difficulty === d.id ? ' active' : ''}"
                  aria-pressed="${params.difficulty === d.id}"
                  data-difficulty="${d.id}"
                >${escapeHtml(ja ? d.ja : d.en)}</button>
              `,
            )
            .join('')}
        </div>

        <button
          type="button"
          class="txt-btn${isToday ? ' active' : ''}"
          data-action="daily-seed"
          title="${escapeHtml(todaySeed)}"
        >${ja ? '今日' : 'daily'}</button>

        <button type="button" class="txt-btn" data-action="random-seed">
          ${ja ? 'ランダム' : 'random'}
        </button>

        <form class="seed-form" data-role="seed-form">
          <input
            type="text"
            class="seed-input"
            data-role="seed-input"
            value="${escapeHtml(params.seed)}"
            maxlength="40"
            aria-label="${ja ? 'シード' : 'Seed'}"
            autocomplete="off"
            spellcheck="false"
          />
        </form>
      </div>

      <div class="foot-right">
        <span class="model-foot" data-role="model-foot"></span>
      </div>
    `;

    updateModelStatusDom();

    footbarEl.querySelectorAll<HTMLButtonElement>('[data-difficulty]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextDiff = btn.dataset.difficulty as Difficulty;
        if (nextDiff && nextDiff !== params.difficulty) {
          applyParams({ ...params, difficulty: nextDiff });
        }
      });
    });

    footbarEl.querySelector('[data-action="daily-seed"]')?.addEventListener('click', () => {
      applyParams({ ...params, seed: getDailySeed() });
    });

    footbarEl.querySelector('[data-action="random-seed"]')?.addEventListener('click', () => {
      applyParams({ ...params, seed: makeRandomSeed() });
    });

    footbarEl.querySelector<HTMLFormElement>('[data-role="seed-form"]')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = footbarEl.querySelector<HTMLInputElement>('[data-role="seed-input"]');
      const raw = input?.value.trim().slice(0, 40);
      if (raw && raw !== params.seed) {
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
                ? `エラー: ${err instanceof Error ? err.message : String(err)}`
                : `error: ${err instanceof Error ? err.message : String(err)}`,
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
              dialsDrafts,
              dialsPuzzle.toleranceRadius,
            );
          } catch (err) {
            if (epoch !== runEpoch) return;
            showToast(
              params.lang === 'ja'
                ? `エラー: ${err instanceof Error ? err.message : String(err)}`
                : `error: ${err instanceof Error ? err.message : String(err)}`,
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
              ? `エラー: ${err instanceof Error ? err.message : String(err)}`
              : `error: ${err instanceof Error ? err.message : String(err)}`,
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
            showToast(params.lang === 'ja' ? '復習おわり' : 'review done');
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
            showToast(params.lang === 'ja' ? '復習なし' : 'nothing due');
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
          ? buildDialsShareCard(
              params,
              best,
              dialsDrafts.length,
              dialsPuzzle.maxDrafts,
              getBaseUrl(),
              dialsDrafts,
              dialsPuzzle.toleranceRadius,
            )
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
    renderFootbar();
    renderActiveView();
    renderSharePanel();
  };

  syncUrl();
  renderTopbar();
  renderFootbar();
  renderActiveView();
  renderSharePanel();
  startWarmup();
}
