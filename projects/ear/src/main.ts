/**
 * HAKKI Ear Studio Controller — Nocturnal Tape OLED Edition
 */

import './style.css';
import type { AnalysisResult, HarmonyResult, ModeSelection, MonoAudio } from './types';
import { analyzeAudio, DEMO_TRACKS } from './analyze';
import { decodeAudioFile, MicRecorder, StudioPlayer } from './audio/io';
import { encodeMidi } from './piano/midi';
import { prefersFlats, transposeHarmony } from './harmony/roman';
import {
  drawChromagram,
  drawOscilloscope,
  drawPianoRoll,
  type PianoRollHitNote,
} from './ui/visualizers';

type NotationStyle = 'roman' | 'symbol' | 'nashville';

const recorder = new MicRecorder();
const player = new StudioPlayer();
const waveBuf = new Uint8Array(new ArrayBuffer(512));

let currentAudio: MonoAudio | null = null;
let rawHarmony: HarmonyResult | null = null;
let currentAnalysis: AnalysisResult | null = null;
let modeSelection: ModeSelection = 'auto';
let notationStyle: NotationStyle = 'roman';
let transposeSemitones = 0;
let selectedChordIdx = -1;
let detailsOpen = false;
let samplesOpen = false;
let lastPlaybackMode: 'idle' | 'original' | 'midi' | 'chords' = 'idle';
let pianoHits: PianoRollHitNote[] = [];
let toastTimer: number | null = null;

const el = {
  btnRecord: document.getElementById('btn-record') as HTMLButtonElement,
  recDot: document.getElementById('rec-dot') as HTMLSpanElement,
  recLabel: document.getElementById('rec-label') as HTMLSpanElement,
  fileInput: document.getElementById('file-input') as HTMLInputElement,
  scopeCanvas: document.getElementById('scope-canvas') as HTMLCanvasElement,
  btnSamples: document.getElementById('btn-samples') as HTMLButtonElement,
  samplesPopover: document.getElementById('samples-popover') as HTMLDivElement,
  demoButtons: document.querySelectorAll<HTMLButtonElement>('[data-demo]'),
  modeButtons: document.querySelectorAll<HTMLButtonElement>('[data-mode]'),
  notationButtons: document.querySelectorAll<HTMLButtonElement>('[data-notation]'),
  detectedBadge: document.getElementById('detected-badge') as HTMLSpanElement,
  telemetryReason: document.getElementById('telemetry-reason') as HTMLSpanElement,
  telemetryMetrics: document.getElementById('telemetry-metrics') as HTMLDivElement,
  viewPiano: document.getElementById('view-piano') as HTMLElement,
  viewChords: document.getElementById('view-chords') as HTMLElement,
  pianoCount: document.getElementById('piano-count') as HTMLSpanElement,
  pianoRange: document.getElementById('piano-range') as HTMLSpanElement,
  pianoRoll: document.getElementById('piano-roll') as HTMLCanvasElement,
  btnPlayOrigP: document.getElementById('btn-play-orig-p') as HTMLButtonElement,
  btnPlayMidi: document.getElementById('btn-play-midi') as HTMLButtonElement,
  playPLed: document.getElementById('play-p-led') as HTMLSpanElement,
  playPLabel: document.getElementById('play-p-label') as HTMLSpanElement,
  btnDownloadMid: document.getElementById('btn-download-mid') as HTMLButtonElement,
  tonicSelect: document.getElementById('tonic-select') as HTMLSelectElement,
  btnTransposeDown: document.getElementById('btn-transpose-down') as HTMLButtonElement,
  btnTransposeUp: document.getElementById('btn-transpose-up') as HTMLButtonElement,
  transposeOffset: document.getElementById('transpose-offset') as HTMLSpanElement,
  btnResetTonic: document.getElementById('btn-reset-tonic') as HTMLButtonElement,
  btnPlayOrigC: document.getElementById('btn-play-orig-c') as HTMLButtonElement,
  btnPlayChords: document.getElementById('btn-play-chords') as HTMLButtonElement,
  playCLed: document.getElementById('play-c-led') as HTMLSpanElement,
  playCLabel: document.getElementById('play-c-label') as HTMLSpanElement,
  btnCopyProg: document.getElementById('btn-copy-prog') as HTMLButtonElement,
  btnOpenFelt: document.getElementById('btn-open-felt') as HTMLAnchorElement,
  chordStrip: document.getElementById('chord-strip') as HTMLDivElement,
  scrubberSegments: document.getElementById('scrubber-segments') as HTMLDivElement,
  scrubberPlayhead: document.getElementById('scrubber-playhead') as HTMLDivElement,
  btnDetails: document.getElementById('btn-details') as HTMLButtonElement,
  detailsPanel: document.getElementById('details-panel') as HTMLElement,
  durationVal: document.getElementById('duration-val') as HTMLSpanElement,
  tuningVal: document.getElementById('tuning-val') as HTMLSpanElement,
  chromaCanvas: document.getElementById('chroma-canvas') as HTMLCanvasElement,
  dropOverlay: document.getElementById('drop-overlay') as HTMLDivElement,
  toast: document.getElementById('toast') as HTMLDivElement,
};

