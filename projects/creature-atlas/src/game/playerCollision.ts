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
 * Computes exact vertical displacement needed to move from `d` to `0` along +Y.
 * Because `d(x, y + dy, z) ~= d - (ny * gradMag) * dy`, dividing by `ny * gradMag`
 * gives the true vertical height offset even on steep 50-65 deg slopes (where `gradMag >> 1`).
 */
function verticalLiftForDensity(d: number, ny: number, gradMag: number): number {
  const verticalDeriv = Math.max(0.35, ny * Math.max(0.75, gradMag));
  return d / verticalDeriv;
}

/**
 * Substepped 3D capsule collision solver against the metric terrain + cave SDF.
 * Handles steep slopes (accurate metric distances for arbitrary `gradMag`),
 * smooth crest/ledge step-ups when walking or jumping over ridges, cave ceilings/walls,
 * and smooth gradient pushout without jarring rubberband snaps.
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
  const substeps = Math.max(1, Math.min(8, Math.ceil(moveDist / 0.30)));
  const subDt = dt / substeps;
  let groundedNow = wasGrounded;

  const WALKABLE_NY_GROUNDED = 0.44; // ~64 deg max continuous climb while grounded
  const WALKABLE_NY_AIRBORNE = 0.48; // ~61 deg max landing slope

  for (let step = 0; step < substeps; step++) {
    const safeX = pos.x;
    const safeY = pos.y;
    const safeZ = pos.z;

    pos.x += vel.vx * subDt;
    pos.y += vel.vy * subDt;
    pos.z += vel.vz * subDt;

    let floorContact = false;

    // 1. Pre-lift feet on walkable slopes & low jump crests BEFORE body wall probes,
    // so climbing or jumping over a steep hill never snags the shin probe first.
    {
      const footY = pos.y - eyeHeight;
      const dFeet = sampleTerrainDensity(pos.x, footY, pos.z, worldSeed);
      if (dFeet > -0.35) {
        const gf = sampleTerrainDensityGradient(pos.x, footY, pos.z, worldSeed, 0.24);
        const minFloorNy = groundedNow ? WALKABLE_NY_GROUNDED : WALKABLE_NY_AIRBORNE;

        if (vel.vy <= 0.45) {
          // While swimming (inWater), never snap downward onto the seabed — only push up out of solid floor
          const floorSnapCutoff = inWater ? 0.0 : groundedNow ? -0.26 : -0.04;
          if (gf.ny >= minFloorNy && dFeet > floorSnapCutoff) {
            const minLift = inWater ? 0.0 : -0.28;
            const lift = clamp(verticalLiftForDensity(dFeet, gf.ny, gf.gradMag), minLift, 0.78);
            if ((!inWater && lift <= 0) || (lift > 0 && sampleTerrainDensity(pos.x, pos.y + lift + 0.16, pos.z, worldSeed) < -0.08)) {
              pos.y += lift;
              if (vel.vy < 0) vel.vy = 0;
              if (!inWater) floorContact = true;
            }
          } else if (dFeet > 0.01 && gf.ny >= 0.22) {
            // Smooth step-up over terrace lips / sharp ridges if top surface is open air
            const tryLift = clamp(verticalLiftForDensity(dFeet, Math.max(0.35, gf.ny), gf.gradMag), 0.02, 0.68);
            if (
              sampleTerrainDensity(pos.x, footY + tryLift + 0.06, pos.z, worldSeed) < -0.02 &&
              sampleTerrainDensity(pos.x, pos.y + tryLift + 0.16, pos.z, worldSeed) < -0.10
            ) {
              pos.y += tryLift;
              if (vel.vy < 0) vel.vy = 0;
              if (!inWater) floorContact = gf.ny >= 0.38;
            }
          }
        } else if (dFeet > 0.01 && gf.ny >= 0.24) {
          // Jumping UP over a slope/ridge crest: gently clear the lip instead of kicking player backward
          const tryLift = clamp(verticalLiftForDensity(dFeet, Math.max(0.35, gf.ny), gf.gradMag), 0.02, 0.65);
          if (
            sampleTerrainDensity(pos.x, footY + tryLift + 0.06, pos.z, worldSeed) < -0.02 &&
            sampleTerrainDensity(pos.x, pos.y + tryLift + 0.18, pos.z, worldSeed) < -0.10
          ) {
            pos.y += tryLift;
          }
        }
      }
    }

    // 2. 4-iteration 3D capsule pushout for steep unwalkable cliffs, walls, overhangs & ceilings.
    // Uses true uncapped gradient magnitude so steep cliffs (gradMag 2..6+) are NEVER skipped!
    for (let iter = 0; iter < 4; iter++) {
      const footY = pos.y - eyeHeight;
      const probes: ReadonlyArray<{
        py: number;
        r: number;
        nyCutoff: number;
        mode: 'wall' | 'head' | 'ceiling';
      }> = [
        { py: footY + 0.56, r: 0.44, nyCutoff: WALKABLE_NY_GROUNDED, mode: 'wall' },
        { py: footY + Math.min(1.24, eyeHeight * 0.62), r: 0.46, nyCutoff: WALKABLE_NY_AIRBORNE, mode: 'wall' },
        { py: pos.y, r: 0.36, nyCutoff: 0.92, mode: 'head' },
        { py: pos.y + 0.24, r: 0.28, nyCutoff: -0.20, mode: 'ceiling' },
      ];

      for (let pIdx = 0; pIdx < probes.length; pIdx++) {
        const p = probes[pIdx];
        const d = sampleTerrainDensity(pos.x, p.py, pos.z, worldSeed);
        // Safe early-out even on 82-deg cliffs where gradMag can reach ~6
        if (d < -3.6) continue;

        const g = sampleTerrainDensityGradient(pos.x, p.py, pos.z, worldSeed, 0.24);
        const effGrad = Math.max(0.75, g.gradMag);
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
          // Body probe: ignore walkable slopes (already resolved by floor lift),
          // only push off genuinely steep cliffs/walls or low cave overhangs.
          const isWalkableSlope = g.ny >= p.nyCutoff && d <= 0.14;
          if (isWalkableSlope) continue;

          const weight = d > 0.14 ? 1.0 : clamp((p.nyCutoff - g.ny) / 0.10, 0, 1);
          if (weight <= 0.001) continue;
          const pen = rawPen * weight;

          if (g.ny < -0.20 || !floorContact) {
            // Full 3D normal resolution on cave overhangs & airborne cliff contacts
            // (prevents awkward horizontal-only pinning/sliding when jumping into steep slopes)
            pos.x += g.nx * pen;
            pos.y += g.ny * pen;
            pos.z += g.nz * pen;
            const vn = vel.vx * g.nx + vel.vy * g.ny + vel.vz * g.nz;
            if (vn < 0) {
              vel.vx -= vn * g.nx * weight;
              // Preserve upward jump impulse if grazing a steep wall while rising
              if (!(vel.vy > 0 && g.ny >= -0.05)) {
                vel.vy -= vn * g.ny * weight;
              }
              vel.vz -= vn * g.nz * weight;
            }
          } else {
            // Grounded against a steep wall: push cleanly horizontally along the cliff face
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

    // 3. Post-wall floor re-check so wall deflection onto a slope keeps feet flush on terrain
    {
      const footY = pos.y - eyeHeight;
      const dFeet = sampleTerrainDensity(pos.x, footY, pos.z, worldSeed);
      if (dFeet > -0.35) {
        const gf = sampleTerrainDensityGradient(pos.x, footY, pos.z, worldSeed, 0.24);
        const minFloorNy = groundedNow || floorContact ? WALKABLE_NY_GROUNDED : WALKABLE_NY_AIRBORNE;
        const postSnapCutoff = inWater ? 0.0 : groundedNow || floorContact ? -0.24 : -0.04;
        if (vel.vy <= 0.35 && gf.ny >= minFloorNy && dFeet > postSnapCutoff) {
          const minLift = inWater ? 0.0 : -0.24;
          const lift = clamp(verticalLiftForDensity(dFeet, gf.ny, gf.gradMag), minLift, 0.52);
          if ((!inWater && lift <= 0) || (lift > 0 && sampleTerrainDensity(pos.x, pos.y + lift + 0.14, pos.z, worldSeed) < -0.08)) {
            pos.y += lift;
            if (vel.vy < 0) vel.vy = 0;
            if (!inWater) floorContact = true;
          }
        } else if (dFeet > 0.04) {
          // Feet still poking into an unwalkable steep cliff face: resolve smoothly in 3D
          const effGradF = Math.max(0.75, gf.gradMag);
          const push = Math.min(0.32, dFeet / effGradF);
          pos.x += gf.nx * push;
          pos.y += Math.max(0, gf.ny) * push;
          pos.z += gf.nz * push;
          const vn = vel.vx * gf.nx + vel.vy * gf.ny + vel.vz * gf.nz;
          if (vn < 0) {
            vel.vx -= vn * gf.nx;
            if (vel.vy < 0) vel.vy -= vn * gf.ny;
            vel.vz -= vn * gf.nz;
          }
        }
      }
    }

    // 4. Smooth gradient escape before ever considering a fallback revert (prevents jarring backward snaps!)
    for (let esc = 0; esc < 5; esc++) {
      const dEye = sampleTerrainDensity(pos.x, pos.y, pos.z, worldSeed);
      const dMid = sampleTerrainDensity(pos.x, pos.y - eyeHeight * 0.5, pos.z, worldSeed);
      if (dEye <= 0.04 && dMid <= 0.08) break;
      const probeY = dEye >= dMid ? pos.y : pos.y - eyeHeight * 0.5;
      const dUse = Math.max(dEye, dMid);
      const g = sampleTerrainDensityGradient(pos.x, probeY, pos.z, worldSeed, 0.24);
      const effGrad = Math.max(0.75, g.gradMag);
      const push = Math.min(0.45, dUse / effGrad + 0.05);
      pos.x += g.nx * push;
      pos.y += g.ny * push;
      pos.z += g.nz * push;
    }

    // Last-resort deep-tunnel guard (only triggers if truly stuck deep inside solid rock)
    const dEyeAfter = sampleTerrainDensity(pos.x, pos.y, pos.z, worldSeed);
    const dMidAfter = sampleTerrainDensity(pos.x, pos.y - eyeHeight * 0.5, pos.z, worldSeed);
    if (dEyeAfter > 0.22 || dMidAfter > 0.26) {
      const safeEyeD = sampleTerrainDensity(safeX, safeY, safeZ, worldSeed);
      const safeMidD = sampleTerrainDensity(safeX, safeY - eyeHeight * 0.5, safeZ, worldSeed);
      if (safeEyeD <= 0.06 && safeMidD <= 0.10) {
        pos.x = safeX;
        pos.y = safeY;
        pos.z = safeZ;
        vel.vx *= 0.4;
        vel.vy = Math.min(0, vel.vy) * 0.4;
        vel.vz *= 0.4;
      } else {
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
