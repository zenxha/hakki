# Council Architecture & Decisions — `projects/felt` + `shared/libs/`

> Synthesized by the HAKKI Design Council (Harmony & Math Architect, Piano Audio Engineer, UI-Craft Designer) prior to implementation.

---

## 1. ADR-001: Split `ear` and `felt` with `shared/libs/` (Rule of Two)

### Problem
`projects/ear` originally combined two conflicting mental models on one page:
1. **Audio transcription** (mic/file waveform → polyphonic MIDI piano roll, Viterbi chromagram chord detection, DSP telemetry).
2. **Symbolic harmony playback & exploration** (presets, 12-key transposition, chord playback).

This conflation produced top-bar clutter (3 chord demos masquerading as nav tabs alongside `record`, `upload`, and an idle oscilloscope) and left chord playback using bare root-position triangle oscillators.

### Decision
Follow HAKKI's **Rule of Two** (`shared/README.md`) and split cleanly into two independent web apps backed by two shared libraries:

| Path | Role |
| --- | --- |
| `projects/ear` | Focused audio-to-MIDI & audio-to-chords transcriber. Cleaned up via `ui-craft`, upgraded to the shared felt piano engine, with a 1-click `open in felt ↗` handoff (`../felt/#key=...&chords=...`). |
| `projects/felt` | Dedicated harmony, voice-leading & reharmonization workbench. Zero audio-capture or DSP chrome. |
| `shared/libs/harmony` | Zero-dependency TypeScript music theory engine: chord parser, 12-key enharmonic spelling, Roman/Nashville formatters, DP/Viterbi voice-leading optimizer, contextual extension/reharm grammar, 12 curated presets. |
| `shared/libs/piano` | Zero-dependency Web Audio felt-piano engine: instant physical-inspired felt synth + lazy background Salamander Grand Piano (CC-BY 3.0) sample upgrade + procedural warm room IR + comping rhythm engine. |

Both `projects/ear` and `projects/felt` import `@hakki/harmony` and `@hakki/piano` via `tsconfig.json` `paths` and `vite.config.ts` `resolve.alias`, preserving zero-config `npm ci && npm test && npm run build` and GitHub Pages subpath builds (`scripts/build-pages.mjs`).

---

## 2. ADR-002: Mathematical Voice-Leading Optimizer (`shared/libs/harmony`)

Every chord $C_i$ is voiced as two decoupled layers:
- **Bass** $b_i \in [28, 55]$ (`E1`–`G3`), optimized with a 1D Viterbi pass favoring stepwise/4th/5th bass motion near `F#2` (`42`) while keeping $\ge 5$ semitones below the lowest upper voice.
- **Upper structure** $\mathbf{u}_i = (u_1 < \dots < u_k) \subset [52, 79]$ (`E3`–`G5`), filtered by hard **Low-Interval Limits** (m2 $\ge$ C4, M2 $\ge$ G3, 3rds $\ge$ E3, 4th/TT $\ge$ D3).

### Voicing Styles
- **`smooth`**: 3–4 close/semi-open upper voices (guide tones + essential 5th + top tensions).
- **`drop2`**: 4-note close voicing with the 2nd-highest voice dropped an octave.
- **`shell`**: 2–3 voices (3rd + 7th guide tones + 1 color tension or root).
- **`rootless`**: Bill Evans Type A (`3–5/13–7–9`) and Type B (`7–9–3–5/13`) omitting the root from the upper hand (root stays in the bass).

### Objective & Viterbi DP
We minimize $\sum_i \phi(\mathbf{u}_i) + \sum_i \psi(\mathbf{u}_{i-1}, \mathbf{u}_i)$ (including wrap-around $\psi(\mathbf{u}_{N-1}, \mathbf{u}_0)$ when `loop: true`):

- **Unary cost** $\phi(\mathbf{u})$: quadratic centroid gravity $0.04(\bar{\mathbf{u}} - 64)^2$ (prevents cycles of fourths from drifting off the keyboard) + spread excess penalty + non-dominant minor-9th clash penalty.
- **Transition cost** $\psi(\mathbf{u}, \mathbf{v})$:
  - Voice-movement $L_1$ distance ($w = 1.0$)
  - Common-tone retention bonus ($-1.2$ per held MIDI pitch)
  - Guide-tone half-step resolution bonus ($-1.8$) and whole-step bonus ($-0.7$)
  - Voice-overlap / crossing penalty ($+2.5$)
  - Soprano leap restraint above a major 3rd ($+0.4$ per excess semitone)

With $|\mathcal{V}_i| \le 24$ candidates per chord, exact global DP (including cyclic loop optimization) executes in `< 1.5 ms` in JS and is 100% deterministic.

---

## 3. ADR-003: Contextual Extensions & Reharmonization Grammar

Rules evaluate `(prev, curr, next)` relative to `tonic` (`0..11`, unified major/minor gravity):