function showToast(msg: string, ms = 2400): void {
  el.toast.textContent = msg;
  el.toast.classList.remove('hidden');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.toast.classList.add('hidden'), ms);
}

function setSamplesOpen(open: boolean): void {
  samplesOpen = open;
  el.samplesPopover.classList.toggle('hidden', !open);
  el.btnSamples.setAttribute('aria-expanded', String(open));
}

function setRecordingUI(active: boolean, label?: string): void {
  el.btnRecord.classList.toggle('recording', active);
  el.recDot.classList.toggle('hidden', !active);
  el.scopeCanvas.classList.toggle('hidden', !active);
  if (label !== undefined) {
    el.recLabel.textContent = label;
  }
}

function syncTransportUI(): void {
  const mode = player.activePlaybackMode;
  lastPlaybackMode = mode;

  const playingChords = mode === 'chords';
  el.btnPlayChords.classList.toggle('playing', playingChords);
  el.playCLed.classList.toggle('hidden', !playingChords);
  el.playCLabel.textContent = playingChords ? 'stop' : 'play';

  const playingMidi = mode === 'midi';
  el.btnPlayMidi.classList.toggle('playing', playingMidi);
  el.playPLed.classList.toggle('hidden', !playingMidi);
  el.playPLabel.textContent = playingMidi ? 'stop' : 'play midi';

  const playingOrig = mode === 'original';
  el.btnPlayOrigC.classList.toggle('playing', playingOrig);
  el.btnPlayOrigC.textContent = playingOrig ? 'stop' : 'original';
  el.btnPlayOrigP.classList.toggle('playing', playingOrig);
  el.btnPlayOrigP.textContent = playingOrig ? 'stop' : 'original';

  if (mode === 'idle') {
    el.scrubberPlayhead.classList.add('hidden');
  }
}

function getEffectiveMode(): 'piano' | 'chords' {
  if (!currentAnalysis) return 'chords';
  return modeSelection === 'auto' ? currentAnalysis.classification.mode : modeSelection;
}

function formatChordLabel(chord: AnalysisResult['harmony']['chords'][number]): {
  main: string;
  sub: string;
} {
  if (notationStyle === 'roman') return { main: chord.roman, sub: chord.symbol };
  if (notationStyle === 'symbol') return { main: chord.symbol, sub: chord.roman };
  return { main: chord.nashville, sub: chord.symbol };
}

function toAsciiChordToken(token: string): string {
  return token.replace(/♭/g, 'b').replace(/♯/g, '#').replace(/°/g, 'dim');
}

function updateFeltLink(): void {
  if (!currentAnalysis || currentAnalysis.harmony.chords.length === 0) {
    el.btnOpenFelt.href = '../felt/';
    return;
  }
  const { key, chords } = currentAnalysis.harmony;
  const keyParam = encodeURIComponent(toAsciiChordToken(key.label));
  const chordsParam = chords
    .map((c) => encodeURIComponent(toAsciiChordToken(c.symbol)))
    .join(',');
  el.btnOpenFelt.href = `../felt/#key=${keyParam}&chords=${chordsParam}`;
}

function recomputeDerivedHarmony(): void {
  if (!currentAnalysis || !rawHarmony) return;
  const targetTonic = (((rawHarmony.key.tonic + transposeSemitones) % 12) + 12) % 12;
  const finalHarmony =
    transposeSemitones === 0 ? rawHarmony : transposeHarmony(rawHarmony, targetTonic);
  currentAnalysis = {
    ...currentAnalysis,
    harmony: finalHarmony,
  };
}

function runAnalysis(audio: MonoAudio, sourceLabel: string, silent = false): void {
  player.stop();
  syncTransportUI();
  currentAudio = audio;
  selectedChordIdx = -1;
  currentAnalysis = analyzeAudio(audio, modeSelection);
  rawHarmony = currentAnalysis.harmony;
  transposeSemitones = 0;

  renderAll();
  if (!silent) {
    const modeText =
      getEffectiveMode() === 'piano'
        ? `${currentAnalysis.notes.length} notes`
        : `I = ${currentAnalysis.harmony.key.label} (${currentAnalysis.harmony.progression})`;
    showToast(`${sourceLabel} — ${modeText}`);
  }
}

