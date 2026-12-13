import { circuit, skySchedule, wire, W, type SkyPlan } from './build';
import type { LevelDef } from './types';

const DIVES = 4;

export const level6: LevelDef = {
  id: 'false-alarm',
  number: 6,
  title: 'False alarm',
  story: 'Leaves fall, birds pass by, and once in a while one actually dives. Every jump costs energy.',
  goal: `Dodge ${DIVES} real dives. Three wasted jumps and you are too tired.`,
  hint: 'A falling leaf looms but makes no wingbeats. A passing bird beats its wings but does not loom. Only a dive does both.',
  sensors: ['loom', 'wings'],
  muscles: ['jump'],
  maxInterneurons: 2,
  preset: circuit([]),
  tiring: true,
  world: (rng) => {
    const dive: SkyPlan = { kind: 'dive', track: 1, dur: 0.7 };
    // Shuffle everything but the last dive, so every false alarm comes before the finish.
    const plans: SkyPlan[] = [
      ...rng.shuffle([
        ...Array.from({ length: DIVES - 1 }, (): SkyPlan => dive),
        ...Array.from({ length: 3 }, (): SkyPlan => ({ kind: 'leaf', dur: 0.8 })),
        ...Array.from({ length: 3 }, (): SkyPlan => ({ kind: 'flyby', dur: 1.4 })),
      ]),
      dive,
    ];
    return {
      fly: { x: 0, y: 0, heading: rng.range(-Math.PI, Math.PI) },
      fruits: [],
      puddles: [],
      sky: skySchedule(rng, plans, rng.range(1, 1.6), [0.9, 1.6]),
    };
  },
  timeLimit: 40,
  par: 2,
  bonus: { text: 'No wasted jumps', test: (s) => s.wastedJumps === 0 },
  win: (s) => s.divesSurvived >= DIVES,
  progress: (s) => ({ done: s.divesSurvived, total: DIVES, unit: 'dodged' }),
  solution: circuit([wire('loom', 'jump', W), wire('wings', 'jump', W)]),
  wrongWirings: [
    { name: 'Strong loom → jump', circuit: circuit([wire('loom', 'jump')]), why: 'Jumps at every leaf.' },
    { name: 'Strong wings → jump', circuit: circuit([wire('wings', 'jump')]), why: 'Jumps at every bird that passes.' },
    { name: 'Weak loom → jump only', circuit: circuit([wire('loom', 'jump', W)]), why: 'One weak wire never fires the jump.' },
    { name: 'Weak wings → jump only', circuit: circuit([wire('wings', 'jump', W)]), why: 'One weak wire never fires the jump.' },
  ],
};
