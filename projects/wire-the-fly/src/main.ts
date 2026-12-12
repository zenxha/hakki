import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './style.css';

import { emptyCircuit, sanitizeCircuit } from './engine/circuit';
import { DT } from './engine/neurons';
import { createSim, type Sim } from './engine/sim';
import type { Circuit } from './engine/types';
import { LEVELS } from './levels';
import { scoreRun } from './levels/score';
import type { LevelDef } from './levels/types';
import {
  browserStorage,
  loadProgress,
  loadSettings,
  saveProgress,
  saveSettings,
  withCircuit,
  withStars,
  type Progress,
  type Settings,
} from './save/progress';
import { Board } from './ui/board';
import { DishView } from './ui/dish';
import { Hud } from './ui/hud';
import { $, prefersReducedMotion, starString } from './ui/dom';
import { RasterView } from './ui/raster';
import { closeDialog, showPicker, showResult } from './ui/sheets';

const LAST_LEVEL_KEY = 'wire-the-fly:v1:last-level';
const MAX_STEPS_PER_FRAME = 60;

const storage = browserStorage();
let progress: Progress = loadProgress(storage);
const settings: Settings = loadSettings(storage);

let levelIndex = 0;
let level: LevelDef = LEVELS[0] as LevelDef;
let circuit: Circuit = emptyCircuit();
let history: Circuit[] = [];
let runCount = 0;
let sim: Sim | null = null;
let running = false;
let finished = false;
let acc = 0;
let lastFrame = 0;
let resultTimer = 0;

const el = {
  levelNum: $('level-num'),
  levelTitle: $('level-title'),
  levelStars: $('level-stars'),
  btnLevels: $('btn-levels') as HTMLButtonElement,
  banner: $('dish-banner'),
  btnRun: $('btn-run') as HTMLButtonElement,
  btnReset: $('btn-reset') as HTMLButtonElement,
  btnInter: $('btn-inter') as HTMLButtonElement,
  btnUndo: $('btn-undo') as HTMLButtonElement,
  btnClear: $('btn-clear') as HTMLButtonElement,
  status: $('board-status'),
  story: $('brief-story'),
  goal: $('brief-goal'),
  hint: $('brief-hint') as HTMLDetailsElement,
  hintText: $('brief-hint-text'),
  result: $('result') as HTMLDialogElement,
  picker: $('picker') as HTMLDialogElement,
};

const dish = new DishView($('dish') as HTMLCanvasElement, prefersReducedMotion);
const hud = new Hud();
const raster = new RasterView($('raster') as HTMLCanvasElement);
const board = new Board(
  $('board'),
  $('wires') as unknown as SVGSVGElement,
  $('nodes'),
  $('wire-editor'),
  {
    onEdit: (next, message) => applyEdit(next, message),
    onStatus: (message) => setStatus(message),
  },
);

function readStars(id: string): number {
  return progress.levels[id]?.stars ?? 0;
}

function persist(): void {
  saveProgress(storage, progress);
}

function setStatus(text: string): void {
  el.status.textContent = text;
}

function seedForRun(n: number): number {
  return (n % 8) + 1;
}

/** Fresh, unstarted sim for the next run, so the dish shows what you will get. */
function preview(): void {
  window.clearTimeout(resultTimer);
  sim = createSim(level, circuit, seedForRun(runCount));
  running = false;
  finished = false;
  dish.reset();
  raster.reset(sim.nodes);
  board.clearGlow();
  el.banner.textContent = '';
  el.banner.className = 'dish-banner';
  updateControls();
  updateHud();
}

function loadLevel(index: number): void {
  levelIndex = Math.max(0, Math.min(LEVELS.length - 1, index));
  level = LEVELS[levelIndex] as LevelDef;
  const saved = progress.levels[level.id]?.circuit;
  circuit = saved ? sanitizeCircuit(level, saved) : sanitizeCircuit(level, level.preset);
  history = [];
  runCount = 0;
  try {
    storage?.setItem(LAST_LEVEL_KEY, level.id);
  } catch {
    // Storage full or blocked: progress just won't stick.
  }
  el.levelNum.textContent = level.sandbox ? '∞' : String(level.number);
  el.levelTitle.textContent = level.title;
  el.story.textContent = level.story;
  el.goal.textContent = level.goal;
  el.hintText.textContent = level.hint;
  el.hint.open = settings.hintOpen;
  document.title = `${level.title} — wire-the-fly`;
  board.set(level, circuit, false);
  setStatus(level.preset.wires.length && circuit.wires.length ? 'Some wires are already in place. Tap one to change it.' : 'Tap a sensor to start a wire.');
  preview();
}

function applyEdit(next: Circuit, message: string): void {
  if (running) return;
  history.push(circuit);
  if (history.length > 100) history.shift();
  circuit = next;
  progress = withCircuit(progress, level.id, circuit);
  persist();
  board.set(level, circuit, false);
  setStatus(message);
  preview();
}

function undo(): void {
  if (running) return;
  const prev = history.pop();
  if (!prev) return;
  circuit = prev;
  progress = withCircuit(progress, level.id, circuit);
  persist();
  board.set(level, circuit, false);
  setStatus('Undone.');
  preview();
}

function clearAll(): void {
  if (running || (circuit.wires.length === 0 && circuit.inter.length === 0)) return;
  applyEdit(emptyCircuit(), 'Cleared. Undo brings it back.');
}