function renderAll(): void {
  if (!currentAnalysis) return;
  const a = currentAnalysis;
  const activeMode = getEffectiveMode();
  const cls = a.classification;

  el.modeButtons.forEach((b) => b.classList.toggle('active', b.dataset.mode === modeSelection));

  el.detectedBadge.textContent =
    cls.mode === 'piano'
      ? `detected piano (${Math.round(cls.pianoScore * 100)}%)`
      : `detected chords (${Math.round((1 - cls.pianoScore) * 100)}%)`;

  el.telemetryReason.textContent = cls.reason;
  const f = cls.features;
  el.telemetryMetrics.innerHTML = `
    <span>decay ${(f.decayRatio * 100).toFixed(0)}%</span>
    <span>harmonicity ${(f.harmonicity * 100).toFixed(0)}%</span>
    <span>hf-flatness ${(f.highFreqFlatness * 100).toFixed(0)}%</span>
    <span>sub-bass ${(f.subBassRatio * 100).toFixed(0)}%</span>
  `;

  el.viewPiano.classList.toggle('hidden', activeMode !== 'piano');
  el.viewChords.classList.toggle('hidden', activeMode !== 'chords');

  const lowNote = a.notes.length > 0 ? a.notes.reduce((m, n) => (n.midi < m.midi ? n : m)).name : '';
  const highNote = a.notes.length > 0 ? a.notes.reduce((m, n) => (n.midi > m.midi ? n : m)).name : '';
  el.pianoCount.textContent = `${a.notes.length} notes`;
  el.pianoRange.textContent = lowNote && highNote ? `${lowNote}–${highNote}` : '';

  const { key } = a.harmony;
  el.tonicSelect.value = String(key.tonic);
  el.transposeOffset.textContent = `${transposeSemitones > 0 ? '+' : ''}${transposeSemitones} st`;
  el.transposeOffset.classList.toggle('hidden', transposeSemitones === 0);
  el.btnResetTonic.classList.toggle('hidden', transposeSemitones === 0);

  const a4Hz = 440 * Math.pow(2, a.pitchgram.tuningCents / 1200);
  el.durationVal.textContent = `${a.durationSec.toFixed(2)}s`;
  el.tuningVal.textContent = `A4 ${a4Hz.toFixed(1)} Hz`;

  updateFeltLink();
  renderChordsDom();
  redrawCanvases(player.isPlaying ? player.getCurrentTime() : 0);
}

function renderChordsDom(): void {
  if (!currentAnalysis) return;
  const { chords, key } = currentAnalysis.harmony;
  const totalDur = Math.max(0.1, currentAnalysis.durationSec);

  el.chordStrip.innerHTML = '';
  el.scrubberSegments.innerHTML = '';

  if (chords.length === 0) {
    el.chordStrip.innerHTML = '<span class="placeholder">no chords detected</span>';
    return;
  }

  chords.forEach((ch, idx) => {
    const { main, sub } = formatChordLabel(ch);
    const durPct = Math.max(8, ((ch.endSec - ch.startSec) / totalDur) * 100);

    const audition = () => {
      selectedChordIdx = idx;
      player.auditionChord(ch, key.tonic);
      syncTransportUI();
      highlightActiveChord(idx);
    };

    const token = document.createElement('button');
    token.type = 'button';
    token.className = `chord-token${idx === selectedChordIdx ? ' active' : ''}`;
    token.dataset.chordIdx = String(idx);
    token.style.flex = `${durPct} 1 0`;
    token.innerHTML = `<span class="chord-main">${main}</span><span class="chord-sub">${sub}</span>`;
    token.addEventListener('click', audition);
    el.chordStrip.appendChild(token);

    const seg = document.createElement('button');
    seg.type = 'button';
    seg.className = `scrubber-seg${idx === selectedChordIdx ? ' active' : ''}`;
    seg.dataset.chordIdx = String(idx);
    seg.style.flex = `${durPct} 1 0`;
    seg.setAttribute('aria-label', `${main} (${sub})`);
    seg.addEventListener('click', audition);
    el.scrubberSegments.appendChild(seg);
  });
}

function stepTranspose(delta: number): void {
  if (!currentAnalysis || !rawHarmony) return;
  transposeSemitones = ((transposeSemitones + delta + 18) % 12) - 6;
  recomputeDerivedHarmony();
  renderAll();
}

