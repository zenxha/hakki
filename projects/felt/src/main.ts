import './style.css';
import {
  PRESETS,
  adjustChordBeatsInMeasure,
  applySpice,
  beatsToTimeSignature,
  describeHarmonicRole,
  enforceMeasureBeats,
  formatChordSpec,
  formatChordSymbolForTonic,
  formatProgressionWithBars,
  formatRomanNumeral,
  generateIntermediatePhrase,
  getChordScale,
  getPresetById,
  normalizePitchClass,
  parseProgression,
  pitchClassName,
  prefersFlats,
  removeChordFromMeasure,
  splitChordInMeasure,
  suggestReharms,
  timeSignatureToBeats,
  tonicLabel,
  transposeChords,
  voiceProgression,
  type ChordQuality,
  type ChordSpec,
  type Measure,
  type NoteRole,
  type PhrasingLevel,
  type PitchClass,
  type Preset,
  type PresetCategory,
  type ReharmSuggestion,
  type SpiceLevel,
  type TimeSignature,
  type VoicedChord,
  type VoicingStyle,
} from '@hakki/harmony';
import {
  FeltPianoEngine,
  ProgressionPlayer,
  compileProgression,
  type CompingFeel,
  type VoicingEvent,
} from '@hakki/piano';
import { VoicingKeyboard } from './keyboard';
import { downloadMidiFile } from './midi';

type NotationMode = 'roman' | 'chords' | 'nashville';

interface ChordSlot {
  base: ChordSpec;
  override: ChordSpec[] | null;
}

interface FlatChordRef {
  slotIndex: number;
  subIndex: number;
  modified: boolean;
  chord: ChordSpec;
}

const KEY_PARSE_MAP: Record<string, PitchClass> = {
  C: 0,
  'B#': 0,
  'C#': 1,
  DB: 1,
  D: 2,
  'D#': 3,
  EB: 3,
  E: 4,
  FB: 4,
  F: 5,
  'E#': 5,
  'F#': 6,
  GB: 6,
  G: 7,
  'G#': 8,
  AB: 8,
  A: 9,
  'A#': 10,
  BB: 10,
  B: 11,
  CB: 11,
};

const DRAWER_GROUPS: ReadonlyArray<{ id: PresetCategory; label: string }> = [
  { id: 'jazz-standards', label: 'Jazz' },
  { id: 'cycles-labs', label: 'Cycles' },
  { id: 'pop-neo-soul', label: 'Pop / J-Pop / Neo-Soul' },
];

const IONIAN_DEGREE_LABELS: readonly string[] = [
  'I',
  '♭II',
  'ii',
  '♭III',
  'iii',
  'IV',
  '♯IV',
  'V',
  '♭VI',
  'vi',
  '♭VII',
  'vii',
];

const FLAT_DEGREE_SEMIS = new Set<number>([1, 3, 8, 10]);

const QUALITY_OPTIONS: ReadonlyArray<{ value: ChordQuality; label: string }> = [
  { value: 'maj', label: 'maj' },
  { value: 'min', label: 'min' },
  { value: '7', label: '7' },
  { value: 'maj7', label: 'maj7' },
  { value: 'min7', label: 'min7' },
  { value: 'm7b5', label: 'm7b5' },
  { value: 'dim7', label: 'dim7' },
  { value: 'sus4', label: 'sus4' },
  { value: '7sus4', label: '7sus4' },
  { value: '6', label: 'maj6' },
  { value: 'min6', label: 'min6' },
];

// --- DOM Elements ---
const btnPresets = document.getElementById('btn-presets') as HTMLButtonElement;
const drawerBackdrop = document.getElementById('drawer-backdrop') as HTMLDivElement;
const presetsDrawer = document.getElementById('presets-drawer') as HTMLElement;
const btnCloseDrawer = document.getElementById('btn-close-drawer') as HTMLButtonElement;
const presetsList = document.getElementById('presets-list') as HTMLDivElement;

const stripDisplay = document.getElementById('strip-display') as HTMLDivElement;
const chordStrip = document.getElementById('chord-strip') as HTMLDivElement;
const btnAddBar = document.getElementById('btn-add-bar') as HTMLButtonElement;
const btnEdit = document.getElementById('btn-edit') as HTMLButtonElement;
const stripEditor = document.getElementById('strip-editor') as HTMLFormElement;
const progressionInput = document.getElementById('progression-input') as HTMLInputElement;
const btnCancelEdit = document.getElementById('btn-cancel-edit') as HTMLButtonElement;
const editorError = document.getElementById('editor-error') as HTMLParagraphElement;

const inspector = document.getElementById('inspector') as HTMLElement;
const inspSymbol = document.getElementById('insp-symbol') as HTMLSpanElement;
const inspRoman = document.getElementById('insp-roman') as HTMLSpanElement;
const inspRole = document.getElementById('insp-role') as HTMLSpanElement;
const inspScale = document.getElementById('insp-scale') as HTMLSpanElement;
const inspRootSelect = document.getElementById('insp-root-select') as HTMLSelectElement;
const inspQualitySelect = document.getElementById('insp-quality-select') as HTMLSelectElement;
const inspBeats = document.getElementById('insp-beats') as HTMLDivElement;
const btnBeatsDown = document.getElementById('btn-beats-down') as HTMLButtonElement;
const inspBeatsVal = document.getElementById('insp-beats-val') as HTMLSpanElement;
const btnBeatsUp = document.getElementById('btn-beats-up') as HTMLButtonElement;
const btnSplitChord = document.getElementById('btn-split-chord') as HTMLButtonElement;
const btnRemoveChord = document.getElementById('btn-remove-chord') as HTMLButtonElement;
const btnRevert = document.getElementById('btn-revert') as HTMLButtonElement;
const btnCloseInspector = document.getElementById('btn-close-inspector') as HTMLButtonElement;
const inspNotes = document.getElementById('insp-notes') as HTMLDivElement;
const inspSuggestions = document.getElementById('insp-suggestions') as HTMLDivElement;

