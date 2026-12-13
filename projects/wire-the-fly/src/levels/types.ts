import type { BoardSpec } from '../engine/circuit';
import type { Rng } from '../engine/rng';
import type { Circuit, MuscleId, SensorId, Stats, WorldSetup } from '../engine/types';

export interface WrongWiring {
  name: string;
  circuit: Circuit;
  why: string;
}

export interface GoalProgress {
  done: number;
  total: number;
  /** e.g. "fruit", "dives dodged". */
  unit: string;
}

export interface LevelDef extends BoardSpec {
  id: string;
  number: number;
  title: string;
  story: string;
  goal: string;
  hint: string;
  sensors: SensorId[];
  muscles: MuscleId[];
  maxInterneurons: number;
  /** Pre-placed wiring the player starts from (editable). */
  preset: Circuit;
  /** Lay out the dish for a seed. */
  world: (rng: Rng) => WorldSetup;
  /** Wasted jumps tire the fly out (false alarm level). */
  tiring?: boolean;
  /** Seconds; Infinity for free play. */
  timeLimit: number;
  /** Most wires for the second star. */
  par: number;
  bonus: { text: string; test: (s: Stats) => boolean };
  /** Null for free play: it never ends on its own. */
  win: ((s: Stats) => boolean) | null;
  progress: (s: Stats) => GoalProgress;
  solution: Circuit;
  wrongWirings: WrongWiring[];
  sandbox?: boolean;
}