function highlightActiveChord(idx: number): void {
  el.chordStrip.querySelectorAll<HTMLElement>('.chord-token').forEach((n) => {
    n.classList.toggle('active', Number(n.dataset.chordIdx) === idx);
  });
  el.scrubberSegments.querySelectorAll<HTMLElement>('.scrubber-seg').forEach((n) => {
    n.classList.toggle('active', Number(n.dataset.chordIdx) === idx);
  });
}

function redrawCanvases(playheadSec: number): void {
  if (!currentAnalysis) return;
  const a = currentAnalysis;
  const activeMode = getEffectiveMode();
  const { key, chords } = a.harmony;

  if (playheadSec > 0 && player.isPlaying) {
    const pct = Math.max(0, Math.min(100, (playheadSec / Math.max(0.1, a.durationSec)) * 100));
    el.scrubberPlayhead.style.left = `${pct}%`;
    el.scrubberPlayhead.classList.remove('hidden');

    const found = chords.findIndex((c) => playheadSec >= c.startSec && playheadSec <= c.endSec);
    if (found >= 0) highlightActiveChord(found);
  } else {
    el.scrubberPlayhead.classList.add('hidden');
  }

  if (activeMode === 'piano') {
    pianoHits = drawPianoRoll(el.pianoRoll, a.notes, a.durationSec, playheadSec);
  }

  if (detailsOpen) {
    drawChromagram(
      el.chromaCanvas,
      a.chromagram,
      key.tonic,
      prefersFlats(key.tonic),
      a.durationSec,
      playheadSec
    );
  }
}

// === Event Bindings ===

el.btnSamples.addEventListener('click', (ev) => {
  ev.stopPropagation();
  setSamplesOpen(!samplesOpen);
});

document.addEventListener('click', (ev) => {
  if (!samplesOpen) return;
  const target = ev.target as Node | null;
  if (target && !el.samplesPopover.contains(target) && target !== el.btnSamples) {
    setSamplesOpen(false);
  }
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && samplesOpen) {
    setSamplesOpen(false);
    el.btnSamples.focus();
  }
});