const keyboardFrame = document.getElementById('keyboard-frame') as HTMLDivElement;

const btnTonicDown = document.getElementById('btn-tonic-down') as HTMLButtonElement;
const tonicSelect = document.getElementById('tonic-select') as HTMLSelectElement;
const btnTonicUp = document.getElementById('btn-tonic-up') as HTMLButtonElement;
const btnPlay = document.getElementById('btn-play') as HTMLButtonElement;
const playLed = document.getElementById('play-led') as HTMLSpanElement;
const playLabel = document.getElementById('play-label') as HTMLSpanElement;
const btnLoop = document.getElementById('btn-loop') as HTMLButtonElement;
const btnBpmDown = document.getElementById('btn-bpm-down') as HTMLButtonElement;
const bpmValue = document.getElementById('bpm-value') as HTMLSpanElement;
const btnBpmUp = document.getElementById('btn-bpm-up') as HTMLButtonElement;
const timesigSeg = document.getElementById('timesig-seg') as HTMLDivElement;

const feelSeg = document.getElementById('feel-seg') as HTMLDivElement;
const voicingSeg = document.getElementById('voicing-seg') as HTMLDivElement;
const spiceSeg = document.getElementById('spice-seg') as HTMLDivElement;
const phraseSeg = document.getElementById('phrase-seg') as HTMLDivElement;
const notationSeg = document.getElementById('notation-seg') as HTMLDivElement;

const sourceLabel = document.getElementById('source-label') as HTMLSpanElement;
const btnCopy = document.getElementById('btn-copy') as HTMLButtonElement;
const btnCopyLink = document.getElementById('btn-copy-link') as HTMLButtonElement;
const btnExportMidi = document.getElementById('btn-export-midi') as HTMLButtonElement;
const toastEl = document.getElementById('toast') as HTMLDivElement;

// --- Audio & Keyboard ---
const piano = new FeltPianoEngine({
  masterGain: 0.85,
  reverbWet: 0.28,
  feltWarmth: 0.74,
});

const player = new ProgressionPlayer({
  engine: piano,
  bpm: 96,
  feel: 'block',
  beatsPerBar: 4,
  loop: true,
});

const keyboard = new VoicingKeyboard({
  container: keyboardFrame,
  onKeyPress(midi) {
    piano.auditionNote(midi, 0.8, 0.95);
  },
});

// Lazy Salamander Grand Piano preload on first user gesture
let preloadTriggered = false;
function triggerLazyPreload(): void {
  if (preloadTriggered) return;
  preloadTriggered = true;
  void piano.preloadSamples();
}
window.addEventListener('pointerdown', triggerLazyPreload, { once: true });
window.addEventListener('keydown', triggerLazyPreload, { once: true });

// --- Application State ---
let slots: ChordSlot[] = [];
let tonic: PitchClass = 0;
let bpm = 96;
let beatsPerBar = 4;
let loop = true;
let feel: CompingFeel = 'block';
let voicingStyle: VoicingStyle = 'smooth';
let spice: SpiceLevel = 2;
let phrasingLevel: PhrasingLevel = 'subtle';
let applySpiceGlobally = true;
let notation: NotationMode = 'roman';
let activePresetId: string | null = 'royal-road';
let sourceText = 'preset: royal road';

let flatChords: FlatChordRef[] = [];
let measures: Measure[] = [];
let voicedChords: VoicedChord[] = [];
let selectedIndex: number | null = null;
let playingIndex = -1;
let playingMeasureIndex = -1;
let playingBeatInBar = -1;
let rafId: number | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

// --- Helpers ---
function showToast(message: string): void {
  toastEl.textContent = message;
  toastEl.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.add('hidden');
  }, 1800);
}

function parseKeyParam(raw: string | null): PitchClass | null {
  if (!raw) return null;
  const norm = raw
    .trim()
    .replace(/♭/g, 'b')
    .replace(/♯/g, '#')
    .toUpperCase();
  return KEY_PARSE_MAP[norm] ?? null;
}

function toAsciiPitch(label: string): string {
  return label.replace(/♭/g, 'b').replace(/♯/g, '#');
}

function formatChordForDisplay(
  chord: ChordSpec,
  nextRoot: PitchClass | undefined,
  mode: NotationMode,
): { primary: string; secondary: string } {
  const sym = formatChordSpec(chord, tonic, 'symbol', nextRoot);
  const rom = formatChordSpec(chord, tonic, 'roman', nextRoot);
  const nash = formatChordSpec(chord, tonic, 'nashville', nextRoot);

  if (mode === 'chords') {
    return { primary: sym, secondary: rom };
  }
  if (mode === 'nashville') {
    return { primary: nash, secondary: sym };
  }
  return { primary: rom, secondary: sym };
}

function buildFlatChords(): FlatChordRef[] {
  const baseList = slots.map((s) => s.base);
  const spiced = applySpiceGlobally
    ? applySpice(baseList, tonic, spice, loop)
    : baseList;

  const out: FlatChordRef[] = [];
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    if (slot.override && slot.override.length > 0) {
      for (let j = 0; j < slot.override.length; j++) {
        out.push({
          slotIndex: i,
          subIndex: j,
          modified: true,
          chord: slot.override[j],
        });
      }
    } else {
      out.push({
        slotIndex: i,
        subIndex: 0,
        modified: false,
        chord: spiced[i],
      });
    }
  }
  return out;
}

