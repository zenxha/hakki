/** Every sensor and muscle id, so circuit rules don't need the full catalogs. */

import type { MuscleId, SensorId } from './types';

export const SENSOR_IDS: readonly SensorId[] = [
  'smell',
  'smellL',
  'smellR',
  'sweetL',
  'sweetR',
  'bitterL',
  'bitterR',
  'loom',
  'wings',
  'wasp',
  'femaleL',
  'femaleR',
  'close',
  'ahead',
];

export const MUSCLE_IDS: readonly MuscleId[] = ['walk', 'turnL', 'turnR', 'jump', 'sing'];

export function isSensorId(id: string): id is SensorId {
  return (SENSOR_IDS as readonly string[]).includes(id);
}

export function isMuscleId(id: string): id is MuscleId {
  return (MUSCLE_IDS as readonly string[]).includes(id);
}
