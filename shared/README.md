# `shared/` — Opt-In Building Blocks

Start every new experiment completely self-contained inside `projects/<slug>/`.

Only promote a library, trained model, or dataset into `shared/` once **two or more projects** genuinely want to reuse it (**Rule of Two**):

- `shared/models/` — Compact quantized ONNX / WASM models (`<= 10 MiB`) or links/download scripts to larger weights hosted on GitHub Releases or Hugging Face.
- `shared/datasets/` — Small curated group datasets or reproducible dataset-fetch scripts.
- `shared/libs/` — Shared DSP, math, WASM, or visualization helpers.

Any change inside `shared/` automatically triggers CI tests across **all** projects in `projects/`.