| Rule | Context Trigger | Musical Transform |
| --- | --- | --- |
| `dom-to-minor-alt` | `V7` or secondary dom (`III7`, `VI7`, `II7`) resolving down a 5th to a **minor** chord | Spice 2: `7(b9,b13)` · Spice 3: `7alt` |
| `dom-to-major-nat` | Dominant resolving down a 5th to a **major** chord | `9, 13` (or `7sus4(9,13)` suggestion) |
| `passing-dim` | `III → VI` (maj/dom), or whole-step root motion (`I→ii`, `IV→V`, `iii→ii`) | Passing `°7` (`#IV°7`, `bIII°7`, or split-bar chromatic `°7`) |
| `tritone-sub` | Dominant resolving down a 5th | `bII7(9,#11)` (or `bIImaj7#11` into `I`) sharing 3–7 guide tones |
| `backdoor-bVII` | `IV`/`iv` before `V` or `I`, or `V7 → I` | `bVIImaj7` before `V`, or `iv7 → bVII9` / `bVII9#11` into `I` |
| `lydian-sharp11` | Major chord on `IV`, `bII`, or `bVI` | `maj7(9,#11)` |
| `minor-color-9-11` | Minor chord on `ii`, `vi`, `i` (`9, 11`) or `iii` (`11` only, avoiding Phrygian `b9`) | Modal upper extensions |
| `minor-plagal` | `IV → I` (major) | `ivm6` / `ivm9` |
| `sec-dom-upgrade` | `iii → vi`, `vi → ii`, `ii → V` | Upgrade to secondary dominant (`III7alt`, `VI7b9`, `II9`) |

Exposed in two ways:
1. **Global Spice (`0–3`)**: `triads` → `7ths` → `color` → `reharm`.
2. **Per-chord Inspector**: clicking any chord surfaces the top 2–3 contextual swaps with one-line rationale and instant `revert`.

---

## 4. ADR-004: Keyscape-Inspired Felt Piano Engine (`shared/libs/piano`)

- **Zero binary bloat in git** (strictly respects HAKKI's `<= 10 MiB` guard).
- **Instant Hybrid Architecture**:
  - **Layer A (Immediate / Offline Fallback)**: Multi-partial inharmonic felt-piano synth (2 detuned warm `PeriodicWave` unison oscillators + stretched upper partial $f_k = f_0 k\sqrt{1 + Bk^2}$ + procedural 45 ms bandpass-filtered felt hammer thump + register-scaled exponential decay).
  - **Layer B (Lazy Background Upgrade)**: 18 minor-third anchor MP3s from **Salamander Grand Piano** (Alexander Holm, CC-BY 3.0) fetched lazily from Tone.js CDN (middle register `C3–C5` prioritized first, `≤ ±2` st pitch shift).
- **Master Chain**: Per-voice velocity-keyed felt lowpass → bench-perspective stereo panner (`-0.45..+0.45`) → procedural 1.6 s damped warm room `ConvolverNode` IR (zero audio file) → warm EQ shelves → `tanh` soft saturator → glue compressor.
- **Humanization & Comping**: Bottom-up chord roll (`14 ms` block, `38–46 ms` ballad), bass slightly ahead, top voice gently lifted; pure-TS comping scheduler (`block`, `jazz` Charleston swing, `ballad` arpeggio) with lookahead Web Audio transport.

---

## 5. ADR-005: `ui-craft` Design Principles for `projects/felt`

- **Open Nocturnal Tape Canvas**: Matches `portal` and `ear` (`#111110` canvas, `#0b0b0a` recessed OLED instrument frame, `#e2dfd6` ivory ink, hairline rules).
- **Zero Nav-Bar Clutter**: Header holds only `HAKKI / felt` on the left and a single `presets` drawer trigger on the right.
- **Single Unified Progression Strip**: Clickable chords with inline `edit` input (`F#m7 B7 Emaj7` or `IV V iii vi`) and an expandable **Contextual Chord Inspector** directly underneath when a chord is selected.
- **Live Voicing Keyboard (`C2–C6`)**: Color-coded strictly by musical role (`#c9935b` bass, `#e2dfd6` core chord tones, `#7ea8a4` color extensions) with flat hairline legend.
- **No AI-UI Clichés**: Zero static status dots (LED appears only during live playback), zero middot chains, zero nested card-in-a-card boxes, compact `copy` vs isolated `copy link`.

---

## 6. ADR-006: Strict Ionian Reference Center (`I` Is Always Ionian Major)

### Invariant
Every chord, scale degree, Roman numeral, Nashville number, key inference, and preset across `@hakki/harmony`, `projects/felt`, and `projects/ear` is defined **strictly relative to the Ionian major center `I`** (`0: I, 2: ii, 4: iii, 5: IV, 7: V, 9: vi, 11: vii°`).

We **never** switch the reference mode (e.g. treating `i` as a minor tonic), because allowing arbitrary reference modes makes every Roman numeral (such as `ii`) ambiguous across 7 different modes. Minor-key and modal progressions are always expressed relative to their relative Ionian `I`:
- Colloquial "minor ii–V–i" (`Dø7 → G7alt → Cm`) is strictly **`viiø7 → III7alt → vi`** with **`I = E♭`**.
- Colloquial "i–♭VI–♭III–♭VII" (`Am → F → C → G`) is strictly **`vi → IV → I → V`** with **`I = C`**.

Documented directly in code at `shared/libs/harmony/index.ts` (`IONIAN_REFERENCE_INVARIANT`) and enforced by `inferTonic`, `PRESETS`, and unit tests.

---

## 7. Verified Screenshots

| Desktop + Contextual Inspector | Presets Drawer | Mobile (`390px`) |
| --- | --- | --- |
| ![Felt desktop](./desktop.png) | ![Felt presets drawer](./presets.png) | ![Felt mobile](./mobile.png) |

Verification:
- `cd projects/felt && npm run typecheck && npm test && npm run build`: **2/2 test files, 18/18 tests passing**, clean Vite build.
- Live browser check (`1040×860` & `390×844`): **0** console/page errors; verified presets drawer, contextual chord inspector + voice-led keyboard illumination, 1-click tritone substitution, inline chord parser (`F#m7 B7 Emaj7` → `I = E`), `ear → felt` hash hydration, and zero horizontal overflow on mobile.
