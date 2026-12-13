/**
 * Petri dish renderer. Flat, illustration-style drawing: thin outlines, few tones, no shadows
 * or glows. Events show as small neutral markers.
 */

import { DISH_R } from '../engine/geom';
import type { WorldEvent, WorldState } from '../engine/world';
import { fitCanvas } from './dom';
import './dish.css';
import { C } from './palette';

interface Effect {
  ev: WorldEvent;
  born: number;
}

const EFFECT_LIFE = 650;

export class DishView {
  private ctx: CanvasRenderingContext2D;
  private effects: Effect[] = [];
  private legPhase = 0;
  private lastDistance = 0;
  private buzz = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    private reducedMotion: () => boolean,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    this.ctx = ctx;
  }

  reset(): void {
    this.effects = [];
    this.legPhase = 0;
    this.lastDistance = 0;
    this.buzz = 0;
  }

  pushEvents(events: readonly WorldEvent[], now: number): void {
    for (const ev of events) {
      this.effects.push({ ev: { ...ev }, born: now });
      if (ev.kind === 'goodSong' || ev.kind === 'badSong') this.buzz = now;
    }
    if (this.effects.length > 60) this.effects.splice(0, this.effects.length - 60);
  }

  draw(w: WorldState, now: number): void {
    const { w: cw, h: ch, dpr } = fitCanvas(this.canvas);
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    const size = Math.min(cw, ch);
    const scale = (size / 2 - 4) / (DISH_R + 10);
    ctx.save();
    ctx.translate(cw / 2, ch / 2);
    ctx.scale(scale, scale);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    drawDish(ctx);
    for (const p of w.puddles) drawPuddle(ctx, p.x, p.y, p.r);
    if (w.fruit) drawFruit(ctx, w.fruit.x, w.fruit.y);
    if (w.female && !w.female.gone) drawFly(ctx, w.female.x, w.female.y, w.female.heading, 0, false, true, 0);

    const moved = w.distance - this.lastDistance;
    this.lastDistance = w.distance;
    if (moved > 0 && !this.reducedMotion()) this.legPhase += moved * 0.5;
    const f = w.fly;
    drawFly(ctx, f.x, f.y, f.heading, f.air, now - this.buzz < 160, false, this.legPhase);

    if (w.wasp) drawWasp(ctx, w.wasp.x, w.wasp.y, w.wasp.mode);
    this.drawSky(w);
    this.drawEffects(now);
    ctx.restore();
  }

  private drawSky(w: WorldState): void {
    const s = w.skyState;
    if (s.phase === 'none' || s.active < 0) return;
    const e = w.sky[s.active];
    if (!e) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, DISH_R, 0, Math.PI * 2);
    ctx.clip();
    if (e.kind === 'leaf') {
      drawLeafShadow(ctx, s.shadow.x, s.shadow.y, s.size, e.angle + s.progress * 2.5);
    } else {
      const alpha = s.phase === 'flyby' ? 0.16 : s.phase === 'track' ? 0.2 : 0.2 + 0.25 * s.progress;
      const heading = s.phase === 'flyby' ? e.angle : Math.atan2(w.fly.y - s.shadow.y, w.fly.x - s.shadow.x);
      drawBirdShadow(ctx, s.shadow.x, s.shadow.y, s.size, heading, alpha);
    }
    ctx.restore();
  }

  private drawEffects(now: number): void {
    const ctx = this.ctx;
    const still = this.reducedMotion();
    this.effects = this.effects.filter((e) => now - e.born < EFFECT_LIFE);
    for (const { ev, born } of this.effects) {
      const k = (now - born) / EFFECT_LIFE;
      const grow = still ? 0.4 : k;
      ctx.save();
      ctx.globalAlpha = still ? 1 : Math.max(0, 1 - k);
      ctx.lineWidth = 1.5;
      switch (ev.kind) {
        case 'eat':
        case 'splash':
          ring(ctx, ev.x, ev.y, 12 + 14 * grow, ev.kind === 'eat' ? C.fruit : C.puddle);
          break;
        case 'jump':
          ring(ctx, ev.x, ev.y, 6 + 10 * grow, C.inkSoft);
          break;
        case 'bump':
          ring(ctx, ev.x, ev.y, 10 + 8 * grow, C.ink);
          break;
        case 'escape':
          tick(ctx, ev.x + 16, ev.y - 18);
          break;
        case 'wasted':
        case 'caught':
        case 'stung':
          cross(ctx, ev.x + 16, ev.y - 18, ev.kind === 'wasted' ? C.inkSoft : C.fruit);
          break;
        case 'goodSong':
        case 'badSong':
          glyph(ctx, ev.x + 14, ev.y - 14 - 10 * grow, '♪', ev.kind === 'goodSong' ? C.ink : C.fruit);
          break;
      }
      ctx.restore();
    }
  }
}

