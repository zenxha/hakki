import { describe, expect, it } from 'vitest';
import {
  addInterneuron,
  addWire,
  clearWires,
  emptyCircuit,
  removeInterneuron,
  removeWire,
  sanitizeCircuit,
  setWireKind,
  validateCircuit,
  wireCount,
  wireProblem,
  type BoardSpec,
} from '../src/engine/circuit';
import type { Circuit } from '../src/engine/types';

const spec: BoardSpec = { sensors: ['smell', 'loom'], muscles: ['walk', 'jump'], maxInterneurons: 2 };

describe('circuit validation', () => {
  it('accepts sensor → muscle, sensor → inter, inter → muscle', () => {
    let c = addInterneuron(spec, emptyCircuit()).circuit;
    c = addWire(spec, c, 'smell', 'walk');
    c = addWire(spec, c, 'loom', 'i1');
    c = addWire(spec, c, 'i1', 'jump', 'weakInh');
    expect(wireCount(c)).toBe(3);
    expect(validateCircuit(spec, c)).toEqual([]);
  });

  it('rejects a sensor as target and a muscle as source', () => {
    const c = emptyCircuit();
    expect(wireProblem(spec, c, 'walk', 'jump')).toMatch(/Muscles/);
    expect(wireProblem(spec, c, 'smell', 'loom')).toMatch(/Sensors/);
    expect(addWire(spec, c, 'walk', 'jump')).toBe(c);
    const bad: Circuit = { inter: [], wires: [{ from: 'walk', to: 'smell', kind: 'strongExc' }] };
    expect(validateCircuit(spec, bad).length).toBeGreaterThan(0);
  });

  it('rejects duplicate wires between the same pair', () => {
    const c = addWire(spec, emptyCircuit(), 'smell', 'walk');
    expect(wireProblem(spec, c, 'smell', 'walk')).toMatch(/already/);
    expect(addWire(spec, c, 'smell', 'walk', 'weakExc')).toBe(c);
    const dup: Circuit = { inter: [], wires: [...c.wires, { from: 'smell', to: 'walk', kind: 'weakExc' }] };
    expect(validateCircuit(spec, dup)).toEqual([expect.stringMatching(/Duplicate/)]);
  });

  it('rejects nodes not on this board and self loops', () => {
    expect(wireProblem(spec, emptyCircuit(), 'wasp', 'walk')).toMatch(/not on this board/);
    expect(wireProblem(spec, emptyCircuit(), 'smell', 'sing')).toMatch(/not on this board/);
    const c = addInterneuron(spec, emptyCircuit()).circuit;
    expect(wireProblem(spec, c, 'i1', 'i1')).toMatch(/itself/);
  });

  it('caps interneurons', () => {
    let c = emptyCircuit();
    c = addInterneuron(spec, c).circuit;
    c = addInterneuron(spec, c).circuit;
    const third = addInterneuron(spec, c);
    expect(third.id).toBeNull();
    expect(third.circuit).toBe(c);
    expect(validateCircuit(spec, { inter: ['i1', 'i2', 'i3'], wires: [] })).toEqual([
      expect.stringMatching(/At most 2/),
    ]);
  });
});

describe('circuit edits are immutable', () => {
  it('add, retype, remove, clear', () => {
    const c0 = emptyCircuit();
    const c1 = addWire(spec, c0, 'smell', 'walk');
    expect(c0.wires).toHaveLength(0);
    const c2 = setWireKind(c1, 'smell', 'walk', 'weakInh');
    expect(c1.wires[0]?.kind).toBe('strongExc');
    expect(c2.wires[0]?.kind).toBe('weakInh');
    const c3 = removeWire(c2, 'smell', 'walk');
    expect(c2.wires).toHaveLength(1);
    expect(c3.wires).toHaveLength(0);
    expect(clearWires(c2).wires).toHaveLength(0);
  });

  it('removing an interneuron removes its wires and frees its id', () => {
    let c = addInterneuron(spec, emptyCircuit()).circuit;
    c = addWire(spec, c, 'smell', 'i1');
    c = addWire(spec, c, 'i1', 'walk');
    c = addWire(spec, c, 'loom', 'jump');
    const d = removeInterneuron(c, 'i1');
    expect(d.inter).toEqual([]);
    expect(d.wires).toEqual([{ from: 'loom', to: 'jump', kind: 'strongExc' }]);
    expect(addInterneuron(spec, d).id).toBe('i1');
  });
});

describe('sanitizeCircuit', () => {
  it('drops junk and keeps what is valid', () => {
    const raw = {
      inter: ['i1', 'x', 'i1', 'i2', 'i3'],
      wires: [
        { from: 'smell', to: 'walk', kind: 'strongExc' },
        { from: 'smell', to: 'walk', kind: 'weakExc' },
        { from: 'walk', to: 'jump', kind: 'strongExc' },
        { from: 'i2', to: 'jump', kind: 'bogus' },
        { from: 'i3', to: 'jump', kind: 'weakExc' },
        null,
        'nope',
      ],
    };
    const c = sanitizeCircuit(spec, raw);
    expect(c.inter).toEqual(['i1', 'i2']);
    expect(c.wires).toEqual([{ from: 'smell', to: 'walk', kind: 'strongExc' }]);
    expect(sanitizeCircuit(spec, 'garbage')).toEqual(emptyCircuit());
  });
});
