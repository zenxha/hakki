import { bioSynth, getCreatureAcousticRange } from '../audio/bioSynth';
import { getActiveTreeColliders, type TreeCollider } from '../engine/floraMesh';
import { type BiomeId, sampleTerrain, sampleTerrainDensity, WATER_LEVEL } from '../procgen/biomes';
import { type BehaviorState, type CreatureGenome, generateRegionalSpecies } from '../procgen/genome';
import { buildCreatureMesh, type ProceduralMesh } from '../procgen/meshBuilder';
import { createRng, hash2D } from '../procgen/rng';

export const REGION_SIZE = 240;

type EcologicalPlane = 'water' | 'air' | 'ground';
export type GazeStyle =
  | 'side-eye'
  | 'curious-tilt'
  | 'broadside-threat'
  | 'square-up'
  | 'majestic-glance'
  | 'uncanny-watch';

export function getGazeStyle(g: CreatureGenome): GazeStyle {
  if (g.temperament === '???' || g.bodyPlan === 'anomaly') return 'uncanny-watch';
  if (g.isGargantuan) return 'majestic-glance';
  if (g.temperament === 'curious') return 'curious-tilt';
  if (g.temperament === 'territorial') {
    // Some territorial species flank broadside to display size/crests, forward-eyed hunters square up
    return g.eyeForwardBias >= 0.66 || (g.seed & 1) === 1 ? 'square-up' : 'broadside-threat';
  }
  if (g.eyeForwardBias < 0.5 || g.temperament === 'skittish' || g.temperament === 'serene') {
    return 'side-eye';
  }
  return 'curious-tilt';
}

function wrapAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

function getEcologicalPlane(g: CreatureGenome): EcologicalPlane {
  if (g.habitat === 'aquatic') return 'water';
  if (g.locomotion === 'hover') return 'air';
  return 'ground';
}

function isSeafloorDweller(g: CreatureGenome): boolean {
  return g.habitat === 'aquatic' && g.locomotion !== 'swim';
}

function getNightness(timeOfDay: number): number {
  const sunAngle = (timeOfDay - 0.05) * Math.PI * 2;
  const sunY = Math.sin(sunAngle);
  return Math.max(0, Math.min(1, (0.08 - sunY) / 0.24));
}

function getFlyerMinClearY(
  g: CreatureGenome,
  mesh: ProceduralMesh,
  terrainY: number,
  allowPerch = false,
  scale = 1.0,
): number {
  const groundRef = Math.max(WATER_LEVEL, terrainY);
  const gOff = mesh.groundOffset * scale;
  if (allowPerch && terrainY >= WATER_LEVEL + 0.25 && g.bodyPlan === 'glider' && g.limbPairs > 0 && !g.isGargantuan) {
    return terrainY + gOff;
  }
  const margin = g.isGargantuan ? 1.45 : g.bodyPlan === 'jelly' ? 0.65 : 0.42;
  return groundRef + gOff + margin;
}

function getPreferredFlyerBand(
  g: CreatureGenome,
  mesh: ProceduralMesh,
  terrainY: number,
  altBias: number,
  scale = 1.0,
): { center: number; minPref: number; maxPref: number } {
  const groundRef = Math.max(WATER_LEVEL, terrainY) + mesh.groundOffset * scale;
  const isLowCoastalSkimmer =
    terrainY < WATER_LEVEL &&
    !g.isGargantuan &&
    (g.bodyPlan === 'glider' || g.bodyPlan === 'ray') &&
    g.hoverHeight < 4.8;
  if (isLowCoastalSkimmer) {
    return {
      center: groundRef + 1.15 + altBias * 0.25,
      minPref: groundRef + 0.45,
      maxPref: groundRef + 3.4,
    };
  }
  const prefH = Math.max(2.0, g.hoverHeight + altBias);
  const spread = g.isGargantuan
    ? Math.max(12.0, prefH * 0.55)
    : Math.max(4.5, prefH * 0.52);
  return {
    center: groundRef + prefH,
    minPref: Math.max(groundRef + (g.isGargantuan ? 9.0 : 1.4), groundRef + prefH - spread * 0.65),
    maxPref: groundRef + prefH + spread,
  };
}

function getSurfaceTargetY(
  g: CreatureGenome,
  mesh: ProceduralMesh,
  terrainY: number,
  phase: number,
  climbOffset = 0,
  scale = 1.0,
): number {
  const gOff = mesh.groundOffset * scale;
  if (g.locomotion === 'hover') {
    if (terrainY < WATER_LEVEL) {
      const isLowCoastalSkimmer =
        !g.isGargantuan &&
        (g.bodyPlan === 'glider' || g.bodyPlan === 'ray') &&
        g.hoverHeight < 4.8 &&
        climbOffset < 0.5;
      if (isLowCoastalSkimmer) {
        return WATER_LEVEL + gOff + 0.85 + Math.sin(phase * 1.2) * 0.2;
      }
      return WATER_LEVEL + gOff + g.hoverHeight + climbOffset;
    }
    return terrainY + gOff + g.hoverHeight + climbOffset;
  }
  if (isSeafloorDweller(g)) {
    return terrainY + gOff;
  }
  if (g.habitat === 'amphibious' && terrainY < WATER_LEVEL - 0.35) {
    return Math.max(WATER_LEVEL - 0.72, terrainY) + gOff;
  }
  if (terrainY < WATER_LEVEL - 0.5) {
    // Terrestrial creature briefly wading/swimming back toward shore buoys near surface
    return WATER_LEVEL - 0.45 + gOff * 0.5 + Math.sin(phase * 1.4) * 0.08;
  }
  return terrainY + gOff;
}

export interface CreatureEntity {
  uid: number;
  genome: CreatureGenome;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  speed: number;
  phase: number;
  behavior: BehaviorState;
  stateTimer: number;
  callPulse: number;
  targetYaw: number;
  targetDepthY: number;
  flightVy: number;
  preferredAltOffset: number;
  headYaw: number;
  headPitch: number;
  limbPose: number; // -2: sleeping curled, -1: jelly tentacles, 0: ground/perched, 0..1: aerial tucked, 1..2: aerial talon-strike
  injuredSide: number; // -1 or +1 asymmetric limp/wing-droop side
  bleedTimer: number;
  stumbleTimer: number;
  isJuvenile: boolean;
  juvenileScale: number; // 1.0 for adults, ~0.46..0.58 for juveniles
  parentUid: number; // 0 for adults, parent uid for juveniles
  sleepAmt: number; // 0..1 smooth sleep pose blend
  turnBend: number; // -1..+1 smooth spine curvature during turns
  scanHighlight: number;
  hasTreePerch: boolean;
  perchX: number;
  perchY: number;
  perchZ: number;
  glowRippleCooldown: number;

  alertTimer: number;
  fleeElapsed: number;
  fleeSpread: number;
  fleeSpeedMult: number;
  coastTurnBias: number;

  hp: number;
  maxHp: number;
  knockVx: number;
  knockVy: number;
  knockVz: number;
  hitFlash: number;
  enragedTimer: number;
  attackCooldown: number;
  dead: boolean;
}

export interface GibPiece {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  roll: number;
  angVx: number;
  angVy: number;
  angVz: number;
  scale: number;
  stretchX: number;
  stretchZ: number;
  colorA: [number, number, number];
  colorB: [number, number, number];
  life: number;
  maxLife: number;
}

export interface TargetHit {
  creature: CreatureEntity;
  distance: number;
  point: [number, number, number];
}

export interface PlayerHitEvent {
  pushX: number;
  pushY: number;
  pushZ: number;
  creatureName: string;
}

export class EcosystemSim {
  readonly worldSeed: number;
  readonly speciesMeshes = new Map<string, ProceduralMesh>();
  readonly creatures: CreatureEntity[] = [];
  readonly gibs: GibPiece[] = [];

  private nextUid = 1;
  private rng = createRng(12345);
  private lastCryAt = 0;
  private surveyX = Number.NaN;
  private surveyZ = Number.NaN;
  private localWaterFrac = 0;
  private localLandFrac = 1;
  private nearbyWaterSpots: Array<{ x: number; z: number; depth: number }> = [];
  private landSpawnCooldown = 0;
  private aquaSpawnCooldown = 0;
  private landFailStreak = 0;
  private aquaFailStreak = 0;

  /** Force a fresh habitat survey on the next update (e.g. after a nuclear crater reshapes terrain). */
  invalidateHabitatSurvey(): void {
    this.surveyX = Number.NaN;
    this.surveyZ = Number.NaN;
    this.landSpawnCooldown = 0;
    this.aquaSpawnCooldown = 0;
    this.landFailStreak = 0;
    this.aquaFailStreak = 0;
  }

  constructor(worldSeed: number, spawnCenter: { x: number; z: number }, initialTimeOfDay = 0.24) {
    this.worldSeed = worldSeed;
    this.rng = createRng(worldSeed ^ 0x9e3779b9);

    this.populateAround(spawnCenter.x, spawnCenter.z, initialTimeOfDay);
  }

  getMesh(genome: CreatureGenome): ProceduralMesh {
    let mesh = this.speciesMeshes.get(genome.id);
    if (!mesh) {
      mesh = buildCreatureMesh(genome);
      this.speciesMeshes.set(genome.id, mesh);
    }
    return mesh;
  }

  private pickRegionalSpecies(
    x: number,
    z: number,
    biome: BiomeId,
    aquatic: boolean,
    gargantuan: boolean,
    anomaly = false,
    slotBase = 0,
    abyssTier: 0 | 1 | 2 = 0,
    nocturnal = false,
    exactSlot = false,
  ): CreatureGenome {
    const rx = Math.floor(x / REGION_SIZE);
    const rz = Math.floor(z / REGION_SIZE);
    const slot = gargantuan || anomaly || exactSlot ? slotBase : slotBase + Math.floor(this.rng() * 8);
    return generateRegionalSpecies(this.worldSeed, biome, rx, rz, slot, {
      aquatic,
      gargantuan,
      anomaly,
      abyssTier,
      nocturnal,
    });
  }

  private spawnAnomalyOne(cx: number, cz: number, minR: number, maxR: number): number {
    for (let attempt = 0; attempt < 12; attempt++) {
      const ang = this.rng() * Math.PI * 2;
      const dist = minR + this.rng() * (maxR - minR);
      const x = cx + Math.cos(ang) * dist;
      const z = cz + Math.sin(ang) * dist;
      const sample = sampleTerrain(x, z, this.worldSeed);
      if (sample.height < WATER_LEVEL + 0.15) continue;
      const genome = this.pickRegionalSpecies(x, z, sample.biome, false, false, true);
      const mesh = this.getMesh(genome);
      const y = getSurfaceTargetY(genome, mesh, sample.height, 0);
      this.pushEntity(genome, x, y, z, y);
      return 1;
    }
    return 0;
  }

  private getGroupTargetSize(g: CreatureGenome): number {
    if (g.isGargantuan) return 1;
    switch (g.socialStructure) {
      case 'school':
        return 4 + Math.floor(this.rng() * 3);
      case 'herd':
        return 3 + Math.floor(this.rng() * 3);
      case 'pack':
        return 2 + Math.floor(this.rng() * 3);
      case 'pair':
        return 2;
      default:
        return 1;
    }
  }

  private spawnLandGroupAt(
    x: number,
    z: number,
    sample: ReturnType<typeof sampleTerrain>,
    gargantuan: boolean,
    nightness: number,
  ): number {
    const wantNocturnal = !gargantuan && nightness > 0.35 && this.rng() < 0.32 + nightness * 0.34;
    const genome = this.pickRegionalSpecies(x, z, sample.biome, false, gargantuan, false, 0, 0, wantNocturnal);
    const isFlyer = genome.locomotion === 'hover';
    const isAmphibious = genome.habitat === 'amphibious';
    // Amphibious creatures get full shoreline & shallows leeway (down to -1.65m) since they move freely between water and land
    const minAllowedH = isFlyer ? -999 : isAmphibious ? WATER_LEVEL - 1.65 : WATER_LEVEL + 0.02;
    if (sample.height < minAllowedH) return 0;

    // Physical spacing guard so tiny islands don't stack large herds directly on top of each other
    if (!gargantuan && !this.hasSpatialRoom(x, z, genome.size, false, isFlyer)) return 0;

    const mesh = this.getMesh(genome);
    const baseYaw = this.rng() * Math.PI * 2;
    const leaderPhase = this.rng() * Math.PI * 2;
    const y = getSurfaceTargetY(genome, mesh, sample.height, leaderPhase);
    const leaderUid = this.pushEntity(genome, x, y, z, y, baseYaw, leaderPhase);

    let groupCount = this.getGroupTargetSize(genome);
    // Solitary parents occasionally spawn with 1 child; family groups often include 1-2 juveniles
    const hasFamily = !gargantuan && !genome.unindexable && this.rng() < (groupCount > 1 ? 0.42 : 0.16);
    if (hasFamily && groupCount === 1) groupCount = 2;
    const juvenileCount = hasFamily ? (groupCount >= 4 && this.rng() < 0.45 ? 2 : 1) : 0;

    let spawned = 1;
    for (let k = 1; k < groupCount; k++) {
      const isJuv = k >= groupCount - juvenileCount;
      const juvScale = isJuv ? 0.46 + this.rng() * 0.12 : 1.0;
      const offAng = this.rng() * Math.PI * 2;
      const offDist = isJuv ? 1.8 + this.rng() * 2.8 : 3.2 + this.rng() * 7.8;
      const mx = x + Math.cos(offAng) * offDist;
      const mz = z + Math.sin(offAng) * offDist;
      const mSample = sampleTerrain(mx, mz, this.worldSeed);
      if (mSample.height < minAllowedH) continue;
      const mPhase = leaderPhase + (this.rng() - 0.5) * 1.4;
      const my = getSurfaceTargetY(genome, mesh, mSample.height, mPhase, 0, juvScale);
      this.pushEntity(
        genome,
        mx,
        my,
        mz,
        my,
        baseYaw + (this.rng() - 0.5) * 0.45,
        mPhase,
        isJuv ? { parentUid: leaderUid, juvenileScale: juvScale } : undefined,
      );
      spawned++;
    }
    return spawned;
  }

  private spawnLandGroup(
    cx: number,
    cz: number,
    minR: number,
    maxR: number,
    gargantuan = false,
    nightness = 0,
  ): number {
    for (let attempt = 0; attempt < 16; attempt++) {
      const ang = this.rng() * Math.PI * 2;
      const dist = Math.sqrt(minR * minR + this.rng() * (maxR * maxR - minR * minR));
      const x = cx + Math.cos(ang) * dist;
      const z = cz + Math.sin(ang) * dist;
      const sample = sampleTerrain(x, z, this.worldSeed);
      // Allow amphibious creatures & flyers on shorelines/shallows, and terrestrial creatures on dry land
      if (sample.height < WATER_LEVEL - 1.65 && sample.biome !== 'tidal') continue;
      const spawned = this.spawnLandGroupAt(x, z, sample, gargantuan, nightness);
      if (spawned > 0) return spawned;
    }
    return 0;
  }