function toVoicingEvents(voiced: readonly VoicedChord[]): VoicingEvent[] {
  const n = voiced.length;
  return voiced.map((vc, i) => {
    const hasNext = n > 1 && (loop || i + 1 < n);
    const nextVoiced = hasNext ? voiced[(i + 1) % n] : undefined;
    const phraseNotes =
      nextVoiced && phrasingLevel !== 'off'
        ? generateIntermediatePhrase(vc, nextVoiced, tonic, phrasingLevel)
        : undefined;

    return {
      bass: vc.voicing.bass,
      upper: vc.voicing.upper,
      beats: vc.chord.beats ?? beatsPerBar,
      phraseNotes: phraseNotes && phraseNotes.length > 0 ? phraseNotes : undefined,
    };
  });
}

function recomputeAndSync(recenterKeyboard = false): void {
  const rawFlat = buildFlatChords();
  const enforced = enforceMeasureBeats(
    rawFlat.map((f) => f.chord),
    beatsPerBar,
  );
  flatChords = rawFlat.map((f, i) => ({
    ...f,
    chord: enforced.chords[i],
  }));
  measures = enforced.measures;

  voicedChords = voiceProgression(enforced.chords, {
    style: voicingStyle,
    tonic,
    loop,
  });

  if (selectedIndex !== null && selectedIndex >= voicedChords.length) {
    selectedIndex = voicedChords.length > 0 ? voicedChords.length - 1 : null;
  }

  player.beatsPerBar = beatsPerBar;
  player.updateEvents(toVoicingEvents(voicedChords));
  renderStrip();
  renderInspector();
  renderKeyboardStatic(recenterKeyboard);
  renderControls();
  renderFooter();
}

function auditionChordAt(index: number): void {
  const vc = voicedChords[index];
  if (!vc) return;
  piano.stop();
  piano.playChord(vc.voicing.midi, {
    bassMidi: vc.voicing.bass,
    durationSec: 1.6,
    velocity: 0.78,
    rollMs: feel === 'ballad' ? 32 : 14,
  });
}

// --- Rendering ---
function renderStrip(): void {
  chordStrip.replaceChildren();
  const n = flatChords.length;

  for (const m of measures) {
    const barEl = document.createElement('div');
    barEl.className = 'measure-bar';
    if (m.slots.length > 1) barEl.classList.add('is-split');
    barEl.dataset.measure = String(m.index);
    barEl.setAttribute('role', 'listitem');

    const numSpan = document.createElement('span');
    numSpan.className = 'measure-num';
    numSpan.textContent = String(m.index + 1);
    barEl.appendChild(numSpan);

    const chordsRow = document.createElement('div');
    chordsRow.className = 'measure-chords';

    for (const slot of m.slots) {
      const i = slot.chordIndex;
      const ref = flatChords[i];
      if (!ref) continue;
      const nextRoot = n > 1 ? flatChords[(i + 1) % n].chord.root : undefined;
      const { primary, secondary } = formatChordForDisplay(ref.chord, nextRoot, notation);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chord-cell';
      btn.dataset.index = String(i);
      btn.style.flex = `${slot.beats} 1 0`;

      if (ref.modified) btn.classList.add('is-modified');
      if (i === selectedIndex) btn.classList.add('is-selected');
      if (i === playingIndex) btn.classList.add('is-playing');

      const mainSpan = document.createElement('span');
      mainSpan.className = 'chord-primary';
      mainSpan.textContent = primary;

      const subRow = document.createElement('span');
      subRow.className = 'chord-sub-row';

      const subSpan = document.createElement('span');
      subSpan.className = 'chord-secondary';
      subSpan.textContent = secondary;
      subRow.appendChild(subSpan);

      if (m.slots.length > 1) {
        const beatSpan = document.createElement('span');
        beatSpan.className = 'chord-beats';
        beatSpan.textContent = `${slot.beats}b`;
        subRow.appendChild(beatSpan);
      }

      btn.append(mainSpan, subRow);
      btn.addEventListener('click', () => {
        if (selectedIndex === i) {
          selectedIndex = null;
          renderStrip();
          renderInspector();
          if (!player.isPlaying) renderKeyboardStatic(false);
          return;
        }
        selectedIndex = i;
        renderStrip();
        renderInspector();
        if (!player.isPlaying) {
          renderKeyboardStatic(true);
          auditionChordAt(i);
        }
      });

      chordsRow.appendChild(btn);
    }

    barEl.appendChild(chordsRow);

    const beatRail = document.createElement('div');
    beatRail.className = 'beat-rail';
    beatRail.style.setProperty('--beats-per-bar', String(m.beatsPerBar));
    beatRail.setAttribute('aria-hidden', 'true');

    for (let b = 0; b < m.beatsPerBar; b++) {
      const tick = document.createElement('span');
      tick.className = 'beat-tick';
      tick.dataset.measure = String(m.index);
      tick.dataset.beat = String(b);
      if (m.index === playingMeasureIndex && b === playingBeatInBar) {
        tick.classList.add('is-active');
      }
      beatRail.appendChild(tick);
    }

    barEl.appendChild(beatRail);
    chordStrip.appendChild(barEl);
  }
}

function updatePlayingHighlight(
  nextChordIndex: number,
  nextMeasureIndex = -1,
  nextBeatInBar = -1,
): void {
  if (nextChordIndex !== playingIndex) {
    playingIndex = nextChordIndex;
    const cells = chordStrip.querySelectorAll<HTMLButtonElement>('.chord-cell');
    cells.forEach((cell) => {
      cell.classList.toggle('is-playing', Number(cell.dataset.index) === playingIndex);
    });
  }

  if (nextMeasureIndex !== playingMeasureIndex || nextBeatInBar !== playingBeatInBar) {
    playingMeasureIndex = nextMeasureIndex;
    playingBeatInBar = nextBeatInBar;
    const ticks = chordStrip.querySelectorAll<HTMLSpanElement>('.beat-tick');
    ticks.forEach((tick) => {
      const active =
        Number(tick.dataset.measure) === playingMeasureIndex &&
        Number(tick.dataset.beat) === playingBeatInBar;
      tick.classList.toggle('is-active', active);
    });
  }
}

