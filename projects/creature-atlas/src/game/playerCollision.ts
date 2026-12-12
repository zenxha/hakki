import { sampleTerrainDensity, sampleTerrainDensityGradient } from '../procgen/biomes';

export interface PlayerVec3 {
  x: number;
  y: number;
  z: number;
}

export interface PlayerVel3 {
  vx: number;
  vy: number;
  vz: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Substepped 3D capsule collision solver against the metric terrain + cave SDF.
 * Prevents tunneling, eliminates cave-mouth horizontal snagging, keeps the camera
 * safely clear of ceilings/walls, and guarantees the player can never become stuck inside-out.
 */
export function stepPlayerTerrainCollision(
  pos: PlayerVec3,
  vel: PlayerVel3,
  dt: number,
  eyeHeight: number,
  wasGrounded: boolean,
  inWater: boolean,
  worldSeed: number,
): boolean {
  const moveDist = Math.hypot(vel.vx * dt, vel.vy * dt, vel.vz * dt);
  const substeps = Math.max(1, Math.min(8, Math.ceil(moveDist / 0.34)));
  const subDt = dt / substeps;
  let groundedNow = wasGrounded;

  for (let step = 0; step < substeps; step++) {
    const safeX = pos.x;
    const safeY = pos.y;
    const safeZ = pos.z;

    pos.x += vel.vx * subDt;
    pos.y += vel.vy * subDt;
    pos.z += vel.vz * subDt;

    // 4-iteration 3D capsule pushout with fresh probe Y coordinates every pass
    for (let iter = 0; iter < 4; iter++) {
      const footY = pos.y - eyeHeight;
      const probes: ReadonlyArray<{
        py: number;
        r: number;
        nyCutoff: number;
        mode: 'wall' | 'head' | 'ceiling';
      }> = [
        { py: footY + 0.54, r: 0.44, nyCutoff: 0.50, mode: 'wall' },
        { py: footY + Math.min(1.24, eyeHeight * 0.62), r: 0.46, nyCutoff: 0.56, mode: 'wall' },
        { py: pos.y, r: 0.36, nyCutoff: 0.95, mode: 'head' },
        { py: pos.y + 0.24, r: 0.28, nyCutoff: -0.20, mode: 'ceiling' },
      ];

      for (let pIdx = 0; pIdx < probes.length; pIdx++) {
        const p = probes[pIdx];
        const d = sampleTerrainDensity(pos.x, p.py, pos.z, worldSeed);
        if (d < -(p.r + 0.14)) continue;

        const g = sampleTerrainDensityGradient(pos.x, p.py, pos.z, worldSeed, 0.24);
        const effGrad = clamp(g.gradMag, 0.75, 2.2);
        const distAir = -d / effGrad;
        if (distAir >= p.r) continue;

        const rawPen = Math.min(0.45, p.r - distAir);

        if (p.mode === 'ceiling') {
          if (g.ny < p.nyCutoff || d > 0.02) {
            pos.x += g.nx * rawPen;
            pos.y += g.ny * rawPen;
            pos.z += g.nz * rawPen;
            const vn = vel.vx * g.nx + vel.vy * g.ny + vel.vz * g.nz;
            if (vn < 0) {
              vel.vx -= vn * g.nx;
              vel.vy -= vn * g.ny;
              vel.vz -= vn * g.nz;
            }
          }
        } else if (p.mode === 'head') {
          if (d > 0.02 || g.ny < p.nyCutoff) {
            pos.x += g.nx * rawPen;
            pos.y += g.ny * rawPen;
            pos.z += g.nz * rawPen;
            const vn = vel.vx * g.nx + vel.vy * g.ny + vel.vz * g.nz;
            if (vn < 0) {
              vel.vx -= vn * g.nx;
              vel.vy -= vn * g.ny;
              vel.vz -= vn * g.nz;
            }
          }
        } else {
          // Wall / overhang body probe: smooth ramp off walkable floors
          const weight = d > 0.08 ? 1.0 : clamp((p.nyCutoff - g.ny) / 0.12, 0, 1);
          if (weight <= 0.001) continue;
          const pen = rawPen * weight;

          if (g.ny < -0.25) {
            // Low cave overhang contacting torso: resolve in full 3D
            pos.x += g.nx * pen;
            pos.y += g.ny * pen;
            pos.z += g.nz * pen;
            const vn = vel.vx * g.nx + vel.vy * g.ny + vel.vz * g.nz;
            if (vn < 0) {
              vel.vx -= vn * g.nx * weight;
              vel.vy -= vn * g.ny * weight;
              vel.vz -= vn * g.nz * weight;
            }
          } else {
            const hLen = Math.hypot(g.nx, g.nz);
            if (hLen > 0.05) {
              const hnx = g.nx / hLen;
              const hnz = g.nz / hLen;
              pos.x += hnx * pen;
              pos.z += hnz * pen;
              const vn = vel.vx * hnx + vel.vz * hnz;
              if (vn < 0) {
                vel.vx -= vn * hnx * weight;
                vel.vz -= vn * hnz * weight;
              }
            }
          }
        }
      }
    }

    // Floor contact, smooth slope tracking & gentle rock-lip step-up
    const footY = pos.y - eyeHeight;
    const dFeet = sampleTerrainDensity(pos.x, footY, pos.z, worldSeed);
    const gf = sampleTerrainDensityGradient(pos.x, footY, pos.z, worldSeed, 0.24);
    const effGradF = clamp(gf.gradMag, 0.75, 2.2);
    const minFloorNy = groundedNow ? 0.48 : 0.54;
    let floorContact = false;

    if (vel.vy > 0.35) {
      if (dFeet > 0.02 && gf.ny >= 0.54) {
        const lift = Math.min(0.32, dFeet / effGradF);
        if (sampleTerrainDensity(pos.x, pos.y + lift + 0.18, pos.z, worldSeed) < -0.1) {
          pos.y += lift;
        }
      } else if (dFeet > 0.02) {
        const hLen = Math.hypot(gf.nx, gf.nz);
        if (hLen > 0.05) {
          const push = Math.min(0.28, dFeet / effGradF);
          const hnx = gf.nx / hLen;
          const hnz = gf.nz / hLen;
          pos.x += hnx * push;
          pos.z += hnz * push;
          const vn = vel.vx * hnx + vel.vz * hnz;
          if (vn < 0) {
            vel.vx -= vn * hnx;
            vel.vz -= vn * hnz;
          }
        }
      }
    } else {
      const floorCutoff = groundedNow ? -0.24 : -0.04;
      if (gf.ny >= minFloorNy && dFeet > floorCutoff) {
        const lift = clamp(dFeet / effGradF, -0.24, 0.48);
        if (lift <= 0 || sampleTerrainDensity(pos.x, pos.y + lift + 0.16, pos.z, worldSeed) < -0.1) {
          pos.y += lift;
          if (vel.vy < 0) vel.vy = 0;
          floorContact = true;
        }
      } else if (dFeet > 0.02) {
        // Gentle step-up over minor rock irregularities when headroom allows
        if (gf.ny >= 0.30 && dFeet < 0.42 && sampleTerrainDensity(pos.x, pos.y + 0.35, pos.z, worldSeed) < -0.15) {
          pos.y += Math.min(0.28, dFeet / effGradF);
          if (vel.vy < 0) vel.vy = 0;
          floorContact = gf.ny >= 0.42;
        } else {
          const hLen = Math.hypot(gf.nx, gf.nz);
          if (hLen > 0.05) {
            const push = Math.min(0.28, dFeet / effGradF);
            const hnx = gf.nx / hLen;
            const hnz = gf.nz / hLen;
            pos.x += hnx * push;
            pos.z += hnz * push;
            const vn = vel.vx * hnx + vel.vz * hnz;
            if (vn < 0) {
              vel.vx -= vn * hnx;
              vel.vz -= vn * hnz;
            }
          }
        }
      }
    }

    // Anti-tunnel / inside-rock safety guard: never allow player center or eye inside solid rock
    const dEyeAfter = sampleTerrainDensity(pos.x, pos.y, pos.z, worldSeed);
    const dMidAfter = sampleTerrainDensity(pos.x, pos.y - eyeHeight * 0.5, pos.z, worldSeed);
    if (dEyeAfter > 0.14 || dMidAfter > 0.18) {
      const safeEyeD = sampleTerrainDensity(safeX, safeY, safeZ, worldSeed);
      const safeMidD = sampleTerrainDensity(safeX, safeY - eyeHeight * 0.5, safeZ, worldSeed);
      if (safeEyeD <= 0.06 && safeMidD <= 0.10) {
        pos.x = safeX;
        pos.y = safeY;
        pos.z = safeZ;
        vel.vx *= 0.25;
        vel.vy = Math.min(0, vel.vy) * 0.25;
        vel.vz *= 0.25;
      } else {
        // Emergency escape: lift cleanly into open air if ever spawned/pushed deeply inside rock
        for (let k = 1; k <= 16; k++) {
          const tryY = pos.y + k * 0.5;
          if (
            sampleTerrainDensity(pos.x, tryY, pos.z, worldSeed) < -0.2 &&
            sampleTerrainDensity(pos.x, tryY - eyeHeight * 0.5, pos.z, worldSeed) < -0.1
          ) {
            pos.y = tryY;
            vel.vy = Math.max(0, vel.vy);
            break;
          }
        }
      }
    }

    groundedNow = inWater ? false : floorContact;
  }

  return groundedNow;
}
