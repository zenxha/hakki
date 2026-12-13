# Wire the fly

A small puzzle game where you are the nervous system of a fruit fly. Each level drops the fly in a petri dish with a problem: find the fruit, skirt a bitter puddle, dodge a diving bird, freeze while a wasp watches, court a female. You never steer the fly yourself. You wire sensor neurons to muscle neurons (optionally through interneurons), pick each wire's strength and sign, press Run, and watch the fly, the circuit and a spike raster light up together.

Seven puzzle levels plus a free-play dish with every sensor and muscle. Up to three stars per level: solve it, stay within the wire par, and hit the level's bonus.

## Neuron model

- Fixed 5 ms timestep.
- Sensors are rate coded: each one turns a stimulus in `[0, 1]` into spikes at up to 50 Hz, with a seeded starting phase.
- Interneurons and muscles are leaky integrate-and-fire cells (τ = 20 ms, threshold 1, reset 0, 2-step refractory, floor at -5 so inhibition saturates).
- Wire weights: weak excite `+0.55`, strong excite `+1.1`, weak inhibit `-0.8`, strong inhibit `-3`. One weak wire can never fire its target on its own; two weak wires from two active sensors can, which is how you build an AND.
- Each step: deliver last step's spikes, update neurons, let muscle spikes act (step, turn, hop, sing), then advance the world.

The engine in `src/engine` is pure and deterministic (seeded mulberry32, no DOM), so the same level, wiring and seed always give the same spikes. The tests use that to check that every level's reference wiring wins on seeds 1 to 8 and that the listed wrong wirings fail.

## Local development

```bash
cd projects/wire-the-fly
npm ci
npm run dev        # http://localhost:5173
npm test           # engine, circuit, level solvability and save tests
npm run build      # static subpath-safe bundle in ./dist
```

## Layout

```text
src/
  engine/   rng, neuron model, circuit rules, dish geometry, sky / wasp / female,
            dish world, sensors, muscles, sim loop
  levels/   one file per level, plus scoring and the ordered list
  ui/       wiring board (buttons over SVG) and wire editor, dish canvas, raster,
            readouts, sheets; each with its own stylesheet
  save/     localStorage progress under wire-the-fly:v1:*
tests/      one file per area: neurons, circuit, threats, world, levels
            (solvability, wrong wirings, determinism), campaign, purity, save
```
