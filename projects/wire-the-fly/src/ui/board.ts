/** Wiring board: neuron buttons over an SVG wire layer, plus the wire editor popover. */

import {
  addInterneuron,
  addWire,
  canBeSource,
  canBeTarget,
  findWire,
  nodeKind,
  removeInterneuron,
  removeWire,
  setWireKind,
  wireProblem,
} from '../engine/circuit';
import { MUSCLES } from '../engine/muscles';
import { isInhibitory, isStrong } from '../engine/neurons';
import { SENSORS } from '../engine/sensors';
import type { Circuit, InterId, MuscleId, NodeId, SensorId, Wire } from '../engine/types';
import type { LevelDef } from '../levels/types';
import { h, s } from './dom';
import { KIND_WORDS, nodeLongName, nodeName } from './names';
import { C } from './palette';
import { hideWireEditor, showWireEditor } from './wire-editor';
import './board.css';

export interface BoardCallbacks {
  /** A new circuit from an edit, with a sentence for the status line. */
  onEdit(next: Circuit, message: string): void;
  onStatus(message: string): void;
}

type Selection = { kind: 'node'; id: NodeId } | null;

interface NodePos {
  x: number;
  y: number;
}

const NODE_H = 44;
const NODE_GAP = 10;
const INTER_W = 60;
const FLASH_MS = 90;

export class Board {
  private level!: LevelDef;
  private circuit!: Circuit;
  private locked = false;
  private selected: Selection = null;
  private editing: { from: NodeId; to: NodeId } | null = null;
  private pos = new Map<NodeId, NodePos>();
  private nodeEls = new Map<NodeId, HTMLButtonElement>();
  private wireGlow: { wire: Wire; el: SVGGElement }[] = [];
  private glow = new Map<NodeId, number>();
  private width = 0;
  private nodeW = 96;

