import { circuit, fruitTrail, wire } from './build';
import type { LevelDef } from './types';

export const level2: LevelDef = {
  id: 'follow-your-nose',
  number: 2,
  title: 'Follow your nose',
  story: 'Three snacks, scattered around the dish. You have two antennae, one on each side. Use them.',
  goal: 'Eat 3 fruits.',
  hint: 'The left antenna smells more when the fruit is on the left. Left smell turns left, right smell turns right, and the both-antennae smell keeps you walking.',
  sensors: ['smell', 'smellL', 'smellR'],
  muscles: ['walk', 'turnL', 'turnR'],
  maxInterneurons: 1,
  preset: circuit([]),
  world: (rng) => {
    const fly = { x: 0, y: 0, heading: rng.range(-Math.PI, Math.PI) };
    return { fly, fruits: fruitTrail(rng, fly, fly.heading, 3), puddles: [], sky: [] };
  },
  timeLimit: 30,
  par: 3,
  bonus: { text: 'All three in under 12 s', test: (s) => s.time < 12 },
  win: (s) => s.eaten >= 3,
  progress: (s) => ({ done: s.eaten, total: 3, unit: 'fruit' }),
  solution: circuit([wire('smell', 'walk'), wire('smellL', 'turnL'), wire('smellR', 'turnR')]),
  wrongWirings: [
    {
      name: 'Crossed turns',
      circuit: circuit([wire('smell', 'walk'), wire('smellL', 'turnR'), wire('smellR', 'turnL')]),
      why: 'Turning away from the stronger side steers you away from the fruit.',
    },
    {
      name: 'Walk only',
      circuit: circuit([wire('smell', 'walk')]),
      why: 'Straight ahead is not where the fruit is.',
    },
  ],
};
