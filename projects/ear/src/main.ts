/**
 * HAKKI Ear Studio Controller
 * Focused full-width studio: mic recording, file upload, 1-click demos,
 * Piano MIDI export, and tonic-relative chords with clean inline `I = ...` transposition.
 */

import './style.css';
import type { AnalysisResult, HarmonyResult, ModeSelection, MonoAudio } from './types';
import { analyzeAudio, DEMO_TRACKS } from './analyze';
import { decodeAudioFile, MicRecorder, StudioPlayer } from './audio/io';
import { encodeMidi } from './piano/midi';
import { prefersFlats, recenterHarmony, transposeHarmony } from './harmony/roman';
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
/** Pure, orthogonal state: recordingTonic defines I in the original audio; transposeSemitones shifts output chords */
let recordingTonic = 0;
let transposeSemitones = 0;
let selectedChordIdx = -1;
let pianoHits: PianoRollHitNote[] = [];
let toastTimer: number | null = null;

const el = {
  btnRecord: document.getElementById('btn-record') as HTMLButtonElement,
  recLabel: document.getElementById('rec-label') as HTMLSpanElement,
  fileInput: document.getElementById('file-input') as HTMLInputElement,
  scopeCanvas: document.getElementById('scope-canvas') as HTMLCanvasElement,
  demoButtons: document.querySelectorAll<HTMLButtonElement>('[data-demo]'),
  modeButtons: document.querySelectorAll<HTMLButtonElement>('[data-mode]'),
  notationButtons: document.querySelectorAll<HTMLButtonElement>('[data-notation]'),
  detectedBadge: document.getElementById('detected-badge') as HTMLSpanElement,
  telemetryReason: document.getElementById('telemetry-reason') as HTMLSpanElement,
  telemetryMetrics: document.getElementById('telemetry-metrics') as HTMLDivElement,
  viewPiano: document.getElementById('view-piano') as HTMLDivElement,
  viewChords: document.getElementById('view-chords') as HTMLDivElement,
  pianoSummary: document.getElementById('piano-summary') as HTMLHeadingElement,
  pianoRoll: document.getElementById('piano-roll') as HTMLCanvasElement,
  btnPlayOrigP: document.getElementById('btn-play-orig-p') as HTMLButtonElement,
  btnPlayMidi: document.getElementById('btn-play-midi') as HTMLButtonElement,
  btnStopP: document.getElementById('btn-stop-p') as HTMLButtonElement,
  btnDownloadMid: document.getElementById('btn-download-mid') as HTMLButtonElement,
  keyHeading: document.getElementById('key-heading') as HTMLHeadingElement,
  chordsEyebrow: document.getElementById('chords-eyebrow') as HTMLDivElement,
  recordingTonicSelect: document.getElementById('recording-tonic-select') as HTMLSelectElement,
  transposeTonicSelect: document.getElementById('transpose-tonic-select') as HTMLSelectElement,
  btnTransposeDown: document.getElementById('btn-transpose-down') as HTMLButtonElement,
  btnTransposeUp: document.getElementById('btn-transpose-up') as HTMLButtonElement,
  transposeOffset: document.getElementById('transpose-offset') as HTMLSpanElement,
  btnResetTonic: document.getElementById('btn-reset-tonic') as HTMLButtonElement,
  btnPlayOrigC: document.getElementById('btn-play-orig-c') as HTMLButtonElement,
  btnPlayChords: document.getElementById('btn-play-chords') as HTMLButtonElement,
  btnStopC: document.getElementById('btn-stop-c') as HTMLButtonElement,
  btnCopyProg: document.getElementById('btn-copy-prog') as HTMLButtonElement,
  progressionHero: document.getElementById('progression-hero') as HTMLDivElement,
  chordTimeline: document.getElementById('chord-timeline') as HTMLDivElement,
  durationLabel: document.getElementById('duration-label') as HTMLSpanElement,
  chromaCanvas: document.getElementById('chroma-canvas') as HTMLCanvasElement,
  dropOverlay: document.getElementById('drop-overlay') as HTMLDivElement,
  toast: document.getElementById('toast') as HTMLDivElement,
};

function showToast(msg: string, ms = 2800): void {
  el.toast.textContent = msg;
  el.toast.classList.remove('hidden');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.toast.classList.add('hidden'), ms);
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

