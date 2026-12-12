import { bioSynth } from '../audio/bioSynth';
import { sampleTerrain } from '../procgen/biomes';
import type { EcosystemSim } from './ecosystem';

export type WeaponId = 'magnifier' | 'sword' | 'shotgun' | 'bazooka';

export interface WeaponDef {
  id: WeaponId;
  slot: number;
  name: string;
  cooldown: number;
  accent: string;
}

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
];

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
  cooldownTimer = 0;
  swingAnim = 0;
  recoilAnim = 0;

  fireWeapon(
    weapon: WeaponId,
    origin: [number, number, number],
    dir: [number, number, number],
    yaw: number,
    pitch: number,
    sim: EcosystemSim,
    time: number,
  ): FireFeedback | null {
    if (weapon === 'magnifier' || this.cooldownTimer > 0) return null;

    if (weapon === 'sword') {
      this.cooldownTimer = 0.36;
      this.swingAnim = 1.0;
      bioSynth.playSwordSlash();

      this.fx.push({
        x: origin[0] + dir[0] * 1.9,
        y: origin[1] + dir[1] * 1.9 - 0.15,
        z: origin[2] + dir[2] * 1.9,
        vx: dir[0] * 6.0,
        vy: dir[1] * 6.0,
        vz: dir[2] * 6.0,
        scale: 1.5,
        growRate: 3.5,
        r: 0.42,
        g: 0.85,
        b: 1.0,
        alpha: 0.95,
        life: 0.2,
        maxLife: 0.2,
        yaw,
        pitch,
        shapeKind: 1,
      });

      let hitCount = 0;
      for (const c of sim.creatures) {
        if (c.dead) continue;
        const dx = c.x - origin[0];
        const dy = c.y - origin[1];
        const dz = c.z - origin[2];
        const dist = Math.hypot(dx, dy, dz);
        const reach = 5.0 + c.genome.size * 0.85;
        if (dist > reach) continue;
        const dot = (dx * dir[0] + dy * dir[1] + dz * dir[2]) / Math.max(0.01, dist);
        if (dot < 0.32) continue;

        hitCount++;
        sim.damageCreature(c.uid, 42, [dir[0] * 12, 5.8, dir[2] * 12], time);
        this.spawnBioSplatter(c.x, c.y, c.z, c.genome.glowColor, 10);
      }

      if (hitCount > 0) bioSynth.playHitImpact(false);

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
    bioSynth.playExplosion();
    onShake?.(0.95);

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
  ): void {
    this.cooldownTimer = Math.max(0, this.cooldownTimer - dt);
    this.swingAnim = Math.max(0, this.swingAnim - dt * 3.8);
    this.recoilAnim = Math.max(0, this.recoilAnim - dt * 4.5);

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
            bioSynth.playHitImpact(true);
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

      const groundH = sampleTerrain(nx, nz, sim.worldSeed).height;
      if (ny <= groundH) {
        if (p.kind === 'rocket') {
          this.triggerExplosion(nx, groundH + 0.18, nz, sim, time, playerPos, onPlayerImpulse, onShake);
        } else {
          this.spawnBioSplatter(nx, groundH + 0.1, nz, [1.0, 0.78, 0.35], 3);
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
