import { bioSynth } from '../audio/bioSynth';
import { type BiomeId, sampleTerrain, WATER_LEVEL } from '../procgen/biomes';
import { type BehaviorState, type CreatureGenome, generateRegionalSpecies } from '../procgen/genome';
import { buildCreatureMesh, type ProceduralMesh } from '../procgen/meshBuilder';
import { createRng, hash2D } from '../procgen/rng';

export const REGION_SIZE = 240;

type EcologicalPlane = 'water' | 'air' | 'ground';

function getEcologicalPlane(g: CreatureGenome): EcologicalPlane {
  if (g.habitat === 'aquatic') return 'water';
  if (g.locomotion === 'hover') return 'air';
  return 'ground';
}

function isSeafloorDweller(g: CreatureGenome): boolean {
  return g.habitat === 'aquatic' && g.locomotion !== 'swim';
}

function getSurfaceTargetY(
  g: CreatureGenome,
  mesh: ProceduralMesh,
  terrainY: number,
  phase: number,
  climbOffset = 0,
): number {
  if (g.locomotion === 'hover') {
    if (terrainY < WATER_LEVEL) {
      const isLowCoastalSkimmer =
        !g.isGargantuan &&
        (g.bodyPlan === 'glider' || g.bodyPlan === 'ray') &&
        g.hoverHeight < 4.8 &&
        climbOffset < 0.5;
      if (isLowCoastalSkimmer) {
        return WATER_LEVEL + mesh.groundOffset + 0.42 + Math.sin(phase * 1.2) * 0.14;
      }
      return WATER_LEVEL + mesh.groundOffset + g.hoverHeight + climbOffset;
    }
    return terrainY + mesh.groundOffset + g.hoverHeight + climbOffset;
  }
  if (isSeafloorDweller(g)) {
    return Math.min(WATER_LEVEL - 0.55, terrainY + mesh.groundOffset);
  }
  if (g.habitat === 'amphibious' && terrainY < WATER_LEVEL - 0.35) {
    return Math.max(WATER_LEVEL - 0.72, terrainY) + mesh.groundOffset;
  }
  if (terrainY < WATER_LEVEL - 0.5) {
    // Terrestrial creature briefly wading/swimming back toward shore buoys near surface
    return WATER_LEVEL - 0.45 + mesh.groundOffset * 0.5 + Math.sin(phase * 1.4) * 0.08;
  }
  return terrainY + mesh.groundOffset;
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
  scanHighlight: number;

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

  constructor(worldSeed: number, spawnCenter: { x: number; z: number }) {
    this.worldSeed = worldSeed;
    this.rng = createRng(worldSeed ^ 0x9e3779b9);

    this.populateAround(spawnCenter.x, spawnCenter.z, 34, 28);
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
  ): CreatureGenome {
    const rx = Math.floor(x / REGION_SIZE);
    const rz = Math.floor(z / REGION_SIZE);
    const slot = gargantuan || anomaly ? slotBase : slotBase + Math.floor(this.rng() * 8);
    return generateRegionalSpecies(this.worldSeed, biome, rx, rz, slot, {
      aquatic,
      gargantuan,
      anomaly,
      abyssTier,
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

  private spawnLandGroup(cx: number, cz: number, minR: number, maxR: number, gargantuan = false): number {
    for (let attempt = 0; attempt < 12; attempt++) {
      const ang = this.rng() * Math.PI * 2;
      const dist = minR + this.rng() * (maxR - minR);
      const x = cx + Math.cos(ang) * dist;
      const z = cz + Math.sin(ang) * dist;
      const sample = sampleTerrain(x, z, this.worldSeed);

      if (sample.height < WATER_LEVEL - 0.25 && sample.biome !== 'tidal') continue;

      const genome = this.pickRegionalSpecies(x, z, sample.biome, false, gargantuan);
      if (genome.locomotion !== 'hover' && sample.height < WATER_LEVEL + 0.02) continue;

      const mesh = this.getMesh(genome);
      const baseYaw = this.rng() * Math.PI * 2;
      const leaderPhase = this.rng() * Math.PI * 2;
      const y = getSurfaceTargetY(genome, mesh, sample.height, leaderPhase);
      this.pushEntity(genome, x, y, z, y, baseYaw, leaderPhase);

      const groupCount = this.getGroupTargetSize(genome);
      let spawned = 1;
      for (let k = 1; k < groupCount; k++) {
        const offAng = this.rng() * Math.PI * 2;
        const offDist = 3.2 + this.rng() * 7.8;
        const mx = x + Math.cos(offAng) * offDist;
        const mz = z + Math.sin(offAng) * offDist;
        const mSample = sampleTerrain(mx, mz, this.worldSeed);
        if (genome.locomotion !== 'hover' && mSample.height < WATER_LEVEL + 0.02) continue;
        const mPhase = leaderPhase + (this.rng() - 0.5) * 1.4;
        const my = getSurfaceTargetY(genome, mesh, mSample.height, mPhase);
        this.pushEntity(genome, mx, my, mz, my, baseYaw + (this.rng() - 0.5) * 0.45, mPhase);
        spawned++;
      }
      return spawned;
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
      return h <= WATER_LEVEL - (isSeafloorDweller(g) ? 0.85 : 1.25);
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

  private spawnAquaticGroup(cx: number, cz: number, minR: number, maxR: number, gargantuan = false, giantSlot = 0): number {
    if (gargantuan) {
      // Sample multiple points and strongly favor the deepest trenches available
      const candidates: Array<{ x: number; z: number; sample: ReturnType<typeof sampleTerrain>; depth: number }> = [];
      for (let attempt = 0; attempt < 32; attempt++) {
        const ang = this.rng() * Math.PI * 2;
        const dist = minR + this.rng() * (maxR - minR);
        const x = cx + Math.cos(ang) * dist;
        const z = cz + Math.sin(ang) * dist;
        const sample = sampleTerrain(x, z, this.worldSeed);
        const depth = WATER_LEVEL - sample.height;
        if (depth >= 13.5) {
          candidates.push({ x, z, sample, depth });
        }
      }
      if (candidates.length === 0) return 0;
      candidates.sort((a, b) => b.depth - a.depth);
      const pickIdx = Math.floor(this.rng() * Math.min(3, candidates.length));
      const chosen = candidates[pickIdx];
      const abyssTier: 0 | 1 | 2 = chosen.depth >= 36 ? 2 : chosen.depth >= 18 ? 1 : 0;
      const genome = this.pickRegionalSpecies(chosen.x, chosen.z, chosen.sample.biome, true, true, false, giantSlot, abyssTier);
      this.getMesh(genome);
      const minSub = chosen.sample.height + 4.8;
      const maxSub = WATER_LEVEL - Math.min(20, Math.max(3.6, chosen.depth * 0.42));
      const swimY = minSub + this.rng() * Math.max(0.5, maxSub - minSub);
      this.pushEntity(genome, chosen.x, swimY, chosen.z, swimY, this.rng() * Math.PI * 2, this.rng() * Math.PI * 2);
      return 1;
    }

    for (let attempt = 0; attempt < 16; attempt++) {
      const ang = this.rng() * Math.PI * 2;
      const dist = minR + this.rng() * (maxR - minR);
      const x = cx + Math.cos(ang) * dist;
      const z = cz + Math.sin(ang) * dist;
      const sample = sampleTerrain(x, z, this.worldSeed);
      const waterDepth = WATER_LEVEL - sample.height;

      if (waterDepth < 1.5) continue;

      const abyssTier: 0 | 1 | 2 = waterDepth >= 36 ? 2 : waterDepth >= 14 ? 1 : 0;
      const genome = this.pickRegionalSpecies(x, z, sample.biome, true, false, false, abyssTier > 0 ? 8 : 0, abyssTier);
      const mesh = this.getMesh(genome);
      const benthic = isSeafloorDweller(genome);
      const minSub = sample.height + 0.85;
      const maxSub = WATER_LEVEL - (abyssTier === 2 ? 12.0 : abyssTier === 1 ? 4.5 : 0.6);
      const safeMaxSub = Math.max(minSub + 0.25, maxSub);
      const leaderPhase = this.rng() * Math.PI * 2;
      const swimY = benthic
        ? getSurfaceTargetY(genome, mesh, sample.height, leaderPhase)
        : minSub + this.rng() * Math.max(0.2, safeMaxSub - minSub);
      const baseYaw = this.rng() * Math.PI * 2;
      this.pushEntity(genome, x, swimY, z, swimY, baseYaw, leaderPhase);

      const groupCount = this.getGroupTargetSize(genome);
      let spawned = 1;
      for (let k = 1; k < groupCount; k++) {
        const offAng = this.rng() * Math.PI * 2;
        const offDist = 2.6 + this.rng() * 6.5;
        const mx = x + Math.cos(offAng) * offDist;
        const mz = z + Math.sin(offAng) * offDist;
        const mSample = sampleTerrain(mx, mz, this.worldSeed);
        if (mSample.height > WATER_LEVEL - (benthic ? 0.95 : 1.3)) continue;
        const mPhase = leaderPhase + (this.rng() - 0.5) * 1.2;
        const mMin = mSample.height + 0.75;
        const mMax = WATER_LEVEL - 0.55;
        const mSwimY = benthic
          ? getSurfaceTargetY(genome, mesh, mSample.height, mPhase)
          : Math.min(mMax, Math.max(mMin, swimY + (this.rng() - 0.5) * 1.4));
        this.pushEntity(
          genome,
          mx,
          mSwimY,
          mz,
          mSwimY,
          baseYaw + (this.rng() - 0.5) * 0.4,
          mPhase,
        );
        spawned++;
      }
      return spawned;
    }
    return 0;
  }

  private pushEntity(
    genome: CreatureGenome,
    x: number,
    y: number,
    z: number,
    targetDepthY: number,
    initialYaw?: number,
    initialPhase?: number,
  ): void {
    const yaw = initialYaw ?? this.rng() * Math.PI * 2;
    const uid = this.nextUid++;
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
      scanHighlight: 0,
      alertTimer: 0,
      fleeElapsed: 0,
      fleeSpread: ((uid % 11) / 10 - 0.5) * 0.78,
      fleeSpeedMult: 0.88 + (uid % 7) * 0.045,
      coastTurnBias: uid % 2 === 0 ? 1 : -1,
      hp: genome.maxHp,
      maxHp: genome.maxHp,
      knockVx: 0,
      knockVy: 0,
      knockVz: 0,
      hitFlash: 0,
      enragedTimer: 0,
      attackCooldown: 0,
      dead: false,
    });
  }

  private populateAround(px: number, pz: number, landTarget: number, aquaTarget: number): void {
    let landCount = 0;
    let safety = 0;
    while (landCount < landTarget && safety++ < landTarget * 2) {
      landCount += this.spawnLandGroup(px, pz, 14, 92, false);
    }
    let aquaCount = 0;
    safety = 0;
    while (aquaCount < aquaTarget && safety++ < aquaTarget * 3) {
      aquaCount += this.spawnAquaticGroup(px, pz, 14, 96, false);
    }
    // Independently spawn 1 rare land gargantuan and 1..3 deep-ocean aquatic gargantuans depending on abyss depth
    this.spawnLandGroup(px, pz, 74, 112, true);
    const deepestOcean = this.estimateMaxOceanDepthNear(px, pz, 92);
    const initialAquaGiants = deepestOcean >= 46 ? 3 : deepestOcean >= 28 ? 2 : 1;
    for (let gIdx = 0; gIdx < initialAquaGiants; gIdx++) {
      this.spawnAquaticGroup(px, pz, 62, 114, true, gIdx);
    }
    // Very rare solitary unindexable figure spawns occasionally at far distance
    if (this.rng() < 0.16) {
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
        life: 6.5,
        maxLife: 6.5,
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

    const mass = 0.65 + c.genome.size * 0.62;
    c.hp = Math.max(0, c.hp - damage);
    c.hitFlash = 1.0;
    c.knockVx += impulse[0] / mass;
    c.knockVy += impulse[1] / mass;
    c.knockVz += impulse[2] / mass;
    c.roll += (Math.random() - 0.5) * 0.9;
    c.pitch -= 0.28;

    if (c.hp <= 0) {
      c.dead = true;
      this.tryPlayAmbientCry(c, 8, time, true);
      this.spawnCreatureGibs(c, impulse);
      return { creature: c, reaction: 'killed' };
    }

    const temp = c.genome.temperament;
    if (temp === '???') {
      // Uncanny figures show no outward panic or aggression when struck
      return { creature: c, reaction: 'fleeing' };
    }
    const willEnrage = temp === 'territorial' || (temp === 'curious' && Math.random() < 0.65);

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
  ): void {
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
      const maxDist = c.genome.isGargantuan ? 156 : 118;
      if (dx * dx + dz * dz > maxDist * maxDist || c.dead) {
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

    let safety = 0;
    while (landCount < 34 && safety++ < 12) {
      const added = this.spawnLandGroup(playerPos.x, playerPos.z, 52, 102, false);
      if (added > 0) landCount += added;
    }
    safety = 0;
    while (aquaCount < 28 && safety++ < 20) {
      const added = this.spawnAquaticGroup(playerPos.x, playerPos.z, 35, 98, false);
      if (added > 0) aquaCount += added;
    }

    // Independently spawn rare land gargantuans and depth-scaled deep-ocean aquatic gargantuans
    if (landGiantCount < 1 && Math.random() < dt * 0.35) {
      this.spawnLandGroup(playerPos.x, playerPos.z, 72, 114, true);
    }
    const localMaxDepth = this.estimateMaxOceanDepthNear(playerPos.x, playerPos.z, 92);
    const targetAquaGiants = localMaxDepth >= 46 ? 3 : localMaxDepth >= 28 ? 2 : 1;
    if (aquaGiantCount < targetAquaGiants && Math.random() < dt * (localMaxDepth >= 36 ? 0.85 : 0.48)) {
      this.spawnAquaticGroup(playerPos.x, playerPos.z, 62, 116, true, aquaGiantCount);
    }

    // Very rare solitary unindexable figure spawn far away (56..98m)
    if (anomalyCount < 1 && Math.random() < dt * 0.025) {
      this.spawnAnomalyOne(playerPos.x, playerPos.z, 56, 98);
    }

    const stealthMult = isCrouching ? 0.52 : playerSpeed > 10 ? 1.35 : 1.0;

    for (let i = 0; i < this.creatures.length; i++) {
      const c = this.creatures[i];
      if (c.dead) continue;
      const g = c.genome;
      const mesh = this.getMesh(g);

      c.stateTimer -= dt;
      c.fleeElapsed = c.behavior === 'fleeing' ? c.fleeElapsed + dt : 0;
      c.callPulse = Math.max(0, c.callPulse - dt * 1.4);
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

      if (g.habitat !== 'aquatic' || seafloor) {
        c.knockVy -= (seafloor ? 9.5 : 22.0) * dt;
        const standFloor = getSurfaceTargetY(g, mesh, sampleNow.height, c.phase);
        if (c.y <= standFloor) {
          c.y = standFloor;
          c.knockVy = 0;
        }
      } else {
        c.knockVy *= drag;
      }

      const dxP = c.x - playerPos.x;
      const dyP = c.y - (playerPos.y + 1.0);
      const dzP = c.z - playerPos.z;
      const distPlayer = Math.hypot(dxP, dzP);
      const angleAwayFromPlayer = Math.atan2(dxP, dzP);
      const angleTowardPlayer = Math.atan2(-dxP, -dzP);

      // Creature-to-creature ecological sensing (plane-aware)
      const myPlane = getEcologicalPlane(g);
      let nearestThreat: CreatureEntity | null = null;
      let nearestThreatDist = 17;
      let nearestPrey: CreatureEntity | null = null;
      let nearestPreyDist = 18;
      let nearestRival: CreatureEntity | null = null;
      let nearestRivalDist = 11;
      let alarmedKin: CreatureEntity | null = null;
      let packLeader: CreatureEntity | null = null;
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
        const dxO = c.x - other.x;
        const dzO = c.z - other.z;
        const d = Math.hypot(dxO, dzO);
        if (d < 0.001 || d > 28) continue;

        const samePlane = getEcologicalPlane(other.genome) === myPlane;
        const dyO = Math.abs(c.y - other.y);

        // Personal-space separation within same ecological plane (or close vertically to a Gargantuan)
        if (samePlane || (other.genome.isGargantuan && dyO < other.genome.size * 2.4)) {
          const minSep = other.genome.isGargantuan
            ? other.genome.size * 2.1 + g.size
            : (g.size + other.genome.size) * 0.95 + 1.1;
          if (d < minSep) {
            const push = (minSep - d) / minSep;
            sepX += (dxO / d) * push;
            sepZ += (dzO / d) * push;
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

          // Same-species call-and-response greeting
          if (
            d < 11 &&
            other.callPulse > 0.65 &&
            c.callPulse < 0.05 &&
            c.attackCooldown <= 0 &&
            c.behavior !== 'fleeing' &&
            c.behavior !== 'enraged'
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

      if (packLeader && packLeader.enragedTimer > 0 && c.enragedTimer <= 0 && distPlayer < 45) {
        c.enragedTimer = 5.0;
      }

      if (g.temperament === '???') {
        // Silent, eerie figure: ignores the player completely; mostly stands motionless or drifts slowly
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
        c.targetYaw = angleTowardPlayer;
        if (g.habitat === 'aquatic') {
          c.targetDepthY = Math.min(WATER_LEVEL - 0.5, Math.max(sampleNow.height + 0.6, playerPos.y + 0.8));
        }

        const reach = mesh.radius * 0.72 + 1.4;
        if (Math.hypot(dxP, dyP, dzP) < reach && c.attackCooldown <= 0) {
          c.attackCooldown = 1.65;
          c.callPulse = 1.0;
          c.knockVx += Math.sin(c.yaw) * 4.0;
          c.knockVz += Math.cos(c.yaw) * 4.0;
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

        if (c.behavior === 'fleeing') {
          c.alertTimer = 0;
          if (directThreat || nearestThreat !== null) {
            c.targetYaw = escapeYaw + c.fleeSpread;
            c.stateTimer = Math.max(c.stateTimer, 1.9);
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
          c.alertTimer -= dt;
          c.targetYaw = escapeYaw + c.fleeSpread * 0.5;
          if (c.alertTimer <= 0) {
            c.alertTimer = 0;
            c.behavior = 'fleeing';
            c.fleeElapsed = 0;
            c.targetYaw = escapeYaw + c.fleeSpread;
            c.stateTimer = 2.6 + this.rng() * 1.8;
          }
        }
      } else if (!g.isGargantuan && g.temperament === 'curious' && distPlayer < 18 && distPlayer > 5.5 && c.behavior !== 'calling') {
        c.behavior = 'investigating';
        c.targetYaw = angleTowardPlayer;
        c.stateTimer = 1.6;
      } else if (g.temperament === 'territorial' && distPlayer < (g.isGargantuan ? 24 : 13) && c.behavior !== 'calling') {
        if (c.behavior !== 'displaying') {
          c.callPulse = 1.0;
          this.tryPlayAmbientCry(c, distPlayer, time, false);
        }
        c.behavior = 'displaying';
        c.targetYaw = angleTowardPlayer;
        c.stateTimer = 1.8;
      } else if (nearestRival) {
        if (c.behavior !== 'displaying') {
          c.callPulse = 1.0;
          this.tryPlayAmbientCry(c, distPlayer, time, false);
        }
        c.behavior = 'displaying';
        c.targetYaw = Math.atan2(nearestRival.x - c.x, nearestRival.z - c.z);
        c.stateTimer = 1.6;
        if (nearestRivalDist < (g.size + nearestRival.genome.size) * 1.15 && c.attackCooldown <= 0) {
          c.attackCooldown = 4.2;
          const kx = (nearestRival.x - c.x) / Math.max(0.1, nearestRivalDist);
          const kz = (nearestRival.z - c.z) / Math.max(0.1, nearestRivalDist);
          this.damageCreature(nearestRival.uid, 14, [kx * 7, 2.8, kz * 7], time);
        }
      } else if (nearestPrey && c.attackCooldown <= 0) {
        c.behavior = 'enraged';
        c.targetYaw = Math.atan2(nearestPrey.x - c.x, nearestPrey.z - c.z);
        if (g.habitat === 'aquatic') {
          c.targetDepthY = nearestPrey.y;
        }
        c.stateTimer = 2.0;
        const biteReach = (g.size + nearestPrey.genome.size) * 1.1 + 0.5;
        if (nearestPreyDist < biteReach) {
          c.attackCooldown = 6.0;
          c.callPulse = 1.0;
          const px = (nearestPrey.x - c.x) / Math.max(0.1, nearestPreyDist);
          const pz = (nearestPrey.z - c.z) / Math.max(0.1, nearestPreyDist);
          this.damageCreature(nearestPrey.uid, 28 + g.size * 14, [px * 9, 4.2, pz * 9], time);
          c.behavior = 'wandering';
        }
      } else if (c.stateTimer <= 0) {
        const roll = hash2D(c.uid + Math.floor(time * 2), Math.floor(c.x), this.worldSeed);
        if (roll < 0.22) {
          c.behavior = 'grazing';
          c.stateTimer = 2.5 + this.rng() * 3.5;
        } else if (roll < 0.34) {
          c.behavior = 'calling';
          c.callPulse = 1.0;
          c.stateTimer = 1.6;
          this.tryPlayAmbientCry(c, distPlayer, time, false);
        } else if (
          g.socialStructure !== 'solitary' &&
          flockCount > 0 &&
          roll < (g.socialStructure === 'school' || g.socialStructure === 'herd' ? 0.72 : 0.56)
        ) {
          c.behavior = 'flocking';
          c.stateTimer = 3.2 + this.rng() * 3.8;
        } else {
          c.alertTimer = 0;
          c.behavior = 'wandering';
          c.targetYaw = c.yaw + (this.rng() - 0.5) * (g.isGargantuan ? 1.1 : 2.1);
          c.stateTimer = (g.isGargantuan ? 5.0 : 2.5) + this.rng() * 4.5;
          if (g.habitat === 'aquatic' && !seafloor) {
            const minSub = sampleNow.height + (g.isGargantuan ? 3.5 : 0.85);
            const maxSub = WATER_LEVEL - (g.isGargantuan ? 3.2 : 0.6);
            c.targetDepthY = minSub + this.rng() * Math.max(0.2, maxSub - minSub);
          }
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
          if (g.habitat === 'aquatic' && !seafloor) {
            c.targetDepthY += (flockCenterY / flockCount - c.targetDepthY) * Math.min(1, dt * 1.5);
          }
        } else {
          c.behavior = 'wandering';
        }
      } else if (packLeader && c.behavior === 'wandering') {
        c.targetYaw = packLeader.targetYaw;
      }

      const injuryRatio = 1 - c.hp / c.maxHp;
      const injuryMoveMult = c.behavior === 'enraged' || c.behavior === 'fleeing' ? 1.0 : 1.0 - injuryRatio * 0.35;

      let desiredSpeed = g.baseSpeed * injuryMoveMult;
      if (c.alertTimer > 0) {
        desiredSpeed = 0.08;
      } else if (c.behavior === 'grazing' || c.behavior === 'calling') {
        desiredSpeed = g.temperament === '???' ? 0 : 0.12;
      } else if (c.behavior === 'displaying') desiredSpeed = (nearestRival ? nearestRivalDist : distPlayer) > 6.5 ? g.baseSpeed * 0.55 : 0.1;
      else if (c.behavior === 'investigating') desiredSpeed = distPlayer > 7.0 ? g.baseSpeed * 0.65 : 0.1;
      else if (c.behavior === 'fleeing') desiredSpeed = g.baseSpeed * 2.05 * c.fleeSpeedMult;
      else if (c.behavior === 'enraged') desiredSpeed = g.baseSpeed * (g.isGargantuan ? 1.85 : 2.15);

      const nav = this.steerNavigableYaw(c, c.targetYaw, sampleNow.height, Math.max(c.speed, desiredSpeed));
      c.targetYaw = nav.yaw;
      desiredSpeed *= nav.speedMult;

      let diff = c.targetYaw - c.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const turnRate = g.isGargantuan ? 1.15 : c.behavior === 'enraged' || c.behavior === 'fleeing' ? 4.8 : 3.4;
      c.yaw += diff * Math.min(1, dt * turnRate);
      c.speed += (desiredSpeed - c.speed) * Math.min(1, dt * 4.5);

      const wadeSlow =
        g.habitat === 'terrestrial' && g.locomotion !== 'hover' && sampleNow.height < WATER_LEVEL - 0.45 ? 0.62 : 1.0;
      const nx = c.x + (Math.sin(c.yaw) * c.speed * wadeSlow + sepX * 2.8) * dt;
      const nz = c.z + (Math.cos(c.yaw) * c.speed * wadeSlow + sepZ * 2.8) * dt;
      const nextSample = sampleTerrain(nx, nz, this.worldSeed);

      if (g.habitat === 'aquatic' && !seafloor) {
        c.x = nx;
        c.z = nz;
        const minClear = g.isGargantuan ? 3.2 : 0.75;
        const maxCeil = g.isGargantuan ? WATER_LEVEL - 3.0 : WATER_LEVEL - 0.55;
        const clampedDepth = Math.min(maxCeil, Math.max(nextSample.height + minClear, c.targetDepthY));
        const dy = clampedDepth - c.y;
        c.y += dy * Math.min(1, dt * 2.2);
        const targetPitch = Math.max(-0.55, Math.min(0.55, -dy * 0.25));
        c.pitch += (targetPitch - c.pitch) * Math.min(1, dt * 4.5);
        const bankRoll = Math.max(-0.46, Math.min(0.46, -diff * 0.45));
        c.roll += (bankRoll - c.roll) * Math.min(1, dt * 5.0);
      } else {
        c.x = nx;
        c.z = nz;
        const climbOffset =
          g.locomotion === 'hover'
            ? c.behavior === 'fleeing'
              ? (g.bodyPlan === 'glider' || g.bodyPlan === 'ray' ? 4.8 : 3.4) +
                (c.uid % 5) * 0.65 +
                Math.sin(c.phase * 0.5) * 0.8
              : c.behavior === 'flocking'
                ? Math.sin(c.uid * 1.7 + c.phase * 0.35) * 0.9
                : 0
            : 0;
        const targetY = getSurfaceTargetY(g, mesh, nextSample.height, c.phase, climbOffset);
        let desiredY = targetY;
        let slopePitch = 0.0;
        let slopeRoll = 0.0;

        if (g.locomotion !== 'hover') {
          // 4-point footplane terrain sampling for quadruped/mammal/crawler/benthic slope IK
          const spanZ = Math.max(0.45, g.lengthRatio * g.size * 0.72);
          const spanX = Math.max(0.35, g.widthRatio * g.size * 0.65);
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
            seafloor ? Math.max(nextSample.height, avgFootY * 0.5 + nextSample.height * 0.5) : Math.max(nextSample.height, avgFootY * 0.65 + nextSample.height * 0.35),
            c.phase,
            climbOffset,
          );
        }

        const dy = desiredY - c.y;
        if (c.knockVy === 0) {
          const trackRate =
            g.locomotion === 'hover'
              ? c.behavior === 'fleeing'
                ? 3.6
                : g.hoverHeight > 9
                  ? 2.2
                  : 4.2
              : 9.5;
          c.y += dy * Math.min(1, dt * trackRate);
        }
        const limpRoll = injuryRatio > 0.25 ? Math.sin(c.phase * 1.1) * injuryRatio * 0.24 : 0;
        const bankRoll =
          g.locomotion === 'hover' ? Math.max(-0.46, Math.min(0.46, -diff * 0.45)) : slopeRoll;
        c.roll += (bankRoll + limpRoll - c.roll) * Math.min(1, dt * 6.0);
        const targetPitch =
          g.locomotion === 'hover' ? Math.max(-0.42, Math.min(0.42, -dy * 0.16)) : slopePitch;
        c.pitch += (targetPitch - c.pitch) * Math.min(1, dt * 6.0);
      }

      c.phase += dt * (g.isGargantuan ? 1.1 + c.speed * 0.8 : 2.5 + c.speed * 1.6);
    }
  }

  private tryPlayAmbientCry(c: CreatureEntity, dist: number, time: number, urgent: boolean): void {
    const maxAudioDist = c.genome.isGargantuan ? 75 : 36;
    if (dist > maxAudioDist || (!urgent && time - this.lastCryAt < 1.6)) return;
    this.lastCryAt = time;
    const atten = Math.max(0.04, (c.genome.isGargantuan ? 0.24 : 0.16) * (1 - dist / (maxAudioDist + 2)));
    const vocal =
      c.behavior === 'enraged'
        ? { ...c.genome.vocal, baseFreq: c.genome.vocal.baseFreq * 0.72, noiseMix: Math.min(0.7, c.genome.vocal.noiseMix + 0.25) }
        : c.genome.vocal;
    bioSynth.playCreatureCry(vocal, atten);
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
      const halfLen = g.lengthRatio * g.size * 0.85;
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
      const tightRadius = Math.max(g.widthRatio, g.heightRatio) * g.size * 0.65 + 0.16;

      if (distToSpine <= tightRadius) {
        if (!best || s < best.distance) {
          let occluded = false;
          for (let step = 1; step <= 4; step++) {
            const frac = (step / 5) * s;
            const tx = origin[0] + dir[0] * frac;
            const ty = origin[1] + dir[1] * frac;
            const tz = origin[2] + dir[2] * frac;
            if (ty < sampleTerrain(tx, tz, this.worldSeed).height - 0.15) {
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
