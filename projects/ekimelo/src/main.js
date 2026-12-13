/**
 * EkiMelo Lab Controller — full-viewport map-centered Tokyo departure melody explorer.
 */

import { ERAS, STATIONS, STATIONS_BY_ID, getStationEntryForEra } from './stations.js';
import { MELODIES_LIST, MELODIES_BY_ID, loadMelodyData } from './melodies.js';
import { EkiMeloSynth, SYNTH_PRESETS, SYNTH_PRESETS_BY_ID } from './synth.js';
import { encodeMidi, decodeMidi } from './midi.js';
import { TokyoRailMap } from './map.js';
import { MelodyVisualizer } from './visualizer.js';
import {
  getTokyoTimeParts,
  formatClockHour,
  evaluateAtmosphere,
  getServiceSchedule,
  applyAtmosphereToDocument,
  TIME_PRESETS,
} from './atmosphere.js';

const DISPLAY_ERAS = ERAS.filter((e) => e.id !== 'all');
const ERAS_BY_ID = Object.fromEntries(ERAS.map((e) => [e.id, e]));

const CATALOG_CATEGORIES = [
  { id: 'all', label: 'all' },
  { id: '1989', label: '1989', match: (m) => m.category === 'dawn' },
  { id: 'jr-sh', label: 'jr-sh', match: (m) => m.category === 'gokan' },
  { id: 'chimes', label: 'chimes', match: (m) => m.category === 'unipex' || m.category === 'toyo' || m.category === 'sf' },
  { id: 'local', label: 'local', match: (m) => m.category === 'local' },
  { id: 'bell', label: 'bell', match: (m) => m.category === 'bell' },
];

// Map each melodyId to the station(s) that use it, for archive context & search
const MELODY_STATIONS = new Map();
for (const s of STATIONS) {
  for (const h of s.history) {
    if (!MELODY_STATIONS.has(h.melodyId)) MELODY_STATIONS.set(h.melodyId, []);
    const list = MELODY_STATIONS.get(h.melodyId);
    if (!list.some((x) => x.id === s.id)) list.push(s);
  }
}

const synth = new EkiMeloSynth();

const state = {
  eraId: '1998',
  stationId: 'tokyo',
  activeHistoryIndex: 0,
  melody: MELODIES_BY_ID['jr-sh3-tokyo'],
  defaultSynthId: 'dx7-bell',
  defaultPitchShift: 0,
  defaultTremoloDepth: 0.0,
  loadedData: null,
  customMidi: null,
  synthId: 'dx7-bell',
  pitchShift: 0,
  speedRatio: 1.0,
  tremoloDepth: 0.0,
  paMode: false,
  ambience: false,
  loop: false,
  tourActive: false,
  tourTimer: null,
  archiveOpen: false,
  catalogFilter: 'all',
  catalogQuery: '',
  detailsOpen: false,
  loadSeq: 0,
  lockedHour: null, // null = live Asia/Tokyo JST, number = locked decimal hour [0..24)
  clockOpen: false,
  atmosphere: null,
};

