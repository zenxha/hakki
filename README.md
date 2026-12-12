# hakki

A creature lives in this repository. Its DNA is three lines at the top of `hakki.py`.

When you breed it, six mutant children hatch. You choose one to live on. The file then rewrites its own DNA. When you commit, the git history keeps a fossil of every ancestor.

## The creature that lives here now

<!-- hakki:alive -->
```text
        ψ          name     Hakki
    ╭───────╮      gen      0
    │  ● ●  │      genome   0102 1110 7303 1221
   ᕦ│ * ω * │ᕤ     nature   brave, round
    ╰───────╯~     parent   none, the first one
      |   |
```
<!-- /hakki:alive -->

This block changes each time a new generation hatches with `--commit`.

## Run it

You need Python 3.8 or later. The program uses only the standard library.

```bash
python3 hakki.py
```

This command shows the creature, animated, with its name, generation, and genome.

## Breed it

```bash
python3 hakki.py breed
```

The creature lays six eggs. Each child has one to three mutated genes. Type the number of the child that lives on. The other five are lost. This is artificial selection (you decide which traits survive), in the style of Richard Dawkins' biomorphs.

To commit the new generation in the same step, add `--commit`:

```bash
python3 hakki.py breed --commit
```

If you add `--auto`, a random child lives on. You can use this in scripts or CI.

## Dig up the fossils

```bash
python3 hakki.py fossils
```

This command reads every commit that changed `hakki.py`. It grows the genome from each commit and shows the full lineage from generation 0.

## Grow any genome

```bash
python3 hakki.py dna 6513270e269e0d37
```

A genome is 16 hexadecimal digits. Each digit is one gene.

| Gene | Controls | Gene | Controls |
| ---- | -------- | ---- | -------- |
| 0 | body shape | 8 | arms |
| 1 | body width | 9 | head ornament |
| 2 | body height | 10 | skin pattern |
| 3 | eye glyph | 11 | body color |
| 4 | eye count | 12 | limb color |
| 5 | mouth | 13 | tail |
| 6 | leg type | 14 | temperament |
| 7 | leg count | 15 | cheeks and name |

There are 16^16 (about 18 quintillion) possible genomes. Every one has a name, a nature, and a body.

## Breed it from GitHub

The workflow in `.github/workflows/breed.yml` runs `breed --auto --commit` and pushes the result. To start it, open the Actions tab, select "breed", and click "Run workflow". The workflow does not run on a schedule. If you want the creature to evolve each day, add a `schedule` trigger to the workflow.