function recomputeDerivedHarmony(): void {
  if (!currentAnalysis || !rawHarmony) return;
  const recentered = recenterHarmony(rawHarmony, recordingTonic);
  const targetTonic = (((recordingTonic + transposeSemitones) % 12) + 12) % 12;
  const finalHarmony =
    transposeSemitones === 0 ? recentered : transposeHarmony(recentered, targetTonic);
  currentAnalysis = {
    ...currentAnalysis,
    harmony: finalHarmony,
  };
}

function runAnalysis(audio: MonoAudio, sourceLabel: string): void {
  player.stop();
  currentAudio = audio;
  selectedChordIdx = -1;
  const t0 = performance.now();
  currentAnalysis = analyzeAudio(audio, modeSelection);
  rawHarmony = currentAnalysis.harmony;
  recordingTonic = rawHarmony.key.tonic;
  transposeSemitones = 0;
  const elapsedMs = Math.round(performance.now() - t0);

  renderAll();
  const modeText =
    getEffectiveMode() === 'piano'
      ? `Piano MIDI (${currentAnalysis.notes.length} notes)`
      : `I = ${currentAnalysis.harmony.key.label} · ${currentAnalysis.harmony.progression || 'no chords'}`;
  showToast(`${sourceLabel} analyzed in ${elapsedMs}ms → ${modeText}`);
}

function renderAll(): void {
  if (!currentAnalysis) return;
  const a = currentAnalysis;
  const activeMode = getEffectiveMode();
  const cls = a.classification;

  el.modeButtons.forEach((b) => b.classList.toggle('active', b.dataset.mode === modeSelection));

  el.detectedBadge.textContent =
    cls.mode === 'piano'
      ? `AUTO: PIANO (${Math.round(cls.pianoScore * 100)}%)`
      : `AUTO: FULL MIX / CHORDS (${Math.round((1 - cls.pianoScore) * 100)}%)`;
  el.detectedBadge.classList.toggle('badge-chords', cls.mode === 'chords');
  el.telemetryReason.textContent = cls.reason;

  const f = cls.features;
  el.telemetryMetrics.innerHTML = `
    <span>decay ${(f.decayRatio * 100).toFixed(0)}%</span>
    <span>harm ${(f.harmonicity * 100).toFixed(0)}%</span>
    <span>hf-flat ${(f.highFreqFlatness * 100).toFixed(0)}%</span>
    <span>sub ${(f.subBassRatio * 100).toFixed(0)}%</span>
  `;

  el.viewPiano.classList.toggle('hidden', activeMode !== 'piano');
  el.viewChords.classList.toggle('hidden', activeMode !== 'chords');

  const lowNote = a.notes.length > 0 ? a.notes.reduce((m, n) => (n.midi < m.midi ? n : m)).name : '—';
  const highNote = a.notes.length > 0 ? a.notes.reduce((m, n) => (n.midi > m.midi ? n : m)).name : '—';
  el.pianoSummary.textContent = `${a.notes.length} notes extracted · range ${lowNote}–${highNote}`;

  const { key, chords } = a.harmony;
  const detectedChanged = rawHarmony !== null && recordingTonic !== rawHarmony.key.tonic;
  const isModified = detectedChanged || transposeSemitones !== 0;
  const transposeTag =
    transposeSemitones !== 0
      ? ` (${transposeSemitones > 0 ? '+' : ''}${transposeSemitones} st)`
      : '';

  el.keyHeading.textContent = `I = ${key.label}${transposeTag} · ${chords.length} chord${chords.length === 1 ? '' : 's'}`;
  el.chordsEyebrow.textContent = `TONIC-RELATIVE HARMONY · CONFIDENCE ${Math.round(key.confidence * 100)}%`;

  el.recordingTonicSelect.value = String(recordingTonic);
  el.transposeTonicSelect.value = String(key.tonic);
  el.transposeOffset.textContent = `${transposeSemitones > 0 ? '+' : ''}${transposeSemitones} st`;
  el.transposeOffset.classList.toggle('hidden', transposeSemitones === 0);
  el.btnResetTonic.classList.toggle('hidden', !isModified);

  const a4Hz = 440 * Math.pow(2, a.pitchgram.tuningCents / 1200);
  el.durationLabel.textContent = `${a.durationSec.toFixed(2)}s · A4 ≈ ${a4Hz.toFixed(1)} Hz (${a.pitchgram.tuningCents >= 0 ? '+' : ''}${a.pitchgram.tuningCents.toFixed(0)}¢)`;

  renderChordsDom();
  redrawCanvases(player.isPlaying ? player.getCurrentTime() : 0);
}

