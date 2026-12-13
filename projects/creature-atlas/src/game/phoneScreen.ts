import { BIOMES, type BiomeId, sampleTerrain, WATER_LEVEL } from '../procgen/biomes';
import type { CreatureEntity } from './ecosystem';

export type PhoneAppId = 'home' | 'map' | 'clock' | 'reels';
export type HomeAppShortcut = 'map' | 'clock' | 'reels' | 'atlas';

export const PHONE_HOME_APPS: ReadonlyArray<{
  id: HomeAppShortcut;
  label: string;
  colorA: string;
  colorB: string;
}> = [
  { id: 'map', label: 'Map', colorA: '#0ea5e9', colorB: '#10b981' },
  { id: 'clock', label: 'Clock', colorA: '#f59e0b', colorB: '#ef4444' },
  { id: 'reels', label: 'Reels', colorA: '#ec4899', colorB: '#8b5cf6' },
  { id: 'atlas', label: 'Atlas', colorA: '#14b8a6', colorB: '#3b82f6' },
];

export const MAP_ZOOM_METERS = [110, 220, 420] as const;

export function getTimePhaseLabel(timeOfDay: number): string {
  const norm = ((timeOfDay % 1) + 1) % 1;
  if (norm < 0.12 || norm > 0.88) return 'Dawn';
  if (norm < 0.44) return 'Day';
  if (norm < 0.58) return 'Dusk';
  return 'Night';
}

function terrainPixelRgb(height: number, biome: BiomeId): [number, number, number] {
  if (height < WATER_LEVEL) {
    const depth = WATER_LEVEL - height;
    if (depth > 36) return [10, 18, 52];
    if (depth > 16) return [14, 42, 92];
    if (depth > 4.5) return [22, 86, 128];
    return [42, 152, 165];
  }
  const shade = Math.min(1.22, 0.82 + height * 0.012);
  if (biome === 'tidal') return [Math.min(255, 82 * shade), Math.min(255, 168 * shade), Math.min(255, 148 * shade)];
  if (biome === 'meadow') return [Math.min(255, 62 * shade), Math.min(255, 156 * shade), Math.min(255, 92 * shade)];
  if (biome === 'forest') return [Math.min(255, 36 * shade), Math.min(255, 122 * shade), Math.min(255, 78 * shade)];
  if (biome === 'canyon') return [Math.min(255, 198 * shade), Math.min(255, 118 * shade), Math.min(255, 68 * shade)];
  return [Math.min(255, 88 * shade), Math.min(255, 84 * shade), Math.min(255, 134 * shade)];
}

export class PhoneScreenRenderer {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private lastDrawAt = -1;

  // World-grid-locked offscreen radar tile (144x144 covering 1.8x view span) for zero-jitter smooth scrolling
  private mapCanvas: HTMLCanvasElement;
  private mapCtx: CanvasRenderingContext2D;
  private mapCacheKey = '';
  private mapCenterX = 0;
  private mapCenterZ = 0;
  private readonly mapTileN = 144;
  private readonly mapViewN = 80;

  readonly width = 576;
  readonly height = 512;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to create 2D context for phone OS');
    this.ctx = ctx;

