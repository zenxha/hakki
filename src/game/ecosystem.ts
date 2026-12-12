import { bioSynth } from '../audio/bioSynth';
import { type BiomeId, sampleTerrain, WATER_LEVEL } from '../procgen/biomes';
import { type BehaviorState, type CreatureGenome, generateRegionalSpecies } from '../procgen/genome';
import { buildCreatureMesh, type ProceduralMesh } from '../procgen/meshBuilder';
import { createRng, hash2D } from '../procgen/rng';

export const REGION_SIZE = 240;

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

    this.populateAround(spawnCenter.x, spawnCenter.z, 34, 14);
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
  ): CreatureGenome {
    const rx = Math.floor(x / REGION_SIZE);
    const rz = Math.floor(z / REGION_SIZE);
    const slot = gargantuan ? 0 : Math.floor(this.rng() * 3);
    return generateRegionalSpecies(this.worldSeed, biome, rx, rz, slot, {
      aquatic,
      gargantuan,
    });
  }

  private spawnLandOne(cx: number, cz: number, minR: number, maxR: number, gargantuan = false): boolean {
    for (let attempt = 0; attempt < 10; attempt++) {
      const ang = this.rng() * Math.PI * 2;
      const dist = minR + this.rng() * (maxR - minR);
      const x = cx + Math.cos(ang) * dist;
      const z = cz + Math.sin(ang) * dist;
      const sample = sampleTerrain(x, z, this.worldSeed);

      if (sample.height < WATER_LEVEL - 0.35 && sample.biome !== 'tidal') continue;

      const genome = this.pickRegionalSpecies(x, z, sample.biome, false, gargantuan);
      const mesh = this.getMesh(genome);
      const y = Math.max(WATER_LEVEL + 0.12, sample.height) + mesh.groundOffset + genome.hoverHeight;
      this.pushEntity(genome, x, y, z, y);
      return true;
    }
    return false;
  }

  private spawnAquaticOne(cx: number, cz: number, minR: number, maxR: number, gargantuan = false): boolean {
    for (let attempt = 0; attempt < 14; attempt++) {
      const ang = this.rng() * Math.PI * 2;
      const dist = minR + this.rng() * (maxR - minR);
      const x = cx + Math.cos(ang) * dist;
      const z = cz + Math.sin(ang) * dist;
      const sample = sampleTerrain(x, z, this.worldSeed);

      if (sample.height > WATER_LEVEL - (gargantuan ? 4.5 : 1.6)) continue;

      const genome = this.pickRegionalSpecies(x, z, sample.biome, true, gargantuan);
      this.getMesh(genome);
      const minSub = sample.height + (gargantuan ? 2.2 : 0.7);
      const maxSub = WATER_LEVEL - (gargantuan ? 1.8 : 0.55);
      const swimY = minSub + this.rng() * Math.max(0.2, maxSub - minSub);
      this.pushEntity(genome, x, swimY, z, swimY);
      return true;
    }
    return false;
  }

  private pushEntity(genome: CreatureGenome, x: number, y: number, z: number, targetDepthY: number): void {
    const yaw = this.rng() * Math.PI * 2;
    this.creatures.push({
      uid: this.nextUid++,
      genome,
      x,
      y,
      z,
      yaw,
      pitch: 0,
      roll: 0,
      speed: genome.baseSpeed * 0.55,
      phase: this.rng() * Math.PI * 2,
      behavior: 'wandering',
      stateTimer: 2 + this.rng() * 5,
      callPulse: 0,
      targetYaw: yaw,
      targetDepthY,
      scanHighlight: 0,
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
    for (let i = 0; i < landTarget; i++) this.spawnLandOne(px, pz, 14, 92, false);
    for (let i = 0; i < aquaTarget * 2; i++) {
      const aquaCount = this.creatures.filter((c) => c.genome.habitat === 'aquatic').length;
      if (aquaCount >= aquaTarget) break;
      this.spawnAquaticOne(px, pz, 14, 96, false);
    }
    // Spawn 1 rare gargantuan strictly far away (74..112m)
    if (!this.spawnLandOne(px, pz, 74, 112, true)) {
      this.spawnAquaticOne(px, pz, 74, 112, true);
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
    const willEnrage = temp === 'territorial' || (temp === 'curious' && Math.random() < 0.65);

    if (willEnrage) {
      c.behavior = 'enraged';
      c.enragedTimer = 11.0;
      c.stateTimer = 11.0;
      c.callPulse = 1.0;
      this.tryPlayAmbientCry(c, 10, time, true);
      return { creature: c, reaction: 'enraged' };
    } else {
      c.behavior = 'fleeing';
      c.stateTimer = 4.5;
      c.callPulse = 0.8;
      this.tryPlayAmbientCry(c, 10, time, true);
      return { creature: c, reaction: 'fleeing' };
    }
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
    let giantCount = 0;

    for (let i = this.creatures.length - 1; i >= 0; i--) {
      const c = this.creatures[i];
      const dx = c.x - playerPos.x;
      const dz = c.z - playerPos.z;
      const maxDist = c.genome.isGargantuan ? 145 : 118;
      if (dx * dx + dz * dz > maxDist * maxDist || c.dead) {
        this.creatures.splice(i, 1);
      } else {
        if (c.genome.isGargantuan) giantCount++;
        if (c.genome.habitat === 'aquatic') aquaCount++;
        else landCount++;
      }
    }

    let safety = 0;
    while (landCount < 32 && safety++ < 12) {
      if (this.spawnLandOne(playerPos.x, playerPos.z, 52, 102, false)) landCount++;
    }
    safety = 0;
    while (aquaCount < 14 && safety++ < 18) {
      if (this.spawnAquaticOne(playerPos.x, playerPos.z, 35, 98, false)) aquaCount++;
    }

    // Rare gargantuan spawns strictly far away (72..114m)
    if (giantCount < 1 && Math.random() < dt * 0.35) {
      if (!this.spawnLandOne(playerPos.x, playerPos.z, 72, 114, true)) {
        this.spawnAquaticOne(playerPos.x, playerPos.z, 72, 114, true);
      }
    }

    const stealthMult = isCrouching ? 0.52 : playerSpeed > 10 ? 1.35 : 1.0;

    for (let i = 0; i < this.creatures.length; i++) {
      const c = this.creatures[i];
      if (c.dead) continue;
      const g = c.genome;
      const mesh = this.getMesh(g);

      c.stateTimer -= dt;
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

      if (g.habitat !== 'aquatic') {
        c.knockVy -= 22.0 * dt;
        const standFloor = Math.max(WATER_LEVEL + 0.12, sampleNow.height) + mesh.groundOffset + g.hoverHeight;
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

      // Creature-to-creature ecological sensing
      let nearestThreat: CreatureEntity | null = null;
      let nearestThreatDist = 17;
      let nearestPrey: CreatureEntity | null = null;
      let nearestPreyDist = 18;
      let nearestRival: CreatureEntity | null = null;
      let nearestRivalDist = 11;
      let sepX = 0;
      let sepZ = 0;

      const sameMedium = (other: CreatureEntity): boolean =>
        (g.habitat === 'aquatic') === (other.genome.habitat === 'aquatic');

      for (let j = 0; j < this.creatures.length; j++) {
        if (i === j) continue;
        const other = this.creatures[j];
        if (other.dead) continue;
        const dxO = c.x - other.x;
        const dzO = c.z - other.z;
        const d = Math.hypot(dxO, dzO);
        if (d < 0.001 || d > 28) continue;

        // Personal-space separation & avoiding Gargantuans
        const minSep = other.genome.isGargantuan
          ? other.genome.size * 2.1 + g.size
          : (g.size + other.genome.size) * 0.95 + 1.1;
        if (d < minSep) {
          const push = (minSep - d) / minSep;
          sepX += (dxO / d) * push;
          sepZ += (dzO / d) * push;
        }

        if (!sameMedium(other)) continue;

        // Same-species call-and-response greeting
        if (
          other.genome.id === g.id &&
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

        // Threat avoidance from larger predators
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

        // Predator stalking smaller prey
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

        // Territorial standoffs between different territorial species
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

      if (c.enragedTimer > 0 && distPlayer < 54) {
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
      } else if (!g.isGargantuan && g.temperament === 'skittish' && distPlayer < 15 * stealthMult) {
        c.behavior = 'fleeing';
        c.targetYaw = angleAwayFromPlayer;
        c.stateTimer = 2.0;
      } else if (nearestThreat) {
        c.behavior = 'fleeing';
        c.targetYaw = Math.atan2(c.x - nearestThreat.x, c.z - nearestThreat.z);
        c.stateTimer = 2.2;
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
        } else if (roll < 0.62 && g.socialAffinity > 0.45) {
          c.behavior = 'flocking';
          c.stateTimer = 3.0 + this.rng() * 3.5;
        } else {
          c.behavior = 'wandering';
          c.targetYaw = c.yaw + (this.rng() - 0.5) * (g.isGargantuan ? 1.1 : 2.1);
          c.stateTimer = (g.isGargantuan ? 5.0 : 2.5) + this.rng() * 4.5;
          if (g.habitat === 'aquatic') {
            const minSub = sampleNow.height + 0.8;
            const maxSub = WATER_LEVEL - 0.6;
            c.targetDepthY = minSub + this.rng() * Math.max(0.2, maxSub - minSub);
          }
        }
      }

      if (c.behavior === 'flocking') {
        let sumX = 0;
        let sumZ = 0;
        let count = 0;
        for (let j = 0; j < this.creatures.length; j++) {
          if (i === j || this.creatures[j].dead) continue;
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

      const injuryRatio = 1 - c.hp / c.maxHp;
      const injuryMoveMult = c.behavior === 'enraged' || c.behavior === 'fleeing' ? 1.0 : 1.0 - injuryRatio * 0.35;

      let desiredSpeed = g.baseSpeed * injuryMoveMult;
      if (c.behavior === 'grazing' || c.behavior === 'calling') desiredSpeed = 0.12;
      else if (c.behavior === 'displaying') desiredSpeed = (nearestRival ? nearestRivalDist : distPlayer) > 6.5 ? g.baseSpeed * 0.55 : 0.1;
      else if (c.behavior === 'investigating') desiredSpeed = distPlayer > 7.0 ? g.baseSpeed * 0.65 : 0.1;
      else if (c.behavior === 'fleeing') desiredSpeed = g.baseSpeed * 2.05;
      else if (c.behavior === 'enraged') desiredSpeed = g.baseSpeed * (g.isGargantuan ? 1.85 : 2.15);

      let diff = c.targetYaw - c.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const turnRate = g.isGargantuan ? 1.1 : c.behavior === 'enraged' || c.behavior === 'fleeing' ? 5.5 : 3.4;
      c.yaw += diff * Math.min(1, dt * turnRate);
      c.speed += (desiredSpeed - c.speed) * Math.min(1, dt * 4.5);

      const nx = c.x + (Math.sin(c.yaw) * c.speed + sepX * 2.8) * dt;
      const nz = c.z + (Math.cos(c.yaw) * c.speed + sepZ * 2.8) * dt;
      const nextSample = sampleTerrain(nx, nz, this.worldSeed);

      if (g.habitat === 'aquatic') {
        if (nextSample.height > WATER_LEVEL - 0.8) {
          c.targetYaw += Math.PI * 0.8;
        } else {
          c.x = nx;
          c.z = nz;
          const clampedDepth = Math.min(WATER_LEVEL - 0.55, Math.max(nextSample.height + 0.65, c.targetDepthY));
          const dy = clampedDepth - c.y;
          c.y += dy * Math.min(1, dt * 2.2);
          const targetPitch = Math.max(-0.55, Math.min(0.55, -dy * 0.25));
          c.pitch += (targetPitch - c.pitch) * Math.min(1, dt * 4.5);
        }
      } else {
        if (nextSample.height < WATER_LEVEL - 0.35 && g.biome !== 'tidal' && g.locomotion !== 'hover') {
          c.targetYaw += Math.PI * 0.75;
        } else {
          c.x = nx;
          c.z = nz;
          if (c.knockVy === 0) {
            const targetY =
              Math.max(WATER_LEVEL + 0.12, nextSample.height) + mesh.groundOffset + g.hoverHeight;
            c.y += (targetY - c.y) * Math.min(1, dt * 8.0);
          }
          const limpRoll = injuryRatio > 0.25 ? Math.sin(c.phase * 1.1) * injuryRatio * 0.24 : 0;
          c.roll += (limpRoll - c.roll) * Math.min(1, dt * 5.0);
          c.pitch += (0 - c.pitch) * Math.min(1, dt * 5.0);
        }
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
