import { circuit, fruitTrail, waspCycles, wire, SI, WI } from './build';
import { DISH_R } from '../engine/geom';
import type { LevelDef } from './types';

const steer = [wire('smell', 'walk'), wire('smellL', 'turnL'), wire('smellR', 'turnR')];

export const level5: LevelDef = {
  id: 'freeze',
  number: 5,
  title: 'Freeze',
  story: 'A wasp naps at the edge of the dish. It wakes up now and then and watches for anything that moves.',
  goal: 'Eat 3 fruits without moving while the wasp watches.',
  hint: 'The wasp sensor turns on a moment before it starts watching. Use it to hold the walk neuron down with an inhibitory wire.',
  sensors: ['smell', 'smellL', 'smellR', 'wasp'],
  muscles: ['walk', 'turnL', 'turnR'],
  maxInterneurons: 1,
  preset: circuit(steer),
  world: (rng) => {
    const fly = { x: 0, y: 0, heading: rng.range(-Math.PI, Math.PI) };
    const a = rng.range(-Math.PI, Math.PI);
    return {
      fly,
      fruits: fruitTrail(rng, fly, fly.heading, 3),
      puddles: [],
      sky: [],
      wasp: {
        x: Math.cos(a) * (DISH_R + 6),
        y: Math.sin(a) * (DISH_R + 6),
        cycles: waspCycles(rng, rng.range(1, 1.8), 60, 0.6, [1.6, 2.4], [2.2, 3.4]),
      },
    };
  },
  timeLimit: 55,
  par: 4,
  bonus: { text: 'Done in under 20 s', test: (s) => s.time < 20 },
  win: (s) => s.eaten >= 3,
  progress: (s) => ({ done: s.eaten, total: 3, unit: 'fruit' }),
  solution: circuit([...steer, wire('wasp', 'walk', SI)]),
  wrongWirings: [
    { name: 'Steering only', circuit: circuit(steer), why: 'You keep walking while it watches.' },
    {
      name: 'Weak inhibition',
      circuit: circuit([...steer, wire('wasp', 'walk', WI)]),
      why: 'A weak brake lets a few steps slip through.',
    },
  ],
};
