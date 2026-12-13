/** Board names for neurons and wire kinds, shared by the board, editor and raster. */

import { nodeKind } from '../engine/circuit';
import { MUSCLES } from '../engine/muscles';
import { SENSORS } from '../engine/sensors';
import type { MuscleId, NodeId, SensorId, WireKind } from '../engine/types';

/** Short names that fit on a phone-width board. */
export const NODE_NAMES: Record<SensorId | MuscleId, string> = {
  smell: 'smell',
  smellL: 'smell L',
  smellR: 'smell R',
  sweetL: 'sweet L',
  sweetR: 'sweet R',
  bitterL: 'bitter L',
  bitterR: 'bitter R',
  loom: 'loom',
  wings: 'wings',
  wasp: 'wasp',
  femaleL: 'her L',
  femaleR: 'her R',
  close: 'close',
  ahead: 'ahead',
  walk: 'walk',
  turnL: 'turn L',
  turnR: 'turn R',
  jump: 'jump',
  sing: 'sing',
};

export function nodeName(id: NodeId): string {
  return (NODE_NAMES as Record<string, string>)[id] ?? id;
}

export function nodeLongName(id: NodeId): string {
  const k = nodeKind(id);
  if (k === 'sensor') return SENSORS[id as SensorId].label;
  if (k === 'muscle') return MUSCLES[id as MuscleId].label;
  return `Interneuron ${id.slice(1)}`;
}

export const KIND_WORDS: Record<WireKind, string> = {
  weakExc: 'weak excite',
  strongExc: 'strong excite',
  weakInh: 'weak inhibit',
  strongInh: 'strong inhibit',
};
