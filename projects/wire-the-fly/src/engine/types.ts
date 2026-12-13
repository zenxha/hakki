/** Shared engine types. No DOM. */

export type SensorId =
  | 'smell'
  | 'smellL'
  | 'smellR'
  | 'sweetL'
  | 'sweetR'
  | 'bitterL'
  | 'bitterR'
  | 'loom'
  | 'wings'
  | 'wasp'
  | 'femaleL'
  | 'femaleR'
  | 'close'
  | 'ahead';

export type MuscleId = 'walk' | 'turnL' | 'turnR' | 'jump' | 'sing';

/** Interneuron ids look like "i1", "i2", ... */
export type InterId = `i${number}`;

export type NodeId = SensorId | MuscleId | InterId;

export type NodeKind = 'sensor' | 'inter' | 'muscle';

export type WireKind = 'weakExc' | 'strongExc' | 'weakInh' | 'strongInh';

export interface Wire {
  from: NodeId;
  to: NodeId;
  kind: WireKind;
}

export interface Circuit {
  /** Interneurons placed on the board, in creation order. */
  inter: InterId[];
  wires: Wire[];
}

export interface Vec {
  x: number;
  y: number;
}

export interface Puddle extends Vec {
  r: number;
}

export type SkyEventKind = 'dive' | 'leaf' | 'flyby';

/** Something overhead. Real dives have a tracking half and a diving half. */
export interface SkyEvent {
  kind: SkyEventKind;
  /** Start time, seconds. */
  start: number;
  /** For dives: shadow tracking duration before the dive. For leaves/flybys: 0. */
  track: number;
  /** Duration of the looming/dive (dive, leaf) or the pass (flyby). */
  dur: number;
  /** Direction the shadow drifts in from (radians), cosmetic plus flyby path. */
  angle: number;
}

/** One wasp cycle: it stirs at `stir`, watches from `watch` to `end`. */
export interface WaspCycle {
  stir: number;
  watch: number;
  end: number;
}

/** Everything a level needs to lay out the dish for one seed. */
export interface WorldSetup {
  fly: Vec & { heading: number };
  /** Fruit queue: one is on the dish at a time, the next appears when it's eaten. */
  fruits: Vec[];
  /** Sandbox: keep spawning fruit at random places after the queue runs out. */
  respawnFruit?: boolean;
  puddles: Puddle[];
  /** Sandbox: puddles bounce the fly instead of ending the run. */
  forgiving?: boolean;
  sky: SkyEvent[];
  wasp?: { x: number; y: number; cycles: WaspCycle[] };
  female?: Vec & { heading: number };
}

export type LoseReason = 'puddle' | 'caught' | 'tired' | 'stung' | 'leftAlone' | 'timeout';

export type Outcome = 'running' | 'won' | 'lost';

export interface Stats {
  time: number;
  steps: number;
  eaten: number;
  jumps: number;
  wastedJumps: number;
  bumps: number;
  goodSongs: number;
  badSongs: number;
  /** Distance walked (not jumped), units. */
  distance: number;
  divesSurvived: number;
  /** Sandbox only: times the bird got you without ending the run. */
  caught: number;
  /** Closest the fly came to a puddle's edge, units (Infinity without puddles). */
  closestPuddle: number;
  /** Indexed like the sim's neuron list. */
  spikeCounts: number[];
  peakV: number[];
  outcome: Outcome;
  lose: LoseReason | null;
  loseMessage: string;
}

export interface RunResult {
  won: boolean;
  stats: Stats;
  /** Spike step indices per neuron, only when recording was requested. */
  spikeTrains?: number[][];
}