el.btnRecord.addEventListener('click', async () => {
  if (recorder.isRecording) {
    setRecordingUI(false, 'analyzing...');
    try {
      const audio = await recorder.stop();
      setRecordingUI(false, 'record');
      runAnalysis(audio, 'mic');
    } catch (err) {
      setRecordingUI(false, 'record');
      showToast(`mic error: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    player.stop();
    syncTransportUI();
    try {
      await recorder.start();
      setRecordingUI(true, 'stop 0.0s');
    } catch (err) {
      setRecordingUI(false, 'record');
      showToast(`mic unavailable: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
});

async function handleFile(file: File): Promise<void> {
  try {
    const audio = await decodeAudioFile(file);
    el.demoButtons.forEach((b) => b.classList.remove('active'));
    runAnalysis(audio, file.name);
  } catch (err) {
    showToast(`decode failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

el.fileInput.addEventListener('change', () => {
  const file = el.fileInput.files?.[0];
  if (file) handleFile(file);
  el.fileInput.value = '';
});

let dragCounter = 0;
window.addEventListener('dragenter', (ev) => {
  ev.preventDefault();
  dragCounter++;
  el.dropOverlay.classList.remove('hidden');
});
window.addEventListener('dragover', (ev) => ev.preventDefault());
window.addEventListener('dragleave', () => {
  dragCounter = Math.max(0, dragCounter - 1);
  if (dragCounter === 0) el.dropOverlay.classList.add('hidden');
});
window.addEventListener('drop', (ev) => {
  ev.preventDefault();
  dragCounter = 0;
  el.dropOverlay.classList.add('hidden');
  const file = ev.dataTransfer?.files?.[0];
  if (file) handleFile(file);
});

el.demoButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const id = btn.dataset.demo;
    const demo = DEMO_TRACKS.find((d) => d.id === id);
    if (!demo) return;
    setSamplesOpen(false);
    el.demoButtons.forEach((b) => b.classList.toggle('active', b === btn));
    modeSelection = 'auto';
    runAnalysis(demo.generate(), demo.title.toLowerCase());
  });
});

el.modeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    modeSelection = (btn.dataset.mode as ModeSelection) || 'auto';
    renderAll();
  });
});

el.notationButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    notationStyle = (btn.dataset.notation as NotationStyle) || 'roman';
    el.notationButtons.forEach((b) => b.classList.toggle('active', b === btn));
    renderChordsDom();
  });
});

el.tonicSelect.addEventListener('change', () => {
  if (!currentAnalysis || !rawHarmony) return;
  const target = Number(el.tonicSelect.value);
  let diff = ((target - rawHarmony.key.tonic) % 12 + 12) % 12;
  if (diff > 6) diff -= 12;
  transposeSemitones = diff;
  recomputeDerivedHarmony();
  renderAll();
});

el.btnTransposeDown.addEventListener('click', () => stepTranspose(-1));
el.btnTransposeUp.addEventListener('click', () => stepTranspose(1));

el.btnResetTonic.addEventListener('click', () => {
  if (!currentAnalysis || !rawHarmony) return;
  transposeSemitones = 0;
  recomputeDerivedHarmony();
  renderAll();
});

el.btnDetails.addEventListener('click', () => {
  detailsOpen = !detailsOpen;
  el.detailsPanel.classList.toggle('hidden', !detailsOpen);
  el.btnDetails.setAttribute('aria-expanded', String(detailsOpen));
  if (detailsOpen && currentAnalysis) {
    redrawCanvases(player.isPlaying ? player.getCurrentTime() : 0);
  }
});

function toggleOriginalPlayback(): void {
  if (player.activePlaybackMode === 'original') {
    player.stop();
  } else if (currentAudio) {
    player.playOriginal(currentAudio);
  }
  syncTransportUI();
}

el.btnPlayOrigP.addEventListener('click', toggleOriginalPlayback);
el.btnPlayOrigC.addEventListener('click', toggleOriginalPlayback);

el.btnPlayMidi.addEventListener('click', () => {
  if (player.activePlaybackMode === 'midi') {
    player.stop();
  } else if (currentAnalysis) {
    player.playMidiNotes(currentAnalysis.notes, currentAnalysis.durationSec);
  }
  syncTransportUI();
});

el.btnPlayChords.addEventListener('click', () => {
  if (player.activePlaybackMode === 'chords') {
    player.stop();
  } else if (currentAnalysis) {
    player.playChords(
      currentAnalysis.harmony.chords,
      currentAnalysis.durationSec,
      currentAnalysis.harmony.key.tonic
    );
  }
  syncTransportUI();
});

el.btnDownloadMid.addEventListener('click', () => {
  if (!currentAnalysis || currentAnalysis.notes.length === 0) return;
  const bytes = encodeMidi(currentAnalysis.notes, {
    bpm: 120,
    trackName: 'HAKKI Extracted Piano',
  });
  const blob = new Blob([new Uint8Array(bytes)], { type: 'audio/midi' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'hakki-piano.mid';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  showToast(`saved hakki-piano.mid (${currentAnalysis.notes.length} notes)`);
});

el.btnCopyProg.addEventListener('click', async () => {
  if (!currentAnalysis) return;
  const { key, chords } = currentAnalysis.harmony;
  const line = `I = ${key.label}: ${chords.map((c) => formatChordLabel(c).main).join(' — ')}`;
  try {
    await navigator.clipboard.writeText(line);
    showToast(`copied ${line}`);
  } catch {
    showToast(line);
  }
});

el.pianoRoll.addEventListener('click', (ev) => {
  const rect = el.pianoRoll.getBoundingClientRect();
  const x = ev.clientX - rect.left;
  const y = ev.clientY - rect.top;
  for (const hit of pianoHits) {
    if (x >= hit.x && x <= hit.x + hit.w && y >= hit.y - 3 && y <= hit.y + hit.h + 3) {
      player.auditionNote(hit.note.midi);
      showToast(`${hit.note.name} vel ${hit.note.velocity}`);
      return;
    }
  }
});

function tickLoop(): void {
  if (recorder.isRecording) {
    recorder.getWaveform(waveBuf);
    drawOscilloscope(el.scopeCanvas, waveBuf, true);
    el.recLabel.textContent = `stop ${recorder.elapsedSec.toFixed(1)}s`;
  }

  if (player.activePlaybackMode !== lastPlaybackMode) {
    syncTransportUI();
    if (!player.isPlaying && currentAnalysis) {
      redrawCanvases(0);
    }
  }

  if (player.isPlaying && currentAnalysis) {
    redrawCanvases(player.getCurrentTime());
  }

  requestAnimationFrame(tickLoop);
}
requestAnimationFrame(tickLoop);

window.addEventListener('resize', () => {
  if (currentAnalysis) redrawCanvases(player.isPlaying ? player.getCurrentTime() : 0);
});

// Boot quietly onto Royal Road without a noisy toast
const initialDemo = DEMO_TRACKS.find((d) => d.id === 'royal-road')!;
el.demoButtons.forEach((b) => b.classList.toggle('active', b.dataset.demo === 'royal-road'));
runAnalysis(initialDemo.generate(), initialDemo.title, true);
