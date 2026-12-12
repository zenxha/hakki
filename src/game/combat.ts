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
    cooldown: 1.25,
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
        const reach = 5.0 + c.genome.size * 0.7;
        if (dist > reach) continue;
        const dot = (dx * dir[0] + dy * dir[1] + dz * dir[2]) / Math.max(0.01, dist);
        if (dot < 0.35) continue;

        hitCount++;
        sim.damageCreature(c.uid, 40, [dir[0] * 11, 5.5, dir[2] * 11], time);
        this.spawnHitSparks(c.x, c.y, c.z, 0.45, 0.88, 1.0, 6);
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
          damage: 18,
          radius: 0.32,
        });
      }

      return {
        recoilPitch: 0.085,
        shake: 0.42,
        lungeX: -dir[0] * 2.2,
        lungeZ: -dir[2] * 2.2,
      };
    }

    if (weapon === 'bazooka') {
      this.cooldownTimer = 1.25;
      this.recoilAnim = 1.0;
      bioSynth.playBazookaLaunch();

      this.projectiles.push({
        kind: 'rocket',
        x: origin[0] + dir[0] * 1.1,
        y: origin[1] + dir[1] * 1.1 - 0.1,
        z: origin[2] + dir[2] * 1.1,
        vx: dir[0] * 48,
        vy: dir[1] * 48 + 1.5,
        vz: dir[2] * 48,
        life: 3.5,
        damage: 135,
        radius: 0.5,
      });

      return {
        recoilPitch: 0.12,
        shake: 0.55,
        lungeX: -dir[0] * 3.5,
        lungeZ: -dir[2] * 3.5,
      };
    }

    return null;
  }

  private spawnHitSparks(x: number, y: number, z: number, r: number, g: number, b: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 3 + Math.random() * 6;
      this.fx.push({
        x,
        y,
        z,
        vx: Math.cos(a) * spd,
        vy: 1.5 + Math.random() * 5,
        vz: Math.sin(a) * spd,
        scale: 0.18 + Math.random() * 0.14,
        growRate: -0.25,
        r,
        g,
        b,
        alpha: 0.95,
        life: 0.35,
        maxLife: 0.35,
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
    onShake?: (amount: number) => void,
  ): void {
    bioSynth.playExplosion();
    onShake?.(0.9);

    this.fx.push({
      x,
      y,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      scale: 0.8,
      growRate: 24.0,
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

    this.spawnHitSparks(x, y + 0.3, z, 1.0, 0.58, 0.2, 14);

    const blastRadius = 11.0;
    for (const c of sim.creatures) {
      if (c.dead) continue;
      const dx = c.x - x;
      const dy = c.y - y;
      const dz = c.z - z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > blastRadius) continue;

      const falloff = 1 - dist / blastRadius;
      const invD = 1 / Math.max(0.5, dist);
      const impulseMag = 16 + falloff * 18;
      sim.damageCreature(
        c.uid,
        35 + falloff * 110,
        [dx * invD * impulseMag, 6.5 + falloff * 8.5, dz * invD * impulseMag],
        time,
      );
    }
  }

  update(dt: number, sim: EcosystemSim, time: number, onShake?: (amount: number) => void): void {
    this.cooldownTimer = Math.max(0, this.cooldownTimer - dt);
    this.swingAnim = Math.max(0, this.swingAnim - dt * 3.8);
    this.recoilAnim = Math.max(0, this.recoilAnim - dt * 4.5);

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      if (p.life <= 0) {
        if (p.kind === 'rocket') {
          this.triggerExplosion(p.x, p.y, p.z, sim, time, onShake);
        }
        this.projectiles.splice(i, 1);
        continue;
      }

      if (p.kind === 'rocket') {
        p.vy -= 4.5 * dt;
        if (Math.random() < 0.7) {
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
            this.triggerExplosion(nx, ny, nz, sim, time, onShake);
          } else {
            const spd = Math.hypot(p.vx, p.vy, p.vz) || 1;
            sim.damageCreature(
              c.uid,
              p.damage,
              [(p.vx / spd) * 7.5, 3.0, (p.vz / spd) * 7.5],
              time,
            );
            bioSynth.playHitImpact(true);
            this.spawnHitSparks(nx, ny, nz, 1.0, 0.85, 0.3, 4);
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
          this.triggerExplosion(nx, groundH + 0.2, nz, sim, time, onShake);
        } else {
          this.spawnHitSparks(nx, groundH + 0.1, nz, 1.0, 0.78, 0.35, 3);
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
      f.scale = Math.max(0.02, f.scale + f.growRate * dt);
    }
  }
}
