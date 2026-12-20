# Felt

Harmony, voice-leading, and reharmonization workbench on a warm felt piano.

- Enter progressions as chord symbols (`F#m7 B7 Emaj7`), Roman numerals (`IV V iii vi`), or Nashville numbers (`4 5 3m 6m`), or pick from 12 curated presets.
- Real-time DP/Viterbi voice-leading across `smooth`, `drop 2`, `shell`, and Bill Evans `rootless` voicings with Low-Interval Limits.
- Global harmonic spice (`triads` → `7ths` → `color` → `reharm`) plus per-chord contextual reharmonization suggestions, 12-key transposition, comping feels (`block`, `jazz`, `ballad`), shareable links, and `.mid` export.

## Local development

```bash
cd projects/felt
npm ci
npm run dev        # http://localhost:5173
npm test           # Harmony, voice-leading, reharm, and comping tests
npm run build      # Static subpath-safe bundle in ./dist
```