// DOM references
const eraBarEl = document.getElementById('era-bar');
const tourBtn = document.getElementById('tour-btn');
const tabStationBtn = document.getElementById('tab-station');
const tabArchiveBtn = document.getElementById('tab-archive');
const archiveCountEl = document.getElementById('archive-count');
const archiveSearchEl = document.getElementById('archive-search');
const viewStationEl = document.getElementById('view-station');
const viewArchiveEl = document.getElementById('view-archive');
const mapRootEl = document.getElementById('tokyo-map-root');
const mapHoverHud = document.getElementById('map-hover-hud');
const zoomInBtn = document.getElementById('zoom-in-btn');
const zoomOutBtn = document.getElementById('zoom-out-btn');
const zoomFitBtn = document.getElementById('zoom-fit-btn');
const catalogFiltersEl = document.getElementById('catalog-filters');
const catalogGridEl = document.getElementById('catalog-grid');
const statusSummaryEl = document.getElementById('status-summary');
const nowPlayingTitleEl = document.getElementById('now-playing-title');
const stationEyebrowEl = document.getElementById('station-eyebrow');
const stationNameEl = document.getElementById('station-name');
const stationKanaEl = document.getElementById('station-kana');
const stationTriviaEl = document.getElementById('station-trivia');
const prevStationBtn = document.getElementById('prev-station-btn');
const nextStationBtn = document.getElementById('next-station-btn');
const historyListEl = document.getElementById('history-list');
const conductorBtn = document.getElementById('conductor-btn');
const conductorLabelEl = document.getElementById('conductor-label');
const synthSelectEl = document.getElementById('synth-select');
const synthDescEl = document.getElementById('synth-desc');
const sfxResetBtn = document.getElementById('sfx-reset-btn');
const sfxDotEl = document.getElementById('sfx-dot');
const pitchDownBtn = document.getElementById('pitch-down');
const pitchUpBtn = document.getElementById('pitch-up');
const pitchValEl = document.getElementById('pitch-val');
const speedSlider = document.getElementById('speed-slider');
const speedValEl = document.getElementById('speed-val');
const tremoloSlider = document.getElementById('tremolo-slider');
const tremoloValEl = document.getElementById('tremolo-val');
const paToggleBtn = document.getElementById('pa-toggle');
const ambienceToggleBtn = document.getElementById('ambience-toggle');
const loopBtn = document.getElementById('loop-btn');
const exportMidiBtn = document.getElementById('export-midi-btn');
const detailsExportBtn = document.getElementById('details-export-btn');
const midiFileInput = document.getElementById('midi-file-input');
const pianoRollCanvas = document.getElementById('piano-roll');
const scopeCanvas = document.getElementById('scope-canvas');
const detailsBtn = document.getElementById('btn-details');
const detailsModal = document.getElementById('details-modal');
const closeDetailsBtn = document.getElementById('close-details-btn');
const detailsTitleEl = document.getElementById('details-title');
const detailsMetaEl = document.getElementById('details-meta');
const detailsPlayBtn = document.getElementById('details-play-btn');
const detailsPlayLabelEl = document.getElementById('details-play-label');
const dropOverlay = document.getElementById('drop-overlay');
const clockBtn = document.getElementById('clock-btn');
const clockReadoutEl = document.getElementById('clock-readout');
const clockPhaseEl = document.getElementById('clock-phase');
const clockPopover = document.getElementById('clock-popover');
const clockPopStatusEl = document.getElementById('clock-pop-status');
const clockLiveBtn = document.getElementById('clock-live-btn');
const timeScrubInput = document.getElementById('time-scrub');
const clockPresetsEl = document.getElementById('clock-presets');

const SPRING_MELODIES = new Set([
  'sakura-sakura-a',
  'sakura-sakura-b',
  'haru',
  'haru-tremolo',
  'hana-no-hokorobi',
  'spring-box',
]);

const visualizer = new MelodyVisualizer(pianoRollCanvas, scopeCanvas, synth, {
  onNoteOnset: ({ midi, velocity }) => {
    const isBell = state.synthId === 'departure-bell' || state.melody?.id === 'hassha-bell';
    const isSpring = SPRING_MELODIES.has(state.melody?.id);
    railMap.emitNoteOnset(state.stationId, { midi, velocity, isBell, isSpring });
  },
});

const railMap = new TokyoRailMap(mapRootEl, {
  onSelectStation: (stationId, autoPlay) => {
    stopTour();
    setArchiveOpen(false);
    selectStation(stationId, autoPlay);
  },
  onHoverStation: (station) => {
    if (!station) {
      mapHoverHud.classList.remove('visible');
      return;
    }
    const entry = getStationEntryForEra(station, state.eraId);
    const mel = entry ? MELODIES_BY_ID[entry.melodyId] : null;
    mapHoverHud.innerHTML = `<span class="hud-main">${station.nameJa}</span> ${station.nameEn.toLowerCase()}${mel ? ` · ${mel.titleJa}` : ''}`;
    mapHoverHud.classList.add('visible');
  },
});

function setDetailsOpen(open) {
  state.detailsOpen = open;
  detailsModal.classList.toggle('hidden', !open);
  detailsBtn.classList.toggle('active', open);
  detailsBtn.setAttribute('aria-expanded', String(open));
  if (open) {
    updateVisualizer();
    closeDetailsBtn.focus();
  }
}

