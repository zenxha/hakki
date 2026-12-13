/** Brain + world simulation loop. Deterministic for a given level, circuit and seed. */

import type { LevelDef } from '../levels/types';
import { sanitizeCircuit } from './circuit';
import { actMuscle } from './muscles';
import { DT, stepLif, stepSensor, THRESHOLD, WEIGHTS } from './neurons';
import { createRng } from './rng';
import { computeStimuli } from './sensors';
import type { Circuit, LoseReason, MuscleId, NodeId, RunResult, SensorId, Stats } from './types';
import { createWorld, stepWorld, type WorldState } from './world';

export const LOSE_MESSAGES: Readonly<Record<LoseReason, string>> = {
  puddle: 'Splash. You walked into the bitter puddle.',
  caught: 'The bird got you.',
  tired: 'Too many jumps at nothing. The fly is worn out.',
  stung: 'You moved while the wasp was watching. Ouch.',
  leftAlone: 'She left.',
  timeout: 'Out of time.',
};

export interface Sim {
  readonly level: LevelDef;
  readonly circuit: Circuit;
  readonly seed: number;
  /** Neuron order: level sensors, then interneurons, then level muscles. */
  readonly nodes: readonly NodeId[];
  readonly nSensors: number;
  readonly nInter: number;
  readonly nMuscles: number;
  readonly world: WorldState;
  /** Spikes of the step just taken (1 = spiked). */
  readonly spikes: Uint8Array;
  /** Membrane voltages after the step (sensors report their phase). */
  readonly v: Float32Array;
  /** Stimulus per sensor, indexed like level.sensors. */
  readonly stim: Float32Array;
  readonly stats: Stats;
  readonly maxSteps: number;
  done: boolean;
  step(): void;
}

interface Edge {
  src: number;
  w: number;
}

function freshStats(n: number): Stats {
  return {
    time: 0,
    steps: 0,
    eaten: 0,
    jumps: 0,
    wastedJumps: 0,
    bumps: 0,
    goodSongs: 0,
    badSongs: 0,
    distance: 0,
    divesSurvived: 0,
    caught: 0,
    closestPuddle: Infinity,
    spikeCounts: new Array<number>(n).fill(0),
    peakV: new Array<number>(n).fill(0),
    outcome: 'running',
    lose: null,
    loseMessage: '',
  };
}

export function createSim(level: LevelDef, circuitIn: Circuit, seed: number): Sim {
  const circuit = sanitizeCircuit(level, circuitIn);
  const rng = createRng(seed);
  const setup = level.world(rng.fork(1));
  const world = createWorld(setup, rng.fork(2), level.tiring ?? false);
  const phaseRng = rng.fork(3);

  const sensors = level.sensors as readonly SensorId[];
  const muscles = level.muscles as readonly MuscleId[];
  const nodes: NodeId[] = [...sensors, ...circuit.inter, ...muscles];
  const nS = sensors.length;
  const nI = circuit.inter.length;
  const nM = muscles.length;
  const n = nodes.length;
  const index = new Map<NodeId, number>();
  nodes.forEach((id, i) => index.set(id, i));

  const incoming: Edge[][] = nodes.map(() => []);
  for (const w of circuit.wires) {
    const a = index.get(w.from);
    const b = index.get(w.to);
    if (a === undefined || b === undefined) continue;
    (incoming[b] as Edge[]).push({ src: a, w: WEIGHTS[w.kind] });
  }

  const v = new Float32Array(n);
  const refr = new Uint8Array(n);
  const acc = new Float64Array(nS);
  for (let i = 0; i < nS; i++) acc[i] = phaseRng.next();
  const stim = new Float32Array(nS);
  let spikes = new Uint8Array(n);
  let prev = new Uint8Array(n);
  const stats = freshStats(n);
  const maxSteps = Number.isFinite(level.timeLimit) ? Math.round(level.timeLimit / DT) : Infinity;

  const sim: Sim = {
    level,
    circuit,
    seed,
    nodes,
    nSensors: nS,
    nInter: nI,
    nMuscles: nM,
    world,
    get spikes() {
      return spikes;
    },
    v,
    stim,
    stats,
    maxSteps,
    done: false,
    step() {
      if (sim.done) return;
      world.events.length = 0;
      // 1. Sense the world as it is now.
      computeStimuli(world, sensors, stim);
      // 2. Deliver last step's spikes and update every neuron.
      const tmp = prev;
      prev = spikes;
      spikes = tmp;
      spikes.fill(0);
      for (let i = 0; i < nS; i++) {
        const r = stepSensor(acc[i] as number, stim[i] as number);
        acc[i] = r.acc;
        v[i] = r.acc;
        if (r.spike) spikes[i] = 1;
      }
      for (let i = nS; i < n; i++) {
        let input = 0;
        for (const e of incoming[i] as Edge[]) if (prev[e.src]) input += e.w;
        if (stepLif(v, refr, i, input)) spikes[i] = 1;
        const peak = spikes[i] ? THRESHOLD : (v[i] as number);
        if (peak > (stats.peakV[i] as number)) stats.peakV[i] = peak;
      }
      for (let i = 0; i < n; i++) if (spikes[i]) stats.spikeCounts[i] = (stats.spikeCounts[i] as number) + 1;
      // 3. Muscles act on this step's spikes.
      let walked = false;
      for (let m = 0; m < nM; m++) {
        if (spikes[nS + nI + m]) {
          if (actMuscle(world, muscles[m] as MuscleId)) walked = true;
        }
      }
      // 4. The world moves on.
      stepWorld(world, walked);
      stats.steps++;
      stats.time = stats.steps * DT;
      copyCounters(world, stats);
      if (world.lose) {
        finish('lost', world.lose);
      } else if (level.win && level.win(stats)) {
        finish('won', null);
      } else if (stats.steps >= maxSteps) {
        finish('lost', 'timeout');
      }
    },
  };

  function finish(outcome: 'won' | 'lost', reason: LoseReason | null): void {
    stats.outcome = outcome;
    stats.lose = reason;
    stats.loseMessage = reason ? LOSE_MESSAGES[reason] : '';
    sim.done = true;
  }

  return sim;
}

function copyCounters(w: WorldState, s: Stats): void {
  s.eaten = w.eaten;
  s.jumps = w.jumps;
  s.wastedJumps = w.wastedJumps;
  s.bumps = w.bumps;
  s.goodSongs = w.goodSongs;
  s.badSongs = w.badSongs;
  s.distance = w.distance;
  s.divesSurvived = w.divesSurvived;
  s.caught = w.caught;
  s.closestPuddle = w.closestPuddle;
}

export interface HeadlessOptions {
  /** Record spike step indices per neuron. */
  record?: boolean;
  /** Cap for levels without a time limit (free play), seconds. */
  maxTime?: number;
}

export function runHeadless(level: LevelDef, circuit: Circuit, seed: number, opts: HeadlessOptions = {}): RunResult {
  const sim = createSim(level, circuit, seed);
  const trains: number[][] | undefined = opts.record ? sim.nodes.map(() => []) : undefined;
  const cap = Number.isFinite(sim.maxSteps) ? sim.maxSteps : Math.round((opts.maxTime ?? 60) / DT);
  while (!sim.done && sim.stats.steps < cap) {
    sim.step();
    if (trains) {
      const sp = sim.spikes;
      for (let i = 0; i < sp.length; i++) if (sp[i]) (trains[i] as number[]).push(sim.stats.steps);
    }
  }
  return { won: sim.stats.outcome === 'won', stats: sim.stats, spikeTrains: trains };
}
