import { bioSynth } from '../audio/bioSynth';
import { getActiveTreeColliders, raycastTrees } from '../engine/floraMesh';
import { raycastTerrain, sampleTerrainDensity, type TerrainCrater } from '../procgen/biomes';
import type { EcosystemSim } from './ecosystem';
import {
  type HomeAppShortcut,
  MAP_ZOOM_METERS,
  PHONE_HOME_APPS,
  type PhoneAppId,
  PhoneScreenRenderer,
} from './phoneScreen';
import { ReelFeedGenerator } from './reelGenerator';
import type { CatalogEntry } from './storage';

export type WeaponId =
  | 'magnifier'
  | 'sword'
  | 'shotgun'
  | 'bazooka'
  | 'grapple'
  | 'guitar'
  | 'phone'
  | 'lantern'
  | 'pickaxe'
  | 'nuke'
  | 'none';

export interface WeaponDef {
  id: WeaponId;
  slot: number;
  name: string;
  cooldown: number;
  accent: string;
}

export interface NukeTierDef {
  tier: number;
  label: string;
  craterRadius: number;
  craterDepth: number;
  rimHeight: number;
  blastRadius: number;
  maxDamage: number;
  dropHeight: number;
  skyDarkenPeak: number;
  skyDarkenDecay: number;
  impactDuration: number;
  cloudScale: number;
}

export const NUKE_TIERS: readonly NukeTierDef[] = [
  {
    tier: 1,
    label: 'MK-I Tactical',
    craterRadius: 15,
    craterDepth: 6.0,
    rimHeight: 1.5,
    blastRadius: 38,
    maxDamage: 420,
    dropHeight: 118,
    skyDarkenPeak: 0.14,
    skyDarkenDecay: 0.25,
    impactDuration: 0.055,
    cloudScale: 0.72,
  },
  {
    tier: 2,
    label: 'MK-II Thermobaric',
    craterRadius: 24,
    craterDepth: 9.0,
    rimHeight: 2.3,
    blastRadius: 58,
    maxDamage: 720,
    dropHeight: 142,
    skyDarkenPeak: 0.42,
    skyDarkenDecay: 0.14,
    impactDuration: 0.105,
    cloudScale: 1.05,
  },
  {
    tier: 3,
    label: 'MK-III Megaton',
    craterRadius: 36,
    craterDepth: 13.5,
    rimHeight: 3.4,
    blastRadius: 86,
    maxDamage: 1250,
    dropHeight: 175,
    skyDarkenPeak: 0.78,
    skyDarkenDecay: 0.085,
    impactDuration: 0.165,
    cloudScale: 1.58,
  },
  {
    tier: 4,
    label: 'MK-IV Extinction',
    craterRadius: 52,
    craterDepth: 18.0,
    rimHeight: 4.8,
    blastRadius: 124,
    maxDamage: 2400,
    dropHeight: 215,
    skyDarkenPeak: 0.94,
    skyDarkenDecay: 0.052,
    impactDuration: 0.23,
    cloudScale: 2.25,
  },
];

export const WEAPONS: WeaponDef[] = [
  {
    id: 'magnifier',
    slot: 1,
    name: 'Identify',
    cooldown: 0.1,
    accent: '#38e8d6',
  },
  {
    id: 'sword',
    slot: 2,
    name: 'Sword',
    cooldown: 0.36,
    accent: '#60a5fa',
  },
  {
    id: 'shotgun',
    slot: 3,
    name: 'Shotgun',
    cooldown: 0.72,
    accent: '#fbbf24',
  },
  {
    id: 'bazooka',
    slot: 4,
    name: 'RPG',
    cooldown: 1.15,
    accent: '#fb7185',
  },
  {
    id: 'grapple',
    slot: 5,
    name: 'Grapple',
    cooldown: 0.08,
    accent: '#2dd4bf',
  },
  {
    id: 'guitar',
    slot: 6,
    name: 'Guitar',
    cooldown: 0.14,
    accent: '#f472b6',
  },
  {
    id: 'phone',
    slot: -1,
    name: 'Phone',
    cooldown: 0.16,
    accent: '#38bdf8',
  },
  {
    id: 'lantern',
    slot: 7,
    name: 'Lantern',
    cooldown: 0.2,
    accent: '#fbbf24',
  },
  {
    id: 'pickaxe',
    slot: 8,
    name: 'Pickaxe',
    cooldown: 0.26,
    accent: '#38bdf8',
  },
  {
    id: 'nuke',
    slot: 9,
    name: 'Nuke',
    cooldown: 0.35,
    accent: '#f97316',
  },
  {
    id: 'none',
    slot: 0,
    name: 'Empty',
    cooldown: 0.1,
    accent: '#94a3b8',
  },
];

const GUITAR_SCALE: ReadonlyArray<{ freq: number; label: string }> = [
  { freq: 82.41, label: 'E2' },
  { freq: 98.0, label: 'G2' },
  { freq: 110.0, label: 'A2' },
  { freq: 116.54, label: 'Bb2' },
  { freq: 123.47, label: 'B2' },
  { freq: 146.83, label: 'D3' },
  { freq: 164.81, label: 'E3' },
  { freq: 196.0, label: 'G3' },
  { freq: 220.0, label: 'A3' },
  { freq: 246.94, label: 'B3' },
  { freq: 293.66, label: 'D4' },
  { freq: 329.63, label: 'E4' },
  { freq: 392.0, label: 'G4' },
];

const GUITAR_RIFFS: ReadonlyArray<
  ReadonlyArray<{ step: number; delay: number; dur: number; power?: boolean; bend?: number }>
