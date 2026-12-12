import { type CreatureGenome, generateSpeciesFromSeed } from '../procgen/genome';
import { createRng } from '../procgen/rng';
import { type CatalogEntry, rehydrateCreatureGenome } from './storage';

export type ReelFormat =
  | 'italian-brainrot'
  | 'caught-3am'
  | 'subway-split'
  | 'hydraulic-press'
  | 'sigma-edit'
  | 'tier-list'
  | 'fact-cap'
  | 'soundboard-jam';

const ALL_FORMATS: readonly ReelFormat[] = [
  'italian-brainrot',
  'caught-3am',
  'subway-split',
  'hydraulic-press',
  'sigma-edit',
  'tier-list',
  'fact-cap',
  'soundboard-jam',
];

export interface ReelMeta {
  id: number;
  seed: number;
  format: ReelFormat;
  genome: CreatureGenome;
  isIdentified: boolean;
  displayName: string;
  handle: string;
  likesLabel: string;
  commentsLabel: string;
  audioTitle: string;
  topCaption: string;
  bottomCaption: string;
  karaoke: string[];
  stampText: string;
  viewport: { x: number; y: number; w: number; h: number };
}

export interface CreaturePoseParams {
  yaw: number;
  pitch: number;
  roll: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  gaitSpeed: number;
  enraged: number;
  iridescence: number;
}

const HANDLES = [
  '@xeno_brainrot',
  '@3am_fieldcam',
  '@daily_specimens',
  '@sigma_biome',
  '@subway_atlas',
  '@gyatt_genetics',
  '@uncanny_reels',
  '@phonk_biology',
];

function pick<T>(arr: readonly T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length)];
}

export class ReelFeedGenerator {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private reels = new Map<number, ReelMeta>();
  private lastDrawTime = -1;