function renderChordsDom(): void {
  if (!currentAnalysis) return;
  const { chords } = currentAnalysis.harmony;
  const totalDur = Math.max(0.1, currentAnalysis.durationSec);

  el.progressionHero.innerHTML = '';
  el.chordTimeline.innerHTML = '';

  if (chords.length === 0) {
    el.progressionHero.innerHTML = '<span class="placeholder-text">No clear chords detected</span>';
    return;
  }

  chords.forEach((ch, idx) => {
    const { main, sub } = formatChordLabel(ch);

    if (idx > 0) {
      const arrow = document.createElement('span');
      arrow.className = 'hero-arrow';
      arrow.textContent = '→';
      el.progressionHero.appendChild(arrow);
    }

    const token = document.createElement('button');
    token.type = 'button';
    token.className = `hero-token${idx === selectedChordIdx ? ' active' : ''}`;
    token.dataset.chordIdx = String(idx);
    token.innerHTML = `<span class="hero-main">${main}</span><span class="hero-sub">${sub}</span>`;
    token.addEventListener('click', () => {
      selectedChordIdx = idx;
      player.playChords([ch], ch.endSec - ch.startSec + 0.15);
      highlightActiveChord(idx);
    });
    el.progressionHero.appendChild(token);

    const block = document.createElement('button');
    block.type = 'button';
    block.className = `timeline-block${idx === selectedChordIdx ? ' active' : ''}`;
    block.dataset.chordIdx = String(idx);
    const widthPct = Math.max(10, ((ch.endSec - ch.startSec) / totalDur) * 100);
    block.style.flex = `${widthPct} 1 0`;
    block.innerHTML = `
      <span class="tl-chord">${main}</span>
      <span class="tl-time">${ch.symbol} · ${ch.startSec.toFixed(1)}s</span>
    `;
    block.addEventListener('click', () => {
      selectedChordIdx = idx;
      player.playChords([ch], ch.endSec - ch.startSec + 0.15);
      highlightActiveChord(idx);
    });
    el.chordTimeline.appendChild(block);
  });
}

function stepTranspose(delta: number): void {
  if (!currentAnalysis || !rawHarmony) return;
  transposeSemitones = ((transposeSemitones + delta + 18) % 12) - 6; // wrap neatly into [-6, +5]
  recomputeDerivedHarmony();
  renderAll();
  const h = currentAnalysis.harmony;
  showToast(`Transposed to I = ${h.key.label}: ${h.chords.map((c) => c.symbol).join(' → ')}`);
}

function highlightActiveChord(idx: number): void {
  el.progressionHero.querySelectorAll<HTMLElement>('.hero-token').forEach((n) => {
    n.classList.toggle('active', Number(n.dataset.chordIdx) === idx);
  });
  el.chordTimeline.querySelectorAll<HTMLElement>('.timeline-block').forEach((n) => {
    n.classList.toggle('active', Number(n.dataset.chordIdx) === idx);
  });
}

function redrawCanvases(playheadSec: number): void {
  if (!currentAnalysis) return;
  const a = currentAnalysis;
  const activeMode = getEffectiveMode();
  const { key, chords } = a.harmony;

  if (playheadSec > 0) {
    const found = chords.findIndex((c) => playheadSec >= c.startSec && playheadSec <= c.endSec);
    if (found >= 0) highlightActiveChord(found);
  }

  if (activeMode === 'piano') {
    pianoHits = drawPianoRoll(el.pianoRoll, a.notes, a.durationSec, playheadSec);
  }

  drawChromagram(
    el.chromaCanvas,
    a.chromagram,
    key.tonic,
    prefersFlats(key.tonic),
    a.durationSec,
    playheadSec
  );
}

// === Event Bindings ===

