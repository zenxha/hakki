import { wireCount } from '../engine/circuit';
import type { Circuit, Stats } from '../engine/types';
import type { LevelDef } from './types';

export interface Score {
  solved: boolean;
  underPar: boolean;
  bonus: boolean;
  stars: number;
}

/** One star each for solving, staying within par, and the bonus; the last two need a win. */
export function scoreRun(level: LevelDef, circuit: Circuit, stats: Stats): Score {
  const solved = stats.outcome === 'won';
  const underPar = solved && wireCount(circuit) <= level.par;
  const bonus = solved && level.bonus.test(stats);
  return { solved, underPar, bonus, stars: (solved ? 1 : 0) + (underPar ? 1 : 0) + (bonus ? 1 : 0) };
}
