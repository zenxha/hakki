/** Muscle catalog and what each spike does to the fly. */

import { MUSCLE_IDS } from './ids';
import type { MuscleId } from './types';
import { actJump, actSing, actTurn, actWalk, type WorldState } from './world';

export interface MuscleInfo {
  id: MuscleId;
  label: string;
  short: string;
  description: string;
}

export const MUSCLES: Readonly<Record<MuscleId, MuscleInfo>> = {
  walk: { id: 'walk', label: 'Walk', short: 'WK', description: 'One small step forward per spike. Not in mid-air.' },
  turnL: { id: 'turnL', label: 'Turn left', short: 'TL', description: 'A small turn to the left per spike.' },
  turnR: { id: 'turnR', label: 'Turn right', short: 'TR', description: 'A small turn to the right per spike.' },
  jump: {
    id: 'jump',
    label: 'Jump',
    short: 'JP',
    description: 'A big hop forward, then a short rest. Turns away from the wall if needed.',
  },
  sing: { id: 'sing', label: 'Sing', short: 'SG', description: 'One pulse of wing song. Short rest between pulses.' },
};

export const ALL_MUSCLES: readonly MuscleId[] = MUSCLE_IDS;

/** Apply one spike of `m`. Returns true if the fly actually stepped forward. */
export function actMuscle(w: WorldState, m: MuscleId): boolean {
  switch (m) {
    case 'walk': {
      const before = w.distance;
      actWalk(w);
      return w.distance > before;
    }
    case 'turnL':
      actTurn(w, 1);
      return false;
    case 'turnR':
      actTurn(w, -1);
      return false;
    case 'jump':
      actJump(w);
      return false;
    case 'sing':
      actSing(w);
      return false;
  }
}
