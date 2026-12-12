# Ear

Client-side audio analyzer for piano MIDI and tonic-relative chords.

- Solo piano recordings transcribe to polyphonic MIDI notes with a piano roll, synth playback, and `.mid` export.
- Other audio (full mixes, bands, synths) extracts chords relative to a single tonal center `I` (`IV — V — iii — vi`, `ii7 — V7 — Imaj7`, `i — ♭VI — ♭III — ♭VII`) with live transposition via `I =`.

## Local development

```bash
cd projects/ear
npm ci
npm run dev        # http://localhost:5173
npm test           # 20 synthetic-audio DSP, MIDI, and harmony tests
npm run build      # Static subpath-safe bundle in ./dist
```
