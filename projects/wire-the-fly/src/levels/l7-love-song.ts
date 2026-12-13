import { circuit, polar, SI, W, wire } from './build';
import type { LevelDef } from './types';

const steer = [wire('femaleL', 'turnL'), wire('femaleR', 'turnR')];
const GOAL = 30;

export const level7: LevelDef = {
  id: 'love-song',
  number: 7,
  title: 'Love song',
  story: 'She is wandering the dish. Get close, face her, and sing with your wings. Bump into her and she runs.',
  goal: `Sing ${GOAL} good song pulses: close to her and facing her.`,
  hint: 'Walk when she is ahead, stop when she is close. Sing only when she is close AND ahead: two weak wires make an AND.',
  sensors: ['femaleL', 'femaleR', 'close', 'ahead'],
  muscles: ['walk', 'turnL', 'turnR', 'sing'],
  maxInterneurons: 2,
  preset: circuit(steer),
  world: (rng) => {
    // Start on opposite sides of the dish, so you have to cross it to reach her.
    const a = rng.range(-Math.PI, Math.PI);
    const fly = { ...polar(rng.range(100, 120), a), heading: rng.range(-Math.PI, Math.PI) };
    const her = polar(rng.range(90, 110), a + Math.PI + rng.range(-0.4, 0.4));
    return { fly, fruits: [], puddles: [], sky: [], female: { ...her, heading: rng.range(-Math.PI, Math.PI) } };
  },
  timeLimit: 40,
  par: 6,
  bonus: { text: 'No bad song pulses and no bumps', test: (s) => s.badSongs === 0 && s.bumps === 0 },
  win: (s) => s.goodSongs >= GOAL,
  progress: (s) => ({ done: s.goodSongs, total: GOAL, unit: 'songs' }),
  solution: circuit([
    ...steer,
    wire('ahead', 'walk'),
    wire('close', 'walk', SI),
    wire('close', 'sing', W),
    wire('ahead', 'sing', W),
  ]),
  wrongWirings: [
    {
      name: 'No brake',
      circuit: circuit([...steer, wire('ahead', 'walk'), wire('close', 'sing', W), wire('ahead', 'sing', W)]),
      why: 'Nothing stops you when she is close, so you walk right into her.',
    },
    {
      name: 'Sing when ahead',
      circuit: circuit([...steer, wire('ahead', 'walk'), wire('close', 'walk', SI), wire('ahead', 'sing')]),
      why: 'Singing at her from across the dish counts against you.',
    },
    {
      name: 'Sing when ahead, no brake',
      circuit: circuit([...steer, wire('ahead', 'walk'), wire('ahead', 'sing')]),
      why: 'Singing from far away, then bumping into her.',
    },
    {
      name: 'Steering only',
      circuit: circuit([...steer, wire('ahead', 'walk'), wire('close', 'walk', SI)]),
      why: 'You follow her perfectly and never sing.',
    },
    {
      name: 'Sing when close',
      circuit: circuit([...steer, wire('ahead', 'walk'), wire('close', 'walk', SI), wire('close', 'sing')]),
      why: 'Singing at her back counts against you.',
    },
  ],
};