  constructor(
    private root: HTMLElement,
    private svg: SVGSVGElement,
    private nodesLayer: HTMLElement,
    private editor: HTMLElement,
    private cb: BoardCallbacks,
  ) {
    const ro = new ResizeObserver(() => this.layout());
    ro.observe(root);
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.editing) this.closeEditor(true);
        else if (this.selected) {
          this.selected = null;
          this.render();
          this.cb.onStatus('Cancelled.');
        }
      }
    });
    root.addEventListener('pointerdown', (e) => {
      // Tapping empty board space closes the editor / clears the selection.
      if (e.target === root || e.target === svg || e.target === nodesLayer) {
        if (this.editing) this.closeEditor(false);
        if (this.selected) {
          this.selected = null;
          this.render();
        }
      }
    });
  }

  set(level: LevelDef, circuit: Circuit, locked: boolean): void {
    const levelChanged = this.level !== level;
    this.level = level;
    this.circuit = circuit;
    this.locked = locked;
    if (levelChanged) {
      this.selected = null;
      this.glow.clear();
    }
    if (this.selected && !this.exists(this.selected.id)) this.selected = null;
    if (this.editing && !findWire(circuit, this.editing.from, this.editing.to)) this.closeEditor(false);
    if (locked) {
      this.selected = null;
      if (this.editing) this.closeEditor(false);
    }
    this.layout();
  }

  /** Clear selection (used by global Escape). Returns true if something was cancelled. */
  cancel(): boolean {
    if (this.editing) {
      this.closeEditor(true);
      return true;
    }
    if (this.selected) {
      this.selected = null;
      this.render();
      return true;
    }
    return false;
  }

  private exists(id: NodeId): boolean {
    const k = nodeKind(id);
    if (k === 'sensor') return this.level.sensors.includes(id as SensorId);
    if (k === 'muscle') return this.level.muscles.includes(id as MuscleId);
    return this.circuit.inter.includes(id as InterId);
  }

  private columns(): { sensors: NodeId[]; inter: NodeId[]; muscles: NodeId[] } {
    return { sensors: [...this.level.sensors], inter: [...this.circuit.inter], muscles: [...this.level.muscles] };
  }

  /** Height the board needs for its tallest column. */
  private neededHeight(): number {
    const c = this.columns();
    const n = Math.max(c.sensors.length, c.inter.length, c.muscles.length, 4);
    return n * (NODE_H + NODE_GAP) + 28;
  }

  private layout(): void {
    if (!this.level) return;
    this.root.style.setProperty('--board-min', `${this.neededHeight()}px`);
    const rect = this.root.getBoundingClientRect();
    const W = Math.max(280, rect.width);
    const H = Math.max(this.neededHeight(), rect.height);
    this.width = W;
    this.nodeW = Math.min(124, Math.max(84, Math.floor(W * 0.26)));
    const c = this.columns();
    const place = (ids: NodeId[], cx: number) => {
      const total = ids.length * NODE_H + (ids.length - 1) * NODE_GAP;
      let y = (H - total) / 2 + NODE_H / 2;
      for (const id of ids) {
        this.pos.set(id, { x: cx, y });
        y += NODE_H + NODE_GAP;
      }
    };
    this.pos.clear();
    const pad = 8 + this.nodeW / 2;
    place(c.sensors, pad);
    place(c.inter, W / 2);
    place(c.muscles, W - pad);
    this.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    this.svg.setAttribute('width', String(W));
    this.svg.setAttribute('height', String(H));
    this.render();
  }

  /** Interneurons are compact so wires passing behind them stay easy to tap. */
  private widthOf(id: NodeId): number {
    return nodeKind(id) === 'inter' ? INTER_W : this.nodeW;
  }

  /** Port where wires leave (right side) or arrive (left side). */
  private port(id: NodeId, side: 'out' | 'in'): NodePos {
    const p = this.pos.get(id) ?? { x: 0, y: 0 };
    const half = this.widthOf(id) / 2;
    return { x: side === 'out' ? p.x + half - 4 : p.x - half + 4, y: p.y };
  }

  private wirePath(w: Wire): { d: string; end: NodePos; dir: number; mid: NodePos } {
    const a = this.port(w.from, 'out');
    const b = this.port(w.to, 'in');
    // Several inputs on one target: fan their ends out down the target's edge (ordered by
    // where they come from) so arrowheads and bars don't pile up on one point.
    const inputs = this.circuit.wires
      .filter((x) => x.to === w.to)
      .sort((p, q) => (this.pos.get(p.from)?.y ?? 0) - (this.pos.get(q.from)?.y ?? 0));
    if (inputs.length > 1) {
      const gap = Math.min(10, (NODE_H - 14) / (inputs.length - 1));
      b.y += (inputs.indexOf(w) - (inputs.length - 1) / 2) * gap;
    }
    let c1: NodePos;
    let c2: NodePos;
    if (b.x - a.x < 40) {
      // Backward or same column (interneuron to interneuron): loop around the right side.
      const lift = Math.max(50, Math.abs(b.y - a.y) * 0.4);
      c1 = { x: a.x + 70, y: a.y + (b.y >= a.y ? -lift * 0.3 : lift * 0.3) };
      c2 = { x: b.x - 70, y: b.y + (b.y >= a.y ? lift * 0.3 : -lift * 0.3) };
      if (Math.abs(b.y - a.y) < 4) {
        c1 = { x: a.x + 60, y: a.y - 60 };
        c2 = { x: b.x - 60, y: b.y - 60 };
      }
    } else {
      const dx = (b.x - a.x) * 0.45;
      c1 = { x: a.x + dx, y: a.y };
      c2 = { x: b.x - dx, y: b.y };
    }
    const d = `M${a.x},${a.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${b.x},${b.y}`;
    const dir = Math.atan2(b.y - c2.y, b.x - c2.x);
    // Spread the +/− badges by source row so they don't pile up, and keep badges of wires
    // that cross the whole board clear of the interneuron column.
    const srcs = [...this.level.sensors, ...this.circuit.inter] as NodeId[];
    const si = Math.max(0, srcs.indexOf(w.from));
    const frac = srcs.length > 1 ? si / (srcs.length - 1) : 0.5;
    const crosses = nodeKind(w.from) === 'sensor' && nodeKind(w.to) === 'muscle';
    const t = crosses && this.circuit.inter.length > 0 ? 0.14 + 0.14 * frac : 0.3 + 0.4 * frac;
    const mt = 1 - t;
    const mid = {
      x: mt * mt * mt * a.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t * t * t * b.x,
      y: mt * mt * mt * a.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t * t * t * b.y,
    };
    return { d, end: b, dir, mid };
  }

  render(): void {
    if (!this.level) return;
    this.renderWires();
    this.renderNodes();
  }

  private renderWires(): void {
    const svg = this.svg;
    svg.replaceChildren();
    this.wireGlow = [];
    const sel = this.selected;
    for (const w of this.circuit.wires) {
      const { d, end, dir, mid } = this.wirePath(w);
      const inh = isInhibitory(w.kind);
      const strong = isStrong(w.kind);
      const color = inh ? C.inhibit : C.excite;
      const isEditing = this.editing?.from === w.from && this.editing?.to === w.to;
      const dim = sel && w.from !== sel.id && w.to !== sel.id;
      const g = s('g', {
        class: `wire${isEditing ? ' editing' : ''}${dim ? ' dim' : ''}`,
        tabindex: this.locked ? -1 : 0,
        role: 'button',
        'aria-label': `Wire from ${nodeLongName(w.from)} to ${nodeLongName(w.to)}, ${KIND_WORDS[w.kind]}. Enter to edit, Delete to remove.`,
        'data-from': w.from,
        'data-to': w.to,
      });
      const line = s('path', {
        d,
        class: 'wire-line',
        stroke: color,
        'stroke-width': strong ? 2.5 : 1.5,
        'stroke-dasharray': strong ? undefined : '5 4',
        fill: 'none',
      });
      g.append(line);
      // End: an arrowhead for excitation, a flat bar for inhibition (readable without colour).
      const ex = end.x - Math.cos(dir) * 1;
      const ey = end.y - Math.sin(dir) * 1;
      const nx = -Math.sin(dir);
      const ny = Math.cos(dir);
      let endEl: SVGElement;
      if (inh) {
        const half = strong ? 7 : 5;
        endEl = s('line', {
          x1: ex + nx * half,
          y1: ey + ny * half,
          x2: ex - nx * half,
          y2: ey - ny * half,
          stroke: color,
          'stroke-width': strong ? 3 : 2,
          class: 'wire-end',
        });
      } else {
        const len = strong ? 10 : 8;
        const half = strong ? 5 : 4;
        const bx = ex - Math.cos(dir) * len;
        const by = ey - Math.sin(dir) * len;
        endEl = s('path', {
          d: `M${ex},${ey} L${bx + nx * half},${by + ny * half} L${bx - nx * half},${by - ny * half} Z`,
          fill: color,
          class: 'wire-end',
        });
      }
      g.append(endEl);
      // Wide invisible stroke: generous tap target.
      g.append(s('path', { d, class: 'wire-hit', stroke: 'transparent', 'stroke-width': 26, fill: 'none' }));
      // Kind badge at the middle so it reads at a glance.
      g.append(
        s('rect', { x: mid.x - 8, y: mid.y - 8, width: 16, height: 16, rx: 2, class: 'wire-badge', fill: C.scope, stroke: color, 'stroke-width': 1 }),
      );
      const t = s('text', { x: mid.x, y: mid.y + 4, 'text-anchor': 'middle', class: 'wire-badge-text', fill: color });
      t.textContent = inh ? '−' : '+';
      g.append(t);
      g.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openEditor(w.from, w.to, mid);
      });
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this.openEditor(w.from, w.to, mid);
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          this.deleteWire(w.from, w.to);
        }
      });
      svg.append(g);
      this.wireGlow.push({ wire: w, el: g });
    }
  }

  private renderNodes(): void {
    const layer = this.nodesLayer;
    const sel = this.selected;
    const focusedId = (document.activeElement as HTMLElement | null)?.dataset?.node;
    layer.replaceChildren();
    this.nodeEls.clear();
    for (const [id, p] of this.pos) {
      const kind = nodeKind(id) ?? 'inter';
      let state = '';
      if (sel) {
        if (sel.id === id) state = 'source';
        else if (canBeTarget(id) && !wireProblem(this.level, this.circuit, sel.id, id)) state = 'target';
        else state = 'muted';
      }
      const title = kind === 'sensor' ? SENSORS[id as SensorId].description : kind === 'muscle' ? MUSCLES[id as MuscleId].description : 'Sums its inputs and fires like any other neuron.';
      const btn = h(
        'button',
        {
          type: 'button',
          class: `node node-${kind}${state ? ` is-${state}` : ''}`,
          'data-node': id,
          'aria-label': `${nodeLongName(id)}. ${title}${state === 'target' ? ' Tap to connect.' : ''}`,
          'aria-pressed': kind !== 'muscle' ? (sel?.id === id ? 'true' : 'false') : undefined,
          style: `left:${p.x - this.widthOf(id) / 2}px;top:${p.y - NODE_H / 2}px;width:${this.widthOf(id)}px;height:${NODE_H}px`,
        },
        h('span', { class: 'soma', 'aria-hidden': 'true' }),
        h('span', { class: 'node-name', text: nodeName(id) }),
      );
      btn.addEventListener('click', () => this.tapNode(id));
      btn.addEventListener('keydown', (e) => {
        if ((e.key === 'Delete' || e.key === 'Backspace') && kind === 'inter' && !this.locked) {
          e.preventDefault();
          this.removeInter(id as InterId);
        }
      });
      if ((this.glow.get(id) ?? 0) > 0) btn.classList.add('is-hot');
      layer.append(btn);
      this.nodeEls.set(id, btn);
    }
    if (focusedId) this.nodeEls.get(focusedId as NodeId)?.focus({ preventScroll: true });
  }

  private tapNode(id: NodeId): void {
    if (this.locked) {
      this.cb.onStatus('Stop the run to rewire.');
      return;
    }
    if (this.editing) this.closeEditor(false);
    const sel = this.selected;
    if (sel) {
      if (sel.id === id) {
        this.selected = null;
        this.render();
        this.cb.onStatus('Cancelled.');
        return;
      }
      if (canBeTarget(id)) {
        const problem = wireProblem(this.level, this.circuit, sel.id, id);
        if (!problem) {
          const next = addWire(this.level, this.circuit, sel.id, id, 'strongExc');
          this.selected = null;
          this.cb.onEdit(next, `Wired ${nodeName(sel.id)} → ${nodeName(id)}, strong excite. Tap the wire to change it.`);
          return;
        }
        if (!canBeSource(id)) {
          this.cb.onStatus(problem);
          return;
        }
      }
    }
    if (canBeSource(id)) {
      this.selected = { kind: 'node', id };
      this.render();
      const k = nodeKind(id);
      const about =
        k === 'sensor' ? ` ${SENSORS[id as SensorId].description}` : ' Delete removes this interneuron.';
      this.cb.onStatus(`${nodeLongName(id)}:${about} Now tap a marked target.`);
    } else {
      this.cb.onStatus(`${nodeLongName(id)}: ${MUSCLES[id as MuscleId].description} Muscles only receive wires, so pick a sensor first.`);
    }
  }

  addInter(): void {
    if (this.locked) return;
    const r = addInterneuron(this.level, this.circuit);
    if (!r.id) {
      this.cb.onStatus(
        this.level.maxInterneurons === 0
          ? 'No interneurons on this level.'
          : `This level allows ${this.level.maxInterneurons} interneuron${this.level.maxInterneurons > 1 ? 's' : ''}.`,
      );
      return;
    }
    this.cb.onEdit(r.circuit, `Added interneuron ${r.id.slice(1)}.`);
  }

  private removeInter(id: InterId): void {
    this.selected = null;
    this.cb.onEdit(removeInterneuron(this.circuit, id), `Removed interneuron ${id.slice(1)} and its wires.`);
  }

  private deleteWire(from: NodeId, to: NodeId): void {
    if (this.locked) return;
    this.closeEditor(false);
    this.cb.onEdit(removeWire(this.circuit, from, to), `Removed ${nodeName(from)} → ${nodeName(to)}.`);
    // Keep keyboard users on the board.
    requestAnimationFrame(() => {
      const next = this.svg.querySelector<SVGGElement>('g.wire') ?? this.nodeEls.get(from) ?? null;
      next?.focus({ preventScroll: true });
    });
  }

  private openEditor(from: NodeId, to: NodeId, mid: NodePos): void {
    if (this.locked) {
      this.cb.onStatus('Stop the run to rewire.');
      return;
    }
    const w = findWire(this.circuit, from, to);
    if (!w) return;
    this.selected = null;
    this.editing = { from, to };
    this.render();
    showWireEditor(this.editor, {
      title: `${nodeName(from)} → ${nodeName(to)}`,
      kind: w.kind,
      at: mid,
      bounds: { width: this.width, height: this.root.clientHeight },
      onPick: (k) => {
        this.cb.onEdit(setWireKind(this.circuit, from, to, k), `${nodeName(from)} → ${nodeName(to)} is now ${KIND_WORDS[k]}.`);
        this.closeEditor(true);
      },
      onDelete: () => this.deleteWire(from, to),
    });
  }

  private closeEditor(refocus: boolean): void {
    const was = this.editing;
    this.editing = null;
    hideWireEditor(this.editor);
    this.render();
    if (refocus && was) {
      const g = this.svg.querySelector<SVGGElement>(`g.wire[data-from="${was.from}"][data-to="${was.to}"]`);
      g?.focus({ preventScroll: true });
    }
  }

  /** Mark neurons and wires that just spiked. `nodes` is the sim's node order. */
  flash(nodes: readonly NodeId[], spikes: Uint8Array, dtMs: number): void {
    // A spike holds a flat highlight for a moment, then it switches off. No fades or blooms.
    for (const [id, left] of this.glow) this.glow.set(id, Math.max(0, left - dtMs));
    for (let i = 0; i < nodes.length; i++) if (spikes[i]) this.glow.set(nodes[i] as NodeId, FLASH_MS);
    for (const [id, el] of this.nodeEls) el.classList.toggle('is-hot', (this.glow.get(id) ?? 0) > 0);
    for (const { wire, el } of this.wireGlow) el.classList.toggle('is-hot', (this.glow.get(wire.from) ?? 0) > 0);
  }

  /** Spikes collected over a frame (OR of all steps in it). */
  clearGlow(): void {
    this.glow.clear();
    for (const el of this.nodeEls.values()) el.classList.remove('is-hot');
    for (const { el } of this.wireGlow) el.classList.remove('is-hot');
  }
}