function syncInspectorSelects(currentRoot: PitchClass, currentQuality: ChordQuality): void {
  inspRootSelect.replaceChildren();
  const keyPrefersFlats = prefersFlats(tonic);
  for (let semi = 0; semi < 12; semi++) {
    const pc = normalizePitchClass(tonic + semi);
    const useFlats =
      FLAT_DEGREE_SEMIS.has(semi)
        ? true
        : semi === 6
          ? false
          : keyPrefersFlats;
    const noteName = pitchClassName(pc, useFlats).replace('#', '♯');
    const opt = document.createElement('option');
    opt.value = String(pc);
    opt.textContent = `${IONIAN_DEGREE_LABELS[semi]} (${noteName})`;
    inspRootSelect.appendChild(opt);
  }
  inspRootSelect.value = String(currentRoot);

  inspQualitySelect.replaceChildren();
  let hasCurrentQuality = false;
  for (const item of QUALITY_OPTIONS) {
    const opt = document.createElement('option');
    opt.value = item.value;
    opt.textContent = item.label;
    if (item.value === currentQuality) hasCurrentQuality = true;
    inspQualitySelect.appendChild(opt);
  }
  if (!hasCurrentQuality) {
    const fallbackOpt = document.createElement('option');
    fallbackOpt.value = currentQuality;
    fallbackOpt.textContent = currentQuality;
    inspQualitySelect.appendChild(fallbackOpt);
  }
  inspQualitySelect.value = currentQuality;
}

function renderInspector(): void {
  if (selectedIndex === null || !voicedChords[selectedIndex]) {
    inspector.classList.add('hidden');
    return;
  }

  const idx = selectedIndex;
  const ref = flatChords[idx];
  const vc = voicedChords[idx];
  const nextChord =
    flatChords.length > 1 ? flatChords[(idx + 1) % flatChords.length].chord : undefined;
  const nextRoot = nextChord?.root;

  inspector.classList.remove('hidden');

  inspSymbol.textContent = formatChordSymbolForTonic(
    vc.chord.root,
    vc.chord.quality,
    tonic,
    nextRoot,
    vc.chord.tensions,
    vc.chord.isAlt,
    vc.chord.bass,
  );
  inspRoman.textContent = formatRomanNumeral(
    vc.chord.root,
    vc.chord.quality,
    tonic,
    vc.chord.tensions,
    vc.chord.isAlt,
    vc.chord.bass,
  );
  inspRole.textContent = describeHarmonicRole(vc.chord, tonic);
  inspScale.textContent = getChordScale(vc.chord, tonic, nextChord).name;

  syncInspectorSelects(vc.chord.root, vc.chord.quality);

  const chordBeats = vc.chord.beats ?? beatsPerBar;
  btnSplitChord.disabled = chordBeats < 2;
  btnSplitChord.title = btnSplitChord.disabled
    ? 'Need at least 2 beats to split'
    : 'Split chord into two within this bar';

  btnRemoveChord.disabled = flatChords.length <= 1;
  btnRemoveChord.title = btnRemoveChord.disabled
    ? 'Cannot remove the last chord'
    : 'Remove chord (merges beats into sibling or removes bar)';

  // Beat duration stepper (only shown for multi-chord measures)
  const measure = measures.find((m) => m.slots.some((s) => s.chordIndex === idx));
  if (measure && measure.slots.length > 1) {
    const localIdx = measure.slots.findIndex((s) => s.chordIndex === idx);
    const siblingLocalIdx =
      localIdx + 1 < measure.slots.length ? localIdx + 1 : localIdx - 1;
    const targetSlot = measure.slots[localIdx];
    const siblingSlot = measure.slots[siblingLocalIdx];
    const minBeat = measure.slots.length <= beatsPerBar ? 1 : 0.5;

    inspBeats.classList.remove('hidden');
    inspBeatsVal.textContent = String(targetSlot.beats);
    btnBeatsDown.disabled = targetSlot.beats <= minBeat + 1e-4;
    btnBeatsUp.disabled = siblingSlot.beats <= minBeat + 1e-4;
  } else {
    inspBeats.classList.add('hidden');
  }

  btnRevert.classList.toggle('hidden', !ref.modified);

  // Voiced notes low-to-high
  inspNotes.replaceChildren();
  const sortedNotes = [...vc.notes].sort((a, b) => a.midi - b.midi);
  for (const note of sortedNotes) {
    const nBtn = document.createElement('button');
    nBtn.type = 'button';
    nBtn.className = `voiced-note-btn role-${note.role}`;
    nBtn.title = `Audition ${note.name}`;

    const pitchSpan = document.createElement('span');
    pitchSpan.className = 'vn-pitch';
    pitchSpan.textContent = note.name;

    const degSpan = document.createElement('span');
    degSpan.className = 'vn-deg';
    degSpan.textContent = note.degree;

    nBtn.append(pitchSpan, degSpan);
    nBtn.addEventListener('click', () => {
      piano.auditionNote(note.midi, 0.8, 0.9);
    });
    inspNotes.appendChild(nBtn);
  }

  // Contextual reharm suggestions (top 3)
  inspSuggestions.replaceChildren();
  const suggestions = suggestReharms(
    flatChords.map((f) => f.chord),
    idx,
    tonic,
    loop,
  ).slice(0, 3);

  if (suggestions.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'insp-empty';
    empty.textContent = 'No contextual substitutions for this slot.';
    inspSuggestions.appendChild(empty);
    return;
  }

  for (const sug of suggestions) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'reharm-btn';

    const label = document.createElement('span');
    label.className = 'reharm-label';
    label.textContent = sug.label;

    const rationale = document.createElement('span');
    rationale.className = 'reharm-rationale';
    rationale.textContent = sug.rationale;

    card.append(label, rationale);
    card.addEventListener('click', () => applySuggestionAt(idx, sug));
    inspSuggestions.appendChild(card);
  }
}