  private isTerrainNavigable(
    h: number,
    g: CreatureGenome,
    curH: number,
  ): boolean {
    if (g.locomotion === 'hover') return true;
    if (g.habitat === 'aquatic') {
      if (g.isGargantuan) return h <= WATER_LEVEL - 6.8;
      const minDepth = isSeafloorDweller(g)
        ? Math.max(0.55, g.size * 0.65)
        : Math.max(0.75, g.size * 0.9);
      return h <= WATER_LEVEL - minDepth;
    }
    if (g.habitat === 'amphibious') {
      return h >= WATER_LEVEL - 1.65;
    }
    // Terrestrial: normally avoid water; if already submerged, accept strictly shallower steps back onto land
    if (curH < WATER_LEVEL - 0.35) {
      return h >= WATER_LEVEL - 0.25 || h > curH + 0.04;
    }
    return h >= WATER_LEVEL - 0.24;
  }

  private steerNavigableYaw(
    c: CreatureEntity,
    desiredYaw: number,
    curH: number,
    speed: number,
  ): { yaw: number; speedMult: number } {
    const g = c.genome;
    if (g.locomotion === 'hover') return { yaw: desiredYaw, speedMult: 1.0 };

    const shortDist = Math.max(1.1, speed * 0.3);
    const farDist = Math.max(2.2, Math.min(4.2, speed * 0.55 + 1.0));
    const bias = c.coastTurnBias;
    const offsets = [
      0,
      bias * 0.38,
      -bias * 0.38,
      bias * 0.76,
      -bias * 0.76,
      bias * 1.15,
      -bias * 1.15,
      bias * 1.55,
      -bias * 1.55,
      bias * 2.0,
      -bias * 2.0,
      bias * 2.45,
      -bias * 2.45,
      Math.PI,
    ];

    let bestShortYaw: number | null = null;
    let bestFallbackYaw = desiredYaw;
    let bestFallbackScore = -Infinity;

    for (let k = 0; k < offsets.length; k++) {
      const off = offsets[k];
      const cand = desiredYaw + off;
      const sx = Math.sin(cand);
      const cz = Math.cos(cand);
      const hShort = sampleTerrain(c.x + sx * shortDist, c.z + cz * shortDist, this.worldSeed).height;
      const hFar = sampleTerrain(c.x + sx * farDist, c.z + cz * farDist, this.worldSeed).height;

      const validShort = this.isTerrainNavigable(hShort, g, curH);
      const validFar = this.isTerrainNavigable(hFar, g, curH);
      if (validShort && validFar) {
        if (Math.abs(off) > 0.5) {
          c.coastTurnBias = off >= 0 ? 1 : -1;
        }
        return { yaw: cand, speedMult: off === 0 ? 1.0 : 0.94 };
      }
      if (validShort && bestShortYaw === null && Math.abs(off) <= 2.1) {
        bestShortYaw = cand;
      }

      // Score emergency recovery angle so trapped/wading creatures always keep moving smoothly toward safety
      const safetyScore =
        g.habitat === 'aquatic'
          ? -(hShort * 0.75 + hFar * 0.25) - Math.abs(off) * 0.45
          : (hShort * 0.75 + hFar * 0.25) - Math.abs(off) * 0.45;
      if (safetyScore > bestFallbackScore) {
        bestFallbackScore = safetyScore;
        bestFallbackYaw = cand;
      }
    }

    if (bestShortYaw !== null) {
      return { yaw: bestShortYaw, speedMult: 0.9 };
    }
    return { yaw: bestFallbackYaw, speedMult: 0.75 };
  }

