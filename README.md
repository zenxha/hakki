# HAKKI

**An open, polyglot group lab for independent projects, creative-tech PoCs, custom-trained ML, audio tools, and interactive art.**

Anyone is free to contribute whatever they want — standalone experiments live side-by-side with zero merge conflicts, every web PoC auto-deploys under `zenxha.github.io/hakki/<slug>/`, and when two experiments spark something cool together, we integrate them.

---

## Repository Structure

```text
hakki/
├── portal/                      # Landing gallery at zenxha.github.io/hakki/
├── projects/                    # One self-contained folder per project / PoC (any language)
│   └── ear/                     # Audio → polyphonic piano MIDI & tonic-relative chords (IV V iii vi)
├── shared/                      # Opt-in shared models, datasets & libs (promoted on Rule of Two)
├── scripts/
│   ├── discover.mjs             # Manifest validator, 10 MiB binary guard & path-filtered test runner
│   └── build-pages.mjs          # Assembles portal/ + all kind="web" projects into ./dist
└── .github/workflows/
    ├── ci.yml                   # Validates manifests, binary sizes, changed-project tests & Pages build
    └── pages.yml                # Auto-deploys portal + all web projects to GitHub Pages on merge to develop
```

---

## Add a New Project (30 Seconds, Zero Merge Conflicts)

1. Branch off `develop` and create `projects/<your-slug>/` (lowercase letters, digits, hyphens).
2. Add a `hakki.json` manifest inside your folder:

```json
{
  "title": "My Experiment",
  "tagline": "One-line description shown on the HAKKI portal",
  "kind": "web",
  "status": "live",
  "tags": ["art", "wasm"],
  "install": "npm ci",
  "test": "npm test",
  "build": "npm run build",
  "dist": "dist"
}
```

- **`kind`**: `"web"` (auto-deployed to `/hakki/<slug>/`), `"ml"`, `"cli"`, or `"lab"`.
- **Static single-file HTML PoC?** Just drop `index.html` + `hakki.json` (omit `install`/`build`/`dist`) and it deploys automatically.
- **Needs a backend server?** Host it externally (Cloudflare Workers / Fly.io / Modal) and set `"url": "https://..."` in `hakki.json` so the portal links straight to it.
- **Guardrails:**
  - Use **relative paths** (`base: './'` in Vite, `./asset`) so your app works cleanly at `/hakki/<slug>/`.
  - Keep tracked files **≤ 10 MiB** (enforced by CI). Host large ML weights or audio datasets on GitHub Releases or Hugging Face Hub with a small fetch script.
  - Code can be agent-developed; apps themselves should avoid runtime LLM API dependencies (custom-trained local ML models via ONNX/WebGPU/WASM are very welcome).

3. Verify locally and open a Pull Request against `develop`:

```bash
node --test scripts/discover.test.mjs
node scripts/discover.mjs --validate --check-size --run-tests
node scripts/build-pages.mjs
```

---

## Current Projects

| Project | Kind | Description |
| --- | --- | --- |
| [`projects/ear`](./projects/ear) | `web` | Record or drop audio → extracts polyphonic `.mid` if solo piano, or tonic-relative chords (`IV → V → iii → vi`) with an interactive Circle-of-Fifths Harmonic Radar. |
| [`projects/kotoba`](./projects/kotoba) | `web` | Bilingual (`en`/`ja`) semantic puzzle lab — Centroid + Traps, Pragmatic Dials, and Quick-Draw Nuance powered by local `multilingual-e5-small` ONNX/WASM embeddings. |
