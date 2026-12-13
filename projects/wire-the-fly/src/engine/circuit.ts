/** Circuit validation and immutable edit helpers. */

import { isMuscleId, isSensorId } from './ids';
import type { Circuit, InterId, MuscleId, NodeId, NodeKind, SensorId, Wire, WireKind } from './types';

/** What a level puts on the board. */
export interface BoardSpec {
  sensors: readonly SensorId[];
  muscles: readonly MuscleId[];
  maxInterneurons: number;
}

const WIRE_KIND_SET = new Set<string>(['weakExc', 'strongExc', 'weakInh', 'strongInh']);

export function isInterId(id: string): id is InterId {
  return /^i[1-9]\d*$/.test(id);
}

export function nodeKind(id: string): NodeKind | null {
  if (isSensorId(id)) return 'sensor';
  if (isMuscleId(id)) return 'muscle';
  if (isInterId(id)) return 'inter';
  return null;
}

export function emptyCircuit(): Circuit {
  return { inter: [], wires: [] };
}

export function wireCount(c: Circuit): number {
  return c.wires.length;
}

/** True when the node exists on this board with this circuit. */
export function hasNode(spec: BoardSpec, c: Circuit, id: NodeId): boolean {
  const k = nodeKind(id);
  if (k === 'sensor') return spec.sensors.includes(id as SensorId);
  if (k === 'muscle') return spec.muscles.includes(id as MuscleId);
  if (k === 'inter') return c.inter.includes(id as InterId);
  return false;
}

export function canBeSource(id: NodeId): boolean {
  const k = nodeKind(id);
  return k === 'sensor' || k === 'inter';
}

export function canBeTarget(id: NodeId): boolean {
  const k = nodeKind(id);
  return k === 'muscle' || k === 'inter';
}

export function findWire(c: Circuit, from: NodeId, to: NodeId): Wire | undefined {
  return c.wires.find((w) => w.from === from && w.to === to);
}

/** Why a wire from → to can't be added, or null if it can. */
export function wireProblem(spec: BoardSpec, c: Circuit, from: NodeId, to: NodeId): string | null {
  if (!hasNode(spec, c, from)) return `${from} is not on this board`;
  if (!hasNode(spec, c, to)) return `${to} is not on this board`;
  if (nodeKind(from) === 'muscle') return 'Muscles only receive wires';
  if (nodeKind(to) === 'sensor') return 'Sensors only send wires';
  if (from === to) return 'A neuron cannot wire to itself';
  if (findWire(c, from, to)) return 'Those two are already wired';
  return null;
}

/** All problems with a circuit for this board; empty when valid. */
export function validateCircuit(spec: BoardSpec, c: Circuit): string[] {
  const errors: string[] = [];
  if (c.inter.length > spec.maxInterneurons) {
    errors.push(`At most ${spec.maxInterneurons} interneurons here`);
  }
  if (new Set(c.inter).size !== c.inter.length) errors.push('Duplicate interneuron id');
  for (const id of c.inter) if (!isInterId(id)) errors.push(`Bad interneuron id ${id}`);
  const seen = new Set<string>();
  for (const w of c.wires) {
    if (!WIRE_KIND_SET.has(w.kind)) errors.push(`Unknown wire kind ${String(w.kind)}`);
    const key = `${w.from}>${w.to}`;
    if (seen.has(key)) {
      errors.push(`Duplicate wire ${w.from} → ${w.to}`);
      continue;
    }
    seen.add(key);
    if (!hasNode(spec, c, w.from)) errors.push(`${w.from} is not on this board`);
    else if (!hasNode(spec, c, w.to)) errors.push(`${w.to} is not on this board`);
    else if (nodeKind(w.from) === 'muscle') errors.push(`Muscle ${w.from} cannot send a wire`);
    else if (nodeKind(w.to) === 'sensor') errors.push(`Sensor ${w.to} cannot receive a wire`);
    else if (w.from === w.to) errors.push(`${w.from} cannot wire to itself`);
  }
  return errors;
}

/** Drop anything invalid (used for saved wirings from older versions). */
export function sanitizeCircuit(spec: BoardSpec, raw: unknown): Circuit {
  const out: Circuit = emptyCircuit();
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as { inter?: unknown; wires?: unknown };
  if (Array.isArray(r.inter)) {
    for (const id of r.inter) {
      if (typeof id === 'string' && isInterId(id) && !out.inter.includes(id) && out.inter.length < spec.maxInterneurons) {
        out.inter.push(id);
      }
    }
  }
  if (Array.isArray(r.wires)) {
    for (const w of r.wires as unknown[]) {
      if (!w || typeof w !== 'object') continue;
      const { from, to, kind } = w as { from?: unknown; to?: unknown; kind?: unknown };
      if (typeof from !== 'string' || typeof to !== 'string' || typeof kind !== 'string') continue;
      if (!WIRE_KIND_SET.has(kind) || !nodeKind(from) || !nodeKind(to)) continue;
      if (wireProblem(spec, out, from as NodeId, to as NodeId)) continue;
      out.wires.push({ from: from as NodeId, to: to as NodeId, kind: kind as WireKind });
    }
  }
  return out;
}

export function addWire(
  spec: BoardSpec,
  c: Circuit,
  from: NodeId,
  to: NodeId,
  kind: WireKind = 'strongExc',
): Circuit {
  if (wireProblem(spec, c, from, to)) return c;
  return { inter: c.inter, wires: [...c.wires, { from, to, kind }] };
}

export function removeWire(c: Circuit, from: NodeId, to: NodeId): Circuit {
  return { inter: c.inter, wires: c.wires.filter((w) => !(w.from === from && w.to === to)) };
}

export function setWireKind(c: Circuit, from: NodeId, to: NodeId, kind: WireKind): Circuit {
  return {
    inter: c.inter,
    wires: c.wires.map((w) => (w.from === from && w.to === to ? { ...w, kind } : w)),
  };
}

/** Add the lowest free interneuron id; unchanged if the cap is reached. */
export function addInterneuron(spec: BoardSpec, c: Circuit): { circuit: Circuit; id: InterId | null } {
  if (c.inter.length >= spec.maxInterneurons) return { circuit: c, id: null };
  let n = 1;
  while (c.inter.includes(`i${n}`)) n++;
  const id: InterId = `i${n}`;
  return { circuit: { inter: [...c.inter, id], wires: c.wires }, id };
}

export function removeInterneuron(c: Circuit, id: InterId): Circuit {
  return {
    inter: c.inter.filter((x) => x !== id),
    wires: c.wires.filter((w) => w.from !== id && w.to !== id),
  };
}

export function clearWires(c: Circuit): Circuit {
  return { inter: c.inter, wires: [] };
}

export function circuitsEqual(a: Circuit, b: Circuit): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