function setArchiveOpen(open) {
  state.archiveOpen = open;
  tabStationBtn.classList.toggle('active', !open);
  tabStationBtn.setAttribute('aria-selected', String(!open));
  tabArchiveBtn.classList.toggle('active', open);
  tabArchiveBtn.setAttribute('aria-selected', String(open));
  viewStationEl.classList.toggle('hidden', open);
  viewArchiveEl.classList.toggle('hidden', !open);
}

// === ERA LENS ===
function isEntryInEra(entry, eraId) {
  const era = ERAS_BY_ID[eraId];
  if (!era || eraId === 'all') return true;
  return entry.startYear <= era.year && era.year <= entry.endYear;
}

function renderEraBar() {
  eraBarEl.innerHTML = '';
  for (const era of DISPLAY_ERAS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `txt-btn ${state.eraId === era.id ? 'active' : ''}`;
    btn.textContent = era.labelJa.toLowerCase();
    btn.title = era.labelEn;
    btn.addEventListener('click', () => {
      state.eraId = era.id;
      renderEraBar();
      railMap.setEra(era.id);
      const station = STATIONS_BY_ID[state.stationId];
      const best = getStationEntryForEra(station, state.eraId);
      const idx = best ? station.history.indexOf(best) : 0;
      selectHistoryEntry(Math.max(0, idx), synth.isPlaying);
    });
    eraBarEl.appendChild(btn);
  }
}

// === STATION DETAIL & HISTORIC LIST ===
function selectStation(stationId, autoPlay = false) {
  const station = STATIONS_BY_ID[stationId];
  if (!station) return;
  state.stationId = stationId;
  state.customMidi = null;
  railMap.setSelected(stationId);

  const entry = getStationEntryForEra(station, state.eraId);
  const idx = entry ? Math.max(0, station.history.indexOf(entry)) : 0;
  state.activeHistoryIndex = idx;

  renderStationDetails();
  selectHistoryEntry(idx, autoPlay);
}

function stepStation(delta) {
  const curIdx = STATIONS.findIndex((s) => s.id === state.stationId);
  const nextIdx = ((curIdx >= 0 ? curIdx : 0) + delta + STATIONS.length) % STATIONS.length;
  selectStation(STATIONS[nextIdx].id, true);
}

function renderStationDetails() {
  const s = STATIONS_BY_ID[state.stationId];
  stationEyebrowEl.textContent = `${s.code.toLowerCase()} · ${s.nameEn.toLowerCase()}`;
  stationNameEl.textContent = s.nameJa;
  stationKanaEl.textContent = s.kana;
  stationTriviaEl.textContent = s.trivia;
  renderHistoryList();
}

function renderHistoryList() {
  const s = STATIONS_BY_ID[state.stationId];
  historyListEl.innerHTML = '';

  s.history.forEach((h, idx) => {
    const mel = MELODIES_BY_ID[h.melodyId];
    if (!mel) return;
    const isActive = !state.customMidi && idx === state.activeHistoryIndex;
    const inEra = isEntryInEra(h, state.eraId);

    const row = document.createElement('div');
    row.className = `history-row ${isActive ? 'active' : ''} ${isActive && synth.isPlaying ? 'is-playing' : ''} ${!inEra ? 'out-of-era' : ''}`;
    row.innerHTML = `
      <div class="hist-left">
        <span class="hist-icon" aria-hidden="true"></span>
        <div class="hist-text">
          <div class="hist-name">${mel.titleJa}</div>
          <div class="hist-sub">${h.platform}</div>
        </div>
      </div>
      <span class="hist-period">${h.period}</span>
    `;
    row.addEventListener('click', () => {
      stopTour();
      if (isActive && synth.isPlaying) stopPlayback();
      else selectHistoryEntry(idx, true);
    });
    historyListEl.appendChild(row);
  });
}

async function activateMelody(mel, synthId, pitchShift, autoPlay, onFinished = null) {
  const seq = ++state.loadSeq;
  state.customMidi = null;
  state.melody = mel;
  const resolvedSynth = synthId || mel.defaultSynth;
  const resolvedPitch = pitchShift ?? mel.defaultPitchShift ?? 0;
  const preset = SYNTH_PRESETS_BY_ID[resolvedSynth];
  const resolvedTremolo = mel.defaultTremolo || preset?.defaultTremolo || 0;

  state.defaultSynthId = resolvedSynth;
  state.defaultPitchShift = resolvedPitch;
  state.defaultTremoloDepth = resolvedTremolo;

  state.synthId = resolvedSynth;
  state.pitchShift = resolvedPitch;
  state.speedRatio = 1.0;
  state.tremoloDepth = resolvedTremolo;

  syncControlsUI();
  renderHistoryList();
  renderCatalog();
  updateStatusSummary();

  try {
    const data = await loadMelodyData(mel);
    if (seq !== state.loadSeq) return;
    state.loadedData = data;
    updateStatusSummary();
    updateVisualizer();
    if (autoPlay) startPlayback(onFinished);
  } catch (err) {
    if (seq !== state.loadSeq) return;
    statusSummaryEl.textContent = `failed to load ${mel.midiFile}`;
  }
}

