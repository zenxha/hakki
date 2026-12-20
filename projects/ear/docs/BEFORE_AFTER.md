# `projects/ear` — UI-Craft Audit & Before / After Record

## Before Baseline (Commit `9d0f2fe` on `develop`)

Baseline verification before refactor:
- `cd projects/ear && npm run typecheck && npm test`: **5/5 test files, 20/20 tests passing**.

### Before Screenshots
| Chords View (Before) | Piano View (Before) |
| --- | --- |
| ![Ear chords view before](./before-chords.png) | ![Ear piano view before](./before-piano.png) |

### Component-by-Component `ui-craft` Audit

| Element | Cognitive Dissonance / Clutter / AI-UI Tell | Planned Fix |
| --- | --- | --- |
| Top-right `.input-bar` (`record · upload · piano royal road ii–V–I · [scope]`) | Flattens 3 unrelated scopes (mic capture, file upload, built-in demo clips) into uniform text links; demo clips impersonate nav tabs. | Keep only `record`, `upload`, and a quiet `samples` popover trigger in the header. Move the 3 built-in sample clips into the closable popover. |
| `#rec-dot` LED on `record` | Static red dot stays lit when idle, falsely signaling a live state. | Hide `.led` when idle; show blinking red LED strictly while `recorder.isRecording === true`. |
| `#scope-canvas` | Always-visible empty black box sitting in the header when idle. | Hide when idle; reveal inline beside `stop 0.0s` only during live mic recording. |
| `#progression-hero` + `#chord-timeline` | Duplicates the exact same chord sequence twice vertically; `.tl-time` renders chord symbols instead of timestamps. | Unify into one proportional clickable chord strip + slim `6px` playhead/duration scrubber underneath. |
| `.meta-actions` & `.footbar` | Middot (`·`) chains flatten playback, copy, notation, and mode toggles into text soup; `details +` uses decorative `+`. | Replace middots with spatial grouping + hairline segmented controls (`roman \| chords \| 1–7`, `auto \| piano \| chords`); add `open in felt ↗` handoff link (`../felt/#key=...&chords=...`). |
| `StudioPlayer` audio playback | Raw triangle oscillators in root position (`48 + root`) sound harsh and MIDI-like. | Delegate MIDI & chord playback to `@hakki/piano` (Keyscape-inspired felt piano + voice-led chord playback) while keeping `synth.ts` untouched for deterministic DSP tests. |

---

## After Verification

### After Screenshots
| Chords View (After) | Piano View (After) |
| --- | --- |
| ![Ear chords view after](./chords.png) | ![Ear piano view after](./piano.png) |

### Summary of Changes
- **Header cleaned up**: Top bar now contains only `HAKKI / ear` on the left and hairline `record`, `upload`, and a closable `samples` popover on the right. The red LED and oscilloscope mount strictly while live recording is active.
- **Unified chord strip**: Merged duplicate hero + timeline into one clickable chord strip paired with a slim `6px` proportional duration/playhead scrubber.
- **Middot chains removed**: Replaced flat text-link rows with spatially grouped controls and hairline segmented toggles (`roman | chords | 1–7`, `auto | piano | chords`).
- **Felt handoff & audio upgrade**: Added `open in felt ↗` (`../felt/#key=...&chords=...`) and routed `StudioPlayer` MIDI and chord playback through `@hakki/piano` + `@hakki/harmony` voice leading (keeping `src/audio/synth.ts` untouched for deterministic DSP tests).

### Verification
- `cd projects/ear && npm run typecheck && npm test && npm run build`: **5/5 test files, 20/20 tests passing**, clean Vite build.
- Live browser check (`1040×860`): **0** console/page errors; verified `samples` popover, piano roll rendering, and `open in felt ↗` URL-hash handoff.
