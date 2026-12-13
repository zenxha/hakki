import { level1 } from './l1-first-whiff';
import { level2 } from './l2-follow-your-nose';
import { level3 } from './l3-bitter-puddle';
import { level4 } from './l4-shadow-overhead';
import { level5 } from './l5-freeze';
import { level6 } from './l6-false-alarm';
import { level7 } from './l7-love-song';
import { sandbox } from './sandbox';
import type { LevelDef } from './types';

export const LEVELS: readonly LevelDef[] = [level1, level2, level3, level4, level5, level6, level7, sandbox];

export function levelById(id: string): LevelDef | undefined {
  return LEVELS.find((l) => l.id === id);
}

export type { LevelDef } from './types';
