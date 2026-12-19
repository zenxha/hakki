/**
 * railsense — main application controller.
 */

import { loadDataset } from './data.js';
import {
  generateRound,
  getBoardingOptions,
  getStopsOnLine,
  gradeRoute,
  matchesStationQuery,
} from './quiz.js';
import { RailMap } from './map.js';

const SET_LENGTH = 5;
const STORAGE_KEY = 'railsense.prefs.v1';

const mapEl = document.getElementById('map');
const sheetEl = document.getElementById('sheet');
const progressEl = document.getElementById('progress');
const btnTheme = document.getElementById('toggle-theme');

function loadPrefs() {
  const systemDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true;
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return {
      theme: saved.theme === 'light' || saved.theme === 'dark' ? saved.theme : systemDark ? 'dark' : 'light',
    };
  } catch {
    return { theme: systemDark ? 'dark' : 'light' };
  }
}

function savePrefs(prefs) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota / private mode
  }
}

function esc(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

const state = {
  ds: null,
  map: null,
  prefs: loadPrefs(),
  roundIndex: 0,
  round: null,
  legs: [],
  selectedRailway: null,
  selectedFrom: null, // boarding station for selectedRailway (differs from currentStation() on a walk)
  filterQuery: '',
  result: null, // null | gradeRoute result | { skipped: true, optimalHops, optimalMinutes, optimalTransfers }
  error: '',
  history: [],
  seenPairs: new Set(),
  setComplete: false,
};

const SUN_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>`;
const MOON_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;

function applyTheme() {
  const isDark = state.prefs.theme === 'dark';
  document.documentElement.dataset.theme = state.prefs.theme;
  btnTheme.innerHTML = isDark ? SUN_ICON : MOON_ICON;
  btnTheme.title = isDark ? 'Switch to light theme' : 'Switch to dark theme';
  btnTheme.setAttribute('aria-label', btnTheme.title);
}

function currentStation() {
  if (state.legs.length > 0) return state.legs[state.legs.length - 1].to;
  return state.round ? state.round.origin : null;
}

function startNewSet() {
  state.roundIndex = 0;
  state.history = [];
  state.setComplete = false;
  nextRound();
}

function nextRound() {
  if (state.roundIndex >= SET_LENGTH) {
    state.setComplete = true;
    renderAll();
    return;
  }

  state.round = generateRound(state.ds, {
    area: 'central',
    excludePairs: state.seenPairs,
  });
  state.seenPairs.add(`${state.round.origin}->${state.round.dest}`);
  if (state.seenPairs.size > 80) state.seenPairs.clear();

  state.roundIndex += 1;
  state.legs = [];
  state.selectedRailway = null;
  state.selectedFrom = null;
  state.filterQuery = '';
  state.result = null;
  state.error = '';

  renderAll();
  state.map.fitStations([state.round.origin, state.round.dest]);
}

function selectRailway(railwayIdx, from = currentStation()) {
  state.selectedRailway = railwayIdx;
  state.selectedFrom = from;
  state.filterQuery = '';
  state.error = '';
  renderAll();
  const input = sheetEl.querySelector('.filter-input');
  if (input) input.focus();
}

function selectStop(stopIdx) {
  const cur = currentStation();
  if (cur === null || state.selectedRailway === null) return;
  const from = state.selectedFrom ?? cur;
  if (stopIdx === from) return;

  state.legs.push({
    railway: state.selectedRailway,
    from,
    to: stopIdx,
    walk: from !== cur,
  });
  state.selectedRailway = null;
  state.selectedFrom = null;
  state.filterQuery = '';
  state.error = '';
  renderAll();
}

function undoLastLeg() {
  if (state.selectedRailway !== null) {
    state.selectedRailway = null;
    state.selectedFrom = null;
    state.filterQuery = '';
  } else if (state.legs.length > 0) {
    state.legs.pop();
  }
  state.error = '';
  renderAll();
}

function submitRoute() {
  if (!state.round || state.result) return;
  const graded = gradeRoute(state.ds, {
    origin: state.round.origin,
    dest: state.round.dest,
    legs: state.legs,
  });
  if (!graded.valid) {
    state.error = graded.error || 'Invalid route.';
    renderSheet();
    return;
  }

  state.result = graded;
  state.error = '';
  state.history.push({
    origin: state.round.origin,
    dest: state.round.dest,
    deltaMin: graded.deltaMin,
    playerMinutes: graded.playerMinutes,
    optimalMinutes: graded.optimalMinutes,
    skipped: false,
  });
  renderAll();
  fitRevealedStations();
}

function revealAnswer() {
  if (!state.round || state.result) return;
  const opt = state.round.optimal;
  state.result = {
    skipped: true,
    optimalMinutes: opt.minutes,
    optimalTransfers: opt.transfers,
    optimalHops: opt.hops,
  };
  state.selectedRailway = null;
  state.selectedFrom = null;
  state.error = '';
  state.history.push({
    origin: state.round.origin,
    dest: state.round.dest,
    deltaMin: null,
    playerMinutes: null,
    optimalMinutes: opt.minutes,
    skipped: true,
  });
  renderAll();
  fitRevealedStations();
}

function fitRevealedStations() {
  const pts = [state.round.origin, state.round.dest];
  for (const leg of state.legs) pts.push(leg.from, leg.to);
  for (const hop of state.round.optimal.hops) pts.push(hop.from, hop.to);
  state.map.fitStations(pts);
}

function renderMap() {
  if (!state.map || !state.round) return;
  const revealed = state.result !== null;

  let selectableStops = null;
  if (!revealed && state.selectedRailway !== null) {
    selectableStops = getStopsOnLine(state.ds, state.selectedRailway, state.selectedFrom).map(
      (x) => x.station.i
    );
  }

  state.map.render({
    origin: state.round.origin,
    dest: state.round.dest,
    revealed,
    activeRailway: !revealed ? state.selectedRailway : null,
    boardingStation: !revealed ? state.selectedFrom : null,
    selectableStops,
    playerLegs: state.legs,
    optimalHops: revealed ? state.round.optimal.hops : [],
  });
}

function renderHopRow(hop, { canUndo = false } = {}) {
  const rail = state.ds.railways[hop.railway];
  const toSt = state.ds.stations[hop.to];
  const fromSt = state.ds.stations[hop.from];
  const note = hop.walk
    ? `<span class="hop-note">walk → ${esc(fromSt.ja)}</span>`
    : hop.seated
      ? `<span class="hop-note">through</span>`
      : '';
  return `
    <div class="leg-row">
      <span class="leg-bar" style="background:${esc(rail?.color || '#888')}"></span>
      <div class="leg-content">
        <span class="leg-line">${esc(rail?.ja || rail?.en || '')}${note}</span>
        <span class="leg-station">→ ${esc(toSt?.ja || '')}</span>
      </div>
      ${canUndo ? '<button type="button" class="leg-undo" data-action="undo" title="Remove leg">×</button>' : ''}
    </div>
  `;
}

function renderSetSummary() {
  const answered = state.history.filter((h) => !h.skipped);
  const optimalCount = answered.filter((h) => h.deltaMin === 0).length;
  const avgDelta =
    answered.length > 0
      ? (answered.reduce((acc, h) => acc + h.deltaMin, 0) / answered.length).toFixed(1)
      : '—';

  const rowsHtml = state.history
    .map((h) => {
      const a = state.ds.stations[h.origin];
      const b = state.ds.stations[h.dest];
      const right = h.skipped
        ? `<span class="muted">skipped (${h.optimalMinutes}m)</span>`
        : h.deltaMin === 0
          ? `<span class="tabular">optimal (${h.optimalMinutes}m)</span>`
          : `<span class="tabular" style="color:var(--accent)">+${h.deltaMin}m</span>`;
      return `
        <div class="summary-row">
          <span class="jp">${esc(a.ja)} → ${esc(b.ja)}</span>
          ${right}
        </div>
      `;
    })
    .join('');

  sheetEl.innerHTML = `
    <div class="sheet-head">
      <div class="route-title">Set complete</div>
      <div class="route-sub tabular">${optimalCount}/${SET_LENGTH} optimal · avg +${avgDelta} min</div>
    </div>
    <div class="sheet-body">
      <div class="summary-rows">${rowsHtml}</div>
    </div>
    <div class="sheet-foot">
      <span></span>
      <button type="button" class="primary-btn" data-action="new-set">New set</button>
    </div>
  `;
}

function renderSheet() {
  if (!state.round) return;
  progressEl.textContent = `${state.roundIndex}/${SET_LENGTH}`;

  if (state.setComplete) {
    renderSetSummary();
    return;
  }

  const orig = state.ds.stations[state.round.origin];
  const dest = state.ds.stations[state.round.dest];
  const cur = currentStation();
  const curSt = state.ds.stations[cur];
  const arrived = cur === state.round.dest;

  const headHtml = `
    <div class="sheet-head">
      <div class="route-title">
        <span>${esc(orig.ja)}</span>
        <span class="route-arrow">→</span>
        <span>${esc(dest.ja)}</span>
      </div>
      <div class="route-sub">${esc(orig.en)} – ${esc(dest.en)}</div>
    </div>
  `;

  if (state.result) {
    const r = state.result;
    const summaryHtml = r.skipped
      ? `<div class="result-summary"><span class="result-time">Fastest · ${r.optimalMinutes} min</span><span class="muted">${r.optimalTransfers} ${r.optimalTransfers === 1 ? 'transfer' : 'transfers'}</span></div>`
      : `
        <div class="result-summary">
          <span class="result-time">${r.playerMinutes} min · ${r.playerTransfers} ${r.playerTransfers === 1 ? 'transfer' : 'transfers'}</span>
          <span class="result-delta ${r.deltaMin === 0 ? 'is-optimal' : ''}">${r.deltaMin === 0 ? 'Optimal' : `+${r.deltaMin} min`}</span>
        </div>
      `;

    const playerHtml =
      !r.skipped && state.legs.length > 0
        ? `
          <div class="legs">
            ${state.legs.map((leg) => renderHopRow(leg)).join('')}
          </div>
        `
        : '';

    const showOptimalSection = r.skipped || !r.exactMatch;
    const optimalHtml = showOptimalSection
      ? `
        <div class="result-section">
          ${!r.skipped ? `<div class="result-label">Fastest · ${r.optimalMinutes} min · ${r.optimalTransfers} ${r.optimalTransfers === 1 ? 'transfer' : 'transfers'}</div>` : ''}
          <div class="legs">
            ${r.optimalHops.map((hop) => renderHopRow(hop)).join('')}
          </div>
        </div>
      `
      : '';

    sheetEl.innerHTML = `
      ${headHtml}
      <div class="sheet-body">
        ${summaryHtml}
        ${playerHtml}
        ${optimalHtml}
      </div>
      <div class="sheet-foot">
        <span class="muted">${!r.skipped && !r.exactMatch ? 'Dashed = yours' : ''}</span>
        <button type="button" class="primary-btn" data-action="next">${state.roundIndex >= SET_LENGTH ? 'Summary →' : 'Next →'}</button>
      </div>
    `;
    return;
  }

  // Active input state
  const legsHtml =
    state.legs.length > 0
      ? `<div class="legs">${state.legs
          .map((leg, idx) => renderHopRow(leg, { canUndo: idx === state.legs.length - 1 }))
          .join('')}</div>`
      : '';

  let pickerHtml = '';
  if (!arrived) {
    if (state.selectedRailway === null) {
      const options = getBoardingOptions(state.ds, cur);
      const q = state.filterQuery.trim();
      const filtered = q
        ? options.filter(
            ({ rail, from, walk }) =>
              rail.ja.toLowerCase().includes(q.toLowerCase()) ||
              rail.en.toLowerCase().includes(q.toLowerCase()) ||
              (walk && matchesStationQuery(state.ds.stations[from], q))
          )
        : options;

      // Walk options come after the station's own lines, grouped under one header per linked station
      let lastFrom = cur;
      const optionsHtml = filtered
        .map(({ rail, from, walk, walkMin }) => {
          let header = '';
          if (walk && from !== lastFrom) {
            const fromSt = state.ds.stations[from];
            header = `<div class="option-group jp">walk → ${esc(fromSt.ja)} · ${walkMin} min</div>`;
          }
          lastFrom = from;
          return `${header}
            <button type="button" class="option-btn" data-railway="${rail.i}" data-from="${from}">
              <span class="leg-bar" style="background:${esc(rail.color || '#888')}"></span>
              <span class="option-main">
                <span class="option-ja">${esc(rail.ja)}</span>
                <span class="option-en">${esc(rail.en)}</span>
              </span>
            </button>
          `;
        })
        .join('');

      pickerHtml = `
        <div class="picker">
          <div class="picker-head">
            <span class="jp">From ${esc(curSt.ja)}</span>
            <span>${options.length} ${options.length === 1 ? 'line' : 'lines'}</span>
          </div>
          ${options.length > 6 ? `<input class="filter-input" type="text" placeholder="Filter line or station…" value="${esc(state.filterQuery)}" data-filter="line" />` : ''}
          <div class="option-list">${optionsHtml}</div>
        </div>
      `;
    } else {
      const rail = state.ds.railways[state.selectedRailway];
      const boarding = state.selectedFrom ?? cur;
      const walkNote =
        boarding !== cur
          ? `<span class="hop-note">walk → ${esc(state.ds.stations[boarding].ja)}</span>`
          : '';
      const stops = getStopsOnLine(state.ds, state.selectedRailway, boarding);
      const filtered = stops
        .filter(({ station }) => matchesStationQuery(station, state.filterQuery))
        .sort((a, b) => {
          // Put major hubs first when unfiltered so transfer stations are easy to reach,
          // without spoiling whether destination is on this line.
          if (!state.filterQuery.trim() && a.isHub !== b.isHub) return a.isHub ? -1 : 1;
          return a.stops - b.stops;
        });

      pickerHtml = `
        <div class="picker">
          <div class="picker-head">
            <span class="jp">${esc(rail.ja)}${walkNote}</span>
            <button type="button" class="picker-back" data-action="back-line">← lines</button>
          </div>
          <input class="filter-input" type="text" placeholder="Get off at… (日本語 / English)" value="${esc(state.filterQuery)}" data-filter="stop" />
          <div class="option-list">
            ${filtered
              .slice(0, 60)
              .map(
                ({ station }) => `
                  <button type="button" class="option-btn" data-stop="${station.i}">
                    <span class="option-main">
                      <span class="option-ja">${esc(station.ja)}</span>
                      <span class="option-en">${esc(station.en)}</span>
                    </span>
                  </button>
                `
              )
              .join('')}
          </div>
        </div>
      `;
    }
  }

  const errorHtml = state.error ? `<div class="error-msg">${esc(state.error)}</div>` : '';

  sheetEl.innerHTML = `
    ${headHtml}
    <div class="sheet-body">
      ${legsHtml}
      ${pickerHtml}
      ${errorHtml}
    </div>
    <div class="sheet-foot">
      <button type="button" class="text-action" data-action="skip">Show answer</button>
      <button type="button" class="primary-btn" data-action="check" ${arrived ? '' : 'disabled'}>Check</button>
    </div>
  `;
}

function renderAll() {
  applyTheme();
  renderMap();
  renderSheet();
}

// Event delegation on floating sheet
sheetEl.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;

  if (btn.dataset.railway !== undefined) {
    selectRailway(Number(btn.dataset.railway), Number(btn.dataset.from));
  } else if (btn.dataset.stop !== undefined) {
    selectStop(Number(btn.dataset.stop));
  } else if (btn.dataset.action === 'undo') {
    undoLastLeg();
  } else if (btn.dataset.action === 'back-line') {
    state.selectedRailway = null;
    state.selectedFrom = null;
    state.filterQuery = '';
    renderAll();
  } else if (btn.dataset.action === 'check') {
    submitRoute();
  } else if (btn.dataset.action === 'skip') {
    revealAnswer();
  } else if (btn.dataset.action === 'next') {
    nextRound();
  } else if (btn.dataset.action === 'new-set') {
    startNewSet();
  }
});

sheetEl.addEventListener('input', (e) => {
  const input = e.target.closest('.filter-input');
  if (!input) return;
  const cursor = input.selectionStart;
  state.filterQuery = input.value;
  renderSheet();
  const nextInput = sheetEl.querySelector('.filter-input');
  if (nextInput) {
    nextInput.focus();
    if (cursor !== null) nextInput.setSelectionRange(cursor, cursor);
  }
});

// Keyboard shortcuts: Enter submits / advances; Escape backs out of stop picker
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !state.result && state.selectedRailway !== null) {
    state.selectedRailway = null;
    state.selectedFrom = null;
    state.filterQuery = '';
    renderAll();
  } else if (e.key === 'Enter') {
    if (state.setComplete) {
      startNewSet();
    } else if (state.result) {
      nextRound();
    } else if (currentStation() === state.round?.dest) {
      submitRoute();
    }
  }
});

// Top bar theme toggle
btnTheme.addEventListener('click', () => {
  state.prefs.theme = state.prefs.theme === 'dark' ? 'light' : 'dark';
  savePrefs(state.prefs);
  applyTheme();
});

async function init() {
  applyTheme();
  try {
    state.ds = await loadDataset('./data');
    state.map = new RailMap(mapEl, state.ds, {
      onStationClick: (stationIdx) => {
        if (!state.result && state.selectedRailway !== null) {
          selectStop(stationIdx);
        }
      },
    });
    startNewSet();
  } catch (err) {
    sheetEl.innerHTML = `<div class="sheet-loading error-msg">Failed to load rail data: ${esc(err.message)}</div>`;
  }
}

init();