function applySuggestionAt(flatIndex: number, suggestion: ReharmSuggestion): void {
  const ref = flatChords[flatIndex];
  if (!ref) return;
  const slot = slots[ref.slotIndex];
  if (!slot) return;

  const replacement = suggestion.replacement.map((c) => ({
    ...c,
    tensions: c.tensions ? [...c.tensions] : undefined,
  }));

  if (slot.override && slot.override.length > 1) {
    const updated = [...slot.override];
    updated.splice(ref.subIndex, 1, ...replacement);
    slot.override = updated;
  } else {
    slot.override = replacement;
  }

  recomputeAndSync(false);
  if (selectedIndex !== null && !player.isPlaying) {
    auditionChordAt(selectedIndex);
  }
}

function adjustSelectedChordBeats(deltaBeats: number): void {
  if (selectedIndex === null) return;
  const currentChords = flatChords.map((f) => f.chord);
  const adjusted = adjustChordBeatsInMeasure(
    currentChords,
    selectedIndex,
    deltaBeats,
    beatsPerBar,
  );

  let changed = false;
  for (let i = 0; i < flatChords.length; i++) {
    const nextBeats = adjusted[i].beats;
    if (nextBeats !== flatChords[i].chord.beats) {
      changed = true;
      const ref = flatChords[i];
      const slot = slots[ref.slotIndex];
      if (!slot) continue;
      if (slot.override && slot.override[ref.subIndex]) {
        slot.override[ref.subIndex] = { ...slot.override[ref.subIndex], beats: nextBeats };
      } else {
        slot.base = { ...slot.base, beats: nextBeats };
      }
    }
  }

  if (changed) {
    recomputeAndSync(false);
  }
}

function commitFlatChords(
  nextChords: readonly ChordSpec[],
  nextSelectedIndex: number | null,
): void {
  const enforced = enforceMeasureBeats(nextChords, beatsPerBar);
  slots = enforced.chords.map((c) => ({
    base: { ...c, tensions: c.tensions ? [...c.tensions] : undefined },
    override: null,
  }));
  applySpiceGlobally = false;
  activePresetId = null;
  sourceText = 'custom';
  selectedIndex =
    nextSelectedIndex !== null && enforced.chords.length > 0
      ? Math.max(0, Math.min(nextSelectedIndex, enforced.chords.length - 1))
      : null;

  recomputeAndSync(false);
  renderPresetsDrawer();
}

function updateSelectedChordSpec(patch: Partial<Pick<ChordSpec, 'root' | 'quality'>>): void {
  if (selectedIndex === null) return;
  const ref = flatChords[selectedIndex];
  if (!ref) return;
  const slot = slots[ref.slotIndex];
  if (!slot) return;

  const current = ref.chord;
  const nextQuality = patch.quality ?? current.quality;
  const qualityChanged = patch.quality !== undefined && patch.quality !== current.quality;

  const updatedChord: ChordSpec = {
    ...current,
    root: patch.root ?? current.root,
    quality: nextQuality,
    isAlt: nextQuality === '7' ? current.isAlt : undefined,
    tensions: qualityChanged
      ? undefined
      : current.tensions
        ? [...current.tensions]
        : undefined,
  };

  if (slot.override && slot.override.length > 0) {
    slot.override = slot.override.map((c, idx) =>
      idx === ref.subIndex ? updatedChord : { ...c },
    );
  } else {
    slot.override = [updatedChord];
  }

  recomputeAndSync(false);
  if (selectedIndex !== null && !player.isPlaying) {
    auditionChordAt(selectedIndex);
  }
}

function splitSelectedChord(): void {
  if (selectedIndex === null) return;
  const currentChords = flatChords.map((f) => f.chord);
  const target = currentChords[selectedIndex];
  if (!target || (target.beats ?? beatsPerBar) < 2) return;

  const nextChords = splitChordInMeasure(currentChords, selectedIndex, beatsPerBar);
  commitFlatChords(nextChords, selectedIndex + 1);
  if (selectedIndex !== null && !player.isPlaying) {
    auditionChordAt(selectedIndex);
  }
}

function removeSelectedChord(): void {
  if (selectedIndex === null || flatChords.length <= 1) return;
  const currentChords = flatChords.map((f) => f.chord);
  const nextChords = removeChordFromMeasure(currentChords, selectedIndex, beatsPerBar);
  const nextIdx = Math.min(selectedIndex, nextChords.length - 1);
  commitFlatChords(nextChords, nextIdx);
  if (selectedIndex !== null && !player.isPlaying) {
    auditionChordAt(selectedIndex);
  }
}

function appendNewBar(): void {
  const currentChords = flatChords.map((f) => f.chord);
  const newChord: ChordSpec = {
    root: tonic,
    quality: spice === 0 ? 'maj' : 'maj7',
    beats: beatsPerBar,
  };
  commitFlatChords([...currentChords, newChord], currentChords.length);
  if (selectedIndex !== null && !player.isPlaying) {
    auditionChordAt(selectedIndex);
  }
}

function renderKeyboardStatic(recenter: boolean): void {
  if (player.isPlaying) return;
  const targetIdx = selectedIndex !== null ? selectedIndex : 0;
  const vc = voicedChords[targetIdx];
  if (!vc) {
    keyboard.setActiveNotes([]);
    return;
  }
  keyboard.setActiveNotes(vc.notes.map((n) => ({ midi: n.midi, role: n.role })));
  if (recenter && vc.notes.length > 0) {
    const avg = vc.notes.reduce((sum, n) => sum + n.midi, 0) / vc.notes.length;
    keyboard.centerAroundMidi(avg);
  }
}

