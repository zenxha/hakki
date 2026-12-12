/** Sensor catalog and stimulus functions. Every stimulus is in [0, 1]. */

import { dist, relAngle } from './geom';
import { SENSOR_IDS } from './ids';
import type { SensorId } from './types';
import type { WorldState } from './world';

export interface SensorInfo {
  id: SensorId;
  label: string;
  /** Two-to-four character tag for the board. */
  short: string;
  description: string;
}

export const SENSORS: Readonly<Record<SensorId, SensorInfo>> = {
  smell: {
    id: 'smell',
    label: 'Fruit smell',
    short: 'SM',
    description: 'Both antennae together. Stronger the closer the fruit.',
  },
  smellL: {
    id: 'smellL',
    label: 'Smell, left antenna',
    short: 'SM◂',
    description: 'Fruit smell, mostly from the left.',
  },
  smellR: {
    id: 'smellR',
    label: 'Smell, right antenna',
    short: 'SM▸',
    description: 'Fruit smell, mostly from the right.',
  },
  sweetL: {
    id: 'sweetL',
    label: 'Sweet, left',
    short: 'SW◂',
    description: 'Sugar in the air on the left side.',
  },
  sweetR: {
    id: 'sweetR',
    label: 'Sweet, right',
    short: 'SW▸',
    description: 'Sugar in the air on the right side.',
  },
  bitterL: {
    id: 'bitterL',
    label: 'Bitter, left',
    short: 'BI◂',
    description: 'Bitter puddle close by on the left. Short range.',
  },
  bitterR: {
    id: 'bitterR',
    label: 'Bitter, right',
    short: 'BI▸',
    description: 'Bitter puddle close by on the right. Short range.',
  },
  loom: {
    id: 'loom',
    label: 'Looming shadow',
    short: 'LM',
    description: 'A shadow growing fast overhead. Birds dive like this, but so do falling leaves.',
  },
  wings: {
    id: 'wings',
    label: 'Wingbeats',
    short: 'WG',
    description: 'Air pulses from big wings. A hunting bird, or one just passing over.',
  },
  wasp: {
    id: 'wasp',
    label: 'Wasp awake',
    short: 'WS',
    description: 'On while the wasp stirs and while it watches.',
  },
  femaleL: {
    id: 'femaleL',
    label: 'Her scent, left',
    short: 'HE◂',
    description: 'The female, mostly on the left.',
  },
  femaleR: {
    id: 'femaleR',
    label: 'Her scent, right',
    short: 'HE▸',
    description: 'The female, mostly on the right.',
  },
  close: {
    id: 'close',
    label: 'She is close',
    short: 'NR',
    description: 'On when she is within singing distance.',
  },
  ahead: {
    id: 'ahead',
    label: 'She is ahead',
    short: 'AH',
    description: 'On when she is right in front of you, near or far.',
  },
};

export const ALL_SENSORS: readonly SensorId[] = SENSOR_IDS;

const ODOR_LEN = 360;
/** The wasp sensor is a moderate, steady signal while it is awake. */
const WASP_LEVEL = 0.7;
const FEMALE_LEN = 320;
const BITTER_RANGE = 95;
const SIDE_PREF = (50 * Math.PI) / 180;
const BITTER_PREF = (70 * Math.PI) / 180;
const CLOSE_IN = 48;
const CLOSE_OUT = 70;
const AHEAD_IN = (10 * Math.PI) / 180;
const AHEAD_OUT = (20 * Math.PI) / 180;

/** Broad cosine tuning; side = +1 for left, -1 for right. */
function sideTune(rel: number, side: number, pref: number): number {
  return 0.5 + 0.5 * Math.cos(rel - side * pref);
}

function ramp(x: number, full: number, zero: number): number {
  if (x <= full) return 1;
  if (x >= zero) return 0;
  return (zero - x) / (zero - full);
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/** Fill `out[i]` with the stimulus of `ids[i]` for the current world. */
export function computeStimuli(w: WorldState, ids: readonly SensorId[], out: Float32Array): void {
  const f = w.fly;
  const fruit = w.fruit;
  let odor = 0;
  let odorRel = 0;
  if (fruit) {
    odor = Math.exp(-dist(f, fruit) / ODOR_LEN);
    odorRel = relAngle(f, fruit);
  }
  const fe = w.female && !w.female.gone ? w.female : null;
  let her = 0;
  let herRel = 0;
  let herDist = Infinity;
  if (fe) {
    herDist = dist(f, fe);
    her = Math.exp(-herDist / FEMALE_LEN);
    herRel = relAngle(f, fe);
  }
  const sky = w.skyState;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i] as SensorId;
    let s = 0;
    switch (id) {
      case 'smell':
        s = odor;
        break;
      case 'smellL':
      case 'sweetL':
        s = odor * sideTune(odorRel, 1, SIDE_PREF);
        break;
      case 'smellR':
      case 'sweetR':
        s = odor * sideTune(odorRel, -1, SIDE_PREF);
        break;
      case 'bitterL':
      case 'bitterR': {
        const side = id === 'bitterL' ? 1 : -1;
        for (const p of w.puddles) {
          const edge = dist(f, p) - p.r;
          const near = Math.sqrt(clamp01(1 - edge / BITTER_RANGE));
          if (near <= 0) continue;
          const tune = Math.max(0, Math.cos(relAngle(f, p) - side * BITTER_PREF));
          s += near * tune;
        }
        break;
      }
      case 'loom':
        if (sky.phase === 'dive' || sky.phase === 'leaf') s = 0.15 + 0.85 * sky.progress;
        break;
      case 'wings': {
        const e = sky.active >= 0 ? w.sky[sky.active] : undefined;
        if (e && (e.kind === 'dive' || e.kind === 'flyby')) s = 1;
        break;
      }
      case 'wasp':
        s = w.wasp && w.wasp.mode !== 'sleep' ? WASP_LEVEL : 0;
        break;
      case 'femaleL':
        s = her * sideTune(herRel, 1, SIDE_PREF);
        break;
      case 'femaleR':
        s = her * sideTune(herRel, -1, SIDE_PREF);
        break;
      case 'close':
        s = fe ? ramp(herDist, CLOSE_IN, CLOSE_OUT) : 0;
        break;
      case 'ahead':
        s = fe ? ramp(Math.abs(herRel), AHEAD_IN, AHEAD_OUT) : 0;
        break;
    }
    out[i] = clamp01(s);
  }
}
