/** Spike raster: one row per neuron, newest spikes on the right, scrolling left. */

import { nodeKind } from '../engine/circuit';
import type { NodeId } from '../engine/types';
import { nodeName } from './names';
import { fitCanvas } from './dom';
import './raster.css';
import { C } from './palette';

const WINDOW_STEPS = 600; // 3 s at 5 ms

export class RasterView {
  private ctx: CanvasRenderingContext2D;
  private nodes: readonly NodeId[] = [];
  private ring = new Uint8Array(0);
  private head = 0;
  private filled = 0;

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    this.ctx = ctx;
  }

  reset(nodes: readonly NodeId[]): void {
    this.nodes = nodes;
    this.ring = new Uint8Array(WINDOW_STEPS * Math.max(1, nodes.length));
    this.head = 0;
    this.filled = 0;
    const rows = Math.max(1, nodes.length);
    this.canvas.style.height = `${Math.min(240, Math.max(76, rows * 16 + 12))}px`;
  }

  push(spikes: Uint8Array): void {
    const n = this.nodes.length;
    const base = this.head * n;
    for (let i = 0; i < n; i++) this.ring[base + i] = spikes[i] as number;
    this.head = (this.head + 1) % WINDOW_STEPS;
    if (this.filled < WINDOW_STEPS) this.filled++;
  }

  draw(): void {
    const { w, h, dpr } = fitCanvas(this.canvas);
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const n = this.nodes.length;
    if (!n) return;
    const labelW = 66;
    const top = 6;
    const rowH = (h - top * 2) / n;
    const plotW = w - labelW - 6;
    ctx.font = `400 ${Math.min(11, rowH * 0.85).toFixed(1)}px "IBM Plex Mono", ui-monospace, monospace`;
    ctx.textBaseline = 'middle';
    for (let i = 0; i < n; i++) {
      const id = this.nodes[i] as NodeId;
      const y = top + rowH * (i + 0.5);
      const kind = nodeKind(id);
      const color = kind === 'sensor' ? C.sensor : kind === 'muscle' ? C.muscle : C.inter;
      if (i % 2 === 0) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
        ctx.fillRect(labelW, y - rowH / 2, plotW, rowH);
      }
      ctx.fillStyle = 'rgba(220, 226, 228, 0.72)';
      ctx.textAlign = 'right';
      ctx.fillText(nodeName(id), labelW - 6, y);
      ctx.fillStyle = color;
      const tickH = Math.max(3, rowH * 0.7);
      for (let k = 0; k < this.filled; k++) {
        // k = 0 is the newest step.
        const idx = (this.head - 1 - k + WINDOW_STEPS) % WINDOW_STEPS;
        if (!this.ring[idx * n + i]) continue;
        const x = labelW + plotW - (k / WINDOW_STEPS) * plotW;
        ctx.fillRect(x - 1, y - tickH / 2, 2, tickH);
      }
    }
    // One-second gridlines.
    ctx.fillStyle = 'rgba(220, 226, 228, 0.12)';
    for (let sec = 1; sec < 3; sec++) {
      const x = labelW + plotW - (sec / 3) * plotW;
      ctx.fillRect(x, top, 1, h - top * 2);
    }
  }
}