  readonly width = 576; // [0..288) opaque bg+splitscreen, [288..576) transparent overlays+UI
  readonly height = 512;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to create 2D context for reel screen');
    this.ctx = ctx;
  }

  clear(): void {
    this.reels.clear();
  }

  getOrCreateReel(id: number, catalog: Record<string, CatalogEntry>, worldSeed: number): ReelMeta {
    const existing = this.reels.get(id);
    if (existing) return existing;

    const entries = Object.values(catalog);
    const seed = (Math.imul(id ^ worldSeed, 2654435761) + id * 97531) >>> 0;
    const rng = createRng(seed);

    // Strongly favor already-identified creatures so the user sees their discoveries turned into brainrot!
    let genome: CreatureGenome;
    let displayName: string;
    let isIdentified = false;

    if (entries.length > 0 && rng() < 0.82) {
      const picked = entries[Math.floor(rng() * entries.length)];
      genome = rehydrateCreatureGenome(picked.genome, seed);
      displayName = picked.customName || genome.commonName || 'UNKNOWN';
      isIdentified = true;
    } else {
      const biomes = ['meadow', 'forest', 'tidal', 'canyon', 'basalt'] as const;
      genome = generateSpeciesFromSeed(seed, pick(biomes, rng), rng() < 0.25, rng() < 0.14);
      displayName = entries.length === 0 ? genome.commonName : `WILD ${genome.commonName}`;
    }

    const prevReel = this.reels.get(id - 1);
    let format = pick(ALL_FORMATS, rng);
    if (prevReel && prevReel.format === format) {
      format = ALL_FORMATS[(ALL_FORMATS.indexOf(format) + 1 + Math.floor(rng() * 3)) % ALL_FORMATS.length];
    }

    const upper = (displayName || 'SPECIMEN').toUpperCase();
    const biomeUpper = (genome.habitat || genome.biome || 'WILD').toUpperCase();
    const viewsK = Math.floor(12 + rng() * 980);
    const likesLabel = rng() < 0.35 ? `${(1 + rng() * 4.5).toFixed(1)}M` : `${Math.floor(45 + rng() * 880)}K`;
    const commentsLabel = `${Math.floor(1 + rng() * 94)}.${Math.floor(rng() * 9)}K`;

    let topCaption = `${upper} MOMENTS`;
    let bottomCaption = `ONLY ON SEED #${worldSeed}`;
    let karaoke = ['BRO', 'REALLY', 'SAID', 'ZERO', 'THOUGHTS'];
    let stampText = '100% REAL';
    let viewport = { x: 0.04, y: 0.14, w: 0.82, h: 0.68 };

    switch (format) {
      case 'italian-brainrot': {
        const prefix = pick(['TRALALERO', 'BOMBARDINO', 'CAPPUCCINO', 'LIRILI', 'CHIMPANZINI'], rng);
        topCaption = `${prefix} ${upper}`;
        bottomCaption = pick(['DO NOT FEED IT 💀', 'IT PAYS TAXES NOW', 'EXPLAIN THIS ATHEISTS', 'BUILT DIFFERENT 🔥'], rng);
        karaoke = [prefix, upper, 'ZERO', 'IQ', 'MAXIMUM', 'AURA'];
        break;
      }
      case 'caught-3am': {
        topCaption = `${upper} AT 3:14 AM!!`;
        bottomCaption = pick(['WHY WAS IT STARING?!', 'I CALLED THE DEV 😭', 'NOT CLICKBAIT!! 😱', 'IS IT LOCKED ON?!'], rng);
        karaoke = ['BRO', 'I', 'FOUND', upper, 'AT', '3AM'];
        break;
      }
      case 'subway-split': {
        topCaption = `POV: YOU SCANNED`;
        bottomCaption = `${upper} (${biomeUpper})`;
        karaoke = isIdentified
          ? ['WHY', 'DID', 'YOU', 'SCAN', upper, 'BRO', 'HAS', 'ZERO', 'BRAINCELLS']
          : ['STILL', 'HAVENT', 'SCANNED', upper, 'LOCK', 'IN', 'CHAT'];
        viewport = { x: 0.04, y: 0.07, w: 0.80, h: 0.43 };
        break;
      }
      case 'hydraulic-press': {
        topCaption = `${upper} VS PRESS`;
        bottomCaption = 'WILL IT SURVIVE?! 💥';
        karaoke = ['HYDRAULIC', 'PRESS', 'VS', upper, 'NOOO'];
        viewport = { x: 0.04, y: 0.09, w: 0.82, h: 0.44 };
        break;
      }
      case 'sigma-edit': {
        topCaption = `COLDEST ${upper}`;
        bottomCaption = `AURA +${viewsK},000 ⚡🗿`;
        karaoke = ['SIGMA', upper, 'LOCKED', 'IN', 'FR'];
        break;
      }
      case 'tier-list': {
        const tier = pick(['S+ SIGMA 💀', 'F TIER FRAUD 😭', 'BANNED BY DEVS', 'OMEGA GOBLIN'], rng);
        topCaption = `${upper} TIER LIST`;
        bottomCaption = `VERDICT: ${tier}`;
        stampText = tier;
        karaoke = ['RANKING', upper, 'VERDICT:', tier];
        viewport = { x: 0.04, y: 0.16, w: 0.78, h: 0.56 };
        break;
      }
      case 'fact-cap': {
        topCaption = `WAIT FOR THE DROP 😳`;
        bottomCaption = `WHY HE BUILT LIKE THAT?!`;
        karaoke = ['WAIT', 'FOR', 'IT...', 'NAH', 'WHAT', 'IS', 'THAT'];
        break;
      }
      case 'soundboard-jam': {
        topCaption = `${upper} TYPE BEAT 🔊`;
        bottomCaption = `LET HIM COOK 🔥🔥🔥`;
        karaoke = ['LET', upper, 'COOK', 'NOW', '🔊🔊🔊'];
        break;
      }
    }

    const audioTitle = isIdentified
      ? `Original Sound - ${displayName} (${genome.vocal.waveform} mix)`
      : `Viral Audio #${seed % 999} - Unknown Cry`;

    const meta: ReelMeta = {
      id,
      seed,
      format,
      genome,
      isIdentified,
      displayName,
      handle: pick(HANDLES, rng),
      likesLabel,
      commentsLabel,
      audioTitle,
      topCaption,
      bottomCaption,
      karaoke,
      stampText,
      viewport,
    };

    this.reels.set(id, meta);
    if (this.reels.size > 12) {
      const oldest = this.reels.keys().next().value;
      if (oldest !== undefined) this.reels.delete(oldest);
    }
    return meta;
  }

  getCreaturePose(reel: ReelMeta, t: number): CreaturePoseParams {
    const phase = t * 2.2 + reel.seed * 0.17;
    const beat = Math.pow(0.5 + 0.5 * Math.sin(t * 7.5 + reel.seed), 4);
    let yaw = t * 1.9 + reel.seed;
    let pitch = Math.sin(phase * 1.3) * 0.22;
    let roll = Math.sin(phase * 1.7) * 0.14;
    let scaleX = 1.0;
    let scaleY = 1.0;
    let scaleZ = 1.0;
    let gaitSpeed = 3.5;
    let enraged = 0;

    switch (reel.format) {
      case 'italian-brainrot':
        yaw = t * 4.8;
        scaleX = 1.0 + beat * 0.24;
        scaleY = 1.0 + Math.sin(t * 9.0) * 0.16;
        roll = Math.sin(t * 6.5) * 0.25;
        gaitSpeed = 6.5;
        break;
      case 'caught-3am':
        yaw = Math.sin(t * 2.4) * 0.8 + 0.2;
        pitch = -0.15 + Math.sin(t * 14) * 0.05;
        scaleX = scaleY = scaleZ = 1.08 + beat * 0.18;
        enraged = Math.sin(t * 3.0) > 0.3 ? 1 : 0;
        gaitSpeed = 5.0;
        break;
      case 'hydraulic-press': {
        const press = Math.max(0, Math.sin(t * 2.3));
        const squish = press * press;
        scaleY = 1.0 - squish * 0.62;
        scaleX = 1.0 + squish * 0.52;
        scaleZ = 1.0 + squish * 0.52;
        yaw = t * 1.2;
        gaitSpeed = 1.2;
        break;
      }
      case 'sigma-edit':
        yaw = Math.sin(t * 1.4) * 0.5 + (Math.floor(t * 2.2) % 2) * 0.7;
        scaleX = scaleY = scaleZ = 1.02 + beat * 0.35;
        pitch = 0.12;
        gaitSpeed = 4.2;
        break;
      case 'fact-cap': {
        const drop = (t * 0.55) % 1 > 0.62;
        yaw = drop ? t * 8.5 : Math.sin(t * 1.1) * 0.25;
        scaleX = drop ? 1.38 : 0.92 + ((t * 0.55) % 1) * 0.25;
        scaleY = drop ? 0.76 + Math.sin(t * 22) * 0.18 : scaleX;
        enraged = drop ? 1 : 0;
        break;
      }
      case 'soundboard-jam':
        scaleY = 0.86 + beat * 0.34;
        scaleX = 1.06 - beat * 0.12;
        yaw = Math.sin(t * 3.5) * 0.9;
        gaitSpeed = 5.8;
        break;
      default:
        break;
    }

    return {
      yaw,
      pitch,
      roll,
      scaleX,
      scaleY,
      scaleZ,
      gaitSpeed,
      enraged,
      iridescence: Math.min(1, reel.genome.iridescence + 0.35),
    };
  }

  /**
   * Renders the active reel onto `this.canvas` (left 0..288 opaque bg + splitscreen,
   * right 288..576 transparent captions, brainrot overlays, and Reels chrome).
   */
  drawAtlas(
    reel: ReelMeta,
    t: number,
    isLiked: boolean,
    likeBurst: number,
  ): boolean {
    // Throttle cleanly to ~30fps
    if (this.lastDrawTime >= 0 && Math.abs(t - this.lastDrawTime) < 0.03) {
      return false;
    }
    this.lastDrawTime = t;

    const ctx = this.ctx;
    const W = 288;
    const H = this.height;
    ctx.clearRect(0, 0, this.width, H);

    const beat = Math.pow(0.5 + 0.5 * Math.sin(t * 7.5 + reel.seed), 3);
    const colA = `rgb(${Math.round(reel.genome.colorA[0] * 255)}, ${Math.round(reel.genome.colorA[1] * 255)}, ${Math.round(reel.genome.colorA[2] * 255)})`;
    const colB = `rgb(${Math.round(reel.genome.glowColor[0] * 255)}, ${Math.round(reel.genome.glowColor[1] * 255)}, ${Math.round(reel.genome.glowColor[2] * 255)})`;

    // ========================= LEFT HALF (0..288): OPAQUE BACKGROUND & SPLIT SCREEN =========================
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();

    if (reel.format === 'caught-3am') {
      ctx.fillStyle = '#071a0e';
      ctx.fillRect(0, 0, W, H);
      // Night-vision scanlines + static snow
      ctx.fillStyle = 'rgba(40, 255, 110, 0.08)';
      for (let y = (Math.floor(t * 90) % 8); y < H; y += 8) {
        ctx.fillRect(0, y, W, 2);
      }
      const rad = ctx.createRadialGradient(W * 0.5, H * 0.45, 20, W * 0.5, H * 0.45, 220);
      rad.addColorStop(0, 'rgba(65, 255, 130, 0.28)');
      rad.addColorStop(1, 'rgba(2, 10, 5, 0.95)');
      ctx.fillStyle = rad;
      ctx.fillRect(0, 0, W, H);
    } else if (reel.format === 'sigma-edit') {
      const flash = beat > 0.62;
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, flash ? '#4c0f40' : '#090714');
      g.addColorStop(1, flash ? '#1b0f4a' : '#180c2e');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      // Radial manga speed-lines
      ctx.strokeStyle = flash ? 'rgba(255, 120, 240, 0.55)' : 'rgba(160, 120, 255, 0.28)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 18; i++) {
        const ang = (i / 18) * Math.PI * 2 + t * 0.6;
        ctx.beginPath();
        ctx.moveTo(W * 0.5 + Math.cos(ang) * 55, H * 0.45 + Math.sin(ang) * 55);
        ctx.lineTo(W * 0.5 + Math.cos(ang) * 320, H * 0.45 + Math.sin(ang) * 320);
        ctx.stroke();
      }
    } else if (reel.format === 'subway-split') {
      // Top background for creature
      const topG = ctx.createLinearGradient(0, 0, 0, H * 0.5);
      topG.addColorStop(0, '#1e1b4b');
      topG.addColorStop(1, '#312e81');
      ctx.fillStyle = topG;
      ctx.fillRect(0, 0, W, H * 0.52);

      // Bottom 48%: Running 3-Lane Neon Parkour ("Subway Surfers" loop)
      const splitY = H * 0.52;
      const skyB = ctx.createLinearGradient(0, splitY, 0, H);
      skyB.addColorStop(0, '#0ea5e9');
      skyB.addColorStop(0.32, '#1e293b');
      skyB.addColorStop(1, '#090d16');
      ctx.fillStyle = skyB;
      ctx.fillRect(0, splitY, W, H - splitY);

      // Perspective 3-lane track
      const vpX = W * 0.5;
      const vpY = splitY + 34;
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.moveTo(vpX - 24, vpY);
      ctx.lineTo(vpX + 24, vpY);
      ctx.lineTo(W + 30, H);
      ctx.lineTo(-30, H);
      ctx.closePath();
      ctx.fill();

      // Scrolling ties & neon rails
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      for (const lane of [-1, -0.33, 0.33, 1]) {
        ctx.beginPath();
        ctx.moveTo(vpX + lane * 22, vpY);
        ctx.lineTo(vpX + lane * 165, H);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      for (let k = 0; k < 6; k++) {
        const zf = Math.pow(((k / 6 + t * 1.4) % 1), 1.7);
        const ry = vpY + zf * (H - vpY);
        const rw = 22 + zf * 145;
        ctx.beginPath();
        ctx.moveTo(vpX - rw, ry);
        ctx.lineTo(vpX + rw, ry);
        ctx.stroke();
      }

      // Approaching train obstacles & golden coins + hopping runner!
      const laneIdx = (Math.floor(t * 0.9) % 3) - 1;
      const runnerX = vpX + laneIdx * 52;
      const jump = Math.abs(Math.sin(t * 4.5)) * 28;
      const obsT = (t * 0.85) % 1;
      const obsScale = 0.25 + obsT * 1.05;
      const obsY = vpY + Math.pow(obsT, 1.5) * (H - vpY - 40);
      const obsX = vpX + (((Math.floor(t * 0.85) + 1) % 3) - 1) * (18 + obsT * 62);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(obsX - 18 * obsScale, obsY - 26 * obsScale, 36 * obsScale, 32 * obsScale);
      // Runner silhouette
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(runnerX - 12, H - 72 - jump, 24, 34);
      ctx.fillStyle = '#f472b6';
      ctx.beginPath();
      ctx.arc(runnerX, H - 80 - jump, 10, 0, Math.PI * 2);
      ctx.fill();
    } else if (reel.format === 'hydraulic-press') {
      const topG = ctx.createLinearGradient(0, 0, 0, H * 0.55);
      topG.addColorStop(0, '#1f2937');
      topG.addColorStop(1, '#374151');
      ctx.fillStyle = topG;
      ctx.fillRect(0, 0, W, H * 0.55);
      // Descending steel piston ceiling
      const press = Math.max(0, Math.sin(t * 2.3));
      const pistonY = 64 + press * press * 110;
      ctx.fillStyle = '#9ca3af';
      ctx.fillRect(44, 0, W - 88, pistonY);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(44, pistonY - 12, W - 88, 12);

      // Bottom 45%: Hypnotic neon ASMR sliced slime blocks
      const botY = H * 0.54;
      ctx.fillStyle = '#111827';
      ctx.fillRect(0, botY, W, H - botY);
      for (let row = 0; row < 6; row++) {
        const yy = botY + 14 + row * 34;
        const shift = Math.sin(t * 3.0 + row * 0.8) * 18;
        ctx.fillStyle = row % 2 === 0 ? colA : colB;
        ctx.fillRect(28 + shift, yy, W - 56, 22);
      }
    } else {
      // Vibrant rotating sunburst + spectrum backdrop for italian-brainrot / tier-list / fact-cap / soundboard-jam
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#0f172a');
      bg.addColorStop(0.55, reel.format === 'italian-brainrot' ? '#4a044e' : '#1e1b4b');
      bg.addColorStop(1, '#090d16');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // Spinning sunburst rays behind creature
      ctx.save();
      ctx.translate(W * 0.5, H * 0.45);
      ctx.rotate(t * (reel.format === 'italian-brainrot' ? 1.4 : 0.4));
      const rays = 12;
      for (let i = 0; i < rays; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(244,114,182,0.09)';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        const a0 = (i / rays) * Math.PI * 2;
        const a1 = ((i + 0.5) / rays) * Math.PI * 2;
        ctx.lineTo(Math.cos(a0) * 320, Math.sin(a0) * 320);
        ctx.lineTo(Math.cos(a1) * 320, Math.sin(a1) * 320);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // Equalizer bars for soundboard/italian-brainrot
      if (reel.format === 'soundboard-jam' || reel.format === 'italian-brainrot') {
        for (let b = 0; b < 14; b++) {
          const bh = 24 + (0.5 + 0.5 * Math.sin(t * 9.5 + b * 1.3 + reel.seed)) * 74;
          ctx.fillStyle = b % 2 === 0 ? colB : '#f472b6';
          ctx.globalAlpha = 0.42;
          ctx.fillRect(10 + b * 19.5, H - bh - 50, 14, bh);
        }
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();

    // ========================= RIGHT HALF (288..576): TRANSPARENT OVERLAYS & UI =========================
    const ox = 288;
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, 0, W, H);
    ctx.clip();

    // Caught-3AM flashing Red Circle + Arrows around creature!
    if (reel.format === 'caught-3am') {
      const pulseR = 68 + Math.sin(t * 8) * 6;
      ctx.strokeStyle = '#ff2038';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(ox + W * 0.44, H * 0.46, pulseR, 0, Math.PI * 2);
      ctx.stroke();

      // REC indicator top-left
      ctx.fillStyle = Math.sin(t * 6) > 0 ? '#ef4444' : '#7f1d1d';
      ctx.beginPath();
      ctx.arc(ox + 22, 46, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = 'bold 13px monospace';
      ctx.fillStyle = '#4ade80';
      ctx.fillText(`REC 03:14:${String(Math.floor(t * 3) % 60).padStart(2, '0')}`, ox + 34, 51);
    }

    // Tier List card stamp!
    if (reel.format === 'tier-list') {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
      ctx.fillRect(ox + 16, H * 0.64, W - 70, 56);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(ox + 16, H * 0.64, 52, 56);
      ctx.font = '900 32px sans-serif';
      ctx.fillStyle = '#111827';
      ctx.textAlign = 'center';
      ctx.fillText(reel.stampText[0] || 'S', ox + 42, H * 0.64 + 40);
      ctx.font = '900 17px sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.fillText(reel.stampText, ox + 78, H * 0.64 + 35);
    }

    // Meme Impact Top Caption
    const drawMemeText = (txt: string, x: number, y: number, size: number, fill = '#ffffff') => {
      ctx.font = `900 ${size}px Impact, "Arial Black", sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 6;
      ctx.strokeStyle = '#000000';
      ctx.strokeText(txt, x, y, W - 26);
      ctx.fillStyle = fill;
      ctx.fillText(txt, x, y, W - 26);
    };

    drawMemeText(reel.topCaption, ox + W * 0.5, 86, 22, reel.format === 'caught-3am' ? '#fde047' : '#ffffff');
    if (reel.format !== 'subway-split' && reel.format !== 'tier-list') {
      drawMemeText(reel.bottomCaption, ox + W * 0.5, H * 0.72, 18, '#fde047');
    }

    // Kinetic bouncing Karaoke subtitle word right in middle/lower center!
    if (reel.karaoke.length > 0) {
      const kIdx = Math.floor(t * 2.4) % reel.karaoke.length;
      const word = reel.karaoke[kIdx];
      const pop = 24 + beat * 8;
      drawMemeText(word, ox + W * 0.48, reel.format === 'subway-split' ? H * 0.52 + 8 : H * 0.60, Math.round(pop), '#38bdf8');
    }

    // Bottom scrim for clean Instagram Reels HUD legibility
    const scrim = ctx.createLinearGradient(ox, H * 0.74, ox, H);
    scrim.addColorStop(0, 'rgba(0,0,0,0)');
    scrim.addColorStop(1, 'rgba(0,0,0,0.82)');
    ctx.fillStyle = scrim;
    ctx.fillRect(ox, H * 0.74, W, H * 0.26);

    // Top notch pill + "Reels" label
    ctx.fillStyle = '#05060a';
    ctx.beginPath();
    ctx.roundRect(ox + W * 0.5 - 38, 10, 76, 18, 9);
    ctx.fill();
    ctx.font = '700 14px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillText('Reels', ox + 16, 26);

    // Bottom-left creator avatar + @handle + audio ticker
    ctx.fillStyle = colB;
    ctx.beginPath();
    ctx.arc(ox + 28, H - 62, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(reel.handle, ox + 50, H - 65);
    ctx.font = '11px sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.fillText(`♫ ${reel.audioTitle.slice(0, 26)}`, ox + 50, H - 46);
    ctx.fillText(reel.bottomCaption.slice(0, 30), ox + 16, H - 24);

    // Bottom progress scrub bar
    const prog = (t * 0.2 + (reel.seed % 10) * 0.1) % 1;
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(ox + 8, H - 8, W - 16, 4);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(ox + 8, H - 8, (W - 16) * prog, 4);

    // Right-rail Instagram Reels Icons (Heart, Comment, Share, Audio Disc)
    const rx = ox + W - 26;
    const drawHeartIcon = (cx: number, cy: number, sz: number, color: string) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, sz * 0.4);
      ctx.bezierCurveTo(-sz * 1.1, -sz * 0.4, -sz * 0.5, -sz * 1.2, 0, -sz * 0.45);
      ctx.bezierCurveTo(sz * 0.5, -sz * 1.2, sz * 1.1, -sz * 0.4, 0, sz * 0.4);
      ctx.fill();
      ctx.restore();
    };

    drawHeartIcon(rx, H - 178, isLiked ? 16 + beat * 3 : 14, isLiked ? '#ff2d55' : '#ffffff');
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(reel.likesLabel, rx, H - 155);

    // Comment icon
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(rx, H - 122, 10, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillText(reel.commentsLabel, rx, H - 98);

    // Share arrow
    ctx.beginPath();
    ctx.moveTo(rx - 9, H - 74);
    ctx.lineTo(rx + 9, H - 78);
    ctx.lineTo(rx, H - 64);
    ctx.closePath();
    ctx.stroke();

    // Spinning audio disc
    ctx.save();
    ctx.translate(rx, H - 34);
    ctx.rotate(t * 3.5);
    ctx.fillStyle = colB;
    ctx.fillRect(-11, -11, 22, 22);
    ctx.fillStyle = '#090d16';
    ctx.beginPath();
    ctx.arc(0, 0, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Double-tap center heart burst!
    if (likeBurst > 0.02) {
      ctx.globalAlpha = likeBurst;
      drawHeartIcon(ox + W * 0.5, H * 0.46, 44 * (1.2 - likeBurst * 0.3), '#ff2d55');
      ctx.globalAlpha = 1;
    }

    ctx.restore();
    return true;
  }
}