> = [
  // 0: Classic Blues Shred Ascent + Bend
  [
    { step: 0, delay: 0.0, dur: 0.24, power: true },
    { step: 1, delay: 0.14, dur: 0.18 },
    { step: 2, delay: 0.27, dur: 0.18 },
    { step: 4, delay: 0.40, dur: 0.20 },
    { step: 6, delay: 0.54, dur: 0.28 },
    { step: 9, delay: 0.72, dur: 0.52, bend: -2 },
  ],
  // 1: Thrash Gallop Chug -> High Octave Hook
  [
    { step: 0, delay: 0.0, dur: 0.14, power: true },
    { step: 0, delay: 0.11, dur: 0.14, power: true },
    { step: 0, delay: 0.22, dur: 0.22, power: true },
    { step: 5, delay: 0.38, dur: 0.18, power: true },
    { step: 6, delay: 0.52, dur: 0.24, power: true },
    { step: 10, delay: 0.70, dur: 0.48 },
  ],
  // 2: Cascading Pentatonic Sweep
  [
    { step: 11, delay: 0.0, dur: 0.18 },
    { step: 10, delay: 0.10, dur: 0.18 },
    { step: 9, delay: 0.20, dur: 0.18 },
    { step: 7, delay: 0.30, dur: 0.18 },
    { step: 6, delay: 0.40, dur: 0.26 },
    { step: 4, delay: 0.54, dur: 0.22 },
    { step: 6, delay: 0.70, dur: 0.58, bend: -1 },
  ],
  // 3: Heavy Arena Power Riff
  [
    { step: 0, delay: 0.0, dur: 0.34, power: true },
    { step: 2, delay: 0.26, dur: 0.24, power: true },
    { step: 5, delay: 0.46, dur: 0.26, power: true },
    { step: 4, delay: 0.66, dur: 0.24, power: true },
    { step: 1, delay: 0.86, dur: 0.26, power: true },
    { step: 0, delay: 1.06, dur: 0.62, power: true },
  ],
];

export interface GrappleHookState {
  phase: 'flying' | 'latched' | 'retracting';
  active: boolean;
  tip: [number, number, number];
  vel: [number, number, number];
  anchor: [number, number, number];
  length: number;
  traveled: number;
  maxRange: number;
  latchEase: number;
  targetKind: 'tree' | 'terrain';
  holdTime: number;
  heldPastTap: boolean;
}

export interface Projectile {
  kind: 'pellet' | 'rocket';
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  damage: number;
  radius: number;
}

export interface FxParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  scale: number;
  growRate: number;
  r: number;
  g: number;
  b: number;
  alpha: number;
  life: number;
  maxLife: number;
  yaw: number;
  pitch: number;
  shapeKind: number; // 0: sphere, 1: slash arc
}

export interface FireFeedback {
  recoilPitch: number;
  shake: number;
  lungeX: number;
  lungeZ: number;
}

export class CombatManager {
  projectiles: Projectile[] = [];
  fx: FxParticle[] = [];
  grappleHook: GrappleHookState | null = null;
  cooldownTimer = 0;
  swingAnim = 0;
  recoilAnim = 0;
  strumAnim = 0;
  riffIndex = 0;
  lastGuitarNote = '';

  // Handheld Phone OS & Reels feed state
  readonly reelFeed = new ReelFeedGenerator();
  readonly phoneScreen = new PhoneScreenRenderer();
  phoneApp: PhoneAppId = 'home';
  phoneHomeIndex = 0;
  mapZoomIdx = 0;
  clockEditing = false;
  phoneScreenForce = true;
  reelIndex = 1;
  prevReelIndex = 1;
  reelScroll = 1.0;
  likeBurst = 0;
  likedReels = new Set<number>();

  // Placeable & globally recallable field lantern
  placedLantern: { x: number; y: number; z: number } | null = null;

  // Orbital Nuke Strike targeting, yield tier & falling warhead state
  nukeTierIdx = 1; // Defaults to MK-II Thermobaric; cycle 0..3 with [E]
  nukeTarget: { x: number; y: number; z: number } | null = null;
  nukeDrop: { x: number; y: number; z: number; targetY: number; startY: number; vy: number; tierIdx: number } | null = null;
  nukeFlash = 0;
  nukeSkyDarken = 0;
  private nukeSkyDecay = 0.12;
  private nukeTrailAccum = 0;
  impactFrameTimer = 0;
  impactFrameTotal = 0;
  buttonPressAnim = 0;

  getCurrentNukeTier(): NukeTierDef {
    return NUKE_TIERS[this.nukeTierIdx] ?? NUKE_TIERS[0];
  }

  cycleNukeTier(): NukeTierDef {
    this.nukeTierIdx = (this.nukeTierIdx + 1) % NUKE_TIERS.length;
    const def = this.getCurrentNukeTier();
    bioSynth.playUiTick(460 + def.tier * 130);
    return def;
  }

  markNukeTarget(
    origin: [number, number, number],
    dir: [number, number, number],
    worldSeed: number,
  ): { x: number; y: number; z: number } | null {
    const tHit = raycastTerrain(origin, dir, 185, worldSeed);
    if (!tHit) {
      bioSynth.playNukeBeep(true);
      return null;
    }
    const hit = { x: tHit.x, y: tHit.y, z: tHit.z };
    this.nukeTarget = hit;
    this.buttonPressAnim = 0.65;
    this.cooldownTimer = 0.18;
    bioSynth.playNukeBeep(false);
    return hit;
  }

  cancelNukeTarget(): boolean {
    if (!this.nukeTarget) return false;
    this.nukeTarget = null;
    bioSynth.playNukeBeep(true);
    return true;
  }

  confirmNukeStrike(): boolean {
    if (!this.nukeTarget || this.nukeDrop) return false;
    const tgt = this.nukeTarget;
    const tierDef = this.getCurrentNukeTier();
    const startY = tgt.y + tierDef.dropHeight;
    const v0 = 24 + tierDef.tier * 2;
    const g = 42.0 + tierDef.tier * 4.5;
    const fallTime = (-v0 + Math.sqrt(v0 * v0 + 2 * g * tierDef.dropHeight)) / g;
    this.nukeTarget = null;
    this.nukeTrailAccum = 0;
    this.nukeDrop = {
      x: tgt.x,
      y: startY,
      z: tgt.z,
      targetY: tgt.y,
      startY,
      vy: -v0,
      tierIdx: this.nukeTierIdx,
    };
    this.buttonPressAnim = 1.0;
    this.cooldownTimer = 0.45;
    bioSynth.playNukeConfirm();
    bioSynth.playNukeWhistle([tgt.x, tgt.y + 40, tgt.z], fallTime);
    return true;
  }