function drawDish(ctx: CanvasRenderingContext2D): void {
  // Glass wall, then agar, then a thin meniscus line. All flat.
  ctx.fillStyle = '#f4f6f3';
  ctx.beginPath();
  ctx.arc(0, 0, DISH_R + 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = C.rim;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = C.agar;
  ctx.beginPath();
  ctx.arc(0, 0, DISH_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = C.agarEdge;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, DISH_R - 5, 0, Math.PI * 2);
  ctx.stroke();
  // Faint graduation ticks on the glass, like a measuring dish.
  ctx.strokeStyle = 'rgba(30, 36, 40, 0.18)';
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const r0 = DISH_R + 2;
    const r1 = DISH_R + (i % 6 === 0 ? 7 : 4);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    ctx.stroke();
  }
}

function ring(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
}

function tick(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - 5, y);
  ctx.lineTo(x - 1, y + 4);
  ctx.lineTo(x + 6, y - 5);
  ctx.stroke();
}

function cross(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - 4, y - 4);
  ctx.lineTo(x + 4, y + 4);
  ctx.moveTo(x + 4, y - 4);
  ctx.lineTo(x - 4, y + 4);
  ctx.stroke();
}

function glyph(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, color: string): void {
  ctx.font = '500 16px "IBM Plex Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

export function drawFruit(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = C.fruit;
  ctx.strokeStyle = 'rgba(30, 36, 40, 0.55)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // Stem.
  ctx.strokeStyle = '#5b6b45';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, -10);
  ctx.quadraticCurveTo(2, -15, 5, -17);
  ctx.stroke();
  ctx.restore();
}

