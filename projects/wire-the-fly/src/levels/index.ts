import { level1 } from './l1-first-whiff';
import type { LevelDef } from './types';

export const LEVELS: readonly LevelDef[] = [level1];

export function levelById(id: string): LevelDef | undefined {
  return LEVELS.find((l) => l.id === id);
}

export type { LevelDef } from './types';