el.btnRecord.addEventListener('click', async () => {
  if (recorder.isRecording) {
    el.btnRecord.classList.remove('recording');
    el.recLabel.textContent = 'ANALYZING...';
    try {
      const audio = await recorder.stop();
      el.recLabel.textContent = 'RECORD MIC';
      runAnalysis(audio, 'Mic recording');
    } catch (err) {
      el.recLabel.textContent = 'RECORD MIC';
      showToast(`Mic decode error: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    player.stop();
    try {
      await recorder.start();
      el.btnRecord.classList.add('recording');
      el.recLabel.textContent = 'STOP · 0.0s';
      showToast('Recording microphone — play piano or a song, then click STOP');
    } catch (err) {
      showToast(`Mic unavailable: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
});

async function handleFile(file: File): Promise<void> {
  try {
    showToast(`Decoding ${file.name}...`);
    const audio = await decodeAudioFile(file);
    runAnalysis(audio, file.name);
  } catch (err) {
    showToast(`Could not decode audio: ${err instanceof Error ? err.message : String(err)}`);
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
    el.demoButtons.forEach((b) => b.classList.toggle('active', b === btn));
    modeSelection = 'auto';
    runAnalysis(demo.generate(), demo.title);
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

el.recordingTonicSelect.addEventListener('change', () => {
  if (!currentAnalysis || !rawHarmony) return;
  recordingTonic = Number(el.recordingTonicSelect.value);
  recomputeDerivedHarmony();
  renderAll();
  const h = currentAnalysis.harmony;
  const recLabel = el.recordingTonicSelect.selectedOptions[0]?.textContent || h.key.label;
  showToast(`Recording I = ${recLabel} → ${h.progression}`);
});

el.transposeTonicSelect.addEventListener('change', () => {
  if (!currentAnalysis || !rawHarmony) return;
  const target = Number(el.transposeTonicSelect.value);
  let diff = ((target - recordingTonic) % 12 + 12) % 12;
  if (diff > 6) diff -= 12; // shortest signed semitone distance [-5, +6]
  transposeSemitones = diff;
  recomputeDerivedHarmony();
  renderAll();
  const h = currentAnalysis.harmony;
  showToast(`Transposed to I = ${h.key.label}: ${h.chords.map((c) => c.symbol).join(' → ')}`);
});

el.btnTransposeDown.addEventListener('click', () => stepTranspose(-1));
el.btnTransposeUp.addEventListener('click', () => stepTranspose(1));

el.btnResetTonic.addEventListener('click', () => {
  if (!currentAnalysis || !rawHarmony) return;
  recordingTonic = rawHarmony.key.tonic;
  transposeSemitones = 0;
  recomputeDerivedHarmony();
  renderAll();
  showToast(`Reset to detected I = ${rawHarmony.key.label}`);
});

el.btnPlayOrigP.addEventListener('click', () => {
  if (currentAudio) player.playOriginal(currentAudio);
});
el.btnPlayOrigC.addEventListener('click', () => {
  if (currentAudio) player.playOriginal(currentAudio);
});
el.btnPlayMidi.addEventListener('click', () => {
  if (currentAnalysis) player.playMidiNotes(currentAnalysis.notes, currentAnalysis.durationSec);
});
el.btnPlayChords.addEventListener('click', () => {
  if (currentAnalysis) {
    player.playChords(currentAnalysis.harmony.chords, currentAnalysis.durationSec);
  }
});
el.btnStopP.addEventListener('click', () => player.stop());
el.btnStopC.addEventListener('click', () => player.stop());

el.btnDownloadMid.addEventListener('click', () => {
  if (!currentAnalysis || currentAnalysis.notes.length === 0) {
    showToast('No MIDI notes to export yet');
    return;
  }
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
  showToast(`Downloaded hakki-piano.mid (${currentAnalysis.notes.length} notes, ${bytes.length} bytes)`);
});

el.btnCopyProg.addEventListener('click', async () => {
  if (!currentAnalysis) return;
  const { key, chords } = currentAnalysis.harmony;
  const line = `I = ${key.label}: ${chords.map((c) => formatChordLabel(c).main).join(' → ')}`;
  try {
    await navigator.clipboard.writeText(line);
    showToast(`Copied: ${line}`);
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
      showToast(`Note ${hit.note.name} (MIDI ${hit.note.midi}, vel ${hit.note.velocity})`);
      return;
    }
  }
});

function tickLoop(): void {
  if (recorder.isRecording) {
    recorder.getWaveform(waveBuf);
    drawOscilloscope(el.scopeCanvas, waveBuf, true);
    el.recLabel.textContent = `STOP · ${recorder.elapsedSec.toFixed(1)}s`;
  } else {
    drawOscilloscope(el.scopeCanvas, null, false);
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

const initialDemo = DEMO_TRACKS.find((d) => d.id === 'royal-road')!;
el.demoButtons.forEach((b) => b.classList.toggle('active', b.dataset.demo === 'royal-road'));
runAnalysis(initialDemo.generate(), initialDemo.title);