function drawPuddle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  for (let i = 0; i <= 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const rr = r * (1 + 0.05 * Math.sin(a * 4 + 0.6) + 0.03 * Math.sin(a * 7));
    if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(138, 127, 156, 0.55)';
  ctx.fill();
  ctx.strokeStyle = C.puddle;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  // Hatching hints it is a liquid patch, not a hole.
  ctx.clip();
  ctx.strokeStyle = 'rgba(80, 70, 100, 0.25)';
  ctx.lineWidth = 1;
  for (let k = -r * 2; k < r * 2; k += 7) {
    ctx.beginPath();
    ctx.moveTo(k, -r * 1.2);
    ctx.lineTo(k + r * 1.2, r * 1.2);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Top-down fly silhouette, head along +x. `air` > 0 draws it slightly larger with a dashed
 * ground outline, so a hop reads without any blur. `female` is a lighter, slightly larger fly.
 */
export function drawFly(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  heading: number,
  air: number,
  singing: boolean,
  female: boolean,
  legPhase: number,
): void {
  const lift = air > 0 ? Math.sin((1 - air / 0.3) * Math.PI) : 0;
  const k = (female ? 1.9 : 1.75) * (1 + 0.25 * lift);
  ctx.save();
  if (lift > 0) {
    ctx.strokeStyle = C.shade;
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(x, y, 11 * k, 6 * k, heading, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.translate(x, y);
  ctx.rotate(heading);
  ctx.scale(k, k);
  const body = female ? C.female : C.fly;
  // Legs.
  ctx.strokeStyle = body;
  ctx.lineWidth = 0.9;
  for (let i = 0; i < 3; i++) {
    for (const side of [-1, 1]) {
      const swing = Math.sin(legPhase + i * 2.1 + (side > 0 ? Math.PI : 0)) * 2;
      const bx = 3 - i * 3.5;
      ctx.beginPath();
      ctx.moveTo(bx, side * 2.5);
      ctx.lineTo(bx + 1.5 + swing - i * 1.5, side * 8);
      ctx.lineTo(bx + 3 + swing - i * 2.5, side * 11);
      ctx.stroke();
    }
  }
  // Wings: two outlined blades lying back over the abdomen; spread when singing.
  const spread = singing ? 0.7 : 0.22;
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(0, side * 1.5);
    ctx.rotate(Math.PI + side * spread);
    ctx.fillStyle = C.wing;
    ctx.strokeStyle = C.wingLine;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.ellipse(8.5, 0, 9.5, 3.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(1, 0);
    ctx.lineTo(15, 0);
    ctx.stroke();
    ctx.restore();
  }
  // Abdomen with faint segment lines, thorax, head.
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.ellipse(-6, 0, 7, 4.6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.2)';
  ctx.lineWidth = 0.8;
  for (let i = 0; i < 3; i++) {
    const sx = -5 - i * 2.4;
    ctx.beginPath();
    ctx.moveTo(sx, -3.8 + i * 0.5);
    ctx.lineTo(sx, 3.8 - i * 0.5);
    ctx.stroke();
  }
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.ellipse(1.5, 0, 4.2, 3.8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(6.6, 0, 2.4, 3.2, 0, 0, Math.PI * 2);
  ctx.fill();
  // Compound eyes: two plain dark-red ovals.
  ctx.fillStyle = C.eye;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(7, side * 2.4, 1.7, 1.4, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawWasp(ctx: CanvasRenderingContext2D, x: number, y: number, mode: 'sleep' | 'stir' | 'watch'): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(-y, -x));
  ctx.scale(1.4, 1.4);
  if (mode === 'watch') {
    // Field of view: an outlined sector.
    ctx.strokeStyle = 'rgba(47, 42, 34, 0.55)';
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.arc(10, 0, 70, -0.45, 0.45);
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.fillStyle = C.wing;
  ctx.strokeStyle = C.wingLine;
  ctx.lineWidth = 0.7;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(-5, side * 5, 8, 3, side * 0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.fillStyle = C.wasp;
  ctx.beginPath();
  ctx.ellipse(-10, 0, 9, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = C.waspDark;
  for (let i = 0; i < 3; i++) ctx.fillRect(-15 + i * 4.5, -4.6, 1.6, 9.2);
  ctx.beginPath();
  ctx.ellipse(1, 0, 4.2, 3.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = C.wasp;
  ctx.beginPath();
  ctx.arc(7.5, 0, 3.6, 0, Math.PI * 2);
  ctx.fill();
  // Eyes: closed lines asleep, open ovals when stirring or watching.
  ctx.fillStyle = C.waspDark;
  ctx.strokeStyle = C.waspDark;
  ctx.lineWidth = 1;
  for (const side of [-1, 1]) {
    if (mode === 'sleep') {
      ctx.beginPath();
      ctx.moveTo(7.5, side * 2.2 - 1);
      ctx.lineTo(9.5, side * 2.2 - 1);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.ellipse(8.6, side * 2, mode === 'watch' ? 1.8 : 1.2, mode === 'watch' ? 1.6 : 0.9, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawBirdShadow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  heading: number,
  alpha: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(heading);
  const k = (30 + 70 * size) / 40;
  ctx.scale(k, k);
  ctx.fillStyle = `rgba(30, 36, 40, ${alpha})`;
  ctx.beginPath();
  // One flat silhouette: rounded head, curved swept wings, short fan tail.
  ctx.moveTo(17, 0);
  ctx.quadraticCurveTo(14, -3.5, 6, -3.5);
  ctx.quadraticCurveTo(6, -22, -8, -40);
  ctx.quadraticCurveTo(-6, -20, -10, -4);
  ctx.lineTo(-20, -6);
  ctx.quadraticCurveTo(-24, 0, -20, 6);
  ctx.lineTo(-10, 4);
  ctx.quadraticCurveTo(-6, 20, -8, 40);
  ctx.quadraticCurveTo(6, 22, 6, 3.5);
  ctx.quadraticCurveTo(14, 3.5, 17, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawLeafShadow(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, spin: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(spin);
  const k = 0.6 + 1.6 * size;
  ctx.scale(k, k);
  ctx.fillStyle = `rgba(52, 70, 52, ${0.12 + 0.25 * size})`;
  ctx.beginPath();
  ctx.moveTo(-24, 0);
  ctx.quadraticCurveTo(0, -15, 24, 0);
  ctx.quadraticCurveTo(0, 15, -24, 0);
  ctx.fill();
  ctx.strokeStyle = `rgba(52, 70, 52, ${0.2 + 0.25 * size})`;
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(-24, 0);
  ctx.lineTo(27, 0);
  ctx.stroke();
  ctx.restore();
}
