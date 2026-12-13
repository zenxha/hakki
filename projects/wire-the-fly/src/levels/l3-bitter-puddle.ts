import { circuit, UP, wire } from './build';
import type { LevelDef } from './types';

const steer = [wire('smell', 'walk'), wire('sweetL', 'turnL'), wire('sweetR', 'turnR')];

export const level3: LevelDef = {
  id: 'bitter-puddle',
  number: 3,
  title: 'Bitter puddle',
  story: 'Your sweet tooth already knows the way. Unfortunately the way goes straight through something bitter.',
  goal: 'Reach the fruit without touching the puddle.',
  hint: 'Bitter sensors only notice the puddle up close. Wire them across: bitter on the left should turn you right.',
  sensors: ['smell', 'sweetL', 'sweetR', 'bitterL', 'bitterR'],
  muscles: ['walk', 'turnL', 'turnR'],
  maxInterneurons: 1,
  preset: circuit(steer),
  world: (rng) => ({
    fly: { x: rng.range(-4, 4), y: 140, heading: UP + rng.range(-0.05, 0.05) },
    fruits: [{ x: rng.range(-4, 4), y: -140 }],
    puddles: [{ x: rng.sign() * rng.range(14, 22), y: rng.range(-10, 10), r: 32 }],
    sky: [],
  }),
  timeLimit: 20,
  par: 5,
  bonus: { text: 'Keep a whole body length clear of the puddle', test: (s) => s.closestPuddle >= 7 },
  win: (s) => s.eaten >= 1,
  progress: (s) => ({ done: s.eaten, total: 1, unit: 'fruit' }),
  solution: circuit([...steer, wire('bitterL', 'turnR'), wire('bitterR', 'turnL')]),
  wrongWirings: [
    { name: 'Sweet steering only', circuit: circuit(steer), why: 'The fruit is right behind the puddle.' },
    {
      name: 'Uncrossed bitter',
      circuit: circuit([...steer, wire('bitterL', 'turnL'), wire('bitterR', 'turnR')]),
      why: 'Turning toward the bitter side steers you into it.',
    },
  ],
};