  private estimateMaxOceanDepthNear(px: number, pz: number, radius = 84): number {
    let deepest = Math.max(0, WATER_LEVEL - sampleTerrain(px, pz, this.worldSeed).height);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const r = radius * (k % 2 === 0 ? 0.92 : 0.56);
      const d = WATER_LEVEL - sampleTerrain(px + Math.cos(a) * r, pz + Math.sin(a) * r, this.worldSeed).height;
      if (d > deepest) deepest = d;
    }
    return deepest;
  }

  /**
   * 64-point equal-area Vogel spiral survey of the local spawn disc (refreshed every ~12m of movement).
   * Measures swimmable water fraction and caches exact water spots so even small inland ponds are found reliably.
   */
  private refreshLocalHabitatSurvey(px: number, pz: number, radius = 98): void {
    const dx = px - this.surveyX;
    const dz = pz - this.surveyZ;
    if (Number.isFinite(this.surveyX) && dx * dx + dz * dz < 144) return;
    this.surveyX = px;
    this.surveyZ = pz;

    const SAMPLES = 64;
    const GOLDEN_ANGLE = 2.399963229728653;
    const spots: Array<{ x: number; z: number; depth: number }> = [];
    let landHits = 0;

    for (let i = 0; i < SAMPLES; i++) {
      const r = radius * Math.sqrt((i + 0.5) / SAMPLES);
      const theta = i * GOLDEN_ANGLE;
      const sx = px + Math.cos(theta) * r;
      const sz = pz + Math.sin(theta) * r;
      const h = sampleTerrain(sx, sz, this.worldSeed).height;
      const depth = WATER_LEVEL - h;
      if (depth >= 0.95) {
        spots.push({ x: sx, z: sz, depth });
      }
      if (h >= WATER_LEVEL - 1.55) {
        landHits++;
      }
    }

    this.nearbyWaterSpots = spots;
    this.localWaterFrac = spots.length / SAMPLES;
    this.localLandFrac = landHits / SAMPLES;
    this.landFailStreak = 0;
    this.aquaFailStreak = 0;
  }

  /** Checks whether a creature of `size` physically fits in the water at `(x, z)` (depth + turning room). */
  private fitsInWater(x: number, z: number, centerDepth: number, size: number, gargantuan = false): boolean {
    if (gargantuan) {
      if (centerDepth < 14.0) return false;
      let clear = 0;
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        if (WATER_LEVEL - sampleTerrain(x + Math.cos(a) * 18.0, z + Math.sin(a) * 18.0, this.worldSeed).height >= 10.0) {
          clear++;
        }
      }
      return clear >= 5;
    }

    // Small aquatic species fit comfortably in ~1.0m+ shallow ponds; larger swimmers need proportionally deeper & wider water
    const minDepth = Math.max(0.95, size * 1.28);
    if (centerDepth < minDepth) return false;

    const probeRadius = Math.max(1.8, size * 2.3);
    const probeMinDepth = Math.max(0.6, size * 0.72);
    let clear = 0;
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const d = WATER_LEVEL - sampleTerrain(x + Math.cos(a) * probeRadius, z + Math.sin(a) * probeRadius, this.worldSeed).height;
      if (d >= probeMinDepth) clear++;
    }
    return clear >= 4;
  }

  /** Size-proportional spacing check so new groups don't spawn stacked directly on top of existing creatures. */
  private hasSpatialRoom(x: number, z: number, size: number, aquatic: boolean, isFlyer = false): boolean {
    const spacingMult = aquatic ? 2.3 : 2.1;
    for (let i = 0; i < this.creatures.length; i++) {
      const c = this.creatures[i];
      if (c.dead) continue;
      if ((c.genome.habitat === 'aquatic') !== aquatic) continue;
      if (!aquatic && (c.genome.locomotion === 'hover') !== isFlyer) continue;
      const otherSize = c.genome.size * c.juvenileScale;
      const minDist = (size + otherSize) * spacingMult;
      const dx = c.x - x;
      const dz = c.z - z;
      if (dx * dx + dz * dz < minDist * minDist) return false;
    }
    return true;
  }

  private spawnAquaticGroupAt(
    x: number,
    z: number,
    sample: ReturnType<typeof sampleTerrain>,
    nightness: number,
  ): number {
    const waterDepth = WATER_LEVEL - sample.height;
    if (waterDepth < 0.95) return 0;

    const abyssTier: 0 | 1 | 2 = waterDepth >= 36 ? 2 : waterDepth >= 14 ? 1 : 0;
    const wantNocturnal = abyssTier === 0 && nightness > 0.35 && this.rng() < 0.25 + nightness * 0.28;

    // Cycle through all 8 regional aquatic slots from a random offset to find a species that physically fits here
    let genome: CreatureGenome | null = null;
    const baseSlot = abyssTier > 0 ? 8 : 0;
    const startSlot = Math.floor(this.rng() * 8);
    for (let slotTry = 0; slotTry < 8; slotTry++) {
      const slot = baseSlot + ((startSlot + slotTry) % 8);
      const cand = this.pickRegionalSpecies(
        x,
        z,
        sample.biome,
        true,
        false,
        false,
        slot,
        abyssTier,
        wantNocturnal,
        true,
      );
      if (this.fitsInWater(x, z, waterDepth, cand.size, false)) {
        genome = cand;
        break;
      }
    }
    if (!genome) return 0;
    if (!this.hasSpatialRoom(x, z, genome.size, true)) return 0;

    const mesh = this.getMesh(genome);
    const benthic = isSeafloorDweller(genome);
    const minClear = Math.max(0.35, Math.min(0.75, genome.size * 0.5));
    const topClear = Math.max(0.28, Math.min(0.6, genome.size * 0.35));
    const minSub = sample.height + minClear;
    const maxSub = WATER_LEVEL - (abyssTier === 2 ? 12.0 : abyssTier === 1 ? 4.5 : topClear);
    const safeMaxSub = Math.max(minSub + 0.15, maxSub);
    const leaderPhase = this.rng() * Math.PI * 2;
    const swimY = benthic
      ? getSurfaceTargetY(genome, mesh, sample.height, leaderPhase)
      : minSub + this.rng() * Math.max(0.15, safeMaxSub - minSub);
    const baseYaw = this.rng() * Math.PI * 2;
    const leaderUid = this.pushEntity(genome, x, swimY, z, swimY, baseYaw, leaderPhase);

    let groupCount = this.getGroupTargetSize(genome);
    const hasFamily = this.rng() < (groupCount > 1 ? 0.36 : 0.14);
    if (hasFamily && groupCount === 1) groupCount = 2;
    const juvenileCount = hasFamily ? (groupCount >= 4 && this.rng() < 0.4 ? 2 : 1) : 0;

    let spawned = 1;
    for (let k = 1; k < groupCount; k++) {
      const isJuv = k >= groupCount - juvenileCount;
      const juvScale = isJuv ? 0.46 + this.rng() * 0.12 : 1.0;
      const effSize = genome.size * juvScale;
      const offAng = this.rng() * Math.PI * 2;
      const offDist = isJuv
        ? 1.2 + this.rng() * 1.8
        : Math.max(1.4, effSize * 1.8) + this.rng() * Math.max(2.0, effSize * 2.8);
      const mx = x + Math.cos(offAng) * offDist;
      const mz = z + Math.sin(offAng) * offDist;
      const mSample = sampleTerrain(mx, mz, this.worldSeed);
      const mMinDepth = benthic ? Math.max(0.55, effSize * 0.65) : Math.max(0.75, effSize * 0.95);
      if (WATER_LEVEL - mSample.height < mMinDepth) continue;
      const mPhase = leaderPhase + (this.rng() - 0.5) * 1.2;
      const mMin = mSample.height + Math.max(0.32, Math.min(0.72, effSize * 0.48));
      const mMax = WATER_LEVEL - Math.max(0.25, Math.min(0.55, effSize * 0.34));
      const mSwimY = benthic
        ? getSurfaceTargetY(genome, mesh, mSample.height, mPhase, 0, juvScale)
        : Math.min(mMax, Math.max(mMin, swimY + (this.rng() - 0.5) * 1.2));
      this.pushEntity(
        genome,
        mx,
        mSwimY,
        mz,
        mSwimY,
        baseYaw + (this.rng() - 0.5) * 0.4,
        mPhase,
        isJuv ? { parentUid: leaderUid, juvenileScale: juvScale } : undefined,
      );
      spawned++;
    }
    return spawned;
  }

  /**
   * Spawns an aquatic group using discovered nearby water spots (so small ponds are reliably found)
   * or uniform annulus sampling in wide bays/oceans, strictly gated by physical water fit & size-scaled spacing.
   */
  private spawnAquaticGroup(
    cx: number,
    cz: number,
    minR: number,
    maxR: number,
    nightness: number,
  ): number {
    const spots = this.nearbyWaterSpots;
    for (let attempt = 0; attempt < 14; attempt++) {
      let x: number;
      let z: number;
      if (spots.length > 0 && (this.localWaterFrac < 0.35 || attempt < 8)) {
        const spot = spots[Math.floor(this.rng() * spots.length)];
        const jitterR = Math.sqrt(this.rng()) * 11.0;
        const jitterA = this.rng() * Math.PI * 2;
        x = spot.x + Math.cos(jitterA) * jitterR;
        z = spot.z + Math.sin(jitterA) * jitterR;
        const distPlayer = Math.hypot(x - cx, z - cz);
        if (distPlayer < minR || distPlayer > maxR) {
          // If spot itself is in range, fall back to the spot directly
          const spotDist = Math.hypot(spot.x - cx, spot.z - cz);
          if (spotDist >= Math.min(minR, 14) && spotDist <= maxR) {
            x = spot.x;
            z = spot.z;
          } else {
            continue;
          }
        }
      } else {
        const ang = this.rng() * Math.PI * 2;
        const dist = Math.sqrt(minR * minR + this.rng() * (maxR * maxR - minR * minR));
        x = cx + Math.cos(ang) * dist;
        z = cz + Math.sin(ang) * dist;
      }

      const sample = sampleTerrain(x, z, this.worldSeed);
      if (WATER_LEVEL - sample.height < 0.95) continue;
      const spawned = this.spawnAquaticGroupAt(x, z, sample, nightness);
      if (spawned > 0) return spawned;
    }
    return 0;
  }

  private spawnAquaticGiant(
    cx: number,
    cz: number,
    minR: number,
    maxR: number,
    giantSlot = 0,
  ): number {
    const candidates: Array<{ x: number; z: number; sample: ReturnType<typeof sampleTerrain>; depth: number }> = [];
    for (let attempt = 0; attempt < 28; attempt++) {
      const ang = this.rng() * Math.PI * 2;
      const dist = Math.sqrt(minR * minR + this.rng() * (maxR * maxR - minR * minR));
      const x = cx + Math.cos(ang) * dist;
      const z = cz + Math.sin(ang) * dist;
      const sample = sampleTerrain(x, z, this.worldSeed);
      const depth = WATER_LEVEL - sample.height;
      if (this.fitsInWater(x, z, depth, 5.0, true)) {
        candidates.push({ x, z, sample, depth });
      }
    }
    if (candidates.length === 0) return 0;
    candidates.sort((a, b) => b.depth - a.depth);
    const chosen = candidates[Math.floor(this.rng() * Math.min(3, candidates.length))];
    const abyssTier: 0 | 1 | 2 = chosen.depth >= 36 ? 2 : chosen.depth >= 18 ? 1 : 0;
    const genome = this.pickRegionalSpecies(chosen.x, chosen.z, chosen.sample.biome, true, true, false, giantSlot, abyssTier);
    this.getMesh(genome);
    const minSub = chosen.sample.height + 4.8;
    const maxSub = WATER_LEVEL - Math.min(20, Math.max(3.6, chosen.depth * 0.42));
    const swimY = minSub + this.rng() * Math.max(0.5, maxSub - minSub);
    this.pushEntity(genome, chosen.x, swimY, chosen.z, swimY, this.rng() * Math.PI * 2, this.rng() * Math.PI * 2);
    return 1;
  }

  private pushEntity(
    genome: CreatureGenome,
    x: number,
    y: number,
    z: number,
    targetDepthY: number,
    initialYaw?: number,
    initialPhase?: number,
    juvenile?: { parentUid: number; juvenileScale: number },
  ): number {
    const yaw = initialYaw ?? this.rng() * Math.PI * 2;
    const uid = this.nextUid++;
    const isJuvenile = Boolean(juvenile);
    const juvenileScale = juvenile?.juvenileScale ?? 1.0;
    const maxHp = isJuvenile ? Math.max(15, Math.round(genome.maxHp * 0.45)) : genome.maxHp;
    this.creatures.push({
      uid,
      genome,
      x,
      y,
      z,
      yaw,
      pitch: 0,
      roll: 0,
      speed: genome.baseSpeed * 0.55,
      phase: initialPhase ?? this.rng() * Math.PI * 2,
      behavior: 'wandering',
      stateTimer: 2 + this.rng() * 5,
      callPulse: 0,
      targetYaw: yaw,
      targetDepthY,
      flightVy: 0,
      preferredAltOffset:
        genome.locomotion === 'hover'
          ? (this.rng() - 0.5) * Math.min(genome.isGargantuan ? 20.0 : 11.0, genome.hoverHeight * 0.46)
          : 0,
      headYaw: 0,
      headPitch: 0,
      limbPose: genome.bodyPlan === 'jelly' ? -1 : genome.locomotion === 'hover' ? 1 : 0,
      injuredSide: uid % 2 === 0 ? 1 : -1,
      bleedTimer: 0.4 + this.rng() * 0.5,
      stumbleTimer: 0,
      isJuvenile,
      juvenileScale,
      parentUid: juvenile?.parentUid ?? 0,
      sleepAmt: 0,
      turnBend: 0,
      scanHighlight: 0,
      hasTreePerch: false,
      perchX: 0,
      perchY: 0,
      perchZ: 0,
      glowRippleCooldown: 0,
      alertTimer: 0,
      fleeElapsed: 0,
      fleeSpread: ((uid % 11) / 10 - 0.5) * 0.78,
      fleeSpeedMult: 0.88 + (uid % 7) * 0.045,
      coastTurnBias: uid % 2 === 0 ? 1 : -1,
      hp: maxHp,
      maxHp,
      knockVx: 0,
      knockVy: 0,
      knockVz: 0,
      hitFlash: 0,
      enragedTimer: 0,
      attackCooldown: 0,
      dead: false,
    });
    return uid;
  }

  private populateAround(px: number, pz: number, timeOfDay = 0.24): void {
    const nightness = getNightness(timeOfDay);
    this.refreshLocalHabitatSurvey(px, pz);

    // Sublinear area scaling (sqrt of habitat fraction) so small ponds still draw modest life without cramming,
    // while wide oceans stay abundant (~38-41 aquatic) and open land stays lively (~34 land/amphibious/air).
    const landTarget = this.localLandFrac > 0 ? Math.max(6, Math.round(34 * Math.sqrt(this.localLandFrac))) : 6;
    const aquaTarget = this.localWaterFrac > 0 ? Math.round(38 * Math.sqrt(this.localWaterFrac)) : 0;

    let landSpawned = 0;
    let safety = 0;
    while (landSpawned < landTarget && safety++ < landTarget * 3) {
      landSpawned += this.spawnLandGroup(px, pz, 14, 96, false, nightness);
    }

    let aquaSpawned = 0;
    safety = 0;
    while (aquaSpawned < aquaTarget && safety++ < aquaTarget * 3) {
      aquaSpawned += this.spawnAquaticGroup(px, pz, 14, 96, nightness);
    }

    // Independently spawn 1 rare land gargantuan and 1..3 deep-ocean aquatic gargantuans depending on abyss depth
    this.spawnLandGroup(px, pz, 74, 112, true, nightness);
    const deepestOcean = this.estimateMaxOceanDepthNear(px, pz, 92);
    const initialAquaGiants = deepestOcean >= 46 ? 3 : deepestOcean >= 28 ? 2 : 1;
    for (let gIdx = 0; gIdx < initialAquaGiants; gIdx++) {
      this.spawnAquaticGiant(px, pz, 62, 114, gIdx);
    }
    // Very rare solitary unindexable figure spawns occasionally at far distance (more likely at night)
    if (this.rng() < (nightness > 0.5 ? 0.28 : 0.14)) {
      this.spawnAnomalyOne(px, pz, 56, 98);
    }
  }

  private spawnCreatureGibs(c: CreatureEntity, impulse: [number, number, number]): void {
    const g = c.genome;
    const count = g.isGargantuan ? 18 : 11;
    const impLen = Math.hypot(impulse[0], impulse[1], impulse[2]) || 1;
    const baseSpd = Math.min(24, impLen * 0.65);

    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const elev = 0.2 + Math.random() * 0.9;
      const burst = (4.5 + Math.random() * 8.5) * (0.75 + Math.min(1.5, g.size * 0.35));
      const spread = g.size * 0.45;
      const useFlesh = i % 3 === 0;

      this.gibs.push({
        x: c.x + (Math.random() - 0.5) * spread,
        y: c.y + Math.random() * spread * 0.7,
        z: c.z + (Math.random() - 0.5) * spread,
        vx: (impulse[0] / impLen) * baseSpd + Math.cos(a) * burst,
        vy: Math.max(3.5, (impulse[1] / impLen) * baseSpd * 0.6 + elev * burst),
        vz: (impulse[2] / impLen) * baseSpd + Math.sin(a) * burst,
        yaw: Math.random() * Math.PI * 2,
        pitch: Math.random() * Math.PI * 2,
        roll: Math.random() * Math.PI * 2,
        angVx: (Math.random() - 0.5) * 14,
        angVy: (Math.random() - 0.5) * 14,
        angVz: (Math.random() - 0.5) * 14,
        scale: Math.max(0.16, g.size * (0.18 + Math.random() * 0.22)),
        stretchX: 0.7 + Math.random() * 1.1,
        stretchZ: 0.7 + Math.random() * 1.2,
        colorA: useFlesh ? [0.68, 0.12, 0.16] : g.colorA,
        colorB: useFlesh ? g.glowColor : [0.58, 0.10, 0.14],
        life: 14.0,
        maxLife: 14.0,
      });
    }
    if (this.gibs.length > 240) {
      this.gibs.splice(0, this.gibs.length - 240);
    }
  }

  /** Spawns small damaged hide/chitin/flesh shards on non-lethal hits so damage is visibly physical before death. */
  private spawnHitChips(c: CreatureEntity, impulse: [number, number, number], count = 3): void {
    const g = c.genome;
    const impLen = Math.hypot(impulse[0], impulse[1], impulse[2]) || 1;
    const baseSpd = Math.min(12, impLen * 0.4);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const burst = 2.2 + Math.random() * 4.0;
      const spread = g.size * 0.35;
      const isIchor = i === 0;
      this.gibs.push({
        x: c.x + (Math.random() - 0.5) * spread,
        y: c.y + (Math.random() - 0.2) * spread * 0.6,
        z: c.z + (Math.random() - 0.5) * spread,
        vx: (impulse[0] / impLen) * baseSpd + Math.cos(a) * burst,
        vy: Math.max(1.8, (impulse[1] / impLen) * baseSpd * 0.4 + 1.5 + Math.random() * 2.5),
        vz: (impulse[2] / impLen) * baseSpd + Math.sin(a) * burst,
        yaw: Math.random() * Math.PI * 2,
        pitch: Math.random() * Math.PI * 2,
        roll: Math.random() * Math.PI * 2,
        angVx: (Math.random() - 0.5) * 16,
        angVy: (Math.random() - 0.5) * 16,
        angVz: (Math.random() - 0.5) * 16,
        scale: Math.max(0.08, g.size * (0.08 + Math.random() * 0.09)),
        stretchX: 0.7 + Math.random() * 0.9,
        stretchZ: 0.7 + Math.random() * 0.9,
        colorA: isIchor ? [0.64, 0.08, 0.12] : g.colorA,
        colorB: isIchor ? g.glowColor : [0.46, 0.07, 0.10],
        life: 3.2,
        maxLife: 3.2,
      });
    }
    if (this.gibs.length > 240) {
      this.gibs.splice(0, this.gibs.length - 240);
    }
  }

  /** Spawns bursting prismatic crystal shards when mining/shattering a crystal spire. */
  spawnCrystalShards(
    x: number,
    y: number,
    z: number,
    color: [number, number, number],
    scale = 1.0,
    count = 14,
  ): void {
    const bright: [number, number, number] = [
      Math.min(1, color[0] * 0.6 + 0.45),
      Math.min(1, color[1] * 0.6 + 0.45),
      Math.min(1, color[2] * 0.6 + 0.45),
    ];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const burst = 2.8 + Math.random() * 5.8;
      this.gibs.push({
        x: x + (Math.random() - 0.5) * 0.65 * scale,
        y: y + Math.random() * 1.6 * scale,
        z: z + (Math.random() - 0.5) * 0.65 * scale,
        vx: Math.cos(a) * burst,
        vy: 3.2 + Math.random() * 5.6,
        vz: Math.sin(a) * burst,
        yaw: Math.random() * Math.PI * 2,
        pitch: Math.random() * Math.PI * 2,
        roll: Math.random() * Math.PI * 2,
        angVx: (Math.random() - 0.5) * 18,
        angVy: (Math.random() - 0.5) * 18,
        angVz: (Math.random() - 0.5) * 18,
        scale: Math.max(0.10, (0.12 + Math.random() * 0.16) * scale),
        stretchX: 0.45 + Math.random() * 0.4,
        stretchZ: 1.2 + Math.random() * 1.1,
        colorA: color,
        colorB: bright,
        life: 6.5,
        maxLife: 6.5,
      });
    }
    if (this.gibs.length > 260) {
      this.gibs.splice(0, this.gibs.length - 260);
    }
  }

  /** Spawns glowing volcanic rock & ash debris tossed out by a nuclear crater detonation. */
  spawnCraterDebris(x: number, y: number, z: number, radius: number, count = 42): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * radius * 0.75;
      const speed = 10 + Math.random() * 24;
      const fiery = i % 3 === 0;
      this.gibs.push({
        x: x + Math.cos(a) * r,
        y: y + 0.6 + Math.random() * 2.5,
        z: z + Math.sin(a) * r,
        vx: Math.cos(a) * speed,
        vy: 14 + Math.random() * 26,
        vz: Math.sin(a) * speed,
        yaw: Math.random() * Math.PI * 2,
        pitch: Math.random() * Math.PI * 2,
        roll: Math.random() * Math.PI * 2,
        angVx: (Math.random() - 0.5) * 14,
        angVy: (Math.random() - 0.5) * 14,
        angVz: (Math.random() - 0.5) * 14,
        scale: 0.24 + Math.random() * 0.42,
        stretchX: 0.7 + Math.random() * 0.8,
        stretchZ: 0.7 + Math.random() * 0.8,
        colorA: fiery ? [0.95, 0.34, 0.08] : [0.16, 0.14, 0.16],
        colorB: fiery ? [1.0, 0.72, 0.22] : [0.32, 0.22, 0.18],
        life: 11.0,
        maxLife: 11.0,
      });
    }
    if (this.gibs.length > 260) {
      this.gibs.splice(0, this.gibs.length - 260);
    }
  }

  /** Emits dripping blood/ichor droplets from visibly wounded creatures as they limp or struggle in flight. */
  private spawnInjuryDrip(c: CreatureEntity, injuryRatio: number): void {
    const g = c.genome;
    const spread = g.size * 0.32;
    const isBrightIchor = g.bodyPlan === 'jelly' || g.habitat === 'aquatic';
    const dripColA: [number, number, number] = isBrightIchor
      ? [g.glowColor[0] * 0.75, g.glowColor[1] * 0.42, g.glowColor[2] * 0.55]
      : [0.58, 0.06, 0.09];
    const dripColB: [number, number, number] = isBrightIchor ? g.glowColor : [0.36, 0.03, 0.05];
    const count = injuryRatio > 0.72 ? 2 : 1;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      this.gibs.push({
        x: c.x + (Math.random() - 0.5) * spread,
        y: c.y + (Math.random() - 0.5) * spread * 0.5,
        z: c.z + (Math.random() - 0.5) * spread,
        vx: Math.cos(a) * (0.4 + Math.random() * 0.9),
        vy: -0.4 + Math.random() * 0.9,
        vz: Math.sin(a) * (0.4 + Math.random() * 0.9),
        yaw: Math.random() * Math.PI * 2,
        pitch: Math.random() * Math.PI * 2,
        roll: Math.random() * Math.PI * 2,
        angVx: (Math.random() - 0.5) * 6,
        angVy: (Math.random() - 0.5) * 6,
        angVz: (Math.random() - 0.5) * 6,
        scale: Math.max(0.06, Math.min(0.18, g.size * (0.06 + injuryRatio * 0.06))),
        stretchX: 0.7,
        stretchZ: 0.8,
        colorA: dripColA,
        colorB: dripColB,
        life: 1.8,
        maxLife: 1.8,
      });
    }
    if (this.gibs.length > 240) {
      this.gibs.splice(0, this.gibs.length - 240);
    }
  }

  damageCreature(
    uid: number,
    damage: number,
    impulse: [number, number, number],
    time: number,
  ): { creature: CreatureEntity; reaction: 'fleeing' | 'enraged' | 'killed' } | null {
    const idx = this.creatures.findIndex((item) => item.uid === uid && !item.dead);
    if (idx === -1) return null;
    const c = this.creatures[idx];

    const mass = (0.65 + c.genome.size * 0.62) * c.juvenileScale;
    c.hp = Math.max(0, c.hp - damage);
    c.hitFlash = 1.0;
    c.knockVx += impulse[0] / mass;
    c.knockVy += impulse[1] / mass;
    c.knockVz += impulse[2] / mass;
    c.roll += (Math.random() - 0.5) * 0.9;
    c.pitch -= 0.28;

    // Protective parent immediately enrages to defend an attacked child!
    if (c.isJuvenile && c.parentUid > 0) {
      const parent = this.creatures.find((item) => item.uid === c.parentUid && !item.dead);
      if (parent && parent.genome.temperament !== '???') {
        parent.behavior = 'enraged';
        parent.enragedTimer = 14.0;
        parent.stateTimer = 14.0;
        parent.callPulse = 1.0;
        this.tryPlayAmbientCry(parent, 12, time, true);
      }
    }

    if (c.hp <= 0) {
      c.dead = true;
      this.tryPlayAmbientCry(c, 8, time, true);
      this.spawnCreatureGibs(c, impulse);
      return { creature: c, reaction: 'killed' };
    }

    // Spawn visible physical damage chips/ichor burst on non-lethal impacts
    const injAfter = 1 - c.hp / Math.max(1, c.maxHp);
    this.spawnHitChips(c, impulse, injAfter > 0.55 ? 4 : 2);
    c.stumbleTimer = Math.max(c.stumbleTimer, 0.25 + injAfter * 0.3);
    if (c.genome.locomotion === 'hover') {
      c.flightVy -= 1.5 + injAfter * 3.2;
    }

    const temp = c.genome.temperament;
    if (temp === '???') {
      // Uncanny figures show no outward panic or aggression when struck
      return { creature: c, reaction: 'fleeing' };
    }
    const willEnrage = !c.isJuvenile && (temp === 'territorial' || (temp === 'curious' && Math.random() < 0.65));

    if (willEnrage) {
      c.behavior = 'enraged';
      c.alertTimer = 0;
      c.fleeElapsed = 0;
      c.enragedTimer = 11.0;
      c.stateTimer = 11.0;
      c.callPulse = 1.0;
      this.tryPlayAmbientCry(c, 10, time, true);
      return { creature: c, reaction: 'enraged' };
    } else {
      c.behavior = 'fleeing';
      c.alertTimer = 0;
      c.fleeElapsed = 0;
      c.targetYaw = Math.hypot(impulse[0], impulse[2]) > 0.01 ? Math.atan2(impulse[0], impulse[2]) + c.fleeSpread : c.yaw + Math.PI * 0.8 + c.fleeSpread;
      c.stateTimer = 4.5 + this.rng() * 1.5;
      c.callPulse = 0.8;
      this.tryPlayAmbientCry(c, 10, time, true);
      return { creature: c, reaction: 'fleeing' };
    }
  }

  /**
   * Calms and draws nearby responsive creatures peacefully toward musical riffs without causing harm.
   */
  attractByMusic(px: number, pz: number, radius: number, time: number, chorusCount = 1): number {
    let attracted = 0;
    let sang = 0;
    const r2 = radius * radius;
    for (let i = 0; i < this.creatures.length; i++) {
      const c = this.creatures[i];
      if (c.dead || c.enragedTimer > 0) continue;
      if (c.genome.temperament === '???') continue;
      const dx = px - c.x;
      const dz = pz - c.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > r2) continue;
      const dist = Math.sqrt(d2);
      if (dist > 4.5) {
        c.behavior = 'investigating';
        c.targetYaw = Math.atan2(dx, dz);
        c.stateTimer = 3.4;
      } else {
        c.behavior = 'calling';
        c.stateTimer = 1.8;
      }
      if (c.genome.locomotion === 'hover') {
        const groundH = Math.max(WATER_LEVEL, sampleTerrain(px, pz, this.worldSeed).height);
        c.targetDepthY = groundH + Math.min(c.genome.hoverHeight, 3.6 + (c.uid % 3) * 0.8);
      }
      attracted++;
      if (sang < chorusCount) {
        c.callPulse = 1.0;
        this.tryPlayAmbientCry(c, Math.max(4, dist), time, false);
        sang++;
      }
    }
    return attracted;
  }

  update(
    dt: number,
    time: number,
    playerPos: { x: number; y: number; z: number },
    playerSpeed: number,
    isCrouching: boolean,
    onPlayerHit?: (ev: PlayerHitEvent) => void,
    timeOfDay = 0.24,
  ): void {
    const nightness = getNightness(timeOfDay);
    // Update physical gib pieces
    for (let i = this.gibs.length - 1; i >= 0; i--) {
      const g = this.gibs[i];
      g.life -= dt;
      if (g.life <= 0) {
        this.gibs.splice(i, 1);
        continue;
      }

      const submerged = g.y < WATER_LEVEL;
      g.vy -= (submerged ? 5.5 : 22.0) * dt;
      const drag = submerged ? Math.exp(-3.8 * dt) : Math.exp(-0.35 * dt);
      g.vx *= drag;
      g.vz *= drag;

      g.x += g.vx * dt;
      g.y += g.vy * dt;
      g.z += g.vz * dt;
      g.yaw += g.angVx * dt;
      g.pitch += g.angVy * dt;
      g.roll += g.angVz * dt;

      const floorY = sampleTerrain(g.x, g.z, this.worldSeed).height + g.scale * 0.35;
      if (g.y <= floorY) {
        g.y = floorY;
        if (g.vy < -2.2) {
          g.vy = -g.vy * 0.42;
          g.vx *= 0.72;
          g.vz *= 0.72;
          g.angVx *= 0.6;
          g.angVy *= 0.6;
          g.angVz *= 0.6;
        } else {
          g.vy = 0;
          const groundDrag = Math.exp(-7.5 * dt);
          g.vx *= groundDrag;
          g.vz *= groundDrag;
          g.angVx *= groundDrag;
          g.angVy *= groundDrag;
          g.angVz *= groundDrag;
        }
      }
    }

    let landCount = 0;
    let aquaCount = 0;
    let landGiantCount = 0;
    let aquaGiantCount = 0;
    let anomalyCount = 0;

    for (let i = this.creatures.length - 1; i >= 0; i--) {
      const c = this.creatures[i];
      const dx = c.x - playerPos.x;
      const dz = c.z - playerPos.z;
      const dist2 = dx * dx + dz * dz;
      const maxDist = c.genome.isGargantuan ? 196 : 124;
      // Nocturnal species retreat/despawn sooner when far away in bright daylight
      const daylightRetreat =
        nightness < 0.08 &&
        c.genome.activityCycle === 'nocturnal' &&
        !c.genome.unindexable &&
        dist2 > 52 * 52;
      if (dist2 > maxDist * maxDist || c.dead || daylightRetreat) {
        this.creatures.splice(i, 1);
      } else {
        if (c.genome.isGargantuan) {
          if (c.genome.habitat === 'aquatic') aquaGiantCount++;
          else landGiantCount++;
        }
        if (c.genome.bodyPlan === 'anomaly') anomalyCount++;
        if (c.genome.habitat === 'aquatic') aquaCount++;
        else landCount++;
      }
    }

    this.refreshLocalHabitatSurvey(playerPos.x, playerPos.z);
    const landTarget = this.localLandFrac > 0 ? Math.max(6, Math.round(34 * Math.sqrt(this.localLandFrac))) : 0;
    const aquaTarget = this.localWaterFrac > 0 ? Math.round(38 * Math.sqrt(this.localWaterFrac)) : 0;

    this.landSpawnCooldown = Math.max(0, this.landSpawnCooldown - dt);
    this.aquaSpawnCooldown = Math.max(0, this.aquaSpawnCooldown - dt);

    if (landCount < landTarget && this.landSpawnCooldown <= 0) {
      let spawnedAny = false;
      for (let tries = 0; tries < 2 && landCount < landTarget; tries++) {
        const added = this.spawnLandGroup(playerPos.x, playerPos.z, 36, 98, false, nightness);
        if (added > 0) {
          landCount += added;
          spawnedAny = true;
        } else {
          break;
        }
      }
      if (spawnedAny) {
        this.landFailStreak = 0;
        this.landSpawnCooldown = 0.25;
      } else {
        this.landFailStreak = Math.min(4, this.landFailStreak + 1);
        this.landSpawnCooldown = Math.min(4.0, 0.5 * (1 << (this.landFailStreak - 1)));
      }
    }

    if (aquaCount < aquaTarget && this.aquaSpawnCooldown <= 0) {
      let spawnedAny = false;
      for (let tries = 0; tries < 2 && aquaCount < aquaTarget; tries++) {
        const added = this.spawnAquaticGroup(playerPos.x, playerPos.z, 22, 98, nightness);
        if (added > 0) {
          aquaCount += added;
          spawnedAny = true;
        } else {
          break;
        }
      }
      if (spawnedAny) {
        this.aquaFailStreak = 0;
        this.aquaSpawnCooldown = 0.25;
      } else {
        this.aquaFailStreak = Math.min(4, this.aquaFailStreak + 1);
        this.aquaSpawnCooldown = Math.min(4.0, 0.5 * (1 << (this.aquaFailStreak - 1)));
      }
    }

    // Independently spawn rare land gargantuans and depth-scaled deep-ocean aquatic gargantuans
    if (landGiantCount < 1 && Math.random() < dt * 0.35) {
      this.spawnLandGroup(playerPos.x, playerPos.z, 72, 114, true, nightness);
    }
    const localMaxDepth = this.estimateMaxOceanDepthNear(playerPos.x, playerPos.z, 92);
    const targetAquaGiants = localMaxDepth >= 46 ? 3 : localMaxDepth >= 28 ? 2 : 1;
    if (aquaGiantCount < targetAquaGiants && Math.random() < dt * (localMaxDepth >= 36 ? 0.85 : 0.48)) {
      this.spawnAquaticGiant(playerPos.x, playerPos.z, 62, 116, aquaGiantCount);
    }

    // Very rare solitary unindexable figure spawn far away (more likely at night)
    if (anomalyCount < 1 && Math.random() < dt * (nightness > 0.5 ? 0.045 : 0.022)) {
      this.spawnAnomalyOne(playerPos.x, playerPos.z, 56, 98);
    }

    const stealthMult = isCrouching ? 0.52 : playerSpeed > 10 ? 1.35 : 1.0;

    // Gather up to 4 active kill-remains clusters for scavenger foraging
    const carcassClusters: Array<{ x: number; y: number; z: number; inWater: boolean }> = [];
    for (let gIdx = 0; gIdx < this.gibs.length && carcassClusters.length < 4; gIdx++) {
      const gb = this.gibs[gIdx];
      if (gb.maxLife < 5.0 || gb.life < 1.2) continue;
      let duplicate = false;
      for (let k = 0; k < carcassClusters.length; k++) {
        const cl = carcassClusters[k];
        if ((gb.x - cl.x) * (gb.x - cl.x) + (gb.z - cl.z) * (gb.z - cl.z) < 36) {
          duplicate = true;
          break;
        }
      }
      if (!duplicate) {
        carcassClusters.push({ x: gb.x, y: gb.y, z: gb.z, inWater: gb.y < WATER_LEVEL - 0.15 });
      }
    }

    // Cached nearby canopy trees for winged glider perching
    const activeTrees: readonly TreeCollider[] = getActiveTreeColliders(playerPos.x, playerPos.z, this.worldSeed);

    for (let i = 0; i < this.creatures.length; i++) {
      const c = this.creatures[i];
      if (c.dead) continue;
      const g = c.genome;
      const mesh = this.getMesh(g);

      c.stateTimer -= dt;
      c.fleeElapsed = c.behavior === 'fleeing' ? c.fleeElapsed + dt : 0;
      const alertExpiredThisFrame = c.alertTimer > 0 && c.alertTimer - dt <= 0;
      c.alertTimer = Math.max(0, c.alertTimer - dt);
      c.callPulse = Math.max(0, c.callPulse - dt * 1.4);
      c.glowRippleCooldown = Math.max(0, c.glowRippleCooldown - dt);
      c.scanHighlight = Math.max(0, c.scanHighlight - dt * 5.0);
      c.hitFlash = Math.max(0, c.hitFlash - dt * 5.5);
      c.enragedTimer = Math.max(0, c.enragedTimer - dt);
      c.attackCooldown = Math.max(0, c.attackCooldown - dt);

      const inWater = c.y < WATER_LEVEL;
      const drag = inWater ? Math.exp(-5.0 * dt) : Math.exp(-4.2 * dt);
      c.x += c.knockVx * dt;
      c.y += c.knockVy * dt;
      c.z += c.knockVz * dt;
      c.knockVx *= drag;
      c.knockVz *= drag;

      const sampleNow = sampleTerrain(c.x, c.z, this.worldSeed);
      const seafloor = isSeafloorDweller(g);
      const isFlyer = g.locomotion === 'hover';

      if (isFlyer) {
        // Flyers experience aerodynamic drag on knockback and only clamp against real ground/water, not hoverHeight
        c.knockVy *= Math.exp(-3.4 * dt);
        const minPhysicalY = getFlyerMinClearY(g, mesh, sampleNow.height, true, c.juvenileScale);
        if (c.y < minPhysicalY) {
          c.y = minPhysicalY;
          if (c.knockVy < 0) c.knockVy = 0;
          if (c.flightVy < 0) c.flightVy = 0;
        }
      } else if (g.habitat !== 'aquatic' || seafloor) {
        c.knockVy -= (seafloor ? 9.5 : 22.0) * dt;
        const standFloor = getSurfaceTargetY(g, mesh, sampleNow.height, c.phase, 0, c.juvenileScale);
        if (c.y <= standFloor) {
          c.y = standFloor;
          c.knockVy = 0;
        }
      } else {
        c.knockVy *= drag;
      }

      // Creature-to-creature ecological sensing (plane-aware; 3D in deep water)
      const myPlane = getEcologicalPlane(g);
      const dxP = c.x - playerPos.x;
      const dyP = c.y - (playerPos.y + 1.0);
      const dzP = c.z - playerPos.z;
      const distPlayer = myPlane === 'water' ? Math.hypot(dxP, dyP, dzP) : Math.hypot(dxP, dzP);
      const angleAwayFromPlayer = Math.atan2(dxP, dzP);
      const angleTowardPlayer = Math.atan2(-dxP, -dzP);

      let nearestThreat: CreatureEntity | null = null;
      let nearestThreatDist = 17;
      let nearestPrey: CreatureEntity | null = null;
      let nearestPreyDist = 18;
      let nearestRival: CreatureEntity | null = null;
      let nearestRivalDist = 11;
      let alarmedKin: CreatureEntity | null = null;
      let packLeader: CreatureEntity | null = null;
      let parentEntity: CreatureEntity | null = null;
      let flockCount = 0;
      let flockCenterX = 0;
      let flockCenterZ = 0;
      let flockCenterY = 0;
      let flockAlignX = 0;
      let flockAlignZ = 0;
      let sepX = 0;
      let sepZ = 0;

      for (let j = 0; j < this.creatures.length; j++) {
        if (i === j) continue;
        const other = this.creatures[j];
        if (other.dead) continue;
        if (c.parentUid > 0 && other.uid === c.parentUid) {
          parentEntity = other;
        }
        const dxO = c.x - other.x;
        const dzO = c.z - other.z;
        const dyO = Math.abs(c.y - other.y);
        const dHoriz = Math.hypot(dxO, dzO);
        const d = myPlane === 'water' ? Math.hypot(dxO, dyO, dzO) : dHoriz;
        if (d < 0.001 || d > 28) continue;

        const samePlane = getEcologicalPlane(other.genome) === myPlane;

        // Personal-space separation within same ecological plane (or close vertically to a Gargantuan)
        if (samePlane || (other.genome.isGargantuan && dyO < other.genome.size * 2.4)) {
          const minSep = other.genome.isGargantuan
            ? other.genome.size * 2.1 + g.size
            : (g.size + other.genome.size) * 0.95 + 1.1;
          if (d < minSep && dHoriz > 0.001) {
            const push = (minSep - d) / minSep;
            sepX += (dxO / dHoriz) * push;
            sepZ += (dzO / dHoriz) * push;
          }
        }

        if (!samePlane) continue;

        if (other.genome.id === g.id) {
          if (d < 26) {
            flockCount++;
            flockCenterX += other.x;
            flockCenterZ += other.z;
            flockCenterY += other.y;
            flockAlignX += Math.sin(other.yaw);
            flockAlignZ += Math.cos(other.yaw);
          }

          // Staggered alarm ripple across school or herd kin (prevents 1-frame hive-mind snap)
          if (
            (g.socialStructure === 'herd' || g.socialStructure === 'school') &&
            other.behavior === 'fleeing' &&
            other.fleeElapsed > 0.24 + d * 0.028 &&
            other.fleeElapsed < 2.4 &&
            d < 16 &&
            !alarmedKin
          ) {
            alarmedKin = other;
          }

          // Pack coordination when an allied hunter is attacking
          if (g.socialStructure === 'pack' && other.behavior === 'enraged' && d < 20 && !packLeader) {
            packLeader = other;
          }

          // Synchronized bioluminescent pulse wave across nocturnal flocks & deep-ocean schools
          if (
            (nightness > 0.42 || c.y < -9.5) &&
            d < 17 &&
            other.callPulse > 0.55 &&
            c.callPulse < 0.08 &&
            c.glowRippleCooldown <= 0 &&
            c.behavior !== 'sleeping'
          ) {
            c.callPulse = 0.88;
            c.glowRippleCooldown = 4.0 + (c.uid % 5) * 0.35;
          }

          // Same-species call-and-response greeting
          if (
            d < 11 &&
            other.callPulse > 0.65 &&
            c.callPulse < 0.05 &&
            c.attackCooldown <= 0 &&
            c.behavior !== 'fleeing' &&
            c.behavior !== 'enraged' &&
            c.behavior !== 'sleeping'
          ) {
            c.behavior = 'calling';
            c.callPulse = 0.85;
            c.stateTimer = 1.2;
            c.attackCooldown = 5.0;
            c.targetYaw = Math.atan2(-dxO, -dzO);
          }
        }

        // Threat avoidance from larger predators in same plane
        if (
          !g.isGargantuan &&
          (g.temperament === 'skittish' || g.temperament === 'serene') &&
          (other.genome.temperament === 'territorial' || other.genome.diet === 'pelagic-hunter') &&
          other.genome.size > g.size * 1.12 &&
          d < nearestThreatDist
        ) {
          nearestThreat = other;
          nearestThreatDist = d;
        }

        // Predator stalking smaller prey in same plane
        if (
          !g.isGargantuan &&
          (g.diet === 'pelagic-hunter' || (g.temperament === 'territorial' && g.size > 1.1)) &&
          other.genome.temperament !== 'territorial' &&
          !other.genome.isGargantuan &&
          other.genome.size < g.size * 0.85 &&
          d < nearestPreyDist
        ) {
          nearestPrey = other;
          nearestPreyDist = d;
        }

        // Territorial standoffs between different territorial species in same plane
        if (
          !g.isGargantuan &&
          !other.genome.isGargantuan &&
          g.temperament === 'territorial' &&
          other.genome.temperament === 'territorial' &&
          other.genome.id !== g.id &&
          d < nearestRivalDist
        ) {
          nearestRival = other;
          nearestRivalDist = d;
        }
      }

      // Spontaneous bioluminescent wave-starter in nocturnal flocks & abyssal schools
      if (
        (nightness > 0.48 || c.y < -10.5) &&
        flockCount >= 1 &&
        c.glowRippleCooldown <= 0 &&
        c.callPulse < 0.05 &&
        c.behavior !== 'sleeping' &&
        this.rng() < dt * 0.09
      ) {
        c.callPulse = 0.92;
        c.glowRippleCooldown = 6.2 + (c.uid % 4) * 0.6;
      }

      // Scavenger sensing around fresh creature remains (gibs)
      let nearestCarcass: { x: number; y: number; z: number; inWater: boolean } | null = null;
      let nearestCarcassDist = 26;
      const isScavengerSpecies =
        !g.isGargantuan &&
        g.temperament !== '???' &&
        g.temperament !== 'skittish' &&
        (g.diet === 'pelagic-hunter' ||
          g.diet === 'lithovore' ||
          g.temperament === 'territorial' ||
          g.temperament === 'curious');
      if (isScavengerSpecies && carcassClusters.length > 0 && c.behavior !== 'sleeping') {
        for (let k = 0; k < carcassClusters.length; k++) {
          const cl = carcassClusters[k];
          if ((g.habitat === 'aquatic') !== cl.inWater) continue;
          const dc = myPlane === 'water'
            ? Math.hypot(cl.x - c.x, cl.y - c.y, cl.z - c.z)
            : Math.hypot(cl.x - c.x, cl.z - c.z);
          if (dc < nearestCarcassDist) {
            nearestCarcassDist = dc;
            nearestCarcass = cl;
          }
        }
      }

      if (packLeader && packLeader.enragedTimer > 0 && c.enragedTimer <= 0 && distPlayer < 45) {
        c.enragedTimer = 5.0;
      }

      const gazeStyle = getGazeStyle(g);
      let lookTargetX: number | null = null;
      let lookTargetY: number | null = null;
      let lookTargetZ: number | null = null;
      let headTiltBias = 0;

      const wakeDist = isCrouching ? 2.4 : playerSpeed > 9.5 ? 9.0 : 5.0;
      const shouldWake =
        c.behavior === 'sleeping' &&
        (c.stateTimer <= 0 ||
          c.enragedTimer > 0 ||
          c.hitFlash > 0.1 ||
          distPlayer < wakeDist ||
          (nearestThreat !== null && nearestThreatDist < 9.5) ||
          (parentEntity !== null && Math.hypot(parentEntity.x - c.x, parentEntity.z - c.z) > 10));
      if (shouldWake) {
        c.behavior = 'wandering';
        c.stateTimer = 2.0 + this.rng() * 3.0;
        if (distPlayer < wakeDist || (nearestThreat !== null && nearestThreatDist < 9.5)) {
          c.alertTimer = 0.25 + this.rng() * 0.25;
        }
      }

      if (c.behavior === 'sleeping') {
        // Deep peaceful rest — stays curled still until timer ends or disturbed
      } else if (g.temperament === '???') {
        // Silent, eerie figure: body stays still/drifts while only its head tracks a nearby player
        if (distPlayer < 26) {
          lookTargetX = playerPos.x;
          lookTargetY = playerPos.y + 1.5;
          lookTargetZ = playerPos.z;
        }
        if (c.stateTimer <= 0) {
          const roll = hash2D(c.uid + Math.floor(time * 0.5), Math.floor(c.x), this.worldSeed);
          if (roll < 0.72) {
            c.behavior = 'grazing';
            c.stateTimer = 7.0 + this.rng() * 9.0;
          } else {
            c.behavior = 'wandering';
            c.targetYaw = c.yaw + (this.rng() - 0.5) * 1.4;
            c.stateTimer = 4.0 + this.rng() * 4.5;
          }
        }
      } else if (c.enragedTimer > 0 && distPlayer < 54) {
        c.behavior = 'enraged';
        lookTargetX = playerPos.x;
        lookTargetY = playerPos.y + 1.2;
        lookTargetZ = playerPos.z;
        if (isFlyer) {
          const strikeY = Math.max(
            getFlyerMinClearY(g, mesh, sampleNow.height, false),
            playerPos.y + (g.isGargantuan ? 2.2 : 1.05),
          );
          if (c.attackCooldown > 0.45) {
            // Post-strike banking climb / swoop-out before diving back in
            const pullOutH = Math.max(strikeY + 3.8, Math.max(WATER_LEVEL, sampleNow.height) + Math.min(7.5, g.hoverHeight * 0.72));
            c.targetDepthY = pullOutH;
            c.targetYaw =
              distPlayer < 9.0
                ? angleAwayFromPlayer + c.coastTurnBias * 0.58
                : angleTowardPlayer + c.coastTurnBias * 0.42;
          } else {
            // Active dive pass straight toward player's actual 3D altitude
            c.targetDepthY = strikeY;
            const altAbove = c.y - strikeY;
            if (altAbove > 3.2 && distPlayer < 5.5) {
              // Spiral-dive inward smoothly instead of spinning directly overhead at r ≈ 0
              c.targetYaw = angleTowardPlayer + c.coastTurnBias * 0.78;
            } else {
              c.targetYaw = angleTowardPlayer;
            }
          }
        } else {
          c.targetYaw = angleTowardPlayer;
          if (g.habitat === 'aquatic') {
            c.targetDepthY = Math.min(WATER_LEVEL - 0.5, Math.max(sampleNow.height + 0.6, playerPos.y + 0.8));
          }
        }

        const reach = mesh.radius * 0.72 + (isFlyer ? 1.85 : 1.4);
        if (Math.hypot(dxP, dyP, dzP) < reach && c.attackCooldown <= 0) {
          c.attackCooldown = isFlyer ? 2.15 : 1.65;
          c.callPulse = 1.0;
          c.knockVx += Math.sin(c.yaw) * 4.0;
          c.knockVz += Math.cos(c.yaw) * 4.0;
          if (isFlyer) {
            c.flightVy = Math.max(c.flightVy, 4.4);
          }
          this.tryPlayAmbientCry(c, distPlayer, time, true);
          onPlayerHit?.({
            pushX: -Math.sin(angleTowardPlayer) * (6.5 + g.size * 2.2),
            pushY: 3.8,
            pushZ: -Math.cos(angleTowardPlayer) * (6.5 + g.size * 2.2),
            creatureName: g.commonName,
          });
        }
      } else if (
        !g.isGargantuan &&
        ((g.temperament === 'skittish' && distPlayer < 15 * stealthMult) ||
          nearestThreat !== null ||
          (alarmedKin !== null && c.behavior !== 'enraged' && c.behavior !== 'fleeing'))
      ) {
        const directThreat = g.temperament === 'skittish' && distPlayer < 15 * stealthMult;
        const escapeYaw = directThreat
          ? angleAwayFromPlayer
          : nearestThreat
            ? Math.atan2(c.x - nearestThreat.x, c.z - nearestThreat.z)
            : alarmedKin!.yaw;
        const imminentDanger = (directThreat && distPlayer < 5.5) || (nearestThreat !== null && nearestThreatDist < 5.5);

        if (directThreat) {
          lookTargetX = playerPos.x;
          lookTargetY = playerPos.y + 1.3;
          lookTargetZ = playerPos.z;
        } else if (nearestThreat) {
          lookTargetX = nearestThreat.x;
          lookTargetY = nearestThreat.y;
          lookTargetZ = nearestThreat.z;
        }

        if (c.behavior === 'fleeing') {
          c.alertTimer = 0;
          if (directThreat || nearestThreat !== null) {
            c.targetYaw = escapeYaw + c.fleeSpread;
            c.stateTimer = Math.max(c.stateTimer, 1.9);
          }
          if (isFlyer) {
            const fleeAlt =
              Math.max(WATER_LEVEL, sampleNow.height) +
              mesh.groundOffset +
              Math.max(g.hoverHeight + 4.5, 8.0) +
              (c.uid % 5) * 0.9;
            c.targetDepthY = Math.max(c.targetDepthY, fleeAlt);
          }
        } else {
          if (alertExpiredThisFrame) {
            c.alertTimer = 0;
            c.behavior = 'fleeing';
            c.fleeElapsed = 0;
            c.targetYaw = escapeYaw + c.fleeSpread;
            c.stateTimer = 2.6 + this.rng() * 1.8;
            if (isFlyer) {
              c.targetDepthY =
                Math.max(c.y + 3.5, Math.max(WATER_LEVEL, sampleNow.height) + mesh.groundOffset + g.hoverHeight + 5.0);
            }
          } else {
            if (c.alertTimer <= 0) {
              const distFrac = directThreat
                ? Math.min(1, distPlayer / Math.max(1, 15 * stealthMult))
                : nearestThreat
                  ? Math.min(1, nearestThreatDist / 17)
                  : 0.45;
              c.alertTimer = imminentDanger
                ? 0.04 + this.rng() * 0.08
                : 0.16 + distFrac * 0.34 + this.rng() * 0.44 + (alarmedKin ? 0.1 : 0);
              c.behavior = 'calling';
              if (this.rng() < 0.38) {
                c.callPulse = 0.75;
              }
            }
            // During brief startle pause, side-eyed prey stay poised broadside/angled instead of swiveling full body
            if (gazeStyle !== 'side-eye') {
              c.targetYaw = escapeYaw + c.fleeSpread * 0.5;
            }
          }
        }
      } else if (!g.isGargantuan && g.temperament === 'curious' && distPlayer < 20 && c.behavior !== 'calling') {
        lookTargetX = playerPos.x;
        lookTargetY = playerPos.y + 1.4;
        lookTargetZ = playerPos.z;
        headTiltBias = 0.14 * c.coastTurnBias;
        if (distPlayer > 6.5) {
          c.behavior = 'investigating';
          // Approach at a slight natural angle instead of rigidly snapping body straight-on
          c.targetYaw =
            isFlyer && g.bodyPlan === 'glider' && distPlayer < 9.5
              ? angleTowardPlayer + c.coastTurnBias * 0.85
              : distPlayer > 9.5
                ? angleTowardPlayer + c.coastTurnBias * 0.22
                : angleTowardPlayer + c.coastTurnBias * 0.62;
          if (isFlyer) {
            const minY = getFlyerMinClearY(g, mesh, sampleNow.height, false);
            c.targetDepthY = Math.max(minY + 0.5, playerPos.y + 2.2 + (c.uid % 3) * 0.65);
          }
          c.stateTimer = 1.6;
        } else {
          // Up close: keep relaxed oblique body angle and track player smoothly with just the head!
          c.behavior = 'investigating';
          c.stateTimer = 1.4;
        }
      } else if (g.temperament === 'territorial' && distPlayer < (g.isGargantuan ? 26 : 14) && c.behavior !== 'calling') {
        lookTargetX = playerPos.x;
        lookTargetY = playerPos.y + 1.3;
        lookTargetZ = playerPos.z;
        if (c.behavior !== 'displaying') {
          c.callPulse = 1.0;
          this.tryPlayAmbientCry(c, distPlayer, time, false);
        }
        c.behavior = 'displaying';
        if (gazeStyle === 'majestic-glance') {
          // Gargantuans barely pivot their massive bodies — they glance down majestically with their head
          const relYaw = wrapAngle(angleTowardPlayer - c.yaw);
          c.targetYaw = c.yaw + Math.max(-0.35, Math.min(0.35, relYaw * 0.35));
        } else if (gazeStyle === 'broadside-threat' && !isFlyer) {
          // Broadside intimidation display: present flank silhouette while glaring over shoulder with head
          const flankDir = wrapAngle(angleTowardPlayer - c.yaw) >= 0 ? -1 : 1;
          c.targetYaw = angleTowardPlayer + flankDir * 1.18;
        } else {
          // Forward-eyed predator square-up (or circling aerial display)
          c.targetYaw =
            isFlyer && g.bodyPlan === 'glider' && distPlayer < 8.5
              ? angleTowardPlayer + c.coastTurnBias * 0.75
              : angleTowardPlayer;
        }
        if (isFlyer) {
          const minY = getFlyerMinClearY(g, mesh, sampleNow.height, false);
          c.targetDepthY = Math.max(minY + 0.6, playerPos.y + (g.isGargantuan ? 4.2 : 2.3));
        }
        c.stateTimer = 1.8;
      } else if (nearestRival) {
        lookTargetX = nearestRival.x;
        lookTargetY = nearestRival.y;
        lookTargetZ = nearestRival.z;
        if (c.behavior !== 'displaying') {
          c.callPulse = 1.0;
          this.tryPlayAmbientCry(c, distPlayer, time, false);
        }
        c.behavior = 'displaying';
        const rivalYaw = Math.atan2(nearestRival.x - c.x, nearestRival.z - c.z);
        c.targetYaw =
          gazeStyle === 'broadside-threat' && nearestRivalDist > 4.5
            ? rivalYaw + c.coastTurnBias * 1.1
            : rivalYaw;
        if (isFlyer) {
          c.targetDepthY = nearestRival.y;
        }
        c.stateTimer = 1.6;
        if (nearestRivalDist < (g.size + nearestRival.genome.size) * 1.15 && c.attackCooldown <= 0) {
          c.attackCooldown = 4.2;
          const kx = (nearestRival.x - c.x) / Math.max(0.1, nearestRivalDist);
          const kz = (nearestRival.z - c.z) / Math.max(0.1, nearestRivalDist);
          this.damageCreature(nearestRival.uid, 14, [kx * 7, 2.8, kz * 7], time);
        }
      } else if (nearestPrey && c.attackCooldown <= 0) {
        lookTargetX = nearestPrey.x;
        lookTargetY = nearestPrey.y;
        lookTargetZ = nearestPrey.z;
        c.behavior = 'enraged';
        c.targetYaw = Math.atan2(nearestPrey.x - c.x, nearestPrey.z - c.z);
        if (g.habitat === 'aquatic' || isFlyer) {
          c.targetDepthY = nearestPrey.y;
        }
        c.stateTimer = 2.0;
        const biteReach = (g.size + nearestPrey.genome.size) * 1.1 + 0.5;
        if (Math.hypot(nearestPrey.x - c.x, nearestPrey.y - c.y, nearestPrey.z - c.z) < biteReach) {
          c.attackCooldown = 6.0;
          c.callPulse = 1.0;
          const px = (nearestPrey.x - c.x) / Math.max(0.1, nearestPreyDist);
          const pz = (nearestPrey.z - c.z) / Math.max(0.1, nearestPreyDist);
          this.damageCreature(nearestPrey.uid, 28 + g.size * 14, [px * 9, 4.2, pz * 9], time);
          c.behavior = 'wandering';
        }
      } else if (nearestCarcass && c.attackCooldown <= 0) {
        // Scavenger foraging around creature remains!
        c.hasTreePerch = false;
        lookTargetX = nearestCarcass.x;
        lookTargetY = nearestCarcass.y;
        lookTargetZ = nearestCarcass.z;
        const carcassYaw = Math.atan2(nearestCarcass.x - c.x, nearestCarcass.z - c.z);
        if (nearestCarcassDist > 2.6) {
          c.behavior = 'investigating';
          c.targetYaw = carcassYaw;
          c.stateTimer = 2.0;
          if (isFlyer) {
            c.targetDepthY =
              nearestCarcass.y + mesh.groundOffset * c.juvenileScale + (g.limbPairs > 0 ? 0.15 : 1.25);
          } else if (g.habitat === 'aquatic') {
            c.targetDepthY = Math.min(WATER_LEVEL - 0.45, Math.max(sampleNow.height + 0.45, nearestCarcass.y + 0.35));
          }
        } else {
          c.behavior = 'grazing';
          c.targetYaw = carcassYaw;
          c.stateTimer = 2.6;
          if (isFlyer && g.limbPairs > 0 && sampleNow.height >= WATER_LEVEL + 0.25) {
            c.targetDepthY = sampleNow.height + mesh.groundOffset * c.juvenileScale;
          }
          if (c.callPulse < 0.05 && this.rng() < dt * 0.28) {
            c.callPulse = 0.55;
          }
        }
      } else {
        // Ambient head-only awareness: passing wildlife glances over at the player without swiveling their whole body!
        const glanceDist = g.isGargantuan ? 34 : 18;
        if (distPlayer < glanceDist && c.behavior !== 'fleeing') {
          lookTargetX = playerPos.x;
          lookTargetY = playerPos.y + 1.4;
          lookTargetZ = playerPos.z;
        }
        if (c.stateTimer <= 0) {
          const roll = hash2D(c.uid + Math.floor(time * 2), Math.floor(c.x), this.worldSeed);
          // Helper to find a nearby tree canopy perch for winged gliders
          const findTreePerch = (): { x: number; y: number; z: number } | null => {
            if (!isFlyer || g.bodyPlan !== 'glider' || g.limbPairs <= 0 || g.isGargantuan) return null;
            let bestTree: TreeCollider | null = null;
            let bestD2 = 30 * 30;
            for (let ti = 0; ti < activeTrees.length; ti++) {
              const tr = activeTrees[ti];
              if (tr.canopyRadius < 1.1 || tr.canopyY < WATER_LEVEL + 2.2) continue;
              const d2 = (tr.x - c.x) * (tr.x - c.x) + (tr.z - c.z) * (tr.z - c.z);
              if (d2 < bestD2) {
                bestD2 = d2;
                bestTree = tr;
              }
            }
            if (!bestTree) return null;
            const ang = (c.uid * 2.39996) % (Math.PI * 2);
            const r = bestTree.canopyRadius * 0.42;
            return {
              x: bestTree.x + Math.cos(ang) * r,
              y: bestTree.canopyY + bestTree.canopyRadius * 0.52 + mesh.groundOffset * c.juvenileScale,
              z: bestTree.z + Math.sin(ang) * r,
            };
          };

          // Realistic wildlife sleeping rates: rare in daylight (~2.5%), noticeably more common at night (~16%)
          // Reversed for nocturnal species (awake at night ~2%, drowsy in daytime ~14%)
          const canSleepHere =
            g.bodyPlan !== 'jelly' &&
            c.hp > c.maxHp * 0.45 &&
            ((!isFlyer && (g.habitat !== 'aquatic' || seafloor) && sampleNow.height >= WATER_LEVEL + 0.15) ||
              (isFlyer && g.bodyPlan === 'glider' && g.limbPairs > 0 && !g.isGargantuan && sampleNow.height >= WATER_LEVEL + 0.35));
          const sleepChance = !canSleepHere
            ? 0
            : g.isGargantuan
              ? nightness > 0.55
                ? 0.05
                : 0.008
              : g.activityCycle === 'nocturnal'
                ? nightness > 0.45
                  ? 0.02
                  : 0.14
                : nightness > 0.45
                  ? 0.16 + (c.isJuvenile ? 0.04 : 0)
                  : 0.025 + (c.isJuvenile ? 0.02 : 0);

          if (roll < sleepChance) {
            c.behavior = 'sleeping';
            c.stateTimer = 12.0 + this.rng() * 14.0;
            c.hasTreePerch = false;
            if (isFlyer) {
              const treePerch = findTreePerch();
              if (treePerch && this.rng() < 0.78) {
                c.hasTreePerch = true;
                c.perchX = treePerch.x;
                c.perchY = treePerch.y;
                c.perchZ = treePerch.z;
                c.targetDepthY = treePerch.y;
                c.targetYaw = Math.atan2(treePerch.x - c.x, treePerch.z - c.z);
              } else {
                c.targetDepthY = sampleNow.height + mesh.groundOffset * c.juvenileScale;
              }
            }
          } else if (roll < sleepChance + 0.24) {
            c.behavior = 'grazing';
            c.stateTimer = 3.2 + this.rng() * 4.5;
            c.hasTreePerch = false;
            if (isFlyer) {
              const groundRef = Math.max(WATER_LEVEL, sampleNow.height);
              if (!g.isGargantuan && g.bodyPlan === 'glider') {
                const treePerch = findTreePerch();
                if (treePerch && this.rng() < 0.62) {
                  c.hasTreePerch = true;
                  c.perchX = treePerch.x;
                  c.perchY = treePerch.y;
                  c.perchZ = treePerch.z;
                  c.targetDepthY = treePerch.y;
                  c.targetYaw = Math.atan2(treePerch.x - c.x, treePerch.z - c.z);
                  c.stateTimer = 6.5 + this.rng() * 7.5;
                } else {
                  // Swoop down to skim/forage low or perch on dry land if limbed
                  const canPerch = g.limbPairs > 0 && sampleNow.height >= WATER_LEVEL + 0.35 && this.rng() < 0.45;
                  c.targetDepthY = canPerch
                    ? sampleNow.height + mesh.groundOffset * c.juvenileScale
                    : groundRef + mesh.groundOffset * c.juvenileScale + 0.9 + this.rng() * 1.6;
                }
              } else {
                const band = getPreferredFlyerBand(g, mesh, sampleNow.height, c.preferredAltOffset, c.juvenileScale);
                c.targetDepthY = band.minPref + this.rng() * (band.center - band.minPref);
              }
            }
          } else if (roll < sleepChance + 0.36) {
            c.hasTreePerch = false;
            c.behavior = 'calling';
            c.callPulse = 1.0;
            c.stateTimer = 1.6;
            this.tryPlayAmbientCry(c, distPlayer, time, false);
          } else if (
            g.socialStructure !== 'solitary' &&
            flockCount > 0 &&
            roll < (g.socialStructure === 'school' || g.socialStructure === 'herd' ? 0.76 : 0.60)
          ) {
            c.hasTreePerch = false;
            c.behavior = 'flocking';
            c.stateTimer = 3.2 + this.rng() * 3.8;
          } else {
            c.hasTreePerch = false;
            c.alertTimer = 0;
            c.behavior = 'wandering';
            c.targetYaw = c.yaw + (this.rng() - 0.5) * (g.isGargantuan ? 0.68 : 2.1);
            c.stateTimer = (g.isGargantuan ? 7.5 : 2.5) + this.rng() * (g.isGargantuan ? 6.0 : 4.5);
            if (g.habitat === 'aquatic' && !seafloor) {
              const minSub = sampleNow.height + (g.isGargantuan ? 3.5 : 0.85);
              const maxSub = WATER_LEVEL - (g.isGargantuan ? 3.2 : 0.6);
              c.targetDepthY = minSub + this.rng() * Math.max(0.2, maxSub - minSub);
            } else if (isFlyer) {
              const band = getPreferredFlyerBand(g, mesh, sampleNow.height, c.preferredAltOffset, c.juvenileScale);
              // Softly pick a soaring altitude around preferred band (occasionally thermal-soaring higher or dipping low)
              const thermalJitter = (this.rng() - 0.45) * (band.maxPref - band.minPref) * 1.25;
              c.targetDepthY = Math.max(
                getFlyerMinClearY(g, mesh, sampleNow.height, false, c.juvenileScale) + 0.6,
                band.center + thermalJitter,
              );
            }
          }
        }
      }

      // Juveniles stay playfully close to their parent (and bolt toward parent if startled)
      let followingParent = false;
      if (c.isJuvenile && parentEntity && c.behavior !== 'sleeping' && c.behavior !== 'enraged') {
        const pdx = parentEntity.x - c.x;
        const pdz = parentEntity.z - c.z;
        const pDist = Math.hypot(pdx, pdz);
        if (parentEntity.behavior === 'sleeping' && pDist < 5.0 && c.behavior !== 'fleeing' && c.stateTimer <= 0.5) {
          c.behavior = 'sleeping';
          c.stateTimer = Math.max(6.0, parentEntity.stateTimer);
          if (isFlyer && g.bodyPlan === 'glider' && g.limbPairs > 0 && !g.isGargantuan) {
            if (parentEntity.hasTreePerch) {
              const offsetAng = (c.uid * 2.1) % (Math.PI * 2);
              c.hasTreePerch = true;
              c.perchX = parentEntity.perchX + Math.cos(offsetAng) * 0.85;
              c.perchZ = parentEntity.perchZ + Math.sin(offsetAng) * 0.85;
              c.perchY = parentEntity.perchY - mesh.groundOffset * (1 - c.juvenileScale);
              c.targetDepthY = c.perchY;
              c.targetYaw = Math.atan2(c.perchX - c.x, c.perchZ - c.z);
            } else {
              c.hasTreePerch = false;
              c.targetDepthY = sampleNow.height + mesh.groundOffset * c.juvenileScale;
            }
          }
        } else if (pDist > 5.2 || (c.behavior === 'fleeing' && pDist > 3.5)) {
          followingParent = true;
          c.targetYaw = Math.atan2(pdx, pdz) + Math.sin(time * 1.3 + c.uid) * 0.25;
          if (isFlyer || (g.habitat === 'aquatic' && !seafloor)) {
            c.targetDepthY += (parentEntity.y - c.targetDepthY) * Math.min(1, dt * 2.2);
          }
        } else if (lookTargetX === null && pDist > 1.8) {
          lookTargetX = parentEntity.x;
          lookTargetY = parentEntity.y + 0.4;
          lookTargetZ = parentEntity.z;
        }
      }

      if (c.behavior === 'flocking') {
        if (flockCount > 0) {
          const cxAvg = flockCenterX / flockCount - c.x;
          const czAvg = flockCenterZ / flockCount - c.z;
          const distCenter = Math.hypot(cxAvg, czAvg) || 1;
          const cohX = distCenter > 4.0 ? cxAvg / distCenter : 0;
          const cohZ = distCenter > 4.0 ? czAvg / distCenter : 0;
          const alignLen = Math.hypot(flockAlignX, flockAlignZ) || 1;
          const alX = flockAlignX / alignLen;
          const alZ = flockAlignZ / alignLen;
          c.targetYaw = Math.atan2(cohX * 0.45 + alX * 0.78, cohZ * 0.45 + alZ * 0.78);
          if ((g.habitat === 'aquatic' && !seafloor) || isFlyer) {
            c.targetDepthY += (flockCenterY / flockCount - c.targetDepthY) * Math.min(1, dt * 1.5);
          }
        } else {
          c.behavior = 'wandering';
        }
      } else if (packLeader && c.behavior === 'wandering') {
        c.targetYaw = packLeader.targetYaw;
      }

      const injuryRatio = 1 - c.hp / Math.max(1, c.maxHp);
      c.stumbleTimer = Math.max(0, c.stumbleTimer - dt);

      // Periodic bleeding/ichor drips & occasional critical-HP stumbles
      if (injuryRatio > 0.24) {
        c.bleedTimer -= dt;
        if (c.bleedTimer <= 0) {
          this.spawnInjuryDrip(c, injuryRatio);
          c.bleedTimer = Math.max(0.18, 1.15 - injuryRatio * 0.96) + this.rng() * 0.22;
        }
        if (injuryRatio > 0.64 && c.stumbleTimer <= 0 && Math.random() < dt * (0.28 + (injuryRatio - 0.64) * 0.9)) {
          c.stumbleTimer = 0.34 + injuryRatio * 0.25;
          c.roll += c.injuredSide * 0.26;
          if (Math.random() < 0.35) {
            this.tryPlayAmbientCry(c, distPlayer, time, false);
          }
        }
      }

      // Genuine movement impairment across ALL states (including fleeing/enraged) + asymmetric limp cadence
      const baseInjuryMult =
        c.behavior === 'enraged' || c.behavior === 'fleeing'
          ? 1.0 - injuryRatio * 0.42
          : 1.0 - injuryRatio * 0.52;
      const limpCadence =
        !isFlyer && g.habitat !== 'aquatic' && injuryRatio > 0.2
          ? 1.0 - injuryRatio * 0.38 * Math.max(0, Math.sin(c.phase))
          : 1.0;
      const stumbleMult = c.stumbleTimer > 0 ? 0.38 : 1.0;
      const injuryMoveMult = Math.max(0.22, baseInjuryMult * limpCadence * stumbleMult);

      const isWingedGlider = isFlyer && g.bodyPlan === 'glider';
      const scaledGroundOff = mesh.groundOffset * c.juvenileScale;
      if (c.behavior !== 'grazing' && c.behavior !== 'sleeping') {
        c.hasTreePerch = false;
      }
      const perchDistXZ = c.hasTreePerch ? Math.hypot(c.perchX - c.x, c.perchZ - c.z) : 0;
      const wantGroundPerch =
        !c.hasTreePerch &&
        isWingedGlider &&
        (c.behavior === 'grazing' || c.behavior === 'sleeping') &&
        g.limbPairs > 0 &&
        !g.isGargantuan &&
        sampleNow.height >= WATER_LEVEL + 0.25 &&
        c.targetDepthY <= sampleNow.height + scaledGroundOff + 0.55;
      const wantTreePerch =
        c.hasTreePerch &&
        isWingedGlider &&
        (c.behavior === 'grazing' || c.behavior === 'sleeping') &&
        g.limbPairs > 0 &&
        !g.isGargantuan;
      const wantPerch = wantGroundPerch || wantTreePerch;
      if (wantGroundPerch) {
        c.targetDepthY = sampleNow.height + scaledGroundOff;
      } else if (wantTreePerch) {
        c.targetDepthY = c.perchY;
        if (perchDistXZ > 1.2) {
          c.targetYaw = Math.atan2(c.perchX - c.x, c.perchZ - c.z);
        }
      }
      let isPerched =
        (wantGroundPerch && c.y <= sampleNow.height + scaledGroundOff + 0.55) ||
        (wantTreePerch && perchDistXZ <= 1.65 && Math.abs(c.y - c.perchY) <= 0.9);

      // Flush perched gliders explosively into flight if player sprints underneath them
      if (isPerched && !isCrouching && playerSpeed > 9.0 && distPlayer < 10.5) {
        c.hasTreePerch = false;
        isPerched = false;
        c.behavior = 'fleeing';
        c.fleeElapsed = 0;
        c.alertTimer = 0;
        c.stateTimer = 3.2 + this.rng() * 1.8;
        c.flightVy = Math.max(c.flightVy, 5.8 + this.rng() * 2.0);
        c.targetDepthY = Math.max(c.y + 6.5, Math.max(WATER_LEVEL, sampleNow.height) + g.hoverHeight + 5.0);
        c.targetYaw = angleAwayFromPlayer + c.fleeSpread;
        c.callPulse = 1.0;
        this.tryPlayAmbientCry(c, distPlayer, time, true);
      }

      const isSleepingNow = c.behavior === 'sleeping' && (!isFlyer || isPerched);

      let desiredSpeed = g.baseSpeed * injuryMoveMult;
      if (isSleepingNow) {
        desiredSpeed = 0;
      } else if (c.alertTimer > 0 && c.behavior !== 'enraged') {
        desiredSpeed = isWingedGlider && !isPerched ? g.baseSpeed * 0.55 * injuryMoveMult : 0.08;
      } else if (c.behavior === 'grazing' || c.behavior === 'calling' || c.behavior === 'sleeping') {
        if (isPerched) {
          desiredSpeed = 0.04;
        } else if (wantTreePerch) {
          // Gliding directly toward chosen tree canopy perch (throttled cleanly for both grazing & sleeping)
          desiredSpeed = g.baseSpeed * (perchDistXZ < 4.5 ? 0.45 : 0.78) * injuryMoveMult;
        } else if (wantGroundPerch) {
          desiredSpeed = g.baseSpeed * 0.48 * injuryMoveMult;
        } else if (isWingedGlider) {
          // Gliders keep forward soaring/skimming airspeed in a wide gentle bank instead of freezing mid-air
          desiredSpeed = g.baseSpeed * (c.behavior === 'grazing' ? 0.58 : 0.68) * injuryMoveMult;
          c.targetYaw += c.coastTurnBias * (c.behavior === 'grazing' ? 0.42 : 0.28) * dt;
        } else if (isFlyer) {
          // Sky-jellies pulse & drift lazily
          desiredSpeed = g.baseSpeed * 0.22 * injuryMoveMult;
        } else {
          desiredSpeed = g.temperament === '???' ? 0 : 0.12;
        }
      } else if (c.behavior === 'displaying') {
        desiredSpeed = isWingedGlider
          ? g.baseSpeed * 0.72 * injuryMoveMult
          : (nearestRival ? nearestRivalDist : distPlayer) > 6.5
            ? g.baseSpeed * 0.55 * injuryMoveMult
            : 0.1;
      } else if (c.behavior === 'investigating') {
        const shouldApproach = nearestCarcass ? nearestCarcassDist > 2.6 : distPlayer > 7.5;
        desiredSpeed = isWingedGlider
          ? g.baseSpeed * 0.76 * injuryMoveMult
          : shouldApproach
            ? g.baseSpeed * 0.62 * injuryMoveMult
            : 0.08;
      } else if (c.behavior === 'fleeing') desiredSpeed = g.baseSpeed * 2.05 * c.fleeSpeedMult * injuryMoveMult;
      else if (c.behavior === 'enraged') {
        const diveBoost = isFlyer && c.flightVy < -1.5 ? 1.18 : 1.0;
        desiredSpeed = g.baseSpeed * (g.isGargantuan ? 1.85 : 2.15) * diveBoost * injuryMoveMult;
      }
      if (followingParent && !isSleepingNow) {
        desiredSpeed = Math.max(desiredSpeed, g.baseSpeed * 1.18 * injuryMoveMult);
      }

      const nav = this.steerNavigableYaw(c, c.targetYaw, sampleNow.height, Math.max(c.speed, desiredSpeed));
      c.targetYaw = nav.yaw;
      desiredSpeed *= nav.speedMult;

      const diff = wrapAngle(c.targetYaw - c.yaw);
      const injuryTurnMult = 1.0 - injuryRatio * 0.35;
      // Gargantuans (especially flying giants) turn slowly in sweeping majestic arcs rather than pivoting rigidly
      const baseTurnRate = g.isGargantuan
        ? isFlyer
          ? 0.28
          : 0.38
        : c.behavior === 'enraged' || c.behavior === 'fleeing'
          ? 4.8
          : 3.2;
      const turnRate = isSleepingNow ? 0.0 : baseTurnRate * injuryTurnMult;
      const yawStep = diff * Math.min(1, dt * turnRate);
      c.yaw += yawStep;
      c.speed += (desiredSpeed - c.speed) * Math.min(1, dt * 4.5);

      // Smooth articulated spine curvature during turns (strongest on gargantuans, flyers & swimmers)
      const yawVel = dt > 1e-4 ? yawStep / dt : 0;
      const bendScale = g.isGargantuan ? 1.85 : isFlyer || g.habitat === 'aquatic' ? 0.42 : 0.24;
      const targetTurnBend = isSleepingNow
        ? c.coastTurnBias * 0.55
        : Math.max(-0.85, Math.min(0.85, yawVel * bendScale));
      c.turnBend += (targetTurnBend - c.turnBend) * Math.min(1, dt * (g.isGargantuan ? 2.4 : 5.5));
      c.sleepAmt += ((isSleepingNow ? 1 : 0) - c.sleepAmt) * Math.min(1, dt * 2.4);

      // Update independent head/neck gaze (smooth tracking without forcing full-body swivel!)
      let desiredHeadYaw = 0;
      let desiredHeadPitch = 0;
      if (isSleepingNow) {
        desiredHeadYaw = c.coastTurnBias * 0.45;
        desiredHeadPitch = 0.52;
      } else if (lookTargetX !== null && lookTargetY !== null && lookTargetZ !== null && g.bodyPlan !== 'jelly') {
        const ldx = lookTargetX - c.x;
        const ldy = lookTargetY - c.y;
        const ldz = lookTargetZ - c.z;
        const lHoriz = Math.hypot(ldx, ldz) || 0.01;
        const worldLookYaw = Math.atan2(ldx, ldz);
        let relYaw = wrapAngle(worldLookYaw - c.yaw);

        // Side-eyed prey glance laterally (offsetting slightly to look with one lateral eye instead of nose-on)
        if (gazeStyle === 'side-eye' && c.behavior !== 'enraged') {
          const eyeSide = relYaw >= 0 ? 1 : -1;
          relYaw = relYaw * 0.72 - eyeSide * 0.18;
        }
        const maxHeadYaw = g.bodyPlan === 'anomaly' ? 1.28 : 1.08;
        if (Math.abs(relYaw) < 2.35) {
          desiredHeadYaw = Math.max(-maxHeadYaw, Math.min(maxHeadYaw, relYaw));
        }
        // Positive pitch tilts nose DOWN, negative tilts nose UP (matches renderer convention)
        const worldLookPitch = Math.atan2(-ldy, lHoriz) - c.pitch;
        desiredHeadPitch = Math.max(-0.52, Math.min(0.58, worldLookPitch));
      } else if (c.behavior === 'grazing' && !isFlyer && g.habitat !== 'aquatic' && g.bodyPlan !== 'anomaly') {
        // Grazing ground creatures dip their head toward the flora
        desiredHeadPitch = 0.34 + Math.sin(c.phase * 0.7) * 0.08;
        desiredHeadYaw = Math.sin(c.phase * 0.45 + c.uid) * 0.22;
      } else if (c.behavior === 'wandering') {
        // Subtle natural scanning glance into turns
        desiredHeadYaw = Math.max(-0.45, Math.min(0.45, diff * 0.55));
      }

      // Wounded creatures droop their head noticeably downward
      if (injuryRatio > 0.25 && c.behavior !== 'enraged' && !isSleepingNow) {
        desiredHeadPitch = Math.min(0.62, desiredHeadPitch + (injuryRatio - 0.2) * 0.42);
      }

      const headTrackRate = g.isGargantuan ? 2.0 : g.bodyPlan === 'anomaly' ? 3.2 : 6.4;
      c.headYaw += (desiredHeadYaw - c.headYaw) * Math.min(1, dt * headTrackRate);
      c.headPitch += (desiredHeadPitch - c.headPitch) * Math.min(1, dt * headTrackRate);

      const wadeSlow =
        g.habitat === 'terrestrial' && g.locomotion !== 'hover' && sampleNow.height < WATER_LEVEL - 0.45 ? 0.62 : 1.0;
      const nx = c.x + (Math.sin(c.yaw) * c.speed * wadeSlow + (isSleepingNow ? 0 : sepX * 2.8)) * dt;
      const nz = c.z + (Math.cos(c.yaw) * c.speed * wadeSlow + (isSleepingNow ? 0 : sepZ * 2.8)) * dt;
      const nextSample = sampleTerrain(nx, nz, this.worldSeed);

      if (g.habitat === 'aquatic' && !seafloor) {
        // Hard aquatic shoreline guard: reject steps moving shallower into invalid depth while allowing deeper recovery
        const minValidDepth = g.isGargantuan ? 6.5 : Math.max(0.7, g.size * 0.85);
        const steppingIntoShallow =
          nextSample.height > WATER_LEVEL - minValidDepth && nextSample.height > sampleNow.height;
        const activeSample = steppingIntoShallow ? sampleNow : nextSample;
        if (!steppingIntoShallow) {
          c.x = nx;
          c.z = nz;
        } else {
          c.targetYaw = wrapAngle(c.yaw + c.coastTurnBias * 1.4);
        }
        const minClear = g.isGargantuan ? 3.2 : Math.max(0.35, Math.min(0.75, g.size * 0.5));
        const maxCeil = g.isGargantuan ? WATER_LEVEL - 3.0 : WATER_LEVEL - Math.max(0.28, Math.min(0.55, g.size * 0.35));
        const safeFloorY = activeSample.height + minClear;
        const clampedDepth =
          safeFloorY >= maxCeil
            ? safeFloorY
            : Math.min(maxCeil, Math.max(safeFloorY, c.targetDepthY));
        const dy = clampedDepth - c.y;
        c.y += dy * Math.min(1, dt * (2.2 * (1.0 - injuryRatio * 0.45)));
        const targetPitch = Math.max(-0.55, Math.min(0.55, -dy * 0.25));
        c.pitch += (targetPitch - c.pitch) * Math.min(1, dt * 4.5);
        const injuryList = injuryRatio > 0.25 ? c.injuredSide * injuryRatio * 0.34 : 0;
        const maxBank = g.isGargantuan ? 0.22 : 0.46;
        const bankRoll = Math.max(-maxBank, Math.min(maxBank, -diff * (g.isGargantuan ? 0.22 : 0.45)));
        c.roll += (bankRoll + injuryList - c.roll) * Math.min(1, dt * 5.0);
      } else if (isFlyer) {
        c.x = nx;
        c.z = nz;

        // Soft preferred altitude band (world-space cruising, never glued rigidly to terrain contour)
        const band = getPreferredFlyerBand(g, mesh, nextSample.height, c.preferredAltOffset, c.juvenileScale);
        if (c.behavior === 'wandering' || c.behavior === 'flocking' || c.behavior === 'calling') {
          if (c.targetDepthY < band.minPref) {
            c.targetDepthY += (band.minPref - c.targetDepthY) * Math.min(1, dt * 0.48);
          } else if (c.targetDepthY > band.maxPref) {
            c.targetDepthY += (band.maxPref - c.targetDepthY) * Math.min(1, dt * 0.32);
          }
        }

        // Look-ahead terrain clearance so flyers smoothly rise ahead of rising hills/cliffs
        const lookDist = Math.max(4.0, c.speed * 1.1);
        const aheadH = sampleTerrain(
          c.x + Math.sin(c.yaw) * lookDist,
          c.z + Math.cos(c.yaw) * lookDist,
          this.worldSeed,
        ).height;
        const allowPerch = wantPerch || (injuryRatio > 0.72 && g.bodyPlan === 'glider' && !g.isGargantuan);
        const clearNow = getFlyerMinClearY(g, mesh, nextSample.height, allowPerch, c.juvenileScale);
        const clearAhead = getFlyerMinClearY(g, mesh, aheadH, false, c.juvenileScale) - (c.behavior === 'enraged' ? 0.4 : 0.0);
        const minSafeY = allowPerch ? clearNow : Math.max(clearNow, clearAhead);

        // Inhibited flight: wounded flyers progressively lose max soaring ceiling & falter downward!
        let effectiveTargetY = c.targetDepthY;
        if (injuryRatio > 0.28) {
          const groundRef = Math.max(WATER_LEVEL, nextSample.height) + scaledGroundOff;
          const injuredCeiling =
            groundRef + Math.max(1.2, g.hoverHeight * Math.max(0.14, 1.0 - (injuryRatio - 0.22) * 1.18));
          if (effectiveTargetY > injuredCeiling) {
            effectiveTargetY = injuredCeiling;
            c.targetDepthY += (injuredCeiling - c.targetDepthY) * Math.min(1, dt * 1.2);
          }
        }

        // Gentle thermal drift on cruising flyers, zeroed during active dives/perches
        const thermalSway =
          c.behavior === 'enraged' || wantPerch
            ? 0
            : Math.sin(time * (g.isGargantuan ? 0.35 : 0.65) + c.uid * 1.7) * (g.bodyPlan === 'jelly' ? 0.55 : 0.38);
        const desiredY = Math.max(minSafeY, effectiveTargetY + thermalSway);
        const dy = desiredY - c.y;

        if (isPerched) {
          c.flightVy = 0;
          const settleY = c.hasTreePerch ? c.perchY : clearNow;
          c.y += (settleY - c.y) * Math.min(1, dt * 10.0);
          if (c.hasTreePerch) {
            c.x += (c.perchX - c.x) * Math.min(1, dt * 5.0);
            c.z += (c.perchZ - c.z) * Math.min(1, dt * 5.0);
          }
        } else {
          const urgent = c.behavior === 'enraged' || c.behavior === 'fleeing';
          const climbPower = Math.max(0.28, 1.0 - injuryRatio * 0.62);
          const maxVertSpeed = g.isGargantuan
            ? urgent
              ? 4.2
              : 2.2
            : urgent
              ? 10.5
              : g.bodyPlan === 'jelly'
                ? 3.0
                : 5.5;
          const maxUp = maxVertSpeed * climbPower;
          const desiredVy = Math.max(-maxVertSpeed, Math.min(maxUp, dy * (urgent ? 2.8 : 1.45)));
          c.flightVy += (desiredVy - c.flightVy) * Math.min(1, dt * (urgent ? 5.2 : 2.8));

          // Wing-falter downdraft sputtering when heavily injured
          if (injuryRatio > 0.58 && Math.sin(time * 4.4 + c.uid * 2.3) < -0.55) {
            c.flightVy -= (injuryRatio - 0.52) * 8.5 * dt;
          }
          c.y = Math.max(clearNow, c.y + c.flightVy * dt);
        }

        const limpRoll =
          injuryRatio > 0.22
            ? c.injuredSide * injuryRatio * 0.32 + Math.sin(c.phase * 1.2) * injuryRatio * 0.24
            : 0;
        const maxFlyBank = g.isGargantuan ? 0.24 : 0.56;
        const bankRoll = isPerched ? 0 : Math.max(-maxFlyBank, Math.min(maxFlyBank, -diff * (g.isGargantuan ? 0.24 : 0.55)));
        c.roll += (bankRoll + limpRoll + headTiltBias - c.roll) * Math.min(1, dt * (g.isGargantuan ? 2.5 : 5.2));
        const targetPitch = isPerched
          ? 0
          : Math.max(-0.58, Math.min(0.58, Math.atan2(-c.flightVy, Math.max(2.0, c.speed))));
        c.pitch += (targetPitch - c.pitch) * Math.min(1, dt * (g.isGargantuan ? 2.8 : 5.2));
      } else {
        // Hard aquatic shoreline guard for benthic seafloor crawlers
        const benthicShallowBlock =
          seafloor &&
          nextSample.height > WATER_LEVEL - (0.75 + scaledGroundOff) &&
          nextSample.height > sampleNow.height;
        const activeSample = benthicShallowBlock ? sampleNow : nextSample;
        if (!benthicShallowBlock) {
          c.x = nx;
          c.z = nz;
        } else {
          c.targetYaw = wrapAngle(c.yaw + c.coastTurnBias * 1.4);
        }
        const targetY = getSurfaceTargetY(g, mesh, activeSample.height, c.phase, 0, c.juvenileScale);
        let desiredY = targetY;
        let slopePitch = 0.0;
        let slopeRoll = 0.0;

        // 4-point footplane terrain sampling for quadruped/mammal/crawler/benthic slope IK
        const spanZ = Math.max(0.45, g.lengthRatio * g.size * c.juvenileScale * 0.72);
        const spanX = Math.max(0.35, g.widthRatio * g.size * c.juvenileScale * 0.65);
        const fx = Math.sin(c.yaw) * spanZ;
        const fz = Math.cos(c.yaw) * spanZ;
        const rx = Math.cos(c.yaw) * spanX;
        const rz = -Math.sin(c.yaw) * spanX;
        const hFront = sampleTerrain(c.x + fx, c.z + fz, this.worldSeed).height;
        const hBack = sampleTerrain(c.x - fx, c.z - fz, this.worldSeed).height;
        const hRight = sampleTerrain(c.x + rx, c.z + rz, this.worldSeed).height;
        const hLeft = sampleTerrain(c.x - rx, c.z - rz, this.worldSeed).height;

        slopePitch = Math.max(-0.48, Math.min(0.48, Math.atan2(hBack - hFront, spanZ * 2)));
        slopeRoll = Math.max(-0.34, Math.min(0.34, Math.atan2(hRight - hLeft, spanX * 2)));
        const avgFootY = (hFront + hBack + hLeft + hRight) * 0.25;
        desiredY = getSurfaceTargetY(
          g,
          mesh,
          seafloor ? Math.max(activeSample.height, avgFootY * 0.5 + activeSample.height * 0.5) : Math.max(activeSample.height, avgFootY * 0.65 + activeSample.height * 0.35),
          c.phase,
          0,
          c.juvenileScale,
        );

        const dy = desiredY - c.y;
        if (c.knockVy === 0) {
          c.y += dy * Math.min(1, dt * 9.5);
        }
        const limpRoll =
          injuryRatio > 0.22 && !isSleepingNow
            ? c.injuredSide * injuryRatio * 0.22 + Math.sin(c.phase * 1.0) * injuryRatio * 0.26
            : 0;
        const sleepTilt = isSleepingNow ? c.coastTurnBias * 0.16 : 0;
        c.roll += (slopeRoll + limpRoll + sleepTilt + headTiltBias - c.roll) * Math.min(1, dt * 6.0);
        c.pitch += (slopePitch - c.pitch) * Math.min(1, dt * 6.0);
      }

      // Compute smooth continuous limbPose: -2 = sleeping curled, -1 = jelly tentacles, 0 = ground/perched, 1 = aerial tucked, 2 = aerial talon-strike
      if (g.bodyPlan === 'jelly') {
        c.limbPose = -1.0;
      } else if (isFlyer) {
        const groundRef = Math.max(WATER_LEVEL, nextSample.height) + scaledGroundOff;
        const isDivingStrike =
          c.behavior === 'enraged' &&
          c.attackCooldown <= 0.55 &&
          (distPlayer < 16 || (nearestPrey !== null && nearestPreyDist < 12));
        const isLandingApproach = !isPerched && c.y < groundRef + 1.15 && c.flightVy < -0.4;
        const targetLimbPose = isPerched ? 0.0 : isDivingStrike ? 2.0 : isLandingApproach ? 0.25 : 1.0;
        c.limbPose += (targetLimbPose - c.limbPose) * Math.min(1, dt * 6.8);
      } else {
        c.limbPose = 0.0;
      }

      const phaseInjuryMult = 1.0 - injuryRatio * 0.28;
      const juvPhaseMult = c.isJuvenile ? 1.28 : 1.0;
      const sleepPhaseMult = isSleepingNow ? 0.32 : 1.0;
      c.phase += dt * (g.isGargantuan ? 1.1 + c.speed * 0.8 : 2.5 + c.speed * 1.6) * phaseInjuryMult * juvPhaseMult * sleepPhaseMult;
    }
  }

  /** Flushes perched/sleeping winged gliders into explosive panic flight when startled by gunfire, blasts, or loud music. */
  flushNearbyPerchers(ox: number, oy: number, oz: number, radius: number, time: number): number {
    let flushed = 0;
    const r2 = radius * radius;
    for (let i = 0; i < this.creatures.length; i++) {
      const c = this.creatures[i];
      if (c.dead || c.genome.isGargantuan) continue;
      const isFlyer = c.genome.locomotion === 'hover';
      const dx = c.x - ox;
      const dy = c.y - oy;
      const dz = c.z - oz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;

      if (isFlyer && (c.hasTreePerch || c.behavior === 'sleeping' || c.behavior === 'grazing')) {
        c.hasTreePerch = false;
        c.behavior = 'fleeing';
        c.fleeElapsed = 0;
        c.alertTimer = 0;
        c.stateTimer = 3.2 + this.rng() * 2.2;
        c.flightVy = Math.max(c.flightVy, 6.2 + this.rng() * 2.6);
        const terrainY = sampleTerrain(c.x, c.z, this.worldSeed).height;
        c.targetDepthY = Math.max(c.y + 7.5, Math.max(WATER_LEVEL, terrainY) + c.genome.hoverHeight + 5.5);
        c.targetYaw = Math.atan2(dx, dz) + c.fleeSpread;
        c.callPulse = 1.0;
        if (flushed < 2) {
          this.tryPlayAmbientCry(c, Math.sqrt(d2), time, true);
        }
        flushed++;
      } else if (c.behavior === 'sleeping') {
        // Loud blasts also startle sleeping ground creatures awake!
        c.behavior = c.genome.temperament === 'skittish' ? 'fleeing' : 'wandering';
        c.stateTimer = 2.6 + this.rng() * 2.0;
        c.targetYaw = Math.atan2(dx, dz) + c.fleeSpread;
      }
    }
    return flushed;
  }

  private tryPlayAmbientCry(c: CreatureEntity, dist: number, time: number, urgent: boolean): void {
    const effScale = c.genome.size * c.juvenileScale;
    const acoustic = getCreatureAcousticRange(effScale, c.genome.isGargantuan);
    if (dist > acoustic.maxDistance || (!urgent && time - this.lastCryAt < 1.6)) return;
    this.lastCryAt = time;
    // WebAudio HRTF PannerNode handles 3D panning + distance rolloff; base gain reflects creature lung power
    const baseGain = c.genome.isGargantuan
      ? 0.30
      : c.isJuvenile
        ? 0.13
        : Math.min(0.24, 0.14 + effScale * 0.032);
    let vocal = c.genome.vocal;
    if (c.isJuvenile) {
      vocal = {
        ...vocal,
        baseFreq: vocal.baseFreq * 1.62,
        endFreq: vocal.endFreq * 1.65,
        chirpDuration: Math.max(0.045, vocal.chirpDuration * 0.72),
      };
    }
    if (c.behavior === 'enraged') {
      vocal = { ...vocal, baseFreq: vocal.baseFreq * 0.72, noiseMix: Math.min(0.7, vocal.noiseMix + 0.25) };
    }
    bioSynth.playCreatureCry(vocal, baseGain, {
      pos: [c.x, c.y, c.z],
      refDistance: acoustic.refDistance,
      maxDistance: acoustic.maxDistance,
      rolloffFactor: acoustic.rolloff,
    });
  }

  findTargetInSight(
    origin: [number, number, number],
    dir: [number, number, number],
    maxDistance = 32,
  ): TargetHit | null {
    let best: TargetHit | null = null;

    for (const c of this.creatures) {
      if (c.dead) continue;
      const g = c.genome;
      const halfLen = g.lengthRatio * g.size * c.juvenileScale * 0.85;
      const cp = Math.cos(c.pitch);
      const fx = Math.sin(c.yaw) * cp;
      const fy = -Math.sin(c.pitch);
      const fz = Math.cos(c.yaw) * cp;

      const p0x = c.x - fx * halfLen;
      const p0y = c.y - fy * halfLen;
      const p0z = c.z - fz * halfLen;
      const sx = fx * halfLen * 2;
      const sy = fy * halfLen * 2;
      const sz = fz * halfLen * 2;

      const wx = origin[0] - p0x;
      const wy = origin[1] - p0y;
      const wz = origin[2] - p0z;

      const b = dir[0] * sx + dir[1] * sy + dir[2] * sz;
      const cDot = dir[0] * wx + dir[1] * wy + dir[2] * wz;
      const e = sx * sx + sy * sy + sz * sz;
      const f = sx * wx + sy * wy + sz * wz;
      const denom = e - b * b;

      let t = denom > 1e-5 ? (f - b * cDot) / denom : 0.5;
      t = Math.max(0, Math.min(1, t));
      let s = b * t - cDot;
      if (s < 0) {
        s = 0;
        t = e > 1e-5 ? Math.max(0, Math.min(1, f / e)) : 0.5;
      } else if (s > maxDistance) {
        continue;
      }

      if (s < 0.7 || s > maxDistance) continue;

      const rx = origin[0] + dir[0] * s;
      const ry = origin[1] + dir[1] * s;
      const rz = origin[2] + dir[2] * s;

      const qx = p0x + sx * t;
      const qy = p0y + sy * t;
      const qz = p0z + sz * t;

      const distToSpine = Math.hypot(rx - qx, ry - qy, rz - qz);
      const tightRadius = Math.max(g.widthRatio, g.heightRatio) * g.size * c.juvenileScale * 0.65 + 0.16;

      if (distToSpine <= tightRadius) {
        if (!best || s < best.distance) {
          let occluded = false;
          for (let step = 1; step <= 4; step++) {
            const frac = (step / 5) * s;
            const tx = origin[0] + dir[0] * frac;
            const ty = origin[1] + dir[1] * frac;
            const tz = origin[2] + dir[2] * frac;
            if (sampleTerrainDensity(tx, ty, tz, this.worldSeed) > 0.15) {
              occluded = true;
              break;
            }
          }
          if (!occluded) {
            best = { creature: c, distance: s, point: [rx, ry, rz] };
          }
        }
      }
    }
    return best;
  }
}
