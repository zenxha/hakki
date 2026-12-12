import { level1 } from './l1-first-whiff';
import { level2 } from './l2-follow-your-nose';
import { level3 } from './l3-bitter-puddle';
import type { LevelDef } from './types';

export const LEVELS: readonly LevelDef[] = [level1, level2, level3];

export function levelById(id: string): LevelDef | undefined {
  return LEVELS.find((l) => l.id === id);
}

export type { LevelDef } from './types';