function start(): void {
  closeDialog(el.result);
  board.cancel();
  if (finished || !sim || sim.stats.steps > 0) preview();
  runCount++;
  running = true;
  acc = 0;
  lastFrame = performance.now();
  board.set(level, circuit, true);
  setStatus(level.sandbox ? 'Running. Stop to rewire.' : 'Running. Watch the fly and the raster.');
  updateControls();
}

function stop(): void {
  window.clearTimeout(resultTimer);
  if (!running) return;
  running = false;
  board.set(level, circuit, false);
  setStatus('Stopped. Rewire, then run again.');
  updateControls();
}

function finish(): void {
  if (!sim) return;
  running = false;
  finished = true;
  board.set(level, circuit, false);
  const stats = sim.stats;
  const score = scoreRun(level, circuit, stats);
  const before = readStars(level.id);
  if (score.stars > before) {
    progress = withStars(progress, level.id, score.stars);
    persist();
  }
  el.banner.textContent = score.solved ? 'Solved' : stats.loseMessage;
  el.banner.className = `dish-banner show ${score.solved ? 'win' : 'lose'}`;
  setStatus(score.solved ? 'Solved. Try for more stars, or move on.' : 'Adjust the wiring and run again.');
  updateControls();
  updateHud();
  const next = levelIndex + 1 < LEVELS.length ? () => loadLevel(levelIndex + 1) : null;
  resultTimer = window.setTimeout(
    () =>
      showResult(el.result, level, circuit, stats, score, before, {
        onNext: next,
        onRetry: () => start(),
        onEdit: () => {
          preview();
          (document.querySelector('.node') as HTMLElement | null)?.focus();
        },
      }),
    prefersReducedMotion() ? 200 : 750,
  );
}

function updateControls(): void {
  el.btnRun.textContent = running ? 'Stop' : finished ? 'Run again' : 'Run';
  el.btnRun.classList.toggle('is-stop', running);
  el.btnInter.disabled = running || level.maxInterneurons === 0 || circuit.inter.length >= level.maxInterneurons;
  el.btnInter.hidden = level.maxInterneurons === 0;
  el.btnUndo.disabled = running || history.length === 0;
  el.btnClear.disabled = running || (circuit.wires.length === 0 && circuit.inter.length === 0);
  el.btnReset.disabled = running;
  document.querySelectorAll<HTMLButtonElement>('.speed-btn').forEach((b) => {
    b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === settings.speed));
  });
}

function updateHud(): void {
  const best = readStars(level.id);
  hud.update(level, circuit, sim?.stats, best);
  el.levelStars.textContent = level.sandbox ? '' : starString(best);
}

const frameSpikes = new Uint8Array(64);

function frame(now: number): void {
  const dtMs = Math.min(100, now - lastFrame);
  lastFrame = now;
  if (sim) {
    frameSpikes.fill(0);
    if (running && !sim.done) {
      acc += (dtMs / 1000) * settings.speed;
      let steps = 0;
      while (acc >= DT && steps < MAX_STEPS_PER_FRAME && !sim.done) {
        sim.step();
        acc -= DT;
        steps++;
        raster.push(sim.spikes);
        const sp = sim.spikes;
        for (let i = 0; i < sp.length && i < frameSpikes.length; i++) if (sp[i]) frameSpikes[i] = 1;
        dish.pushEvents(sim.world.events, now);
      }
      if (steps >= MAX_STEPS_PER_FRAME) acc = 0;
      updateHud();
      if (sim.done) finish();
    }
    board.flash(sim.nodes, frameSpikes, dtMs);
    dish.draw(sim.world, now);
    raster.draw();
  }
  requestAnimationFrame(frame);
}

// ----- wiring up controls -----

el.btnRun.addEventListener('click', () => (running ? stop() : start()));
el.btnReset.addEventListener('click', () => {
  if (!running) {
    preview();
    setStatus('Dish reset.');
  }
});
el.btnInter.addEventListener('click', () => board.addInter());
el.btnUndo.addEventListener('click', undo);
el.btnClear.addEventListener('click', clearAll);
el.btnLevels.addEventListener('click', () => {
  stop();
  window.clearTimeout(resultTimer);
  closeDialog(el.result);
  showPicker(el.picker, LEVELS, readStars, level.id, (i) => loadLevel(i));
});
document.querySelectorAll<HTMLButtonElement>('.speed-btn').forEach((b) => {
  b.addEventListener('click', () => {
    const v = Number(b.dataset.speed);
    if (v === 1 || v === 2 || v === 4) {
      settings.speed = v;
      saveSettings(storage, settings);
      updateControls();
    }
  });
});
el.hint.addEventListener('toggle', () => {
  settings.hintOpen = el.hint.open;
  saveSettings(storage, settings);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !el.result.open && !el.picker.open) board.cancel();
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !running) {
    e.preventDefault();
    undo();
  }
});

let startIndex = 0;
try {
  const last = storage?.getItem(LAST_LEVEL_KEY);
  const i = LEVELS.findIndex((l) => l.id === last);
  if (i >= 0) startIndex = i;
} catch {
  // ignore
}
loadLevel(startIndex);
requestAnimationFrame((t) => {
  lastFrame = t;
  frame(t);
});