function renderControls(): void {
  tonicSelect.value = String(tonic);
  bpmValue.textContent = `${bpm} bpm`;

  btnLoop.classList.toggle('active', loop);
  btnLoop.setAttribute('aria-pressed', String(loop));

  btnPlay.classList.toggle('is-playing', player.isPlaying);
  playLed.classList.toggle('hidden', !player.isPlaying);
  playLabel.textContent = player.isPlaying ? 'stop' : 'play';

  const currentTimeSig = beatsToTimeSignature(beatsPerBar);
  timesigSeg.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((b) => {
    const active = b.dataset.timesig === currentTimeSig;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });

  feelSeg.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((b) => {
    const active = b.dataset.feel === feel;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });

  voicingSeg.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((b) => {
    const active = b.dataset.voicing === voicingStyle;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });

  spiceSeg.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((b) => {
    const active = applySpiceGlobally && Number(b.dataset.spice) === spice;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });

  phraseSeg.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((b) => {
    const active = b.dataset.phrase === phrasingLevel;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });

  notationSeg.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((b) => {
    const active = b.dataset.notation === notation;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });
}

function renderFooter(): void {
  sourceLabel.textContent = sourceText;
}

function renderPresetsDrawer(): void {
  presetsList.replaceChildren();

  for (const group of DRAWER_GROUPS) {
    const items = PRESETS.filter((p) => p.category === group.id);
    if (items.length === 0) continue;

    const section = document.createElement('div');
    section.className = 'preset-group';

    const heading = document.createElement('div');
    heading.className = 'preset-group-label';
    heading.textContent = group.label;
    section.appendChild(heading);

    for (const preset of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-item';
      if (preset.id === activePresetId) btn.classList.add('active');

      const name = document.createElement('span');
      name.className = 'preset-item-name';
      name.textContent = preset.name;

      const prog = document.createElement('span');
      prog.className = 'preset-item-prog';
      prog.textContent = preset.progression
        .replace(/\|/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      btn.append(name, prog);
      btn.addEventListener('click', () => {
        loadPreset(preset);
        closeDrawer();
      });

      section.appendChild(btn);
    }

    presetsList.appendChild(section);
  }
}

// --- Playback Loop ---
function startPlaybackSync(): void {
  if (rafId !== null) cancelAnimationFrame(rafId);

  const tick = () => {
    const state = player.getPlaybackState();
    if (!state.isPlaying) {
      rafId = null;
      updatePlayingHighlight(-1, -1, -1);
      renderControls();
      renderKeyboardStatic(false);
      return;
    }

    updatePlayingHighlight(
      state.activeChordIndex,
      state.activeMeasureIndex,
      state.activeBeatInBar,
    );

    const vc = voicedChords[state.activeChordIndex];
    if (vc) {
      const roleByMidi = new Map<number, NoteRole>();
      for (const n of vc.notes) roleByMidi.set(n.midi, n.role);

      const phraseSet = new Set<number>(state.activePhraseMidis);
      const displayNotes = new Map<number, NoteRole>();

      if (state.activeMidis.length > 0) {
        for (const midi of state.activeMidis) {
          displayNotes.set(
            midi,
            phraseSet.has(midi) ? 'ext' : (roleByMidi.get(midi) ?? 'core'),
          );
        }
      } else {
        for (const n of vc.notes) {
          displayNotes.set(n.midi, n.role);
        }
      }

      for (const midi of state.activePhraseMidis) {
        displayNotes.set(midi, 'ext');
      }

      keyboard.setActiveNotes(
        Array.from(displayNotes.entries()).map(([midi, role]) => ({ midi, role })),
      );
    }

    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);
}

function togglePlayback(): void {
  if (player.isPlaying) {
    player.stop();
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    updatePlayingHighlight(-1, -1, -1);
    renderControls();
    renderKeyboardStatic(false);
  } else {
    if (voicedChords.length === 0) return;
    player.bpm = bpm;
    player.feel = feel;
    player.beatsPerBar = beatsPerBar;
    player.loop = loop;
    player.updateEvents(toVoicingEvents(voicedChords));
    player.play();
    renderControls();
    startPlaybackSync();
  }
}

// --- Loaders ---
function loadPreset(preset: Preset): void {
  const wasPlaying = player.isPlaying;
  if (wasPlaying) player.stop();

  tonic = preset.defaultTonic;
  bpm = preset.defaultTempo;
  beatsPerBar = preset.beatsPerBar ?? 4;
  voicingStyle = preset.defaultStyle;
  spice = preset.defaultSpice;
  applySpiceGlobally = true;
  activePresetId = preset.id;
  sourceText = `preset: ${preset.name.toLowerCase()}`;
  selectedIndex = null;

  const enforced = enforceMeasureBeats(preset.chords, beatsPerBar);
  slots = enforced.chords.map((c) => ({
    base: { ...c, tensions: c.tensions ? [...c.tensions] : undefined },
    override: null,
  }));

  player.bpm = bpm;
  player.beatsPerBar = beatsPerBar;
  recomputeAndSync(true);
  renderPresetsDrawer();

  if (wasPlaying) {
    player.play();
    renderControls();
    startPlaybackSync();
  }
}

function hydrateFromHash(): boolean {
  const rawHash = window.location.hash.replace(/^#/, '');
  if (!rawHash) return false;

  const params = new URLSearchParams(rawHash);
  const chordsParam = params.get('chords');
  if (!chordsParam) return false;

  const keyParam = parseKeyParam(params.get('key'));
  const cleanedInput = chordsParam.replace(/,/g, ' ').trim();
  if (!cleanedInput) return false;

  const parsed = parseProgression(cleanedInput, {
    tonic: keyParam ?? undefined,
    beatsPerBar,
  });

  if (parsed.chords.length === 0) return false;

  if (player.isPlaying) {
    player.stop();
    updatePlayingHighlight(-1, -1, -1);
  }

  tonic = keyParam ?? parsed.tonic;
  applySpiceGlobally = false;
  activePresetId = null;
  selectedIndex = null;

  const isFromEar =
    params.get('from') === 'ear' ||
    params.get('src') === 'ear' ||
    document.referrer.toLowerCase().includes('/ear');
  sourceText = isFromEar ? 'from ear' : 'custom';

  const enforced = enforceMeasureBeats(parsed.chords, beatsPerBar);
  slots = enforced.chords.map((c) => ({
    base: { ...c, tensions: c.tensions ? [...c.tensions] : undefined },
    override: null,
  }));

  recomputeAndSync(true);
  renderPresetsDrawer();
  return true;
}

// --- Inline Progression Editor ---
function openEditor(): void {
  const style = notation === 'chords' ? 'symbol' : notation;
  const currentLine = formatProgressionWithBars(
    flatChords.map((f) => f.chord),
    tonic,
    style,
    beatsPerBar,
  );

  progressionInput.value = currentLine;
  editorError.classList.add('hidden');
  editorError.textContent = '';
  stripDisplay.classList.add('hidden');
  stripEditor.classList.remove('hidden');
  progressionInput.focus();
  progressionInput.select();
}

function closeEditor(): void {
  stripEditor.classList.add('hidden');
  stripDisplay.classList.remove('hidden');
  editorError.classList.add('hidden');
}

function applyEditorInput(): void {
  const raw = progressionInput.value.trim();
  if (!raw) {
    editorError.textContent = 'Enter at least one chord symbol or Roman numeral.';
    editorError.classList.remove('hidden');
    return;
  }

  const parsed = parseProgression(raw, { tonic, beatsPerBar });
  if (parsed.errors.length > 0) {
    editorError.textContent = parsed.errors[0];
    editorError.classList.remove('hidden');
    return;
  }
  if (parsed.chords.length === 0) {
    editorError.textContent = 'No recognizable chords found.';
    editorError.classList.remove('hidden');
    return;
  }

  // If user typed absolute chord symbols, infer tonic automatically for natural Roman display
  if (parsed.inputMode === 'symbol') {
    const inferred = parseProgression(raw, { beatsPerBar });
    tonic = inferred.tonic;
  }

  const enforced = enforceMeasureBeats(parsed.chords, beatsPerBar);
  slots = enforced.chords.map((c) => ({
    base: { ...c, tensions: c.tensions ? [...c.tensions] : undefined },
    override: null,
  }));

  applySpiceGlobally = false;
  activePresetId = null;
  sourceText = 'custom';
  selectedIndex = null;

  closeEditor();
  recomputeAndSync(true);
  renderPresetsDrawer();
}

// --- Drawer ---
function openDrawer(): void {
  renderPresetsDrawer();
  drawerBackdrop.classList.remove('hidden');
  presetsDrawer.classList.remove('hidden');
  btnPresets.setAttribute('aria-expanded', 'true');
  btnCloseDrawer.focus();
}

function closeDrawer(): void {
  drawerBackdrop.classList.add('hidden');
  presetsDrawer.classList.add('hidden');
  btnPresets.setAttribute('aria-expanded', 'false');
}

// --- Transpose ---
function setTonic(nextTonic: PitchClass): void {
  const norm = normalizePitchClass(nextTonic);
  if (norm === tonic) return;

  const prevTonic = tonic;
  tonic = norm;
  slots = slots.map((slot) => ({
    base: transposeChords([slot.base], prevTonic, norm)[0],
    override: slot.override ? transposeChords(slot.override, prevTonic, norm) : null,
  }));

  recomputeAndSync(false);
}

// --- Init Tonic Select ---
for (let pc = 0; pc < 12; pc++) {
  const opt = document.createElement('option');
  opt.value = String(pc);
  opt.textContent = tonicLabel(pc);
  tonicSelect.appendChild(opt);
}

// --- Event Wiring ---
btnPresets.addEventListener('click', openDrawer);
btnCloseDrawer.addEventListener('click', closeDrawer);
drawerBackdrop.addEventListener('click', closeDrawer);

btnAddBar.addEventListener('click', appendNewBar);
btnEdit.addEventListener('click', openEditor);
btnCancelEdit.addEventListener('click', closeEditor);
stripEditor.addEventListener('submit', (e) => {
  e.preventDefault();
  applyEditorInput();
});

inspRootSelect.addEventListener('change', () => {
  updateSelectedChordSpec({ root: normalizePitchClass(Number(inspRootSelect.value)) });
});
inspQualitySelect.addEventListener('change', () => {
  updateSelectedChordSpec({ quality: inspQualitySelect.value as ChordQuality });
});
btnSplitChord.addEventListener('click', splitSelectedChord);
btnRemoveChord.addEventListener('click', removeSelectedChord);

btnCloseInspector.addEventListener('click', () => {
  selectedIndex = null;
  renderStrip();
  renderInspector();
  if (!player.isPlaying) renderKeyboardStatic(false);
});

btnRevert.addEventListener('click', () => {
  if (selectedIndex === null) return;
  const ref = flatChords[selectedIndex];
  if (!ref) return;
  slots[ref.slotIndex].override = null;
  selectedIndex = ref.slotIndex;
  recomputeAndSync(false);
  if (!player.isPlaying && selectedIndex !== null) {
    auditionChordAt(selectedIndex);
  }
});

btnBeatsDown.addEventListener('click', () => adjustSelectedChordBeats(-1));
btnBeatsUp.addEventListener('click', () => adjustSelectedChordBeats(1));

btnTonicDown.addEventListener('click', () => setTonic(normalizePitchClass(tonic - 1)));
btnTonicUp.addEventListener('click', () => setTonic(normalizePitchClass(tonic + 1)));
tonicSelect.addEventListener('change', () => {
  setTonic(normalizePitchClass(Number(tonicSelect.value)));
});

btnPlay.addEventListener('click', togglePlayback);

btnLoop.addEventListener('click', () => {
  loop = !loop;
  player.loop = loop;
  recomputeAndSync(false);
});

btnBpmDown.addEventListener('click', () => {
  bpm = Math.max(40, bpm - 4);
  player.bpm = bpm;
  renderControls();
});

btnBpmUp.addEventListener('click', () => {
  bpm = Math.min(220, bpm + 4);
  player.bpm = bpm;
  renderControls();
});

timesigSeg.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-timesig]');
  if (!btn) return;
  const nextSig = btn.dataset.timesig as TimeSignature;
  const nextBeats = timeSignatureToBeats(nextSig);
  if (nextBeats === beatsPerBar) return;
  beatsPerBar = nextBeats;
  player.beatsPerBar = beatsPerBar;
  recomputeAndSync(false);
});

