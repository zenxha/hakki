# HAKKI

A shared repo for independent experiments, small tools, audio work, custom ML, and art.

Deployed here --> https://zenxha.github.io/hakki/

Anyone can open a PR against `develop` and drop something in. Projects live side by side without stepping on each other, web builds go up automatically at `zenxha.github.io/hakki/<slug>/`, and if two pieces happen to fit together later, we can wire them up.

## Layout

```text
hakki/
├── portal/          landing index at zenxha.github.io/hakki/
├── projects/        one folder per experiment, any language
│   └── ear/         audio to piano MIDI or chords relative to I
├── shared/          models, datasets, and helpers once two projects need them
└── scripts/         manifest checks, size guard, and Pages build
```

## Adding a project

Branch off `develop`, create `projects/<slug>/` (lowercase letters, digits, or hyphens), and include a `hakki.json` file:

```json
{
  "title": "My Experiment",
  "tagline": "Short line shown on the portal.",
  "kind": "web",
  "status": "live",
  "tags": ["art", "wasm"],
  "install": "npm ci",
  "test": "npm test",
  "build": "npm run build",
  "dist": "dist"
}
```

A few notes before opening a PR:

- Set `kind` to `"web"`, `"ml"`, `"cli"`, or `"lab"`. Web projects build into `/hakki/<slug>/`.
- Plain HTML works as-is: drop `index.html` and `hakki.json` and omit `install`, `build`, and `dist`.
- If a project needs a backend, host it elsewhere and set `"url"` in `hakki.json` so the portal links to it.
- Use relative asset paths (`base: './'` in Vite, `./file`) so subpath hosting does not break.
- Projects automatically inherit the shared HAKKI favicon during the Pages build; include your own `<link rel="icon" ...>` in `index.html` to override it.
- Keep tracked files at or under 10 MiB. Put larger weights or datasets on GitHub Releases or Hugging Face with a small fetch script.
- Coding agents are fine for building the repo; keep the apps themselves free of runtime LLM API calls (local models you train yourself are welcome).

Before pushing, run the local checks:

```bash
node --test scripts/discover.test.mjs
node scripts/discover.mjs --validate --check-size --run-tests
node scripts/build-pages.mjs
```

## Projects

| Project | Kind | Notes |
| --- | --- | --- |
| [`projects/kotoba`](./projects/kotoba) | `web` | Three `en`/`ja` language puzzles — Centroid + Traps, Pragmatic Dials, Quick-Draw — scored locally via `multilingual-e5-small` (ONNX/WASM). |
| [`projects/ear`](./projects/ear) | `web` | Record or drop audio to get polyphonic `.mid` for solo piano, or chords relative to `I` (`IV — V — iii — vi`) with live transposition and felt-piano playback. |
| [`projects/felt`](./projects/felt) | `web` | Harmony, voice-leading, and reharmonization workbench with 12-key transposition, contextual extensions, presets, and a warm felt piano. |
| [`projects/creature-atlas`](./projects/creature-atlas) | `web` | Zero-asset WebGPU procedural world and fauna explorer with synthesized bio-cries and a cataloguing field atlas. |
| [`projects/ekimelo`](./projects/ekimelo) | `web` | Interactive Tokyo rail map and historic departure melody archive (44 `.mid` files) with 8 hardware synth variations and platform PA horn acoustics. |
| [`projects/railsense`](./projects/railsense) | `web` | Tokyo rail route drill: build the fastest lines and transfers between two stations, scored in real weekday timetable minutes. |
| [`projects/wire-the-fly`](./projects/wire-the-fly) | `web` | Puzzle game where you wire a fruit fly's sensor neurons to its muscles and watch spiking circuits steer it around a petri dish. |