function selectHistoryEntry(idx, autoPlay = false, onFinished = null) {
  const s = STATIONS_BY_ID[state.stationId];
  const entry = s.history[idx] || s.history[0];
  if (!entry) return;
  const mel = MELODIES_BY_ID[entry.melodyId];
  if (!mel) return;
  state.activeHistoryIndex = idx;
  activateMelody(mel, entry.synth || mel.defaultSynth, entry.pitchShift ?? 0, autoPlay, onFinished);
}

function selectDirectMelody(melodyId, autoPlay = true) {
  const mel = MELODIES_BY_ID[melodyId];
  if (!mel) return;
  const hostStation = STATIONS.find((s) => s.history.some((h) => h.melodyId === melodyId));
  if (hostStation) {
    state.stationId = hostStation.id;
    railMap.setSelected(hostStation.id);
    renderStationDetails();
  }
  state.activeHistoryIndex = -1;
  activateMelody(mel, mel.defaultSynth, mel.defaultPitchShift ?? 0, autoPlay);
}

// === SOUND & SFX ===
function populateSynthSelect() {
  synthSelectEl.innerHTML = '';
  for (const preset of SYNTH_PRESETS) {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = preset.nameEn;
    synthSelectEl.appendChild(opt);
  }
}

function isSfxModified() {
  return (
    state.synthId !== state.defaultSynthId ||
    state.pitchShift !== state.defaultPitchShift ||
    Math.abs(state.speedRatio - 1.0) >= 0.005 ||
    Math.abs(state.tremoloDepth - state.defaultTremoloDepth) >= 0.01 ||
    state.paMode ||
    state.ambience
  );
}

function renderSynthSelection() {
  synthSelectEl.value = state.synthId;
  const active = SYNTH_PRESETS_BY_ID[state.synthId];
  if (active) {
    synthDescEl.textContent = active.desc;
  }
}

function syncControlsUI() {
  renderSynthSelection();

  pitchValEl.textContent = state.pitchShift === 0
    ? '0 st'
    : `${state.pitchShift > 0 ? '+' : ''}${state.pitchShift} st`;

  speedSlider.value = state.speedRatio.toFixed(2);
  speedValEl.textContent = `${state.speedRatio.toFixed(2)}×`;

  const tremPct = Math.round(state.tremoloDepth * 100);
  tremoloSlider.value = String(tremPct);
  tremoloValEl.textContent = `${tremPct}%`;

  paToggleBtn.classList.toggle('active', state.paMode);
  ambienceToggleBtn.classList.toggle('active', state.ambience && state.paMode);
  loopBtn.classList.toggle('active', state.loop);

  const modified = isSfxModified();
  sfxResetBtn.classList.toggle('hidden', !modified);
  sfxDotEl.classList.toggle('hidden', !modified);

  synth.setConfig({
    synthId: state.synthId,
    pitchShift: state.pitchShift,
    speedRatio: state.speedRatio,
    tremoloDepth: state.tremoloDepth,
    paMode: state.paMode,
    ambience: state.ambience,
    loop: state.loop,
  });

  railMap.setPlaybackContext({
    melodyId: state.melody?.id,
    paMode: state.paMode,
  });
}

function resetSfx() {
  state.synthId = state.defaultSynthId;
  state.pitchShift = state.defaultPitchShift;
  state.speedRatio = 1.0;
  state.tremoloDepth = state.defaultTremoloDepth;
  state.paMode = false;
  state.ambience = false;
  syncControlsUI();
  updateStatusSummary();
  updateVisualizer();
  if (synth.isPlaying) startPlayback();
}

function getActivePlaybackSource() {
  return state.customMidi || state.loadedData;
}