feelSeg.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-feel]');
  if (!btn) return;
  const next = btn.dataset.feel as CompingFeel;
  if (next === feel) return;
  feel = next;
  player.feel = feel;
  renderControls();
});

voicingSeg.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-voicing]');
  if (!btn) return;
  const next = btn.dataset.voicing as VoicingStyle;
  if (next === voicingStyle) return;
  voicingStyle = next;
  recomputeAndSync(false);
  if (!player.isPlaying && selectedIndex !== null) {
    auditionChordAt(selectedIndex);
  }
});

spiceSeg.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-spice]');
  if (!btn) return;
  const next = Number(btn.dataset.spice) as SpiceLevel;
  if (applySpiceGlobally && next === spice) return;
  spice = next;
  applySpiceGlobally = true;
  recomputeAndSync(false);
  if (!player.isPlaying && selectedIndex !== null) {
    auditionChordAt(selectedIndex);
  }
});

phraseSeg.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-phrase]');
  if (!btn) return;
  const next = btn.dataset.phrase as PhrasingLevel;
  if (next === phrasingLevel) return;
  phrasingLevel = next;
  recomputeAndSync(false);
});

notationSeg.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-notation]');
  if (!btn) return;
  const next = btn.dataset.notation as NotationMode;
  if (next === notation) return;
  notation = next;
  renderStrip();
  renderControls();
});

