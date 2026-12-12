/** Neuron model: rate-coded sensors feeding leaky integrate-and-fire cells. */

import type { WireKind } from './types';

/** Fixed timestep, seconds. */
export const DT = 0.005;
/** Sensor firing rate at full stimulus, Hz. */
export const SENSOR_MAX_RATE = 50;
/** Membrane time constant, seconds. */
export const TAU = 0.02;
export const DECAY = Math.exp(-DT / TAU);
export const THRESHOLD = 1;
export const V_RESET = 0;
export const V_FLOOR = -5;
/** Steps a cell stays silent after a spike. */
export const REFRACTORY_STEPS = 2;

export const WEIGHTS: Readonly<Record<WireKind, number>> = {
  weakExc: 0.55,
  strongExc: 1.1,
  weakInh: -0.8,
  strongInh: -3,
};

export const WIRE_KINDS: readonly WireKind[] = ['weakExc', 'strongExc', 'weakInh', 'strongInh'];

export const WIRE_LABELS: Readonly<Record<WireKind, string>> = {
  weakExc: 'weak +',
  strongExc: 'strong +',
  weakInh: 'weak −',
  strongInh: 'strong −',
};

export function isInhibitory(kind: WireKind): boolean {
  return kind === 'weakInh' || kind === 'strongInh';
}

export function isStrong(kind: WireKind): boolean {
  return kind === 'strongExc' || kind === 'strongInh';
}

/**
 * Advance a rate-coded sensor. Returns the new accumulator and whether it spiked.
 * `acc` is a phase in [0, 1); one spike per unit of accumulated drive.
 */
export function stepSensor(acc: number, stimulus: number): { acc: number; spike: boolean } {
  const s = stimulus < 0 ? 0 : stimulus > 1 ? 1 : stimulus;
  let a = acc + SENSOR_MAX_RATE * s * DT;
  if (a >= 1) {
    a -= 1;
    return { acc: a, spike: true };
  }
  return { acc: a, spike: false };
}

/**
 * Advance a LIF cell in place over arrays. `input` is the summed weight of spikes
 * delivered this step. Returns true when the cell spikes.
 */
export function stepLif(v: Float32Array, refr: Uint8Array, i: number, input: number): boolean {
  let nv = (v[i] as number) * DECAY + input;
  if (nv < V_FLOOR) nv = V_FLOOR;
  if ((refr[i] as number) > 0) {
    // Refractory: excitation is lost, but inhibition still lands.
    refr[i] = (refr[i] as number) - 1;
    v[i] = nv < V_RESET ? nv : V_RESET;
    return false;
  }
  if (nv >= THRESHOLD) {
    v[i] = V_RESET;
    refr[i] = REFRACTORY_STEPS;
    return true;
  }
  v[i] = nv;
  return false;
}