function updateStatusSummary() {
  const src = getActivePlaybackSource();
  if (state.customMidi) {
    nowPlayingTitleEl.textContent = state.customMidi.trackName;
    statusSummaryEl.textContent = `${state.customMidi.trackName} · ${state.customMidi.notes.length} notes`;
    detailsTitleEl.textContent = state.customMidi.trackName;
    detailsMetaEl.textContent = `${state.customMidi.notes.length} notes`;
    return;
  }
  const m = state.melody;
  const fileLabel = m.midiFile || 'jnr bell';
  const noteInfo = src ? `${src.notes.length} notes · ${Math.round(src.bpm * state.speedRatio)} bpm` : 'loading';
  nowPlayingTitleEl.textContent = m.titleJa;
  statusSummaryEl.textContent = `${fileLabel} · ${noteInfo}`;
  detailsTitleEl.textContent = m.titleJa;
  detailsMetaEl.textContent = noteInfo;
}

function updateVisualizer() {
  const src = getActivePlaybackSource();
  if (!src) return;
  visualizer.setMelody(src.notes, src.durationSec, state.pitchShift, state.speedRatio);
}

// === PLAYBACK ===
function startPlayback(onFinished = null) {
  const src = getActivePlaybackSource();
  if (!src || !src.notes || !src.notes.length) return;

  synth.play(src.notes, {
    synthId: state.synthId,
    pitchShift: state.pitchShift,
    speedRatio: state.speedRatio,
    tremoloDepth: state.tremoloDepth,
    paMode: state.paMode,
    ambience: state.ambience,
    loop: state.loop,
    onEnded: () => {
      updatePlaybackUI(false);
      if (onFinished) onFinished();
    },
  });

  updatePlaybackUI(true);
}

function stopPlayback() {
  synth.stop(true);
  updatePlaybackUI(false);
}

function updatePlaybackUI(isPlaying) {
  conductorBtn.classList.toggle('is-on', isPlaying);
  conductorLabelEl.textContent = isPlaying ? 'stop' : 'play';
  detailsPlayBtn.classList.toggle('is-on', isPlaying);
  detailsPlayLabelEl.textContent = isPlaying ? 'stop' : 'play';
  railMap.setPlaying(isPlaying ? state.stationId : null);
  updateStatusSummary();
  updateVisualizer();
  renderHistoryList();
  renderCatalog();
}

// === YAMANOTE TOUR ===
function startTour() {
  if (state.tourActive) {
    stopTour();
    return;
  }
  state.tourActive = true;
  state.loop = false;
  setArchiveOpen(false);
  syncControlsUI();
  tourBtn.classList.add('active');
  tourBtn.textContent = 'stop tour';

  const loopStations = STATIONS
    .filter((s) => s.yamanoteIndex !== null)
    .sort((a, b) => a.yamanoteIndex - b.yamanoteIndex);

  let idx = STATIONS_BY_ID[state.stationId]?.yamanoteIndex ?? 0;

  const visitNext = () => {
    if (!state.tourActive) return;
    const st = loopStations[idx];
    railMap.setTourStation(st.id);
    state.stationId = st.id;
    railMap.setSelected(st.id);
    renderStationDetails();

    const entry = getStationEntryForEra(st, state.eraId);
    const entryIdx = entry ? Math.max(0, st.history.indexOf(entry)) : 0;
    selectHistoryEntry(entryIdx, true, () => {
      if (!state.tourActive) return;
      state.tourTimer = setTimeout(() => {
        idx = (idx + 1) % loopStations.length;
        visitNext();
      }, 600);
    });
  };
  visitNext();
}

function stopTour() {
  if (!state.tourActive) return;
  state.tourActive = false;
  if (state.tourTimer) {
    clearTimeout(state.tourTimer);
    state.tourTimer = null;
  }
  tourBtn.classList.remove('active');
  tourBtn.textContent = 'tour loop';
  railMap.setTourStation(null);
}

// === ARCHIVE ===
function renderCatalogFilters() {
  catalogFiltersEl.innerHTML = '';
  for (const c of CATALOG_CATEGORIES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `txt-btn ${state.catalogFilter === c.id ? 'active' : ''}`;
    btn.textContent = c.label;
    btn.addEventListener('click', () => {
      state.catalogFilter = c.id;
      renderCatalogFilters();
      renderCatalog();
    });
    catalogFiltersEl.appendChild(btn);
  }
}