  private triggerNukeDetonation(
    x: number,
    y: number,
    z: number,
    tierDef: NukeTierDef,
    sim: EcosystemSim,
    time: number,
    playerPos: { x: number; y: number; z: number },
    onPlayerImpulse?: (ix: number, iy: number, iz: number) => void,
    onShake?: (amount: number) => void,
    onNukeDetonate?: (crater: TerrainCrater) => void,
  ): void {
    const crater: TerrainCrater = {
      x,
      y,
      z,
      radius: tierDef.craterRadius,
      depth: tierDef.craterDepth,
      rimHeight: tierDef.rimHeight,
    };
    onNukeDetonate?.(crater);
    sim.invalidateHabitatSurvey();

    bioSynth.playNukeExplosion([x, y, z], 0.72 + tierDef.tier * 0.26);
    sim.flushNearbyPerchers(x, y, z, 110 + tierDef.tier * 35, time);
    sim.spawnCraterDebris(x, y, z, crater.radius, Math.round(32 + tierDef.tier * 14));

    const pDx = playerPos.x - x;
    const pDy = playerPos.y - y;
    const pDz = playerPos.z - z;
    const pDist = Math.hypot(pDx, pDy, pDz);

    // Impact frames + brief hitstop + intense nuclear flash + lingering darkened ash sky
    this.impactFrameTimer = tierDef.impactDuration;
    this.impactFrameTotal = tierDef.impactDuration;
    if (tierDef.skyDarkenPeak >= this.nukeSkyDarken) {
      this.nukeSkyDarken = tierDef.skyDarkenPeak;
      this.nukeSkyDecay = tierDef.skyDarkenDecay;
    } else {
      this.nukeSkyDecay = Math.min(this.nukeSkyDecay, tierDef.skyDarkenDecay);
    }
    this.nukeFlash = Math.max(
      this.nukeFlash,
      Math.max(0.32 + tierDef.tier * 0.12, 1.15 - pDist / (160 + tierDef.tier * 45)),
    );
    onShake?.(Math.max(0.45, Math.min(2.2, (0.95 + tierDef.tier * 0.32) - pDist * 0.006)));

    const playerPushR = tierDef.blastRadius * 1.12;
    if (pDist < playerPushR && onPlayerImpulse) {
      const falloff = 1 - pDist / playerPushR;
      const invD = 1 / Math.max(0.8, pDist);
      const push = 14 + falloff * (20 + tierDef.tier * 9);
      onPlayerImpulse(pDx * invD * push, 8.0 + falloff * (12.0 + tierDef.tier * 5.0), pDz * invD * push);
    }

    // Push signature nuclear VFX BEFORE bio-splatter so they always fit within MAX_FX_INSTANCES (256)
    const cs = tierDef.cloudScale;
    // 1. Blinding white-hot core flash
    this.fx.push({
      x,
      y: y + 2.5 * cs,
      z,
      vx: 0,
      vy: 3.0 * cs,
      vz: 0,
      scale: 3.8 * cs,
      growRate: 28.0 * cs,
      r: 1.0,
      g: 0.96,
      b: 0.84,
      alpha: 0.99,
      life: 0.75 + tierDef.tier * 0.12,
      maxLife: 0.75 + tierDef.tier * 0.12,
      yaw: 0,
      pitch: 0,
      shapeKind: 0,
    });
    // 2. Massive expanding ground shockwave ring (plus double upper condensation ring on MK-III/IV!)
    this.fx.push({
      x,
      y: y + 1.4,
      z,
      vx: 0,
      vy: 0.25,
      vz: 0,
      scale: 3.5 * cs,
      growRate: 56.0 * cs,
      r: 1.0,
      g: 0.74,
      b: 0.36,
      alpha: 0.94,
      life: 0.95 + tierDef.tier * 0.18,
      maxLife: 0.95 + tierDef.tier * 0.18,
      yaw: 0,
      pitch: Math.PI * 0.5,
      shapeKind: 1,
    });
    if (tierDef.tier >= 3) {
      this.fx.push({
        x,
        y: y + 10.0 * cs,
        z,
        vx: 0,
        vy: 5.5,
        vz: 0,
        scale: 5.0 * cs,
        growRate: 44.0 * cs,
        r: 0.96,
        g: 0.92,
        b: 0.88,
        alpha: 0.72,
        life: 1.5,
        maxLife: 1.5,
        yaw: 0,
        pitch: Math.PI * 0.5,
        shapeKind: 1,
      });
    }
    // 3. Rising incandescent mushroom stem + dark smoke column
    const stemCount = 12 + tierDef.tier * 3;
    for (let s = 0; s < stemCount; s++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 4.2 * cs;
      const isHot = s < stemCount * 0.5;
      this.fx.push({
        x: x + Math.cos(a) * r,
        y: y + 1.5 + s * 1.45 * cs,
        z: z + Math.sin(a) * r,
        vx: Math.cos(a) * 1.2 * cs,
        vy: (9.5 + s * 0.85) * (0.85 + cs * 0.25),
        vz: Math.sin(a) * 1.2 * cs,
        scale: (3.0 + Math.random() * 2.2) * cs,
        growRate: 2.1 * cs,
        r: isHot ? 1.0 : 0.22,
        g: isHot ? 0.42 + Math.random() * 0.25 : 0.18,
        b: isHot ? 0.10 : 0.18,
        alpha: isHot ? 0.88 : 0.76,
        life: 3.6 + tierDef.tier * 0.65 + Math.random() * 1.4,
        maxLife: 5.0 + tierDef.tier * 0.65,
        yaw: 0,
        pitch: 0,
        shapeKind: 0,
      });
    }
    // 4. Broad billowing mushroom cap lobes
    const capCount = 14 + tierDef.tier * 4;
    for (let m = 0; m < capCount; m++) {
      const a = (m / capCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const radialSpeed = (5.0 + Math.random() * 6.0) * cs;
      const glowing = m % 2 === 0;
      this.fx.push({
        x: x + Math.cos(a) * 3.0 * cs,
        y: y + (11.5 + Math.random() * 5.5) * cs,
        z: z + Math.sin(a) * 3.0 * cs,
        vx: Math.cos(a) * radialSpeed,
        vy: (7.5 + Math.random() * 4.5) * (0.85 + cs * 0.25),
        vz: Math.sin(a) * radialSpeed,
        scale: (5.2 + Math.random() * 3.5) * cs,
        growRate: 3.2 * cs,
        r: glowing ? 1.0 : 0.34,
        g: glowing ? 0.46 + Math.random() * 0.22 : 0.22,
        b: glowing ? 0.12 : 0.19,
        alpha: 0.86,
        life: 4.4 + tierDef.tier * 0.85 + Math.random() * 1.6,
        maxLife: 6.0 + tierDef.tier * 0.85,
        yaw: 0,
        pitch: 0,
        shapeKind: 0,
      });
    }

    // Massive blast damage obliterating fauna in range & hurling gargantuans (cap splatter budget)
    const blastRadius = tierDef.blastRadius;
    let splatterBudget = 64;
    for (const c of sim.creatures) {
      if (c.dead) continue;
      const dx = c.x - x;
      const dy = c.y - y;
      const dz = c.z - z;
      const dist = Math.hypot(dx, dy, dz);
      const effDist = Math.max(0, dist - c.genome.size * 0.7);
      if (effDist > blastRadius) continue;
      const falloff = 1 - effDist / blastRadius;
      const invD = 1 / Math.max(0.5, dist);
      const impulseMag = 20 + falloff * (28 + tierDef.tier * 12);
      sim.damageCreature(
        c.uid,
        tierDef.maxDamage * (0.2 + 0.8 * falloff),
        [dx * invD * impulseMag, 10.0 + falloff * (16.0 + tierDef.tier * 6.0), dz * invD * impulseMag],
        time,
      );
      if (splatterBudget > 0) {
        const count = Math.min(6, splatterBudget);
        this.spawnBioSplatter(c.x, c.y, c.z, [1.0, 0.48, 0.14], count);
        splatterBudget -= count;
      }
    }
  }

  placeLantern(
    origin: [number, number, number],
    dir: [number, number, number],
    worldSeed: number,
  ): { x: number; y: number; z: number } {
    const hit = raycastTerrain(origin, dir, 7.5, worldSeed);
    let lx: number;
    let ly: number;
    let lz: number;
    if (hit) {
      lx = hit.x + hit.nx * 0.26;
      // Push upward on floors/walls, downward into open cave air on ceilings/overhangs
      ly = hit.ny >= 0 ? hit.y + Math.max(0.28, hit.ny * 0.30) : hit.y + hit.ny * 0.38;
      lz = hit.z + hit.nz * 0.26;
    } else {
      const fx = origin[0] + dir[0] * 2.4;
      const fy = origin[1] + dir[1] * 2.4;
      const fz = origin[2] + dir[2] * 2.4;
      const downHit = raycastTerrain([fx, fy, fz], [0, -1, 0], 6.0, worldSeed);
      if (downHit) {
        lx = downHit.x;
        ly = downHit.y + 0.32;
        lz = downHit.z;
      } else {
        lx = fx;
        ly = fy - 0.3;
        lz = fz;
      }
    }
    this.placedLantern = { x: lx, y: ly, z: lz };
    this.cooldownTimer = 0.2;
    this.recoilAnim = 0.35;
    this.spawnBioSplatter(lx, ly + 0.1, lz, [1.0, 0.78, 0.35], 6);
    bioSynth.playUiConfirm(true);
    return this.placedLantern;
  }

  recallLantern(): boolean {
    if (!this.placedLantern) return false;
    const old = this.placedLantern;
    this.placedLantern = null;
    this.cooldownTimer = 0.2;
    this.recoilAnim = 0.3;
    this.spawnBioSplatter(old.x, old.y + 0.1, old.z, [1.0, 0.85, 0.48], 6);
    bioSynth.playUiConfirm(false);
    return true;
  }

  cycleHomeApp(): number {
    this.phoneHomeIndex = (this.phoneHomeIndex + 1) % PHONE_HOME_APPS.length;
    this.phoneScreenForce = true;
    bioSynth.playUiTick(560 + this.phoneHomeIndex * 70);
    return this.phoneHomeIndex;
  }

  confirmHomeApp(): HomeAppShortcut {
    const app = PHONE_HOME_APPS[this.phoneHomeIndex]?.id ?? 'reels';
    this.clockEditing = false;
    this.phoneScreenForce = true;
    bioSynth.playUiConfirm(true);
    if (app !== 'atlas') {
      this.phoneApp = app;
    }
    return app;
  }

  goPhoneHome(): void {
    this.phoneApp = 'home';
    this.clockEditing = false;
    this.phoneScreenForce = true;
    bioSynth.playUiConfirm(false);
  }

  cycleMapZoom(): number {
    this.mapZoomIdx = (this.mapZoomIdx + 1) % MAP_ZOOM_METERS.length;
    this.phoneScreenForce = true;
    bioSynth.playUiTick(700);
    return MAP_ZOOM_METERS[this.mapZoomIdx];
  }

  nextReel(catalog: Record<string, CatalogEntry> = {}, worldSeed = 1): number {
    if (this.cooldownTimer > 0) return this.reelIndex;
    this.cooldownTimer = 0.16;
    this.prevReelIndex = this.reelIndex;
    this.reelIndex++;
    this.reelScroll = 0;
    const nextMeta = this.reelFeed.getOrCreateReel(this.reelIndex, catalog, worldSeed);
    bioSynth.playPhoneSwipe(nextMeta.seed, nextMeta.genome.vocal, nextMeta.format);
    return this.reelIndex;
  }

  toggleLikeReel(): boolean {
    if (this.likedReels.has(this.reelIndex)) {
      this.likedReels.delete(this.reelIndex);
      return false;
    }
    this.likedReels.add(this.reelIndex);
    this.likeBurst = 1.0;
    bioSynth.playPhoneLike();
    return true;
  }

  playGuitarStrum(
    origin: [number, number, number],
    dir: [number, number, number],
    pitch: number,
    powerChord: boolean,
    sim: EcosystemSim,
    time: number,
  ): string {
    const t = Math.max(0, Math.min(1, (pitch + 1.05) / 2.1));
    const idx = Math.min(GUITAR_SCALE.length - 1, Math.floor(t * GUITAR_SCALE.length));
    const note = GUITAR_SCALE[idx];
    const bendFrom = !powerChord && pitch > 0.65 && idx > 0 ? GUITAR_SCALE[idx - 1].freq : undefined;

    this.cooldownTimer = 0.14;
    this.strumAnim = 1.0;
    this.lastGuitarNote = powerChord ? `${note.label} Power` : note.label;
    bioSynth.playGuitarNote(note.freq, { powerChord, duration: 0.62, bendFrom });

    this.fx.push({
      x: origin[0] + dir[0] * 2.1,
      y: origin[1] + dir[1] * 2.1 - 0.14,
      z: origin[2] + dir[2] * 2.1,
      vx: dir[0] * 12.0,
      vy: dir[1] * 12.0,
      vz: dir[2] * 12.0,
      scale: 0.38,
      growRate: 1.6,
      r: powerChord ? 1.0 : 0.96,
      g: powerChord ? 0.38 : 0.52,
      b: powerChord ? 0.68 : 0.92,
      alpha: 0.55,
      life: 0.36,
      maxLife: 0.36,
      yaw: Math.atan2(dir[0], dir[2]),
      pitch: Math.asin(Math.max(-1, Math.min(1, dir[1]))),
      shapeKind: 1,
    });

    sim.attractByMusic(origin[0], origin[2], powerChord ? 38 : 30, time, 1);
    return this.lastGuitarNote;
  }

  playGuitarRiff(
    origin: [number, number, number],
    dir: [number, number, number],
    pitch: number,
    powerOverride: boolean,
    sim: EcosystemSim,
    time: number,
  ): string {
    if (this.cooldownTimer > 0) return this.lastGuitarNote;
    const riff = GUITAR_RIFFS[this.riffIndex % GUITAR_RIFFS.length];
    const riffNames = ['Blues Shred', 'Gallop Riff', 'Solo Sweep', 'Power Anthem'];
    const name = riffNames[this.riffIndex % riffNames.length];
    this.riffIndex++;
    this.cooldownTimer = 0.92;
    this.strumAnim = 1.25;
    this.lastGuitarNote = name;

    const transpose = Math.round(Math.max(-1, Math.min(2, pitch * 2)));
    for (const ev of riff) {
      const ni = Math.max(0, Math.min(GUITAR_SCALE.length - 1, ev.step + transpose));
      const freq = GUITAR_SCALE[ni].freq;
      const bendFrom = ev.bend !== undefined ? GUITAR_SCALE[Math.max(0, ni + ev.bend)].freq : undefined;
      bioSynth.playGuitarNote(freq, {
        powerChord: ev.power || powerOverride,
        duration: ev.dur,
        delay: ev.delay,
        bendFrom,
      });
    }

    this.fx.push({
      x: origin[0] + dir[0] * 2.3,
      y: origin[1] + dir[1] * 2.3 - 0.12,
      z: origin[2] + dir[2] * 2.3,
      vx: dir[0] * 15.0,
      vy: dir[1] * 15.0,
      vz: dir[2] * 15.0,
      scale: 0.55,
      growRate: 2.2,
      r: 0.98,
      g: 0.45,
      b: 0.85,
      alpha: 0.65,
      life: 0.46,
      maxLife: 0.46,
      yaw: Math.atan2(dir[0], dir[2]),
      pitch: Math.asin(Math.max(-1, Math.min(1, dir[1]))),
      shapeKind: 1,
    });

    sim.attractByMusic(origin[0], origin[2], 46, time, 2);
    return name;
  }

  fireWeapon(
    weapon: WeaponId,
    origin: [number, number, number],
    dir: [number, number, number],
    yaw: number,
    pitch: number,
    sim: EcosystemSim,
    time: number,
  ): FireFeedback | null {
    if (weapon === 'magnifier' || weapon === 'grapple' || weapon === 'guitar' || this.cooldownTimer > 0) return null;

    if (weapon === 'sword') {
      this.cooldownTimer = 0.36;
      this.swingAnim = 1.0;
      bioSynth.playSwordSlash();

      // Forward-projected slash arc aligned with where the player is aiming
      this.fx.push({
        x: origin[0] + dir[0] * 2.55,
        y: origin[1] + dir[1] * 2.55 - 0.12,
        z: origin[2] + dir[2] * 2.55,
        vx: dir[0] * 7.5,
        vy: dir[1] * 7.5,
        vz: dir[2] * 7.5,
        scale: 1.35,
        growRate: 3.2,
        r: 0.42,
        g: 0.85,
        b: 1.0,
        alpha: 0.95,
        life: 0.18,
        maxLife: 0.18,
        yaw,
        pitch,
        shapeKind: 1,
      });

      // Forward blade segment [0.85m .. 5.5m] in front of camera (no 360/sideways AoE around player!)
      const bladeMinT = 0.85;
      const bladeMaxT = 5.5;
      const bladeTolerance = 0.78;
      let hitCount = 0;
      let firstHitPos: [number, number, number] | undefined;

      for (const c of sim.creatures) {
        if (c.dead) continue;
        const g = c.genome;
        const sc = c.juvenileScale;
        const halfLen = g.lengthRatio * g.size * sc * 0.85;
        const bodyR = Math.max(0.42, Math.max(g.widthRatio, g.heightRatio) * g.size * sc * 0.92);

        // Closest point between creature's oriented spine segment and forward aim ray
        const ccp = Math.cos(c.pitch);
        const cfx = Math.sin(c.yaw) * ccp;
        const cfy = -Math.sin(c.pitch);
        const cfz = Math.cos(c.yaw) * ccp;

        // Sample 3 points along the creature's spine (tail, center, head) for reliable forward hits on long creatures
        let hitPoint: [number, number, number] | null = null;
        let bestDist = Infinity;
        for (let s = -1; s <= 1; s++) {
          const sx = c.x + cfx * halfLen * s * 0.72;
          const sy = c.y + cfy * halfLen * s * 0.72;
          const sz = c.z + cfz * halfLen * s * 0.72;

          const rx = sx - origin[0];
          const ry = sy - origin[1];
          const rz = sz - origin[2];

          const forwardT = rx * dir[0] + ry * dir[1] + rz * dir[2];
          // Must be strictly in front of the player (within forward reach)
          if (forwardT < 0.55 - bodyR * 0.35 || forwardT > bladeMaxT + bodyR * 0.75) continue;

          const clampedT = Math.max(bladeMinT, Math.min(bladeMaxT, forwardT));
          const px = origin[0] + dir[0] * clampedT;
          const py = origin[1] + dir[1] * clampedT;
          const pz = origin[2] + dir[2] * clampedT;
          const perpDist = Math.hypot(sx - px, sy - py, sz - pz);

          // Tight forward cone check so off-axis creatures beside you are never grazed
          const toLen = Math.hypot(rx, ry, rz) || 0.01;
          const forwardCos = forwardT / toLen;
          if (perpDist <= bodyR + bladeTolerance && (forwardCos >= 0.74 || perpDist <= bodyR * 0.95)) {
            if (perpDist < bestDist) {
              bestDist = perpDist;
              hitPoint = [sx, sy, sz];
            }
          }
        }

        if (!hitPoint) continue;

        hitCount++;
        if (!firstHitPos) firstHitPos = hitPoint;
        sim.damageCreature(c.uid, 42, [dir[0] * 12, 5.8, dir[2] * 12], time);
        this.spawnBioSplatter(hitPoint[0], hitPoint[1], hitPoint[2], g.glowColor, 10);
      }

      if (hitCount > 0) bioSynth.playHitImpact(false, firstHitPos);

      return {
        recoilPitch: 0.025,
        shake: hitCount > 0 ? 0.25 : 0.08,
        lungeX: dir[0] * 3.8,
        lungeZ: dir[2] * 3.8,
      };
    }

    if (weapon === 'shotgun') {
      this.cooldownTimer = 0.72;
      this.recoilAnim = 1.0;
      bioSynth.playShotgunBlast();
      sim.flushNearbyPerchers(origin[0], origin[1], origin[2], 36, time);

      this.fx.push({
        x: origin[0] + dir[0] * 1.1,
        y: origin[1] + dir[1] * 1.1 - 0.12,
        z: origin[2] + dir[2] * 1.1,
        vx: 0,
        vy: 0,
        vz: 0,
        scale: 0.65,
        growRate: 2.2,
        r: 1.0,
        g: 0.78,
        b: 0.32,
        alpha: 0.9,
        life: 0.1,
        maxLife: 0.1,
        yaw: 0,
        pitch: 0,
        shapeKind: 0,
      });

      const rx = -Math.cos(yaw);
      const rz = Math.sin(yaw);
      const ux = -Math.sin(yaw) * Math.sin(pitch);
      const uy = Math.cos(pitch);
      const uz = -Math.cos(yaw) * Math.sin(pitch);

      for (let i = 0; i < 7; i++) {
        const sx = (Math.random() - 0.5) * 0.14;
        const sy = (Math.random() - 0.5) * 0.11;
        const vx = (dir[0] + rx * sx + ux * sy) * 88;
        const vy = (dir[1] + uy * sy) * 88;
        const vz = (dir[2] + rz * sx + uz * sy) * 88;
        this.projectiles.push({
          kind: 'pellet',
          x: origin[0] + dir[0] * 0.8,
          y: origin[1] + dir[1] * 0.8 - 0.08,
          z: origin[2] + dir[2] * 0.8,
          vx,
          vy,
          vz,
          life: 0.55,
          damage: 20,
          radius: 0.35,
        });
      }

      return {
        recoilPitch: 0.085,
        shake: 0.42,
        lungeX: -dir[0] * 2.4,
        lungeZ: -dir[2] * 2.4,
      };
    }

    if (weapon === 'bazooka') {
      this.cooldownTimer = 1.15;
      this.recoilAnim = 1.0;
      bioSynth.playBazookaLaunch();
      sim.flushNearbyPerchers(origin[0], origin[1], origin[2], 42, time);

      this.projectiles.push({
        kind: 'rocket',
        x: origin[0] + dir[0] * 0.9,
        y: origin[1] + dir[1] * 0.9 - 0.12,
        z: origin[2] + dir[2] * 0.9,
        vx: dir[0] * 50,
        vy: dir[1] * 50,
        vz: dir[2] * 50,
        life: 3.5,
        damage: 145,
        radius: 0.55,
      });

      return {
        recoilPitch: 0.11,
        shake: 0.55,
        lungeX: -dir[0] * 3.0,
        lungeZ: -dir[2] * 3.0,
      };
    }

    return null;
  }

  private spawnBioSplatter(
    x: number,
    y: number,
    z: number,
    glow: [number, number, number],
    count: number,
  ): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * 6.5;
      const crimson = i % 2 === 0;
      this.fx.push({
        x,
        y,
        z,
        vx: Math.cos(a) * spd,
        vy: 1.5 + Math.random() * 5.5,
        vz: Math.sin(a) * spd,
        scale: 0.16 + Math.random() * 0.18,
        growRate: -0.22,
        r: crimson ? 0.92 : glow[0],
        g: crimson ? 0.12 : glow[1],
        b: crimson ? 0.18 : glow[2],
        alpha: 0.95,
        life: 0.42,
        maxLife: 0.42,
        yaw: 0,
        pitch: 0,
        shapeKind: 0,
      });
    }
  }

  private triggerExplosion(
    x: number,
    y: number,
    z: number,
    sim: EcosystemSim,
    time: number,
    playerPos: { x: number; y: number; z: number },
    onPlayerImpulse?: (ix: number, iy: number, iz: number) => void,
    onShake?: (amount: number) => void,
  ): void {
    bioSynth.playExplosion([x, y, z]);
    onShake?.(0.95);
    sim.flushNearbyPerchers(x, y, z, 48, time);

    this.fx.push({
      x,
      y,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      scale: 0.9,
      growRate: 25.0,
      r: 1.0,
      g: 0.45,
      b: 0.15,
      alpha: 0.85,
      life: 0.42,
      maxLife: 0.42,
      yaw: 0,
      pitch: 0,
      shapeKind: 0,
    });

    this.fx.push({
      x,
      y,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      scale: 0.6,
      growRate: 14.0,
      r: 1.0,
      g: 0.94,
      b: 0.72,
      alpha: 0.95,
      life: 0.22,
      maxLife: 0.22,
      yaw: 0,
      pitch: 0,
      shapeKind: 0,
    });

    this.spawnBioSplatter(x, y + 0.3, z, [1.0, 0.58, 0.2], 14);

    // Rocket jump impulse on player
    const pdx = playerPos.x - x;
    const pdy = playerPos.y - y;
    const pdz = playerPos.z - z;
    const pDist = Math.hypot(pdx, pdy, pdz);
    const jumpRadius = 11.5;
    if (pDist < jumpRadius && onPlayerImpulse) {
      const falloff = 1 - pDist / jumpRadius;
      const hDist = Math.hypot(pdx, pdz);
      const horizScale = hDist > 0.15 ? (11 + falloff * 14) / hDist : 0;
      const upBoost = 13.5 + falloff * 13.5;
      onPlayerImpulse(pdx * horizScale, upBoost, pdz * horizScale);
    }

    const blastRadius = 11.5;
    for (const c of sim.creatures) {
      if (c.dead) continue;
      const dx = c.x - x;
      const dy = c.y - y;
      const dz = c.z - z;
      const dist = Math.hypot(dx, dy, dz);
      const effectiveDist = Math.max(0, dist - c.genome.size * 0.6);
      if (effectiveDist > blastRadius) continue;

      const falloff = 1 - effectiveDist / blastRadius;
      const invD = 1 / Math.max(0.5, dist);
      const impulseMag = 18 + falloff * 20;
      sim.damageCreature(
        c.uid,
        40 + falloff * 120,
        [dx * invD * impulseMag, 7.5 + falloff * 10.0, dz * invD * impulseMag],
        time,
      );
      this.spawnBioSplatter(c.x, c.y, c.z, c.genome.glowColor, 10);
    }
  }

  update(
    dt: number,
    sim: EcosystemSim,
    time: number,
    playerPos: { x: number; y: number; z: number },
    onPlayerImpulse?: (ix: number, iy: number, iz: number) => void,
    onShake?: (amount: number) => void,
    onNukeDetonate?: (crater: TerrainCrater) => void,
  ): void {
    this.cooldownTimer = Math.max(0, this.cooldownTimer - dt);
    this.swingAnim = Math.max(0, this.swingAnim - dt * 3.8);
    this.recoilAnim = Math.max(0, this.recoilAnim - dt * 4.5);
    this.strumAnim = Math.max(0, this.strumAnim - dt * 3.2);
    this.buttonPressAnim = Math.max(0, this.buttonPressAnim - dt * 4.0);
    this.impactFrameTimer = Math.max(0, this.impactFrameTimer - dt);
    // Hold peak flash during impact frames, then melt smoothly out
    if (this.impactFrameTimer <= 0) {
      this.nukeFlash = Math.max(0, this.nukeFlash - dt * 1.15);
    }
    if (!this.nukeDrop) {
      this.nukeSkyDarken = Math.max(0, this.nukeSkyDarken - dt * this.nukeSkyDecay);
    }
    this.reelScroll = Math.min(1, this.reelScroll + dt * 4.2);
    this.likeBurst = Math.max(0, this.likeBurst - dt * 2.4);

    // Step falling orbital nuke warhead from high sky down to marked target
    if (this.nukeDrop) {
      const nd = this.nukeDrop;
      const tierDef = NUKE_TIERS[nd.tierIdx] ?? NUKE_TIERS[1];
      nd.vy -= (42.0 + tierDef.tier * 4.5) * dt;
      nd.y += nd.vy * dt;
      // Ominous eclipse-like sky darkening builds up as higher-tier warheads descend!
      const descentFrac = Math.max(0, Math.min(1, (nd.startY - nd.y) / Math.max(1, nd.startY - nd.targetY)));
      const preDarkenTarget = tierDef.skyDarkenPeak * 0.82 * Math.pow(descentFrac, 0.8);
      if (preDarkenTarget > this.nukeSkyDarken) {
        this.nukeSkyDarken = preDarkenTarget;
      }
      this.nukeTrailAccum += dt;
      if (this.nukeTrailAccum >= 0.032) {
        this.nukeTrailAccum = this.nukeTrailAccum % 0.032;
        this.fx.push({
          x: nd.x + (Math.random() - 0.5) * (0.4 + tierDef.tier * 0.25),
          y: nd.y + 1.4,
          z: nd.z + (Math.random() - 0.5) * (0.4 + tierDef.tier * 0.25),
          vx: (Math.random() - 0.5) * 1.4,
          vy: 2.5,
          vz: (Math.random() - 0.5) * 1.4,
          scale: 0.65 + tierDef.tier * 0.28,
          growRate: 2.2 + tierDef.tier * 0.5,
          r: 1.0,
          g: 0.56,
          b: 0.16,
          alpha: 0.88,
          life: 0.45 + tierDef.tier * 0.08,
          maxLife: 0.45 + tierDef.tier * 0.08,
          yaw: 0,
          pitch: 0,
          shapeKind: 0,
        });
      }
      if (nd.y <= nd.targetY + 0.5) {
        const hitX = nd.x;
        const hitY = nd.targetY;
        const hitZ = nd.z;
        this.nukeDrop = null;
        this.triggerNukeDetonation(
          hitX,
          hitY,
          hitZ,
          tierDef,
          sim,
          time,
          playerPos,
          onPlayerImpulse,
          onShake,
          onNukeDetonate,
        );
      }
    }

    const hk = this.grappleHook;
    if (hk?.active) {
      if (hk.phase === 'flying') {
        const prevTip: [number, number, number] = [hk.tip[0], hk.tip[1], hk.tip[2]];
        const stepX = hk.vel[0] * dt;
        const stepY = hk.vel[1] * dt;
        const stepZ = hk.vel[2] * dt;
        const stepDist = Math.hypot(stepX, stepY, stepZ);
        if (stepDist > 1e-4) {
          const dir: [number, number, number] = [stepX / stepDist, stepY / stepDist, stepZ / stepDist];
          const treeCols = getActiveTreeColliders(prevTip[0] + stepX * 0.5, prevTip[2] + stepZ * 0.5, sim.worldSeed);
          const treeHit = raycastTrees(treeCols, prevTip, dir, stepDist, 0.45);
          const terrainHit = raycastTerrain(prevTip, dir, (treeHit ? treeHit.dist : stepDist) + 0.15, sim.worldSeed);

          const hit =
            terrainHit && (!treeHit || terrainHit.dist <= treeHit.dist)
              ? { x: terrainHit.x, y: terrainHit.y, z: terrainHit.z, kind: 'terrain' as const }
              : treeHit
                ? { x: treeHit.x, y: treeHit.y, z: treeHit.z, kind: 'tree' as const }
                : null;

          if (hit) {
            hk.phase = 'latched';
            hk.tip = [hit.x, hit.y, hit.z];
            hk.anchor = [hit.x, hit.y, hit.z];
            hk.targetKind = hit.kind;
            hk.latchEase = 0;
            const curDist = Math.hypot(hit.x - playerPos.x, hit.y - playerPos.y, hit.z - playerPos.z);
            hk.length = Math.max(2.6, curDist * 0.96);
            this.recoilAnim = Math.max(this.recoilAnim, 0.55);
            bioSynth.playGrappleFire(true, [hit.x, hit.y, hit.z]);
            onShake?.(0.12);
          } else {
            hk.tip[0] += stepX;
            hk.tip[1] += stepY;
            hk.tip[2] += stepZ;
            hk.traveled += stepDist;
            if (hk.traveled >= hk.maxRange) {
              hk.phase = 'retracting';
            }
          }
        }
      } else if (hk.phase === 'latched') {
        hk.latchEase = Math.min(1, hk.latchEase + dt * 7.2);
      } else if (hk.phase === 'retracting') {
        const dx = playerPos.x - hk.tip[0];
        const dy = playerPos.y - 0.1 - hk.tip[1];
        const dz = playerPos.z - hk.tip[2];
        const d = Math.hypot(dx, dy, dz);
        const pull = 165 * dt;
        if (d <= pull + 0.9) {
          this.grappleHook = null;
        } else {
          hk.tip[0] += (dx / d) * pull;
          hk.tip[1] += (dy / d) * pull;
          hk.tip[2] += (dz / d) * pull;
        }
      }
    }

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      if (p.life <= 0) {
        if (p.kind === 'rocket') {
          this.triggerExplosion(p.x, p.y, p.z, sim, time, playerPos, onPlayerImpulse, onShake);
        }
        this.projectiles.splice(i, 1);
        continue;
      }

      if (p.kind === 'rocket') {
        p.vy -= 4.2 * dt;
        if (Math.random() < 0.75) {
          this.fx.push({
            x: p.x,
            y: p.y,
            z: p.z,
            vx: (Math.random() - 0.5) * 1.2,
            vy: (Math.random() - 0.5) * 1.2,
            vz: (Math.random() - 0.5) * 1.2,
            scale: 0.24,
            growRate: 0.8,
            r: 1.0,
            g: 0.62,
            b: 0.22,
            alpha: 0.75,
            life: 0.22,
            maxLife: 0.22,
            yaw: 0,
            pitch: 0,
            shapeKind: 0,
          });
        }
      }

      const nx = p.x + p.vx * dt;
      const ny = p.y + p.vy * dt;
      const nz = p.z + p.vz * dt;
      const stepDist = Math.hypot(nx - p.x, ny - p.y, nz - p.z);
      const treeColliders = getActiveTreeColliders(nx, nz, sim.worldSeed);

      let hitCreature = false;
      for (const c of sim.creatures) {
        if (c.dead) continue;
        const hitR = Math.max(c.genome.widthRatio, c.genome.lengthRatio * 0.65) * c.genome.size + p.radius;
        const d = Math.hypot(nx - c.x, ny - c.y, nz - c.z);
        if (d <= hitR) {
          if (p.kind === 'rocket') {
            this.triggerExplosion(nx, ny, nz, sim, time, playerPos, onPlayerImpulse, onShake);
          } else {
            const spd = Math.hypot(p.vx, p.vy, p.vz) || 1;
            sim.damageCreature(
              c.uid,
              p.damage,
              [(p.vx / spd) * 8.5, 3.4, (p.vz / spd) * 8.5],
              time,
            );
            bioSynth.playHitImpact(true, [nx, ny, nz]);
            this.spawnBioSplatter(nx, ny, nz, c.genome.glowColor, 6);
          }
          hitCreature = true;
          break;
        }
      }

      if (hitCreature) {
        this.projectiles.splice(i, 1);
        continue;
      }

      if (stepDist > 1e-4) {
        const treeHit = raycastTrees(
          treeColliders,
          [p.x, p.y, p.z],
          [(nx - p.x) / stepDist, (ny - p.y) / stepDist, (nz - p.z) / stepDist],
          stepDist,
          p.radius * 0.5,
        );
        if (treeHit) {
          if (p.kind === 'rocket') {
            this.triggerExplosion(treeHit.x, treeHit.y, treeHit.z, sim, time, playerPos, onPlayerImpulse, onShake);
          } else {
            this.spawnBioSplatter(treeHit.x, treeHit.y, treeHit.z, [0.42, 0.95, 0.68], 4);
          }
          this.projectiles.splice(i, 1);
          continue;
        }
      }

      if (sampleTerrainDensity(nx, ny, nz, sim.worldSeed) > 0) {
        if (p.kind === 'rocket') {
          this.triggerExplosion(nx, ny, nz, sim, time, playerPos, onPlayerImpulse, onShake);
        } else {
          this.spawnBioSplatter(nx, ny, nz, [1.0, 0.78, 0.35], 3);
        }
        this.projectiles.splice(i, 1);
        continue;
      }

      p.x = nx;
      p.y = ny;
      p.z = nz;
    }

    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.life -= dt;
      if (f.life <= 0) {
        this.fx.splice(i, 1);
        continue;
      }
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.z += f.vz * dt;
      if (f.shapeKind === 0 && f.growRate < 0) {
        f.vy -= 14.0 * dt; // gravity on splatter droplets
      }
      f.scale = Math.max(0.02, f.scale + f.growRate * dt);
    }
  }
}
