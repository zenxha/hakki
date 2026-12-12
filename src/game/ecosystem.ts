import { bioSynth } from '../audio/bioSynth';
import { sampleTerrain, WATER_LEVEL } from '../procgen/biomes';
import type { BehaviorState, CreatureGenome } from '../procgen/genome';
import { generateWorldSpeciesCatalog } from '../procgen/genome';
import { buildCreatureMesh, type ProceduralMesh } from '../procgen/meshBuilder';
import { createRng, hash2D } from '../procgen/rng';

export interface CreatureEntity {
  uid: number;
  genome: CreatureGenome;
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  speed: number;
  phase: number;
  behavior: BehaviorState;
  stateTimer: number;
  callPulse: number;
  targetYaw: number;
  scanHighlight: number;
}

export interface TargetHit {
  creature: CreatureEntity;
  distance: number;
}

export class EcosystemSim {
  readonly worldSeed: number;
  readonly speciesCatalog: CreatureGenome[];
  readonly speciesMeshes = new Map<string, ProceduralMesh>();
  readonly creatures: CreatureEntity[] = [];

  private nextUid = 1;
  private rng = createRng(12345);
  private lastCryAt = 0;

  constructor(worldSeed: number, spawnCenter: { x: number; z: number }) {
    this.worldSeed = worldSeed;
    this.speciesCatalog = generateWorldSpeciesCatalog(worldSeed);
    this.rng = createRng(worldSeed ^ 0x9e3779b9);

    for (const species of this.speciesCatalog) {
      this.speciesMeshes.set(species.id, buildCreatureMesh(species));
    }

    this.populateAround(spawnCenter.x, spawnCenter.z, 38);
  }

  private pickSpeciesForBiome(biome: CreatureGenome['biome']): CreatureGenome {
    const candidates = this.speciesCatalog.filter((s) => s.biome === biome);
    return candidates[Math.floor(this.rng() * candidates.length)];
  }

  private spawnOne(cx: number, cz: number, minR: number, maxR: number): void {
    for (let attempt = 0; attempt < 8; attempt++) {
      const ang = this.rng() * Math.PI * 2;
      const dist = minR + this.rng() * (maxR - minR);
      const x = cx + Math.cos(ang) * dist;
      const z = cz + Math.sin(ang) * dist;
      const sample = sampleTerrain(x, z, this.worldSeed);

      if (sample.height < WATER_LEVEL - 0.4 && sample.biome !== 'tidal') continue;

      const genome = this.pickSpeciesForBiome(sample.biome);
      const mesh = this.speciesMeshes.get(genome.id)!;
      const y = Math.max(WATER_LEVEL + 0.15, sample.height) + mesh.groundOffset + genome.hoverHeight;
      const yaw = this.rng() * Math.PI * 2;

      this.creatures.push({
        uid: this.nextUid++,
        genome,
        x,
        y,
        z,
        yaw,
        vx: Math.sin(yaw) * genome.baseSpeed * 0.5,
        vz: Math.cos(yaw) * genome.baseSpeed * 0.5,
        speed: genome.baseSpeed * 0.6,
        phase: this.rng() * Math.PI * 2,
        behavior: 'wandering',
        stateTimer: 2 + this.rng() * 5,
        callPulse: 0,
        targetYaw: yaw,
        scanHighlight: 0,
      });
      return;
    }
  }

  private populateAround(px: number, pz: number, targetCount: number): void {
    while (this.creatures.length < targetCount) {
      this.spawnOne(px, pz, 12, 95);
    }
  }