// Footer actions
btnCopy.addEventListener('click', async () => {
  const style = notation === 'chords' ? 'symbol' : notation;
  const line = flatChords
    .map((f, i) => {
      const nextRoot =
        flatChords.length > 1
          ? flatChords[(i + 1) % flatChords.length].chord.root
          : undefined;
      return formatChordSpec(f.chord, tonic, style, nextRoot);
    })
    .join('  ');
  const text = `${line}  (I = ${tonicLabel(tonic)})`;
  try {
    await navigator.clipboard.writeText(text);
    showToast('copied chords');
  } catch {
    showToast(text);
  }
});

btnCopyLink.addEventListener('click', async () => {
  const keyStr = toAsciiPitch(tonicLabel(tonic));
  const csv = flatChords
    .map((f, i) => {
      const nextRoot =
        flatChords.length > 1
          ? flatChords[(i + 1) % flatChords.length].chord.root
          : undefined;
      return toAsciiPitch(formatChordSpec(f.chord, tonic, 'symbol', nextRoot));
    })
    .join(',');

  const hash = `#key=${encodeURIComponent(keyStr)}&chords=${encodeURIComponent(csv)}`;
  const url = `${window.location.origin}${window.location.pathname}${hash}`;
  window.history.replaceState(null, '', hash);

  try {
    await navigator.clipboard.writeText(url);
    showToast('copied link');
  } catch {
    showToast('link updated in address bar');
  }
});

btnExportMidi.addEventListener('click', () => {
  if (voicedChords.length === 0) return;
  const compiled = compileProgression(toVoicingEvents(voicedChords), {
    bpm,
    feel,
    beatsPerBar,
  });
  const slug = activePresetId ?? 'felt-progression';
  const keySlug = toAsciiPitch(tonicLabel(tonic)).toLowerCase().replace('#', 'sharp');
  downloadMidiFile(compiled.notes, bpm, `${slug}-${keySlug}.mid`);
  showToast('exported .mid');
});

// Global keyboard shortcuts
window.addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement | null;
  const inInput =
    target?.tagName === 'INPUT' ||
    target?.tagName === 'TEXTAREA' ||
    target?.tagName === 'SELECT';

  if (e.key === 'Escape') {
    if (!presetsDrawer.classList.contains('hidden')) {
      closeDrawer();
      return;
    }
    if (!stripEditor.classList.contains('hidden')) {
      closeEditor();
      return;
    }
    if (selectedIndex !== null) {
      selectedIndex = null;
      renderStrip();
      renderInspector();
      if (!player.isPlaying) renderKeyboardStatic(false);
    }
    return;
  }

  if (e.code === 'Space' && !inInput && target?.tagName !== 'BUTTON') {
    e.preventDefault();
    togglePlayback();
  }
});

window.addEventListener('hashchange', () => {
  hydrateFromHash();
});

// --- Boot ---
if (!hydrateFromHash()) {
  const defaultPreset = getPresetById('royal-road') ?? PRESETS[0];
  loadPreset(defaultPreset);
}
