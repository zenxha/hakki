import { ALL_MUSCLES } from '../engine/muscles';
import { ALL_SENSORS } from '../engine/sensors';
import { DISH_R } from '../engine/geom';
import { circuit, polar, skySchedule, waspCycles, type SkyPlan } from './build';
import type { LevelDef } from './types';

export const sandbox: LevelDef = {
  id: 'sandbox',
  number: 8,
  title: 'Free play',
  story: 'Everything at once, and nothing ends the run. Build a whole fly.',
  goal: 'No goal. Try things.',
  hint: 'Puddles bounce you off here, and the bird only counts its catches.',
  sensors: [...ALL_SENSORS],
  muscles: [...ALL_MUSCLES],
  maxInterneurons: 6,
  preset: circuit([]),
  sandbox: true,
  world: (rng) => {
    const kinds: SkyPlan[] = Array.from({ length: 60 }, (): SkyPlan => {
      const k = rng.pick(['dive', 'dive', 'leaf', 'flyby'] as const);
      return k === 'dive' ? { kind: k, track: 1, dur: 0.7 } : { kind: k, dur: k === 'leaf' ? 0.8 : 1.4 };
    });
    const a = rng.range(-Math.PI, Math.PI);
    return {
      fly: { x: 0, y: 40, heading: -Math.PI / 2 },
      fruits: [polar(120, rng.range(-Math.PI, 0))],
      respawnFruit: true,
      forgiving: true,
      puddles: [{ ...polar(rng.range(60, 120), rng.range(0, Math.PI)), r: 30 }],
      sky: skySchedule(rng, kinds, 8, [6, 12]),
      wasp: {
        x: Math.cos(a) * (DISH_R + 6),
        y: Math.sin(a) * (DISH_R + 6),
        cycles: waspCycles(rng, 12, 900, 0.6, [1.5, 2.5], [10, 18]),
      },
      female: { ...polar(140, rng.range(-Math.PI, Math.PI)), heading: rng.range(-Math.PI, Math.PI) },
    };
  },
  timeLimit: Infinity,
  par: 99,
  bonus: { text: 'None here', test: () => false },
  win: null,
  progress: (s) => ({ done: s.eaten, total: 0, unit: 'fruit' }),
  solution: circuit([]),
  wrongWirings: [],
};