  update(
    dt: number,
    time: number,
    playerPos: { x: number; y: number; z: number },
    playerSpeed: number,
    isCrouching: boolean,
  ): void {
    const maxDist = 115;
    const minCount = 38;

    // Recycle distant creatures
    for (let i = this.creatures.length - 1; i >= 0; i--) {
      const c = this.creatures[i];
      const dx = c.x - playerPos.x;
      const dz = c.z - playerPos.z;
      if (dx * dx + dz * dz > maxDist * maxDist) {
        this.creatures.splice(i, 1);
      }
    }
    while (this.creatures.length < minCount) {
      this.spawnOne(playerPos.x, playerPos.z, 55, 102);
    }

    const stealthMult = isCrouching ? 0.52 : playerSpeed > 10 ? 1.35 : 1.0;

    for (let i = 0; i < this.creatures.length; i++) {
      const c = this.creatures[i];
      const g = c.genome;
      const mesh = this.speciesMeshes.get(g.id)!;

      c.stateTimer -= dt;
      c.callPulse = Math.max(0, c.callPulse - dt * 1.4);
      c.scanHighlight = Math.max(0, c.scanHighlight - dt * 3.5);

      const dxP = c.x - playerPos.x;
      const dzP = c.z - playerPos.z;
      const distPlayer = Math.hypot(dxP, dzP);
      const angleAwayFromPlayer = Math.atan2(dxP, dzP);
      const angleTowardPlayer = Math.atan2(-dxP, -dzP);

      // Proximity temperament reactions
      if (g.temperament === 'skittish' && distPlayer < 17 * stealthMult) {
        c.behavior = 'fleeing';
        c.targetYaw = angleAwayFromPlayer;
        c.stateTimer = 2.0;
      } else if (g.temperament === 'curious' && distPlayer < 20 && distPlayer > 5.5 && c.behavior !== 'calling') {
        c.behavior = 'investigating';
        c.targetYaw = angleTowardPlayer;
        c.stateTimer = 1.6;
      } else if (g.temperament === 'territorial' && distPlayer < 14 && c.behavior !== 'calling') {
        if (c.behavior !== 'displaying') {
          c.callPulse = 1.0;
          this.tryPlayAmbientCry(c, distPlayer, time);
        }
        c.behavior = 'displaying';
        c.targetYaw = angleTowardPlayer;
        c.stateTimer = 1.8;
      } else if (c.stateTimer <= 0) {
        // Choose next natural autonomous behavior
        const roll = hash2D(c.uid + Math.floor(time * 2), Math.floor(c.x), this.worldSeed);
        if (roll < 0.24) {
          c.behavior = 'grazing';
          c.stateTimer = 2.2 + this.rng() * 3.2;
        } else if (roll < 0.36) {
          c.behavior = 'calling';
          c.callPulse = 1.0;
          c.stateTimer = 1.3;
          this.tryPlayAmbientCry(c, distPlayer, time);
        } else if (roll < 0.62 && g.socialAffinity > 0.45) {
          c.behavior = 'flocking';
          c.stateTimer = 3.0 + this.rng() * 3.5;
        } else {
          c.behavior = 'wandering';
          c.targetYaw = c.yaw + (this.rng() - 0.5) * 2.1;
          c.stateTimer = 2.5 + this.rng() * 4.0;
        }
      }

      // Flocking steering toward nearest kin
      if (c.behavior === 'flocking') {
        let sumX = 0;
        let sumZ = 0;
        let count = 0;
        for (let j = 0; j < this.creatures.length; j++) {
          if (i === j) continue;
          const other = this.creatures[j];
          if (other.genome.id !== g.id) continue;
          const d = Math.hypot(other.x - c.x, other.z - c.z);
          if (d < 28 && d > 2.5) {
            sumX += other.x - c.x;
            sumZ += other.z - c.z;
            count++;
          }
        }
        if (count > 0) {
          c.targetYaw = Math.atan2(sumX / count, sumZ / count);
        } else {
          c.behavior = 'wandering';
        }
      }

      // Desired speed by behavior
      let desiredSpeed = g.baseSpeed;
      if (c.behavior === 'grazing' || c.behavior === 'calling') desiredSpeed = 0.15;
      else if (c.behavior === 'displaying') desiredSpeed = distPlayer > 8 ? g.baseSpeed * 0.45 : 0.1;
      else if (c.behavior === 'investigating') desiredSpeed = distPlayer > 7.5 ? g.baseSpeed * 0.65 : 0.1;
      else if (c.behavior === 'fleeing') desiredSpeed = g.baseSpeed * 1.95;

      // Smooth turn
      let diff = c.targetYaw - c.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      c.yaw += diff * Math.min(1, dt * 3.5);
      c.speed += (desiredSpeed - c.speed) * Math.min(1, dt * 4.5);

      const nx = c.x + Math.sin(c.yaw) * c.speed * dt;
      const nz = c.z + Math.cos(c.yaw) * c.speed * dt;
      const nextSample = sampleTerrain(nx, nz, this.worldSeed);

      // Avoid deep water for land species
      if (nextSample.height < WATER_LEVEL - 0.35 && g.biome !== 'tidal' && g.locomotion !== 'hover') {
        c.targetYaw += Math.PI * 0.75;
      } else {
        c.x = nx;
        c.z = nz;
        const targetY =
          Math.max(WATER_LEVEL + 0.12, nextSample.height) + mesh.groundOffset + g.hoverHeight;
        c.y += (targetY - c.y) * Math.min(1, dt * 8.0);
      }

      c.phase += dt * (2.5 + c.speed * 1.6);
    }
  }

  private tryPlayAmbientCry(c: CreatureEntity, dist: number, time: number): void {
    if (dist > 34 || time - this.lastCryAt < 1.6) return;
    this.lastCryAt = time;
    const atten = Math.max(0.03, 0.14 * (1 - dist / 36));
    bioSynth.playCreatureCry(c.genome.vocal, atten);
  }

  findTargetInSight(
    origin: [number, number, number],
    dir: [number, number, number],
    maxDistance = 42,
  ): TargetHit | null {
    let best: TargetHit | null = null;
    for (const c of this.creatures) {
      const mesh = this.speciesMeshes.get(c.genome.id);
      const hitRadius = (mesh?.radius ?? 1.0) * 1.35 + 0.45;

      const ox = c.x - origin[0];
      const oy = c.y - origin[1];
      const oz = c.z - origin[2];
      const proj = ox * dir[0] + oy * dir[1] + oz * dir[2];
      if (proj < 1.2 || proj > maxDistance) continue;

      const perpSq = ox * ox + oy * oy + oz * oz - proj * proj;
      if (perpSq <= hitRadius * hitRadius) {
        if (!best || proj < best.distance) {
          best = { creature: c, distance: proj };
        }
      }
    }
    return best;
  }
}
