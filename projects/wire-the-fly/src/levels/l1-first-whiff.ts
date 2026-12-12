import { circuit, UP, W, wire } from './build';
import type { LevelDef } from './types';

export const level1: LevelDef = {
  id: 'first-whiff',
  number: 1,
  title: 'First whiff',
  story: 'Something ripe is sitting right in front of you. Your legs have no idea.',
  goal: 'Reach the fruit.',
  hint: 'Wire the smell sensor to walk. Tap the wire to see how strong it is: a weak wire alone never gets a neuron to fire.',
  sensors: ['smell'],
  muscles: ['walk'],
  maxInterneurons: 0,
  preset: circuit([]),
  world: (rng) => ({
    fly: { x: rng.range(-6, 6), y: 95, heading: UP },
    fruits: [{ x: rng.range(-6, 6), y: rng.range(-75, -60) }],
    puddles: [],
    sky: [],
  }),
  timeLimit: 15,
  par: 1,
  bonus: { text: 'Get there in under 5 s', test: (s) => s.time < 5 },
  win: (s) => s.eaten >= 1,
  progress: (s) => ({ done: s.eaten, total: 1, unit: 'fruit' }),
  solution: circuit([wire('smell', 'walk')]),
  wrongWirings: [
    { name: 'No wires', circuit: circuit([]), why: 'Nothing tells the legs to move.' },
    {
      name: 'Weak smell → walk',
      circuit: circuit([wire('smell', 'walk', W)]),
      why: 'One weak wire leaks away before it reaches threshold.',
    },
  ],
};