function renderCatalog() {
  catalogGridEl.innerHTML = '';
  const cat = CATALOG_CATEGORIES.find((c) => c.id === state.catalogFilter);
  const q = state.catalogQuery.trim().toLowerCase();

  const items = MELODIES_LIST.filter((m) => {
    if (cat?.match && !cat.match(m)) return false;
    if (!q) return true;
    const stations = MELODY_STATIONS.get(m.id) || [];
    const stationText = stations.map((s) => `${s.nameJa} ${s.nameEn} ${s.kana}`).join(' ');
    const hay = `${m.titleJa} ${m.titleEn} ${m.composer} ${m.midiFile || ''} ${stationText}`.toLowerCase();
    return hay.includes(q);
  });

  if (!items.length) {
    catalogGridEl.innerHTML = '<div class="archive-empty">no matching melodies</div>';
    return;
  }

  for (const m of items) {
    const row = document.createElement('div');
    const isActive = !state.customMidi && state.melody.id === m.id;
    row.className = `archive-row ${isActive ? 'active' : ''} ${isActive && synth.isPlaying ? 'is-playing' : ''}`;

    const stations = MELODY_STATIONS.get(m.id) || [];
    const stationLabel = stations.length
      ? stations.slice(0, 2).map((s) => s.nameEn).join(', ') + (stations.length > 2 ? ` +${stations.length - 2}` : '')
      : m.composer;

    row.innerHTML = `
      <div class="hist-left">
        <span class="hist-icon" aria-hidden="true"></span>
        <div class="hist-text">
          <div class="hist-name">${m.titleJa}</div>
          <div class="hist-sub">${stationLabel} · ${m.era}</div>
        </div>
      </div>
    `;
    row.addEventListener('click', () => {
      stopTour();
      if (isActive && synth.isPlaying) stopPlayback();
      else selectDirectMelody(m.id, true);
    });
    catalogGridEl.appendChild(row);
  }
}

// === MIDI IMPORT / EXPORT ===
async function handleMidiFile(file) {
  if (!file) return;
  try {
    const buf = await file.arrayBuffer();
    const parsed = decodeMidi(new Uint8Array(buf), { trimLeadingSilence: true });
    if (!parsed.notes.length) return;
    stopTour();
    state.customMidi = {
      ...parsed,
      rawBytes: new Uint8Array(buf),
      trackName: parsed.trackName !== 'Imported MIDI' ? parsed.trackName : file.name.replace(/\.mid(i)?$/i, ''),
    };
    state.pitchShift = 0;
    state.speedRatio = 1.0;
    syncControlsUI();
    renderHistoryList();
    renderCatalog();
    updateStatusSummary();
    updateVisualizer();
    startPlayback();
  } catch (err) {
    statusSummaryEl.textContent = `invalid midi: ${err.message}`;
  }
}

