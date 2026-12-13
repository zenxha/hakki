import { circuit, fruitTrail, skySchedule, wire, type SkyPlan } from './build';
import type { LevelDef } from './types';

const steer = [wire('smell', 'walk'), wire('smellL', 'turnL'), wire('smellR', 'turnR')];

export const level4: LevelDef = {
  id: 'shadow-overhead',
  number: 4,
  title: 'Shadow overhead',
  story: 'Lunch, again. But a bird has noticed the dish, and it keeps coming back.',
  goal: 'Eat 3 fruits without getting caught.',
  hint: 'When a shadow grows fast above you, jump. The bird loses track of you mid-dive.',
  sensors: ['smell', 'smellL', 'smellR', 'loom'],
  muscles: ['walk', 'turnL', 'turnR', 'jump'],
  maxInterneurons: 1,
  preset: circuit(steer),
  world: (rng) => {
    const fly = { x: 0, y: 0, heading: rng.range(-Math.PI, Math.PI) };
    const dives: SkyPlan[] = Array.from({ length: 12 }, () => ({ kind: 'dive', track: 1, dur: 0.7 }));
    return {
      fly,
      fruits: fruitTrail(rng, fly, fly.heading, 3),
      puddles: [],
      sky: skySchedule(rng, dives, rng.range(1.2, 2), [1.4, 2.6]),
    };
  },
  timeLimit: 45,
  par: 4,
  bonus: { text: 'Done in under 15 s', test: (s) => s.time < 15 },
  win: (s) => s.eaten >= 3,
  progress: (s) => ({ done: s.eaten, total: 3, unit: 'fruit' }),
  solution: circuit([...steer, wire('loom', 'jump')]),
  wrongWirings: [
    { name: 'No jump wire', circuit: circuit(steer), why: 'Walking is too slow to outrun a diving bird.' },
  ],
};
