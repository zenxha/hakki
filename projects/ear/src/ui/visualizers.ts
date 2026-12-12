/**
 * Focused Studio Visualizers:
 * 1. Glowing Piano Roll with interactive keyboard gutter + live playhead
 * 2. 12-Bin Chromagram Heatmap Strip
 * 3. Live Microphone Oscilloscope
 */

import type { Chromagram, MidiNote } from '../types';
import { pitchClassName } from '../harmony/roman';

function setupHiDpi(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } {
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(100, Math.floor(rect.width));
  const h = Math.max(80, Math.floor(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

export interface PianoRollHitNote {
  note: MidiNote;
  x: number;
  y: number;
  w: number;
  h: number;
}

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);

export function drawPianoRoll(
  canvas: HTMLCanvasElement,
  notes: MidiNote[],
  durationSec: number,
  playheadSec: number
): PianoRollHitNote[] {
  const { ctx, w, h } = setupHiDpi(canvas);
  ctx.clearRect(0, 0, w, h);

  const gutterW = 46;
  const gridW = Math.max(10, w - gutterW);
  const totalDur = Math.max(1, durationSec);

  let minMidi = 48;
  let maxMidi = 76;
  if (notes.length > 0) {
    let lo = 127;
    let hi = 0;
    for (const n of notes) {
      if (n.midi < lo) lo = n.midi;
      if (n.midi > hi) hi = n.midi;
    }
    minMidi = Math.max(21, lo - 4);
    maxMidi = Math.min(108, Math.max(minMidi + 20, hi + 4));
  }

  const numRows = maxMidi - minMidi + 1;
  const rowH = h / numRows;

  for (let m = minMidi; m <= maxMidi; m++) {
    const rowIdx = maxMidi - m;
    const y = rowIdx * rowH;
    const pc = m % 12;
    const isBlack = BLACK_PCS.has(pc);

    ctx.fillStyle = isBlack ? 'rgba(10, 12, 18, 0.92)' : 'rgba(20, 24, 34, 0.72)';
    ctx.fillRect(gutterW, y, gridW, rowH);

    if (pc === 0) {
      ctx.strokeStyle = 'rgba(244, 185, 66, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(gutterW, y + rowH);
      ctx.lineTo(w, y + rowH);
      ctx.stroke();
    }

    ctx.fillStyle = isBlack ? '#151821' : '#d8dde6';
    ctx.fillRect(0, y + 0.5, gutterW - 2, Math.max(1, rowH - 1));

    if (pc === 0 && rowH >= 6) {
      ctx.fillStyle = '#181c24';
      ctx.font = '700 9px ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(`C${Math.floor(m / 12) - 1}`, gutterW - 6, y + rowH * 0.5);
    }
  }

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.lineWidth = 1;
  for (let s = 1; s < totalDur; s++) {
    const x = gutterW + (s / totalDur) * gridW;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }

  const hits: PianoRollHitNote[] = [];
  for (const n of notes) {
    const rowIdx = maxMidi - n.midi;
    const x = gutterW + (n.startSec / totalDur) * gridW;
    const nw = Math.max(5, (n.durationSec / totalDur) * gridW);
    const y = rowIdx * rowH + 1;
    const nh = Math.max(3, rowH - 2);
    const isPlayingNow =
      playheadSec > 0 && playheadSec >= n.startSec && playheadSec <= n.startSec + n.durationSec;
    const velFrac = Math.max(0.25, Math.min(1, n.velocity / 127));

    ctx.save();
    ctx.fillStyle = isPlayingNow
      ? '#ffd880'
      : `rgba(78, 226, 192, ${0.42 + velFrac * 0.52})`;
    ctx.strokeStyle = isPlayingNow ? '#ffffff' : '#89ffe4';
    ctx.lineWidth = isPlayingNow ? 1.5 : 1;
    if (isPlayingNow) {
      ctx.shadowColor = 'rgba(244, 185, 66, 0.8)';
      ctx.shadowBlur = 10;
    }
    ctx.beginPath();
    ctx.roundRect(x, y, nw, nh, Math.min(4, nh * 0.4));
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isPlayingNow ? '#ffffff' : '#f4b942';
    ctx.fillRect(x, y, Math.min(3, nw), nh);
    ctx.restore();

    hits.push({ note: n, x, y, w: nw, h: nh });
  }

  if (playheadSec > 0 && playheadSec <= totalDur) {
    const px = gutterW + (playheadSec / totalDur) * gridW;
    ctx.save();
    ctx.strokeStyle = '#f4b942';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
    ctx.restore();
  }

  return hits;
}

export function drawChromagram(
  canvas: HTMLCanvasElement,
  chromagram: Chromagram,
  tonic: number,
  useFlats: boolean,
  durationSec: number,
  playheadSec: number
): void {
  const { ctx, w, h } = setupHiDpi(canvas);
  ctx.clearRect(0, 0, w, h);

  const gutterW = 34;
  const gridW = Math.max(10, w - gutterW);
  const rowH = h / 12;

  const { numFrames, chroma } = chromagram;
  const colW = numFrames > 0 ? gridW / numFrames : gridW;

  for (let pc = 0; pc < 12; pc++) {
    const rowIdx = 11 - pc;
    const y = rowIdx * rowH;

    ctx.fillStyle = pc === tonic ? '#f4b942' : '#748296';
    ctx.font = `${pc === tonic ? '700' : '500'} 9.5px ui-monospace, monospace`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(pitchClassName(pc, useFlats), gutterW - 6, y + rowH * 0.5);

    for (let f = 0; f < numFrames; f++) {
      const val = chroma[f * 12 + pc];
      if (val < 0.08) continue;
      const alpha = Math.min(1, val * 1.15);
      ctx.fillStyle =
        pc === tonic
          ? `rgba(244, 185, 66, ${alpha * 0.9})`
          : `rgba(78, 226, 192, ${alpha * 0.85})`;
      ctx.fillRect(gutterW + f * colW, y + 0.5, Math.ceil(colW) + 0.5, Math.max(1, rowH - 1));
    }
  }

  if (playheadSec > 0 && durationSec > 0) {
    const px = gutterW + (playheadSec / durationSec) * gridW;
    ctx.strokeStyle = '#ff5268';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }
}

export function drawOscilloscope(
  canvas: HTMLCanvasElement,
  samples: Uint8Array | null,
  isRecording: boolean
): void {
  const { ctx, w, h } = setupHiDpi(canvas);
  ctx.clearRect(0, 0, w, h);

  ctx.strokeStyle = isRecording ? '#ff5268' : 'rgba(78, 226, 192, 0.38)';
  ctx.lineWidth = isRecording ? 1.8 : 1.2;
  ctx.beginPath();

  if (samples && isRecording) {
    const slice = w / samples.length;
    for (let i = 0; i < samples.length; i++) {
      const v = (samples[i] - 128) / 128;
      const x = i * slice;
      const y = h * 0.5 + v * (h * 0.45);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  } else {
    const t = performance.now() * 0.0022;
    for (let x = 0; x <= w; x += 3) {
      const y = h * 0.5 + Math.sin(x * 0.08 + t) * 2.2;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  }
  ctx.stroke();
}
