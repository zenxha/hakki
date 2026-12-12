# Ear — Audio to Piano MIDI & Tonic-Relative Chords

Client-side acoustic analyzer inside the HAKKI monorepo:

- **Solo Piano detected** → Polyphonic MIDI transcription (Matching Pursuit harmonic template subtraction + steepest-slope onset alignment), interactive glowing Piano Roll, synth playback, and binary `.mid` export.
- **Full mix / non-piano detected** → Tonic & mode estimation + 72-state Viterbi/HMM chord decoder → Roman numerals relative to tonic (`IV → V → iii → vi`, `ii7 → V7 → Imaj7`, `i → ♭VI → ♭III → ♭VII`) + Chord Symbols + Nashville Numbers.
- **Interactive Harmonic Radar** → Circle-of-Fifths voicing polygon; click any pitch to re-key live.

## Run Locally

```bash
cd projects/ear
npm ci
npm run dev        # http://localhost:5173
npm test           # 20 synthetic-audio DSP, MIDI & harmony proofs
npm run build      # Static subpath-safe bundle in ./dist
```