    this.mapCanvas = document.createElement('canvas');
    this.mapCanvas.width = this.mapTileN;
    this.mapCanvas.height = this.mapTileN;
    const mctx = this.mapCanvas.getContext('2d');
    if (!mctx) throw new Error('Failed to create map radar buffer');
    this.mapCtx = mctx;
  }

  invalidateMap(): void {
    this.mapCacheKey = '';
  }

  private drawTopNotch(label?: string): void {
    const ctx = this.ctx;
    const ox = 288;
    const W = 288;

    ctx.fillStyle = '#05070c';
    ctx.beginPath();
    ctx.roundRect(ox + W * 0.5 - 38, 10, 76, 18, 9);
    ctx.fill();

    if (label) {
      ctx.textAlign = 'center';
      ctx.font = '800 13px sans-serif';
      ctx.fillStyle = 'rgba(210, 232, 248, 0.85)';
      ctx.fillText(label, ox + W * 0.5, 52);
    }
  }

  drawHomeScreen(
    t: number,
    selectedIdx: number,
    biomeId: BiomeId,
    discoveredCount: number,
    force = false,
  ): boolean {
    if (!force && this.lastDrawAt >= 0 && Math.abs(t - this.lastDrawAt) < 0.03) {
      return false;
    }
    this.lastDrawAt = t;

    const ctx = this.ctx;
    const W = 288;
    const H = this.height;
    ctx.clearRect(0, 0, this.width, H);

    // Left half: animated OS wallpaper
    const accent = BIOMES[biomeId]?.accentColor ?? '#38e8d6';
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#091526');
    bg.addColorStop(0.55, '#0f2238');
    bg.addColorStop(1, '#09111d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const orbX = W * (0.5 + Math.sin(t * 0.55) * 0.24);
    const orbY = H * (0.38 + Math.cos(t * 0.42) * 0.12);
    const glow = ctx.createRadialGradient(orbX, orbY, 10, orbX, orbY, 175);
    glow.addColorStop(0, accent + '66');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    // Right half: clean OS title, 2x2 app icons without subtitles, bottom control hint
    const ox = 288;
    this.drawTopNotch('HAKKI OS');

    const cardW = 114;
    const cardH = 128;
    const gapX = 16;
    const gapY = 20;
    const startX = ox + (W - (cardW * 2 + gapX)) * 0.5;
    const startY = 104;

    for (let i = 0; i < PHONE_HOME_APPS.length; i++) {
      const app = PHONE_HOME_APPS[i];
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = startX + col * (cardW + gapX);
      const y = startY + row * (cardH + gapY);
      const selected = i === selectedIdx;

      ctx.save();
      if (selected) {
        const pulse = 1 + Math.sin(t * 6.5) * 0.028;
        ctx.translate(x + cardW * 0.5, y + cardH * 0.5);
        ctx.scale(pulse, pulse);
        ctx.translate(-(x + cardW * 0.5), -(y + cardH * 0.5));
      }

      const cardGrad = ctx.createLinearGradient(x, y, x + cardW, y + cardH);
      cardGrad.addColorStop(0, selected ? app.colorA : 'rgba(20, 32, 48, 0.86)');
      cardGrad.addColorStop(1, selected ? app.colorB : 'rgba(13, 21, 34, 0.92)');
      ctx.fillStyle = cardGrad;
      ctx.beginPath();
      ctx.roundRect(x, y, cardW, cardH, 22);
      ctx.fill();

      ctx.strokeStyle = selected ? '#ffffff' : 'rgba(148, 185, 220, 0.25)';
      ctx.lineWidth = selected ? 3 : 1.5;
      ctx.stroke();

      // App glyph
      const cx = x + cardW * 0.5;
      const cy = y + 48;
      ctx.strokeStyle = '#ffffff';
      ctx.fillStyle = '#ffffff';
      ctx.lineWidth = 2.8;
      if (app.id === 'map') {
        ctx.beginPath();
        ctx.arc(cx, cy, 20, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx, cy - 12);
        ctx.lineTo(cx + 9, cy + 10);
        ctx.lineTo(cx, cy + 4);
        ctx.lineTo(cx - 9, cy + 10);
        ctx.closePath();
        ctx.fill();
      } else if (app.id === 'clock') {
        ctx.beginPath();
        ctx.arc(cx, cy, 20, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx, cy - 12);
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + 10, cy + 5);
        ctx.stroke();
      } else if (app.id === 'reels') {
        ctx.beginPath();
        ctx.roundRect(cx - 18, cy - 18, 36, 36, 9);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx - 6, cy - 9);
        ctx.lineTo(cx + 10, cy);
        ctx.lineTo(cx - 6, cy + 9);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.roundRect(cx - 15, cy - 18, 30, 36, 6);
        ctx.stroke();
        ctx.font = '800 14px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(String(discoveredCount), cx, cy + 5);
      }

      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 18px sans-serif';
      ctx.fillText(app.label, cx, y + 102);
      ctx.restore();
    }

    // Bottom hint pill
    ctx.fillStyle = 'rgba(7, 14, 24, 0.84)';
    ctx.beginPath();
    ctx.roundRect(ox + 20, H - 56, W - 40, 34, 12);
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 232, 214, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#e0f2fe';
    ctx.font = '700 12px monospace';
    ctx.fillText('M1 Open  ·  M2 Cycle', ox + W * 0.5, H - 35);

    return true;
  }

  drawMapApp(
    t: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    yaw: number,
    worldSeed: number,
    biomeId: BiomeId,
    zoomIdx: number,
    creatures: readonly CreatureEntity[],
    force = false,
  ): boolean {
    if (!force && this.lastDrawAt >= 0 && Math.abs(t - this.lastDrawAt) < 0.008) {
      return false;
    }
    this.lastDrawAt = t;

    const spanMeters = MAP_ZOOM_METERS[zoomIdx % MAP_ZOOM_METERS.length];
    const cacheKey = `${worldSeed}:${spanMeters}`;
    const TILE_N = this.mapTileN;
    const VIEW_N = this.mapViewN;
    const cellMeters = spanMeters / VIEW_N;
    const dxFromTile = Math.abs(playerX - this.mapCenterX);
    const dzFromTile = Math.abs(playerZ - this.mapCenterZ);
    if (this.mapCacheKey !== cacheKey || dxFromTile > spanMeters * 0.30 || dzFromTile > spanMeters * 0.30) {
      this.mapCacheKey = cacheKey;
      this.mapCenterX = Math.round(playerX / cellMeters) * cellMeters;
      this.mapCenterZ = Math.round(playerZ / cellMeters) * cellMeters;
      const img = this.mapCtx.createImageData(TILE_N, TILE_N);
      const data = img.data;
      for (let py = 0; py < TILE_N; py++) {
        const wz = this.mapCenterZ + (py - TILE_N * 0.5 + 0.5) * cellMeters;
        for (let px = 0; px < TILE_N; px++) {
          const wx = this.mapCenterX + (px - TILE_N * 0.5 + 0.5) * cellMeters;
          const s = sampleTerrain(wx, wz, worldSeed);
          const [r, g, b] = terrainPixelRgb(s.height, s.biome);
          const idx = (py * TILE_N + px) * 4;
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
          data[idx + 3] = 255;
        }
      }
      this.mapCtx.putImageData(img, 0, 0);
    }

    const ctx = this.ctx;
    const W = 288;
    const H = this.height;
    ctx.clearRect(0, 0, this.width, H);

    // Left half: smooth subpixel crop from world-aligned terrain radar tile
    ctx.fillStyle = '#07101c';
    ctx.fillRect(0, 0, W, H);
    const srcX = TILE_N * 0.5 + (playerX - this.mapCenterX) / cellMeters - VIEW_N * 0.5;
    const srcZ = TILE_N * 0.5 + (playerZ - this.mapCenterZ) / cellMeters - VIEW_N * 0.5;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.mapCanvas, srcX, srcZ, VIEW_N, VIEW_N, 12, 62, W - 24, 286);
    ctx.restore();

    // Right half: radar frame, entities, heading arrow, and biome + XYZ readout
    const ox = 288;
    this.drawTopNotch('TERRAIN RADAR');

    const mapX = ox + 12;
    const mapY = 62;
    const mapW = W - 24;
    const mapH = 286;

    ctx.strokeStyle = 'rgba(56, 232, 214, 0.45)';
    ctx.lineWidth = 2;
    ctx.strokeRect(mapX, mapY, mapW, mapH);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(mapX + mapW * 0.5, mapY + mapH * 0.5, mapW * 0.34, 0, Math.PI * 2);
    ctx.stroke();

    const halfSpan = spanMeters * 0.5;
    for (let i = 0; i < creatures.length; i++) {
      const c = creatures[i];
      if (c.dead) continue;
      const rx = (c.x - playerX) / halfSpan;
      const rz = (c.z - playerZ) / halfSpan;
      if (Math.abs(rx) > 0.96 || Math.abs(rz) > 0.96) continue;
      const px = mapX + (0.5 + rx * 0.5) * mapW;
      const py = mapY + (0.5 + rz * 0.5) * mapH;
      ctx.fillStyle = c.genome.isGargantuan
        ? '#f472b6'
        : c.genome.habitat === 'aquatic'
          ? '#38bdf8'
          : '#a7f3d0';
      ctx.beginPath();
      ctx.arc(px, py, c.genome.isGargantuan ? 4.5 : 2.3, 0, Math.PI * 2);
      ctx.fill();
    }

    const pPx = mapX + mapW * 0.5;
    const pPy = mapY + mapH * 0.5;
    ctx.save();
    ctx.translate(pPx, pPy);
    ctx.rotate(-yaw + Math.PI);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#07101c';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(6.5, 7);
    ctx.lineTo(0, 3.5);
    ctx.lineTo(-6.5, 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = 'rgba(6, 12, 22, 0.78)';
    ctx.fillRect(mapX + 6, mapY + 6, 46, 18);
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '700 10px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`${spanMeters}m`, mapX + 12, mapY + 18);

    // Biome & XYZ Info Card (no green dot next to biome)
    const biome = BIOMES[biomeId];
    const inWater = playerY < WATER_LEVEL;
    const altLabel = inWater
      ? `DEPTH ${Math.round(WATER_LEVEL - playerY)}m`
      : `ALT ${Math.round(playerY)}m`;

    ctx.fillStyle = 'rgba(13, 24, 40, 0.92)';
    ctx.beginPath();
    ctx.roundRect(ox + 12, 358, W - 24, 96, 14);
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 232, 214, 0.28)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 17px sans-serif';
    ctx.fillText(inWater ? 'Submerged Zone' : biome.name, ox + 22, 386);

    ctx.font = '700 13px monospace';
    ctx.fillStyle = '#93c5fd';
    ctx.fillText(`X ${Math.round(playerX)}   Z ${Math.round(playerZ)}`, ox + 22, 415);
    ctx.fillStyle = '#5eead4';
    ctx.fillText(`${altLabel}   SEED #${worldSeed}`, ox + 22, 438);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '700 11px monospace';
    ctx.fillText('M1 Zoom  ·  M2 / Q Home', ox + W * 0.5, H - 26);

    return true;
  }

  drawClockApp(
    t: number,
    timeOfDay: number,
    clockEditing: boolean,
    force = false,
  ): boolean {
    if (!force && this.lastDrawAt >= 0 && Math.abs(t - this.lastDrawAt) < 0.03) {
      return false;
    }
    this.lastDrawAt = t;

    const ctx = this.ctx;
    const W = 288;
    const H = this.height;
    ctx.clearRect(0, 0, this.width, H);

    const norm = ((timeOfDay % 1) + 1) % 1;
    const sunAngle = (norm - 0.05) * Math.PI * 2;
    const sunElev = Math.sin(sunAngle);

    // Sky-matched gradient background
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    if (sunElev > 0.25) {
      sky.addColorStop(0, '#0ea5e9');
      sky.addColorStop(0.65, '#1e40af');
      sky.addColorStop(1, '#0f172a');
    } else if (sunElev > -0.14) {
      sky.addColorStop(0, '#f97316');
      sky.addColorStop(0.55, '#be185d');
      sky.addColorStop(1, '#1e1b4b');
    } else {
      sky.addColorStop(0, '#050816');
      sky.addColorStop(0.6, '#0f172a');
      sky.addColorStop(1, '#020617');
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    const ox = 288;
    this.drawTopNotch('SKY & CLOCK');

    // Orbital Sun/Moon Dial
    const dialCx = ox + W * 0.5;
    const dialCy = 198;
    const dialR = 92;

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(dialCx, dialCy, dialR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(dialCx - dialR - 14, dialCy);
    ctx.lineTo(dialCx + dialR + 14, dialCy);
    ctx.stroke();

    const sx = dialCx + Math.cos(sunAngle) * dialR;
    const sy = dialCy - Math.sin(sunAngle) * dialR;
    const mx = dialCx - Math.cos(sunAngle) * dialR;
    const my = dialCy + Math.sin(sunAngle) * dialR;

    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(sx, sy, 14, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.arc(mx, my, 10, 0, Math.PI * 2);
    ctx.fill();

    // Large celestial phase readout (no numerical time)
    const phase = getTimePhaseLabel(norm);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 44px sans-serif';
    ctx.fillText(phase.toUpperCase(), dialCx, dialCy + 16);

    // Scrubber Track
    const barX = ox + 28;
    const barW = W - 56;
    const barY = 342;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.beginPath();
    ctx.roundRect(barX - 8, barY - 14, barW + 16, 28, 14);
    ctx.fill();
    ctx.strokeStyle = clockEditing ? '#fbbf24' : 'rgba(255,255,255,0.24)';
    ctx.lineWidth = clockEditing ? 2.5 : 1.5;
    ctx.stroke();

    const knobX = barX + norm * barW;
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(barX, barY - 2, barW, 4);
    ctx.fillStyle = clockEditing ? '#fbbf24' : '#38e8d6';
    ctx.beginPath();
    ctx.arc(knobX, barY, 8, 0, Math.PI * 2);
    ctx.fill();

    // Edit Mode Banner
    ctx.fillStyle = clockEditing ? 'rgba(251, 191, 36, 0.22)' : 'rgba(8, 16, 28, 0.82)';
    ctx.beginPath();
    ctx.roundRect(ox + 18, 394, W - 36, 72, 14);
    ctx.fill();
    ctx.strokeStyle = clockEditing ? '#fbbf24' : 'rgba(56, 232, 214, 0.35)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = clockEditing ? '#fde68a' : '#f8fafc';
    ctx.font = '800 13px monospace';
    ctx.fillText(clockEditing ? 'EDITING SKY' : 'VIEW MODE', ox + W * 0.5, 420);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 11px monospace';
    ctx.fillText(
      clockEditing ? 'M1 Shift ◄   M2 Shift ►   [E] Done' : '[E] Edit Time   ·   M2 / Q Home',
      ox + W * 0.5,
      446,
    );

    return true;
  }

  drawEscapeBackdrop(t: number, biomeId: BiomeId, force = false): boolean {
    if (!force && this.lastDrawAt >= 0 && Math.abs(t - this.lastDrawAt) < 0.05) {
      return false;
    }
    this.lastDrawAt = t;

    const ctx = this.ctx;
    const W = 288;
    const H = this.height;
    ctx.clearRect(0, 0, this.width, H);

    const accent = BIOMES[biomeId]?.accentColor ?? '#38e8d6';
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#07111e');
    bg.addColorStop(0.5, '#0b1829');
    bg.addColorStop(1, '#060c16');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const glow = ctx.createRadialGradient(W * 0.5, H * 0.18, 8, W * 0.5, H * 0.18, 180);
    glow.addColorStop(0, accent + '44');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    this.drawTopNotch();

    return true;
  }
}