function exportCurrentMidi() {
  const src = getActivePlaybackSource();
  if (!src) return;
  const unchanged = state.pitchShift === 0 && Math.abs(state.speedRatio - 1.0) < 0.005;
  const bytes = unchanged && src.rawBytes
    ? src.rawBytes
    : encodeMidi(src.notes, {
        bpm: src.bpm || 120,
        trackName: state.customMidi ? state.customMidi.trackName : `${state.melody.titleEn} (${state.melody.code})`,
        pitchShift: state.pitchShift,
        speedRatio: state.speedRatio,
      });
  const blob = new Blob([bytes], { type: 'audio/midi' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = (state.customMidi ? state.customMidi.trackName : state.melody.id)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-');
  a.href = url;
  a.download = `${slug}.mid`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// === EVENTS ===
conductorBtn.addEventListener('click', () => {
  stopTour();
  if (synth.isPlaying) stopPlayback();
  else startPlayback();
});

prevStationBtn.addEventListener('click', () => {
  stopTour();
  stepStation(-1);
});

nextStationBtn.addEventListener('click', () => {
  stopTour();
  stepStation(1);
});

tourBtn.addEventListener('click', startTour);
tabStationBtn.addEventListener('click', () => setArchiveOpen(false));
tabArchiveBtn.addEventListener('click', () => {
  setArchiveOpen(true);
  archiveSearchEl.focus();
});

archiveSearchEl.addEventListener('input', () => {
  state.catalogQuery = archiveSearchEl.value;
  renderCatalog();
});

zoomInBtn.addEventListener('click', () => railMap.zoomBy(1.25));
zoomOutBtn.addEventListener('click', () => railMap.zoomBy(1 / 1.25));
zoomFitBtn.addEventListener('click', () => railMap.fitDefault(true));

pitchDownBtn.addEventListener('click', () => {
  state.pitchShift = Math.max(-6, state.pitchShift - 1);
  syncControlsUI();
  updateVisualizer();
  if (synth.isPlaying) startPlayback();
});

pitchUpBtn.addEventListener('click', () => {
  state.pitchShift = Math.min(6, state.pitchShift + 1);
  syncControlsUI();
  updateVisualizer();
  if (synth.isPlaying) startPlayback();
});

speedSlider.addEventListener('input', () => {
  state.speedRatio = parseFloat(speedSlider.value);
  syncControlsUI();
  updateStatusSummary();
  updateVisualizer();
});
speedSlider.addEventListener('change', () => {
  if (synth.isPlaying) startPlayback();
});

tremoloSlider.addEventListener('input', () => {
  state.tremoloDepth = parseInt(tremoloSlider.value, 10) / 100;
  syncControlsUI();
});
tremoloSlider.addEventListener('change', () => {
  if (synth.isPlaying) startPlayback();
});

synthSelectEl.addEventListener('change', () => {
  const preset = SYNTH_PRESETS_BY_ID[synthSelectEl.value];
  if (!preset) return;
  state.synthId = preset.id;
  state.tremoloDepth = preset.defaultTremolo;
  syncControlsUI();
  updateStatusSummary();
  startPlayback();
});

sfxResetBtn.addEventListener('click', resetSfx);

paToggleBtn.addEventListener('click', () => {
  state.paMode = !state.paMode;
  if (!state.paMode) state.ambience = false;
  syncControlsUI();
});

ambienceToggleBtn.addEventListener('click', () => {
  state.ambience = !state.ambience;
  if (state.ambience) state.paMode = true;
  syncControlsUI();
});

loopBtn.addEventListener('click', () => {
  state.loop = !state.loop;
  syncControlsUI();
  if (synth.isPlaying) startPlayback();
});

exportMidiBtn.addEventListener('click', exportCurrentMidi);
detailsExportBtn.addEventListener('click', exportCurrentMidi);

detailsBtn.addEventListener('click', () => {
  setDetailsOpen(!state.detailsOpen);
});

closeDetailsBtn.addEventListener('click', () => {
  setDetailsOpen(false);
  detailsBtn.focus();
});

detailsModal.addEventListener('click', (ev) => {
  if (ev.target === detailsModal) setDetailsOpen(false);
});

detailsPlayBtn.addEventListener('click', () => {
  stopTour();
  if (synth.isPlaying) stopPlayback();
  else startPlayback();
});

midiFileInput.addEventListener('change', () => {
  if (midiFileInput.files?.[0]) {
    handleMidiFile(midiFileInput.files[0]);
    midiFileInput.value = '';
  }
});

let dragDepth = 0;
window.addEventListener('dragenter', (ev) => {
  ev.preventDefault();
  dragDepth++;
  dropOverlay.classList.remove('hidden');
});
window.addEventListener('dragover', (ev) => ev.preventDefault());
window.addEventListener('dragleave', (ev) => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.classList.add('hidden');
});
window.addEventListener('drop', (ev) => {
  ev.preventDefault();
  dragDepth = 0;
  dropOverlay.classList.add('hidden');
  const file = ev.dataTransfer?.files?.[0];
  if (file) handleMidiFile(file);
});

window.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && state.detailsOpen) {
    ev.preventDefault();
    setDetailsOpen(false);
    detailsBtn.focus();
    return;
  }
  if (ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA' || ev.target.tagName === 'SELECT') return;
  if (ev.code === 'Space') {
    ev.preventDefault();
    stopTour();
    if (synth.isPlaying) stopPlayback();
    else startPlayback();
  } else if (ev.key === 'ArrowRight') {
    ev.preventDefault();
    stopTour();
    stepStation(1);
  } else if (ev.key === 'ArrowLeft') {
    ev.preventDefault();
    stopTour();
    stepStation(-1);
  }
});

