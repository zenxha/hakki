# 発揮 HAKKI

**Record a song or drop audio in the browser → extract polyphonic MIDI if it's solo piano, or tonic-relative chords (`IV → V → iii → vi`) if it's a full mix.**

100% client-side, zero runtime LLM dependencies, static GitHub Pages deploy, and quantitatively verified at every layer with synthetic audio benchmarks.

---

## Open Contribution

**This is an open group-development repository — anyone is free to contribute whatever they want.**

- Open a Pull Request against `develop` (branch-protected, CI-checked).
- Improve the core audio/MIDI/harmony engine, drop in a custom-trained ML model, add a weird harmonic visualizer, port a DSP kernel to WASM/WebGPU, or even pitch a completely standalone experiment — if two pieces spark something cool together, we'll integrate them!
- **Core rule:** Feel free to use coding agents to build/maintain the codebase, while keeping the app itself free of runtime LLM API dependencies (custom-trained local ML models via ONNX/WebGPU/WASM are very welcome!).

---

## What Works Today

| Feature | How It Works |
| --- | --- |
| **Live Capture & Upload** | Record directly from your mic with a real-time oscilloscope, drag-and-drop `.wav`/`.mp3`/`.m4a`/`.ogg`, or click one of 3 built-in synthesized demos. |
| **Multi-Resolution DSP** | Pure Radix-2 FFT with 3 matched frequency bands (`A0–B2` decimated 4× for `1.35 Hz/bin` bass precision, `C3–B4` mid-band, `C5–C8` crisp-onset treble) + automatic tuning deviation compensation (`A4 ± cents`). |
| **Solo Piano vs. Full-Mix Auto-Classifier** | Interpretable acoustic classifier (post-onset decay consistency, onset sharpness, harmonicity, high-frequency spectral flatness, sub-bass ratio) that automatically routes to Piano MIDI or Tonic Chords (with manual override). |
| **Polyphonic Piano → MIDI** | Per-frame Iterative Harmonic Template Subtraction (Matching Pursuit) removes overtone ghost notes, paired with window-agnostic steepest-slope (`argmax dA/dt`) onset alignment, re-articulation detection, interactive glowing Piano Roll, synth playback, and genuine binary `.mid` (SMF Format 0) export. |
| **Tonic & Roman-Numeral Chords** | Bass-weighted 12-bin chromagram + 72-state Viterbi/HMM chord decoder (`maj`, `min`, `7`, `maj7`, `min7`, `dim`) + Temperley/Aeolian key & functional cadence estimator (`IV → V → iii → vi`, `I → V → vi → IV`, `ii7 → V7 → Imaj7`, `i → ♭VI → ♭III → ♭VII`). Includes Roman, Chord Symbol, and Nashville Number views. |
| **Interactive Harmonic Radar** | Circle-of-Fifths geometric chord-voicing visualizer — click any pitch on the ring to manually override the tonic and re-index every Roman numeral live. |

---

## Quick Start

```bash
npm install
npm run dev          # Local studio at http://localhost:5173
npm test             # Run all 20 synthetic-audio DSP/MIDI/harmony proofs
npm run typecheck    # Strict TypeScript verification
npm run build        # Static production bundle in ./dist (~17 kB gzipped)
```

---

## Architecture & Agent-Maintainable Design

```
src/
├── types.ts              # Shared contracts (swappable for WASM / ONNX ML engines)
├── analyze.ts            # Unified pipeline + built-in demo generators
├── dsp/
│   ├── fft.ts            # Radix-2 Cooley-Tukey FFT, Hann window, 4× anti-aliased decimation
│   ├── pitchgram.ts      # 3-band 88-key Pitchgram (MIDI 21..108) + tuning estimator
│   └── chromagram.ts     # Log-compressed, overtone-cleaned 12-bin Chromagram
├── classifier/
│   └── detect.ts         # Solo piano vs. full-mix detector
├── piano/
│   ├── transcribe.ts     # Harmonic-subtraction polyphonic transcriber
│   └── midi.ts           # Pure binary SMF Format 0 encoder & decoder
├── harmony/
│   ├── chords.ts         # Viterbi/HMM chord decoder + tonic/mode estimator
│   └── roman.ts          # Roman numeral, chord symbol, & Nashville formatters + live re-keying
├── audio/
│   ├── synth.ts          # Deterministic acoustic piano & full-band mix synthesizer
│   └── io.ts             # MicRecorder, AudioFile decoder, WebAudio playback synth
└── ui/
    └── visualizers.ts    # Harmonic Radar (Circle of Fifths), Piano Roll, Chromagram, Scope
tests/
├── dsp.test.ts           # Exact DFT/Parseval, 6-octave pitch lock, +25¢ detuned test
├── classifier.test.ts    # Solo piano vs. full-mix & sustained pad proofs
├── piano.test.ts         # MIREX F1 note proofs (scales, repeats, chords, 2-hand) + .mid round-trip
├── harmony.test.ts       # Royal Road, Pop, Jazz 7ths, Minor, +5 transposition invariance proofs
└── pipeline.test.ts      # End-to-end verification of all 3 built-in demo tracks
```

---

## Ideas for Future PRs (ML · WASM · Art · Music Theory)

- **Custom-Trained ML Models (ONNX WebGPU / WASM):** Train a compact Onsets-and-Frames piano model (MAESTRO) or a chord TCN/CNN and plug it directly behind `src/piano/` or `src/harmony/` — immediately measurable against `tests/`.
- **WASM / WebGPU DSP Acceleration:** Port `src/dsp/` to Rust → `wasm32-unknown-unknown` or WGSL compute shaders for ultra-long recordings or real-time streaming chord overlays.
- **Harmonic Art Visualizers:** Tonnetz lattice, WebGL synesthesia shaders driven by chromagram & chord tension, or animated sheet-music / lead-sheet export.
- **Deeper Harmony:** Slash chords (`V/iii`), secondary dominants (`V7/vi`), tempo/beat grid quantization, and MIDI tempo-map alignment.