// === 24H TOKYO JST CLOCK & SOLAR ATMOSPHERE ===
function getActiveDecimalHour() {
  if (state.lockedHour !== null) return state.lockedHour;
  return getTokyoTimeParts().decimalHour;
}

function syncAtmosphereAndClock() {
  const hour = getActiveDecimalHour();
  const atmo = evaluateAtmosphere(hour);
  const sched = getServiceSchedule(hour);
  state.atmosphere = atmo;

  applyAtmosphereToDocument(atmo);
  railMap.setAtmosphere(atmo);

  const timeStr = formatClockHour(hour);
  const isLocked = state.lockedHour !== null;
  clockReadoutEl.textContent = `${timeStr} jst`;
  clockPhaseEl.textContent = isLocked ? `${atmo.phase} · lock` : atmo.phase;
  clockBtn.classList.toggle('is-locked', isLocked);
  clockLiveBtn.classList.toggle('active', !isLocked);

  const minuteVal = Math.round(((hour % 24) + 24) % 24 * 60) % 1440;
  if (document.activeElement !== timeScrubInput) {
    timeScrubInput.value = String(minuteVal);
  }
  clockPopStatusEl.textContent = `${isLocked ? 'locked' : 'tokyo live'} · ${sched.label}`;
}

function setLockedHour(hour) {
  state.lockedHour = ((hour % 24) + 24) % 24;
  syncAtmosphereAndClock();
}

function unlockClockLive() {
  state.lockedHour = null;
  syncAtmosphereAndClock();
}

function initClockControls() {
  clockPresetsEl.innerHTML = '';
  for (const preset of TIME_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'txt-btn';
    btn.textContent = preset.label;
    btn.addEventListener('click', () => setLockedHour(preset.hour));
    clockPresetsEl.appendChild(btn);
  }

  let dragStartX = 0;
  let dragStartHour = 0;
  let didScrubDrag = false;

  clockBtn.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    dragStartX = ev.clientX;
    dragStartHour = getActiveDecimalHour();
    didScrubDrag = false;

    const onMove = (me) => {
      const dx = me.clientX - dragStartX;
      if (Math.abs(dx) > 4) {
        didScrubDrag = true;
        setLockedHour(dragStartHour + dx / 18);
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });

  clockBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (didScrubDrag) {
      didScrubDrag = false;
      return;
    }
    state.clockOpen = !state.clockOpen;
    clockPopover.classList.toggle('hidden', !state.clockOpen);
    clockBtn.setAttribute('aria-expanded', String(state.clockOpen));
  });

  clockBtn.addEventListener('dblclick', (ev) => {
    ev.stopPropagation();
    unlockClockLive();
  });

  clockPopover.addEventListener('click', (ev) => ev.stopPropagation());

  document.addEventListener('click', () => {
    if (!state.clockOpen) return;
    state.clockOpen = false;
    clockPopover.classList.add('hidden');
    clockBtn.setAttribute('aria-expanded', 'false');
  });

  timeScrubInput.addEventListener('input', () => {
    const mins = parseInt(timeScrubInput.value, 10) || 0;
    setLockedHour(mins / 60);
  });

  clockLiveBtn.addEventListener('click', unlockClockLive);

  const params = new URLSearchParams(window.location.search);
  const paramHour = params.get('hour');
  if (paramHour !== null && paramHour !== '' && !Number.isNaN(Number(paramHour))) {
    state.lockedHour = ((Number(paramHour) % 24) + 24) % 24;
  }

  syncAtmosphereAndClock();
  setInterval(() => {
    if (state.lockedHour === null) syncAtmosphereAndClock();
  }, 15000);
}

// Boot: fetch real MLIT Tokyo rail geometry and select Tokyo Station
async function boot() {
  initClockControls();
  archiveCountEl.textContent = String(MELODIES_LIST.length);
  populateSynthSelect();
  renderEraBar();
  renderCatalogFilters();
  renderCatalog();
  try {
    const res = await fetch('./data/tokyo-rail.json');
    const railData = await res.json();
    await railMap.load(railData);
  } catch {
    await railMap.load(null);
  }
  railMap.setAtmosphere(state.atmosphere);
  railMap.setEra(state.eraId);
  selectStation('tokyo', false);
}

boot();
