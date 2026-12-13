import { type BiomeId, sampleTerrain, WATER_LEVEL } from './biomes';
import { noise3D } from './noise';
import { createRng, hash2D } from './rng';

export const CAVE_CELL_SIZE = 112;

export type CavePresetId =
  | 'cathedral'
  | 'tunnel_pass'
  | 'spiral_grotto'
  | 'terraced_hall'
  | 'nexus_warren'
  | 'sea_grotto';

export interface CaveTunnel {
  ax: number;
  ay: number; // floor Y at A
  az: number;
  bx: number;
  by: number; // floor Y at B
  bz: number;
  rA: number; // horizontal half-width at A
  rB: number; // horizontal half-width at B
  hA: number; // arch ceiling height above floor at A
  hB: number; // arch ceiling height above floor at B
}

export interface CaveChamber {
  cx: number;
  floorY: number;
  cz: number;
  rx: number;
  rz: number;
  domeH: number;
  cosRot: number;
  sinRot: number;
  openSky: boolean; // true for sinkhole amphitheater / skylight dome
}

export interface CavePillar {
  px: number;
  pz: number;
  y0: number;
  y1: number;
  radius: number;
}

export interface CaveDecorSpot {
  x: number;
  y: number; // floor Y
  z: number;
  kind: 'crystal' | 'mushroom' | 'coral';
  scale: number;
}

export interface CaveSystem {
  id: string;
  preset: CavePresetId;
  underwater: boolean;
  seed: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  tunnels: CaveTunnel[];
  chambers: CaveChamber[];
  pillars: CavePillar[];
  decorSpots: CaveDecorSpot[];
}

/** Polynomial smooth minimum (smooth CSG union of air / subtraction from rock). */
export function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Polynomial smooth maximum (smooth CSG intersection / solid pillar insertion). */
export function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function evalTunnelVoid(x: number, y: number, z: number, t: CaveTunnel): { dist: number; floorDist: number } {
  const abx = t.bx - t.ax;
  const abz = t.bz - t.az;
  const abLen2 = abx * abx + abz * abz;
  const u = abLen2 > 1e-4 ? clamp(((x - t.ax) * abx + (z - t.az) * abz) / abLen2, 0, 1) : 0;

  const px = t.ax + abx * u;
  const pz = t.az + abz * u;
  const floorY = t.ay + (t.by - t.ay) * u;
  const r = t.rA + (t.rB - t.rA) * u;
  const h = t.hA + (t.hB - t.hA) * u;

  const dx = x - px;
  const dz = z - pz;
  const rHoriz = Math.hypot(dx, dz);

  // Arched cross-section centered slightly below mid-height for a wide walkable base and tall vaulted roof
  const cy = floorY + h * 0.42;
  const ry = h * 0.58;
  const nx = rHoriz / r;
  const ny = (y - cy) / ry;
  const minAxis = Math.min(r, ry);
  const dArch = (Math.hypot(nx, ny) - 1.0) * minAxis;

  // Flat walkable floor plane (positive below floorY = solid stone, negative above = open air)
  const dFloor = floorY - y;
  return {
    dist: smax(dArch, dFloor, 0.72),
    floorDist: dFloor,
  };
}

function evalChamberVoid(x: number, y: number, z: number, c: CaveChamber): { dist: number; floorDist: number } {
  const dx = x - c.cx;
  const dz = z - c.cz;
  const lx = dx * c.cosRot + dz * c.sinRot;
  const lz = -dx * c.sinRot + dz * c.cosRot;

  const rNorm = Math.hypot(lx / c.rx, lz / c.rz);
  const minR = Math.min(c.rx, c.rz);
  const dFloor = c.floorY - y;

  if (c.openSky) {
    // Open-top amphitheater / skylight cylinder widening slightly upward
    const flare = 1.0 + clamp((y - c.floorY) / Math.max(8, c.domeH), 0, 1.5) * 0.18;
    const dCyl = (rNorm / flare - 1.0) * minR;
    return {
      dist: smax(dCyl, dFloor, 1.05),
      floorDist: dFloor,
    };
  }

  const cy = c.floorY + c.domeH * 0.34;
  const ry = Math.max(0.5, c.domeH * 0.66);
  const nx = lx / c.rx;
  const ny = (y - cy) / ry;
  const nz = lz / c.rz;
  const k0 = Math.hypot(nx, ny, nz);
  // Metric Euclidean ellipsoid SDF approximation so wide, low chambers stay distance-accurate
  const dDome =
    k0 < 1e-4
      ? -Math.min(c.rx, c.rz, ry)
      : (k0 * (k0 - 1.0)) / Math.hypot(nx / c.rx, ny / ry, nz / c.rz);

  return {
    dist: smax(dDome, dFloor, 0.95),
    floorDist: dFloor,
  };
}

function evalPillarSolid(x: number, y: number, z: number, p: CavePillar): number {
  const span = Math.max(1.0, p.y1 - p.y0);
  const ty = clamp((y - p.y0) / span, 0, 1);
  // Hourglass stalactite-stalagmite column flare at floor & ceiling
  const u = 2 * ty - 1;
  const flare = 1.0 + 0.44 * u * u;
  const dRadial = p.radius * flare - Math.hypot(x - p.px, z - p.pz);
  const dVert = Math.min(y - (p.y0 - 1.2), p.y1 + 1.2 - y);
  return Math.min(dRadial, dVert);
}

/**
 * Evaluates the metric signed distance (`< 0` inside carved cave air, `> 0` outside)
 * of a single procedural CaveSystem at world `(x, y, z)`.
 */
export function evaluateCaveSystemSDF(x: number, y: number, z: number, sys: CaveSystem): number {
  if (
    x < sys.minX ||
    x > sys.maxX ||
    y < sys.minY ||
    y > sys.maxY ||
    z < sys.minZ ||
    z > sys.maxZ
  ) {
    return 1000;
  }

  let bestVoid = 1000;
  let rawBestVoid = 1000;
  let bestFloorDist = -100;

  for (let i = 0; i < sys.chambers.length; i++) {
    const res = evalChamberVoid(x, y, z, sys.chambers[i]);
    if (res.dist < rawBestVoid) {
      rawBestVoid = res.dist;
      bestFloorDist = res.floorDist;
    }
    bestVoid = smin(bestVoid, res.dist, 1.35);
  }

  for (let i = 0; i < sys.tunnels.length; i++) {
    const t = sys.tunnels[i];
    const rMax = Math.max(t.rA, t.rB) + 4.5;
    if (
      x < Math.min(t.ax, t.bx) - rMax ||
      x > Math.max(t.ax, t.bx) + rMax ||
      z < Math.min(t.az, t.bz) - rMax ||
      z > Math.max(t.az, t.bz) + rMax ||
      y < Math.min(t.ay, t.by) - 4.5 ||
      y > Math.max(t.ay + t.hA, t.by + t.hB) + 4.5
    ) {
      continue;
    }
    const res = evalTunnelVoid(x, y, z, t);
    if (res.dist < rawBestVoid) {
      rawBestVoid = res.dist;
      bestFloorDist = res.floorDist;
    }
    bestVoid = smin(bestVoid, res.dist, 1.25);
  }

  if (bestVoid > 3.0) {
    return bestVoid;
  }

  // Organic multi-frequency rock relief on walls & vaulted ceilings, dampened on walkable floors
  const heightAboveFloor = Math.max(0, -bestFloorDist);
  const floorMask = clamp((heightAboveFloor - 0.35) / 1.85, 0.14, 1.0);
  const nBroad = noise3D(x * 0.085, y * 0.095, z * 0.085, sys.seed + 4127);
  const nFine = noise3D(x * 0.21, y * 0.24, z * 0.21, sys.seed + 6311);
  // Bounded displacement so organic walls can never pinch shut a walkable passage
  const relief = (nBroad * 0.88 + nFine * 0.34) * floorMask;
  let d = bestVoid + relief;

  // Add sculpted solid stone columns inside chambers
  for (let i = 0; i < sys.pillars.length; i++) {
    const pSolid = evalPillarSolid(x, y, z, sys.pillars[i]);
    if (pSolid > -2.5) {
      d = smax(d, pSolid + nFine * 0.22, 0.85);
    }
  }

  return d;
}

/**
 * Evaluates combined cave void SDF across a pre-gathered list of CaveSystems.
 * Returns `< 0` inside carved cave air, `> 0` outside.
 */
export function evaluateCavesListSDF(
  x: number,
  y: number,
  z: number,
  systems: readonly CaveSystem[],
): number {
  let d = 1000;
  for (let i = 0; i < systems.length; i++) {
    const s = systems[i];
    if (x < s.minX || x > s.maxX || y < s.minY || y > s.maxY || z < s.minZ || z > s.maxZ) {
      continue;
    }
    const sd = evaluateCaveSystemSDF(x, y, z, s);
    if (sd < d) d = sd;
  }
  return d;
}

interface FlankCandidate {
  angle: number;
  dirX: number;
  dirZ: number;
  exitDist: number;
  exitX: number;
  exitZ: number;
  exitH: number;
  drop: number;
}

function findDownhillFlanks(
  cx: number,
  cz: number,
  centerH: number,
  worldSeed: number,
  minDrop: number,
  minExitH: number,
): FlankCandidate[] {
  const candidates: FlankCandidate[] = [];
  const dirs = 12;

  for (let i = 0; i < dirs; i++) {
    const angle = (i / dirs) * Math.PI * 2;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);

    let bestDist = -1;
    let bestH = centerH;
    // Walk outward from 12m to 44m in 4m steps to find where the hill slope drops cleanly
    for (let dist = 12; dist <= 44; dist += 4) {
      const ex = cx + dx * dist;
      const ez = cz + dz * dist;
      const h = sampleTerrain(ex, ez, worldSeed).height;
      if (h < minExitH) break; // hit ocean/waterline
      if (centerH - h >= minDrop) {
        // Verify ground just past the entrance stays dry and slopes gently outward (not into a wall)
        const beyondH = sampleTerrain(cx + dx * (dist + 7.5), cz + dz * (dist + 7.5), worldSeed).height;
        if (beyondH >= minExitH - 0.8 && beyondH <= h + 0.9) {
          bestDist = dist;
          bestH = h;
          break;
        }
      }
    }

    if (bestDist > 0) {
      candidates.push({
        angle,
        dirX: dx,
        dirZ: dz,
        exitDist: bestDist,
        exitX: cx + dx * bestDist,
        exitZ: cz + dz * bestDist,
        exitH: bestH,
        drop: centerH - bestH,
      });
    }
  }

  // Sort by cleanest, closest downhill entrance
  candidates.sort((a, b) => a.exitDist - b.exitDist || b.drop - a.drop);
  return candidates;
}

function pickWellSeparatedFlank(
  flanks: readonly FlankCandidate[],
  usedAngles: readonly number[],
  minSepRad: number,
): FlankCandidate | null {
  for (let i = 0; i < flanks.length; i++) {
    const f = flanks[i];
    let ok = true;
    for (let j = 0; j < usedAngles.length; j++) {
      let diff = Math.abs(f.angle - usedAngles[j]);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      if (diff < minSepRad) {
        ok = false;
        break;
      }
    }
    if (ok) return f;
  }
  return null;
}

function addCurvedPath(
  tunnels: CaveTunnel[],
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  bendAmount: number,
  rStart: number,
  rEnd: number,
  hStart: number,
  hEnd: number,
  segments = 3,
): void {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz) || 1;
  const perpX = -dz / len;
  const perpZ = dx / len;

  let prevX = x0;
  let prevY = y0;
  let prevZ = z0;
  let prevR = rStart;
  let prevH = hStart;

  for (let s = 1; s <= segments; s++) {
    const t = s / segments;
    const bend = Math.sin(t * Math.PI) * bendAmount;
    const nx = x0 + dx * t + perpX * bend;
    const ny = y0 + (y1 - y0) * t;
    const nz = z0 + dz * t + perpZ * bend;
    const nr = rStart + (rEnd - rStart) * t;
    const nh = hStart + (hEnd - hStart) * t;
    tunnels.push({
      ax: prevX,
      ay: prevY,
      az: prevZ,
      bx: nx,
      by: ny,
      bz: nz,
      rA: prevR,
      rB: nr,
      hA: prevH,
      hB: nh,
    });
    prevX = nx;
    prevY = ny;
    prevZ = nz;
    prevR = nr;
    prevH = nh;
  }
}

/** Adds an entrance tunnel cleanly daylighting flush with the exterior slope (zero sunken lip). */
function addFlankEntrance(
  tunnels: CaveTunnel[],
  innerX: number,
  innerY: number,
  innerZ: number,
  flank: FlankCandidate,
  bend: number,
  rInner: number,
  rMouth: number,
  hInner: number,
  hMouth: number,
  worldSeed: number,
): void {
  // Extend outward beyond flank exit until the tunnel floor meets or clears the downhill slope flush
  let extDist = 8.0;
  let outX = flank.exitX + flank.dirX * extDist;
  let outZ = flank.exitZ + flank.dirZ * extDist;
  let outGroundH = sampleTerrain(outX, outZ, worldSeed).height;
  for (let d = 7.0; d <= 14.0; d += 1.5) {
    const tx = flank.exitX + flank.dirX * d;
    const tz = flank.exitZ + flank.dirZ * d;
    const th = sampleTerrain(tx, tz, worldSeed).height;
    if (th >= WATER_LEVEL + 1.4 && th <= outGroundH) {
      extDist = d;
      outX = tx;
      outZ = tz;
      outGroundH = th;
    }
  }

  // Grade smoothly from innerY -> portalY -> outY (flush with exterior ground!) with <= 19 deg slope
  const totalHoriz = Math.hypot(outX - innerX, outZ - innerZ) || 1;
  const maxTotalRise = totalHoriz * 0.34;
  // Ensure the outer mouth floor is flush with exterior ground so players walk both IN and OUT with zero step
  const outY = Math.max(WATER_LEVEL + 1.4, outGroundH - 0.05);
  const innerFrac = Math.hypot(flank.exitX - innerX, flank.exitZ - innerZ) / totalHoriz;
  const gradedPortalY = innerY + (outY - innerY) * innerFrac;
  const safePortalY = clamp(
    Math.min(flank.exitH - 0.08, gradedPortalY),
    innerY - maxTotalRise * innerFrac,
    innerY + maxTotalRise * innerFrac,
  );
  // If exterior ground is still slightly above safePortalY, keep ramping cleanly up to outY
  const finalOutY = Math.max(outY, safePortalY - extDist * 0.34);

  addCurvedPath(tunnels, innerX, innerY, innerZ, flank.exitX, safePortalY, flank.exitZ, bend, rInner, rMouth, hInner, hMouth, 3);
  tunnels.push({
    ax: flank.exitX,
    ay: safePortalY,
    az: flank.exitZ,
    bx: outX,
    by: finalOutY,
    bz: outZ,
    rA: rMouth,
    rB: rMouth * 1.18,
    hA: hMouth,
    hB: hMouth * 1.15,
  });
}

function finalizeBounds(sys: Omit<CaveSystem, 'minX' | 'maxX' | 'minY' | 'maxY' | 'minZ' | 'maxZ'>): CaveSystem {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const pad = 5.2; // generous margin for smooth-min (1.35) + organic wall relief (1.22) + Surface Nets cell span
  for (const t of sys.tunnels) {
    const r = Math.max(t.rA, t.rB) + pad;
    const h = Math.max(t.hA, t.hB) + pad;
    minX = Math.min(minX, Math.min(t.ax, t.bx) - r);
    maxX = Math.max(maxX, Math.max(t.ax, t.bx) + r);
    minY = Math.min(minY, Math.min(t.ay, t.by) - pad);
    maxY = Math.max(maxY, Math.max(t.ay, t.by) + h);
    minZ = Math.min(minZ, Math.min(t.az, t.bz) - r);
    maxZ = Math.max(maxZ, Math.max(t.az, t.bz) + r);
  }
  for (const c of sys.chambers) {
    const r = Math.max(c.rx, c.rz) * (c.openSky ? 1.25 : 1.0) + pad;
    const topPad = c.openSky ? c.domeH + 22 : c.domeH + pad;
    minX = Math.min(minX, c.cx - r);
    maxX = Math.max(maxX, c.cx + r);
    minY = Math.min(minY, c.floorY - pad);
    maxY = Math.max(maxY, c.floorY + topPad);
    minZ = Math.min(minZ, c.cz - r);
    maxZ = Math.max(maxZ, c.cz + r);
  }

  return { ...sys, minX, maxX, minY, maxY, minZ, maxZ };
}

function buildSeaGrotto(
  cx: number,
  cz: number,
  centerH: number,
  cellSeed: number,
  worldSeed: number,
  rng: () => number,
): CaveSystem | null {
  const tunnels: CaveTunnel[] = [];
  const chambers: CaveChamber[] = [];
  const pillars: CavePillar[] = [];
  const decorSpots: CaveDecorSpot[] = [];

  // Sea grottoes sit inside seafloor ridges/mounds or carve sweeping underwater rock arches
  const baseAngle = rng() * Math.PI * 2;
  const archSpan = 16 + rng() * 14;
  const rx = 5.0 + rng() * 2.2;
  const h = 6.0 + rng() * 2.6;

  const end1X = cx + Math.cos(baseAngle) * archSpan;
  const end1Z = cz + Math.sin(baseAngle) * archSpan;
  const end2X = cx - Math.cos(baseAngle) * archSpan;
  const end2Z = cz - Math.sin(baseAngle) * archSpan;
  const h1 = sampleTerrain(end1X, end1Z, worldSeed).height;
  const h2 = sampleTerrain(end2X, end2Z, worldSeed).height;

  // Keep floor safely below seabed center and aligned with both open water approaches
  const floorY = Math.min(centerH - 7.5, Math.max(h1, h2) - 1.5);
  if (floorY < -102 || centerH > WATER_LEVEL - 4.5) return null;

  const rot = rng() * Math.PI * 2;
  const chR = 9.0 + rng() * 4.5;
  const chH = 8.0 + rng() * 3.8;
  chambers.push({
    cx,
    floorY,
    cz,
    rx: chR,
    rz: chR * (0.78 + rng() * 0.32),
    domeH: chH,
    cosRot: Math.cos(rot),
    sinRot: Math.sin(rot),
    openSky: false,
  });

  // Two wide swimmable entrances curving gently up to the surrounding seabed
  addCurvedPath(
    tunnels,
    cx,
    floorY,
    cz,
    end1X + Math.cos(baseAngle) * 6,
    Math.min(WATER_LEVEL - 3.0, Math.max(floorY - 1.5, h1 - 0.6)),
    end1Z + Math.sin(baseAngle) * 6,
    (rng() - 0.5) * 6,
    rx,
    rx * 1.2,
    h,
    h * 1.15,
    3,
  );
  addCurvedPath(
    tunnels,
    cx,
    floorY,
    cz,
    end2X - Math.cos(baseAngle) * 6,
    Math.min(WATER_LEVEL - 3.0, Math.max(floorY - 1.5, h2 - 0.6)),
    end2Z - Math.sin(baseAngle) * 6,
    (rng() - 0.5) * 6,
    rx,
    rx * 1.2,
    h,
    h * 1.15,
    3,
  );

  // Add 1-2 glowing sea pillars inside the chamber
  const pCount = 1 + Math.floor(rng() * 2);
  for (let i = 0; i < pCount; i++) {
    const pa = baseAngle + Math.PI * 0.5 + i * Math.PI + (rng() - 0.5) * 0.6;
    const pr = chR * (0.36 + rng() * 0.22);
    pillars.push({
      px: cx + Math.cos(pa) * pr,
      pz: cz + Math.sin(pa) * pr,
      y0: floorY - 0.5,
      y1: floorY + chH + 0.5,
      radius: 1.4 + rng() * 0.8,
    });
  }

  for (let i = 0; i < 6; i++) {
    const da = rng() * Math.PI * 2;
    const dr = 2.0 + rng() * (chR - 2.8);
    decorSpots.push({
      x: cx + Math.cos(da) * dr,
      y: floorY,
      z: cz + Math.sin(da) * dr,
      kind: i % 3 === 0 ? 'crystal' : 'coral',
      scale: 0.9 + rng() * 0.8,
    });
  }

  // Occasional deep ocean cave delve (~48% of sea caves): plunges 38-72m deeper into an abyssal reef vault
  if (rng() < 0.48 && floorY > -76) {
    let curX = cx;
    let curY = floorY;
    let curZ = cz;
    let heading = baseAngle + Math.PI * 0.5 * (rng() < 0.5 ? 1 : -1) + (rng() - 0.5) * 0.7;
    const stages = 2 + (rng() < 0.55 ? 1 : 0);

    for (let st = 0; st < stages; st++) {
      const segLen = 19 + rng() * 11;
      const dropY = 4.2 + rng() * 5.0;
      const nextX = curX + Math.cos(heading) * segLen;
      const nextZ = curZ + Math.sin(heading) * segLen;
      const nextSurf = sampleTerrain(nextX, nextZ, worldSeed).height;
      const nextY = clamp(curY - dropY, -96, Math.min(curY - 2.5, nextSurf - 7.5));
      if (nextY < -96 || nextSurf - nextY < 6.8) break;

      const tunR = 4.4 + rng() * 1.6;
      const tunH = 5.6 + rng() * 2.0;
      addCurvedPath(
        tunnels,
        curX,
        curY,
        curZ,
        nextX,
        nextY,
        nextZ,
        (rng() - 0.5) * 8.5,
        tunR,
        tunR * 0.96,
        tunH,
        tunH,
        4,
      );

      // Trail crystals/corals along the deep swim tunnel
      decorSpots.push({
        x: (curX + nextX) * 0.5 + (rng() - 0.5) * 2.0,
        y: (curY + nextY) * 0.5,
        z: (curZ + nextZ) * 0.5 + (rng() - 0.5) * 2.0,
        kind: st % 2 === 0 ? 'crystal' : 'coral',
        scale: 0.95 + rng() * 0.75,
      });

      const isFinal = st === stages - 1;
      const vaultR = isFinal ? 10.5 + rng() * 4.5 : 7.2 + rng() * 2.6;
      const vaultH = Math.min(Math.max(7.2, nextSurf - nextY - 2.4), isFinal ? 10.5 + rng() * 4.0 : 7.8 + rng() * 2.4);
      const vRot = rng() * Math.PI * 2;
      chambers.push({
        cx: nextX,
        floorY: nextY,
        cz: nextZ,
        rx: vaultR,
        rz: vaultR * (0.8 + rng() * 0.28),
        domeH: vaultH,
        cosRot: Math.cos(vRot),
        sinRot: Math.sin(vRot),
        openSky: false,
      });

      if (isFinal) {
        for (let p = 0; p < 2; p++) {
          const pa = heading + 1.1 + p * 2.6;
          pillars.push({
            px: nextX + Math.cos(pa) * (vaultR * 0.42),
            pz: nextZ + Math.sin(pa) * (vaultR * 0.42),
            y0: nextY - 0.5,
            y1: nextY + vaultH + 0.5,
            radius: 1.5 + rng() * 0.85,
          });
        }
        // Optional deep exit chimney / side opening onto a deeper ocean wall if nearby seabed drops
        for (let dTry = 0; dTry < 6; dTry++) {
          const eAng = heading + (dTry - 2.5) * 0.55;
          const ex = nextX + Math.cos(eAng) * 22;
          const ez = nextZ + Math.sin(eAng) * 22;
          const eh = sampleTerrain(ex, ez, worldSeed).height;
          if (eh < nextY + 6.5 && eh > -104) {
            addCurvedPath(
              tunnels,
              nextX,
              nextY,
              nextZ,
              ex + Math.cos(eAng) * 6,
              Math.min(WATER_LEVEL - 4.0, eh - 0.6),
              ez + Math.sin(eAng) * 6,
              (rng() - 0.5) * 5.0,
              4.4,
              5.4,
              5.6,
              6.6,
              3,
            );
            break;
          }
        }
      }

      const dCount = isFinal ? 8 : 4;
      for (let d = 0; d < dCount; d++) {
        const da = rng() * Math.PI * 2;
        const dr = 2.2 + rng() * (vaultR - 3.0);
        decorSpots.push({
          x: nextX + Math.cos(da) * dr,
          y: nextY,
          z: nextZ + Math.sin(da) * dr,
          kind: d % 2 === 0 ? 'crystal' : 'coral',
          scale: 0.9 + rng() * 0.95,
        });
      }

      curX = nextX;
      curY = nextY;
      curZ = nextZ;
      heading += (rng() < 0.5 ? 1 : -1) * (0.45 + rng() * 0.55);
    }
  }

  return finalizeBounds({
    id: `sea-${cellSeed.toString(36)}`,
    preset: 'sea_grotto',
    underwater: true,
    seed: cellSeed,
    tunnels,
    chambers,
    pillars,
    decorSpots,
  });
}

function buildLandCave(
  cx: number,
  cz: number,
  centerH: number,
  biome: BiomeId,
  cellSeed: number,
  worldSeed: number,
  rng: () => number,
): CaveSystem | null {
  const flanks = findDownhillFlanks(cx, cz, centerH, worldSeed, 3.8, WATER_LEVEL + 2.2);
  if (flanks.length === 0) return null;

  const primaryFlank = flanks[0];
  const oppositeFlank = pickWellSeparatedFlank(flanks, [primaryFlank.angle], 1.75); // >= ~100 deg apart
  const thirdFlank = oppositeFlank
    ? pickWellSeparatedFlank(flanks, [primaryFlank.angle, oppositeFlank.angle], 1.15)
    : pickWellSeparatedFlank(flanks, [primaryFlank.angle], 1.25);

  // Pick a structure preset suited to local terrain mass, biome, and flank topology
  const pool: CavePresetId[] = ['cathedral'];
  if (oppositeFlank) {
    pool.push('tunnel_pass', 'tunnel_pass', 'nexus_warren');
  } else {
    pool.push('cathedral', 'nexus_warren');
  }
  if (centerH >= 10.5 && (biome === 'canyon' || biome === 'forest' || rng() < 0.55)) {
    pool.push('spiral_grotto');
  }
  if (centerH >= 15.5) {
    pool.push('terraced_hall', 'terraced_hall');
  }
  const preset = pool[Math.floor(rng() * pool.length)];

  const tunnels: CaveTunnel[] = [];
  const chambers: CaveChamber[] = [];
  const pillars: CavePillar[] = [];
  const decorSpots: CaveDecorSpot[] = [];

  const rot = rng() * Math.PI * 2;
  const cosRot = Math.cos(rot);
  const sinRot = Math.sin(rot);

  // Safe dry chamber floor below mountain roof, gently graded toward primary entrance
  const maxSlopeRise = primaryFlank.exitDist * 0.28;
  const idealFloorY = clamp(
    primaryFlank.exitH - (preset === 'terraced_hall' ? 2.5 : 1.0),
    WATER_LEVEL + 2.2,
    centerH - 8.2,
  );
  const chamberFloorY = clamp(
    idealFloorY,
    Math.max(WATER_LEVEL + 2.2, primaryFlank.exitH - maxSlopeRise),
    Math.min(centerH - 7.8, primaryFlank.exitH + maxSlopeRise * 0.4),
  );
  const availableHeadroom = centerH - chamberFloorY;
  if (availableHeadroom < 7.2) return null;

  const decorKind: 'crystal' | 'mushroom' =
    biome === 'basalt' || biome === 'canyon' ? 'crystal' : rng() < 0.55 ? 'mushroom' : 'crystal';

  const populateChamberDecor = (chX: number, chY: number, chZ: number, rad: number, count: number) => {
    for (let i = 0; i < count; i++) {
      const a = rng() * Math.PI * 2;
      const dist = rad * (0.28 + rng() * 0.52);
      const sx = chX + Math.cos(a) * dist;
      const sz = chZ + Math.sin(a) * dist;
      // Skip spots overlapping a solid pillar
      let blocked = false;
      for (let p = 0; p < pillars.length; p++) {
        if (Math.hypot(sx - pillars[p].px, sz - pillars[p].pz) < pillars[p].radius + 1.6) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      decorSpots.push({
        x: sx,
        y: chY,
        z: sz,
        kind: rng() < 0.72 ? decorKind : decorKind === 'crystal' ? 'mushroom' : 'crystal',
        scale: 0.75 + rng() * 0.85,
      });
    }
  };

  if (preset === 'cathedral') {
    const rx = 10.0 + rng() * 5.0;
    const rz = 9.0 + rng() * 4.8;
    const domeH = Math.min(availableHeadroom - 2.2, 9.2 + rng() * 4.5);
    chambers.push({
      cx,
      floorY: chamberFloorY,
      cz,
      rx,
      rz,
      domeH,
      cosRot,
      sinRot,
      openSky: false,
    });

    // Optional sunlit oculus skylight in the cathedral dome when roof isn't too thick
    if (availableHeadroom < 16.5 && rng() < 0.42) {
      chambers.push({
        cx: cx + (rng() - 0.5) * 3.0,
        floorY: chamberFloorY + domeH * 0.55,
        cz: cz + (rng() - 0.5) * 3.0,
        rx: 3.4 + rng() * 1.4,
        rz: 3.4 + rng() * 1.4,
        domeH: availableHeadroom + 4,
        cosRot: 1,
        sinRot: 0,
        openSky: true,
      });
    }

    // Grand entrance archway
    addFlankEntrance(
      tunnels,
      cx,
      chamberFloorY,
      cz,
      primaryFlank,
      (rng() - 0.5) * 6.0,
      4.4 + rng() * 1.0,
      4.8 + rng() * 1.1,
      5.8 + rng() * 1.0,
      6.0 + rng() * 1.0,
      worldSeed,
    );

    // Optional second exit on opposite flank
    if (oppositeFlank && rng() < 0.65) {
      addFlankEntrance(
        tunnels,
        cx,
        chamberFloorY,
        cz,
        oppositeFlank,
        (rng() - 0.5) * 5.5,
        3.9 + rng() * 0.9,
        4.3 + rng() * 0.9,
        5.2 + rng() * 0.8,
        5.5 + rng() * 0.8,
        worldSeed,
      );
    }

    // Side sanctuary alcove inside the mountain
    const alcoveAngle = primaryFlank.angle + (rng() < 0.5 ? 1 : -1) * (1.4 + rng() * 0.7);
    const alcoveDist = rx + 6.5 + rng() * 4.5;
    const ax = cx + Math.cos(alcoveAngle) * alcoveDist;
    const az = cz + Math.sin(alcoveAngle) * alcoveDist;
    const alcoveSurfH = sampleTerrain(ax, az, worldSeed).height;
    if (alcoveSurfH > chamberFloorY + 7.0) {
      const alcoveY = chamberFloorY + 0.6;
      addCurvedPath(tunnels, cx, chamberFloorY, cz, ax, alcoveY, az, (rng() - 0.5) * 3.5, 3.8, 3.8, 5.2, 5.4, 2);
      chambers.push({
        cx: ax,
        floorY: alcoveY,
        cz: az,
        rx: 6.2 + rng() * 2.2,
        rz: 5.8 + rng() * 2.0,
        domeH: Math.min(alcoveSurfH - alcoveY - 2.0, 6.8 + rng() * 2.2),
        cosRot,
        sinRot,
        openSky: false,
      });
      populateChamberDecor(ax, alcoveY, az, 5.2, 4);
    }

    // 2-3 sculpted rock columns framing the vault (offset away from entrance centerline)
    const pCount = 2 + Math.floor(rng() * 2);
    for (let i = 0; i < pCount; i++) {
      const pa = primaryFlank.angle + Math.PI * 0.45 + (i / pCount) * Math.PI * 1.25 + (rng() - 0.5) * 0.3;
      const dist = Math.min(rx, rz) * (0.44 + rng() * 0.2);
      pillars.push({
        px: cx + Math.cos(pa) * dist,
        pz: cz + Math.sin(pa) * dist,
        y0: chamberFloorY - 0.5,
        y1: chamberFloorY + domeH + 0.5,
        radius: 1.35 + rng() * 0.75,
      });
    }
    populateChamberDecor(cx, chamberFloorY, cz, Math.min(rx, rz), 7);
  } else if (preset === 'tunnel_pass' && oppositeFlank) {
    // Winding through-mountain tunnel with mid-way grotto widening
    const midR = 7.8 + rng() * 3.2;
    const midH = Math.min(availableHeadroom - 2.0, 7.6 + rng() * 3.2);
    chambers.push({
      cx,
      floorY: chamberFloorY,
      cz,
      rx: midR,
      rz: midR * (0.8 + rng() * 0.28),
      domeH: midH,
      cosRot,
      sinRot,
      openSky: false,
    });

    const sBend = (rng() < 0.5 ? 1 : -1) * (4.5 + rng() * 4.0);
    addFlankEntrance(
      tunnels,
      cx,
      chamberFloorY,
      cz,
      primaryFlank,
      sBend,
      4.2 + rng() * 0.8,
      4.6 + rng() * 0.9,
      5.4 + rng() * 0.9,
      5.8 + rng() * 0.9,
      worldSeed,
    );
    addFlankEntrance(
      tunnels,
      cx,
      chamberFloorY,
      cz,
      oppositeFlank,
      -sBend * 0.9,
      4.2 + rng() * 0.8,
      4.6 + rng() * 0.9,
      5.4 + rng() * 0.9,
      5.8 + rng() * 0.9,
      worldSeed,
    );

    // Optional central-side pillar splitting the mid grotto into twin lanes
    const pAngle = primaryFlank.angle + Math.PI * 0.5 + (rng() - 0.5) * 0.4;
    pillars.push({
      px: cx + Math.cos(pAngle) * (midR * 0.34),
      pz: cz + Math.sin(pAngle) * (midR * 0.34),
      y0: chamberFloorY - 0.5,
      y1: chamberFloorY + midH + 0.5,
      radius: 1.45 + rng() * 0.65,
    });
    populateChamberDecor(cx, chamberFloorY, cz, midR, 6);
  } else if (preset === 'spiral_grotto') {
    // Open-sky amphitheater grotto paired with a sheltered cavern & guaranteed gentle walkout tunnel
    const bowlR = 8.2 + rng() * 3.2;
    chambers.push({
      cx,
      floorY: chamberFloorY,
      cz,
      rx: bowlR,
      rz: bowlR * (0.84 + rng() * 0.22),
      domeH: availableHeadroom + 4,
      cosRot,
      sinRot,
      openSky: true,
    });

    // Sheltered overhanging cavern gallery tucked beside the amphitheater
    const vaultAngle = primaryFlank.angle + Math.PI + (rng() - 0.5) * 0.9;
    const vx = cx + Math.cos(vaultAngle) * (bowlR + 5.5);
    const vz = cz + Math.sin(vaultAngle) * (bowlR + 5.5);
    const vaultSurfH = sampleTerrain(vx, vz, worldSeed).height;
    if (vaultSurfH > chamberFloorY + 7.5) {
      const vH = Math.min(vaultSurfH - chamberFloorY - 2.2, 8.2 + rng() * 2.5);
      addCurvedPath(tunnels, cx, chamberFloorY, cz, vx, chamberFloorY, vz, 0, 5.0, 5.2, 6.2, 6.6, 2);
      chambers.push({
        cx: vx,
        floorY: chamberFloorY,
        cz: vz,
        rx: 7.5 + rng() * 2.5,
        rz: 7.0 + rng() * 2.2,
        domeH: vH,
        cosRot,
        sinRot,
        openSky: false,
      });
      populateChamberDecor(vx, chamberFloorY, vz, 6.2, 5);
    }

    // Wide sweeping walkout ramp tunnel directly to downhill flank (100% escapable!)
    addFlankEntrance(
      tunnels,
      cx,
      chamberFloorY,
      cz,
      primaryFlank,
      (rng() < 0.5 ? 1 : -1) * (5.5 + rng() * 3.0),
      4.5 + rng() * 0.8,
      5.0 + rng() * 0.9,
      5.8 + rng() * 0.9,
      6.4 + rng() * 0.9,
      worldSeed,
    );
    if (oppositeFlank) {
      addFlankEntrance(
        tunnels,
        cx,
        chamberFloorY,
        cz,
        oppositeFlank,
        (rng() - 0.5) * 4.5,
        4.1 + rng() * 0.7,
        4.5 + rng() * 0.8,
        5.4 + rng() * 0.8,
        5.8 + rng() * 0.8,
        worldSeed,
      );
    }
    populateChamberDecor(cx, chamberFloorY, cz, bowlR * 0.85, 5);
  } else if (preset === 'terraced_hall') {
    // Two-tier mountain cavern: lower vaulted hall + upper overlooking gallery joined by a gentle ramp
    const lowerFloorY = Math.max(WATER_LEVEL + 2.2, chamberFloorY - 2.2);
    const upperFloorY = lowerFloorY + 4.4;
    if (centerH - upperFloorY < 6.8) {
      // Fallback safely to cathedral-like single hall height
      chambers.push({
        cx,
        floorY: chamberFloorY,
        cz,
        rx: 10.5,
        rz: 9.5,
        domeH: Math.min(availableHeadroom - 2.0, 10.5),
        cosRot,
        sinRot,
        openSky: false,
      });
      addFlankEntrance(tunnels, cx, chamberFloorY, cz, primaryFlank, 4.0, 4.4, 4.8, 5.6, 6.0, worldSeed);
      populateChamberDecor(cx, chamberFloorY, cz, 8.5, 6);
    } else {
      const lowerR = 10.2 + rng() * 3.5;
      const lowerH = Math.min(centerH - lowerFloorY - 2.2, 11.5 + rng() * 3.2);
      chambers.push({
        cx,
        floorY: lowerFloorY,
        cz,
        rx: lowerR,
        rz: lowerR * 0.88,
        domeH: lowerH,
        cosRot,
        sinRot,
        openSky: false,
      });

      // Upper gallery: verify terrain cover and keep safely inside flank exit distance
      let upperAngle = oppositeFlank ? oppositeFlank.angle : primaryFlank.angle + Math.PI * 0.85;
      let upperDist = oppositeFlank ? clamp(oppositeFlank.exitDist - 6.5, 9.5, 14.5) : 14.5;
      let ux = cx + Math.cos(upperAngle) * upperDist;
      let uz = cz + Math.sin(upperAngle) * upperDist;
      let upperSurfH = sampleTerrain(ux, uz, worldSeed).height;
      let upperAlignedWithOpposite = Boolean(oppositeFlank && oppositeFlank.exitDist >= upperDist + 5.5);

      if (upperSurfH - upperFloorY < 7.6) {
        // Search interior hillside shoulders for solid roof cover
        upperAlignedWithOpposite = false;
        const candidates = [
          primaryFlank.angle + Math.PI,
          primaryFlank.angle + Math.PI * 0.72,
          primaryFlank.angle - Math.PI * 0.72,
          primaryFlank.angle + Math.PI * 1.25,
        ];
        for (let k = 0; k < candidates.length; k++) {
          const tryAng = candidates[k];
          const tx = cx + Math.cos(tryAng) * 13.5;
          const tz = cz + Math.sin(tryAng) * 13.5;
          const th = sampleTerrain(tx, tz, worldSeed).height;
          if (th > upperSurfH) {
            upperAngle = tryAng;
            upperDist = 13.5;
            ux = tx;
            uz = tz;
            upperSurfH = th;
          }
        }
      }

      const hasValidUpper = upperSurfH - upperFloorY >= 7.6;
      if (hasValidUpper) {
        chambers.push({
          cx: ux,
          floorY: upperFloorY,
          cz: uz,
          rx: 7.4 + rng() * 2.2,
          rz: 6.8 + rng() * 2.0,
          domeH: Math.min(upperSurfH - upperFloorY - 2.0, 8.2),
          cosRot,
          sinRot,
          openSky: false,
        });

        // Wide gentle curving ramp connecting lower hall (lowerFloorY) <-> upper gallery (upperFloorY)
        addCurvedPath(
          tunnels,
          cx,
          lowerFloorY,
          cz,
          ux,
          upperFloorY,
          uz,
          (rng() < 0.5 ? 1 : -1) * 7.2,
          4.4,
          4.2,
          5.8,
          5.6,
          4,
        );
      }

      // Lower flank entrance
      addFlankEntrance(
        tunnels,
        cx,
        lowerFloorY,
        cz,
        primaryFlank,
        (rng() - 0.5) * 4.5,
        4.4,
        4.8,
        5.8,
        6.0,
        worldSeed,
      );

      // Opposite flank exit: attach to upper gallery only if upper gallery sits cleanly inside that flank
      if (oppositeFlank) {
        const useUpper = hasValidUpper && upperAlignedWithOpposite;
        addFlankEntrance(
          tunnels,
          useUpper ? ux : cx,
          useUpper ? upperFloorY : lowerFloorY,
          useUpper ? uz : cz,
          oppositeFlank,
          (rng() - 0.5) * 4.0,
          4.1,
          4.5,
          5.4,
          5.8,
          worldSeed,
        );
      }

      pillars.push({
        px: cx + Math.cos(upperAngle + 1.4) * (lowerR * 0.45),
        pz: cz + Math.sin(upperAngle + 1.4) * (lowerR * 0.45),
        y0: lowerFloorY - 0.5,
        y1: lowerFloorY + lowerH + 0.5,
        radius: 1.6,
      });
      populateChamberDecor(cx, lowerFloorY, cz, lowerR * 0.85, 6);
      if (hasValidUpper) {
        populateChamberDecor(ux, upperFloorY, uz, 6.0, 4);
      }
    }
  } else {
    // 'nexus_warren': Central domed hub with radiating curved tubes & glowing alcoves
    const hubR = 9.0 + rng() * 3.5;
    const hubH = Math.min(availableHeadroom - 2.2, 8.8 + rng() * 3.4);
    chambers.push({
      cx,
      floorY: chamberFloorY,
      cz,
      rx: hubR,
      rz: hubR * (0.86 + rng() * 0.24),
      domeH: hubH,
      cosRot,
      sinRot,
      openSky: false,
    });

    const exitFlanks: FlankCandidate[] = [primaryFlank];
    if (oppositeFlank) exitFlanks.push(oppositeFlank);
    if (thirdFlank && rng() < 0.7) exitFlanks.push(thirdFlank);

    for (let i = 0; i < exitFlanks.length; i++) {
      addFlankEntrance(
        tunnels,
        cx,
        chamberFloorY,
        cz,
        exitFlanks[i],
        (rng() - 0.5) * 6.0,
        3.9 + rng() * 0.8,
        4.3 + rng() * 0.9,
        5.2 + rng() * 0.9,
        5.6 + rng() * 0.9,
        worldSeed,
      );
    }

    // 1-2 deep glowing crystal/fungal pocket spurs inside the hill
    const spurCount = 1 + (rng() < 0.55 ? 1 : 0);
    for (let s = 0; s < spurCount; s++) {
      const sa = primaryFlank.angle + (s === 0 ? 1.9 : -1.9) + (rng() - 0.5) * 0.6;
      const dist = hubR + 8.5 + rng() * 6.5;
      const sx = cx + Math.cos(sa) * dist;
      const sz = cz + Math.sin(sa) * dist;
      const spurSurfH = sampleTerrain(sx, sz, worldSeed).height;
      if (spurSurfH > chamberFloorY + 6.8) {
        const sy = clamp(chamberFloorY + (rng() - 0.3) * 1.6, WATER_LEVEL + 2.2, spurSurfH - 6.5);
        addCurvedPath(tunnels, cx, chamberFloorY, cz, sx, sy, sz, (rng() - 0.5) * 5.0, 3.7, 3.8, 5.0, 5.2, 3);
        chambers.push({
          cx: sx,
          floorY: sy,
          cz: sz,
          rx: 5.8 + rng() * 2.0,
          rz: 5.4 + rng() * 2.0,
          domeH: Math.min(spurSurfH - sy - 2.0, 6.8 + rng() * 2.0),
          cosRot,
          sinRot,
          openSky: false,
        });
        populateChamberDecor(sx, sy, sz, 4.8, 4);
      }
    }

    const hubPillarAngle = primaryFlank.angle + (rng() < 0.5 ? 1 : -1) * (Math.PI * 0.55 + (rng() - 0.5) * 0.4);
    pillars.push({
      px: cx + Math.cos(hubPillarAngle) * (hubR * 0.46),
      pz: cz + Math.sin(hubPillarAngle) * (hubR * 0.46),
      y0: chamberFloorY - 0.5,
      y1: chamberFloorY + hubH + 0.5,
      radius: 1.55 + rng() * 0.65,
    });
    populateChamberDecor(cx, chamberFloorY, cz, hubR * 0.85, 6);
  }

  // Occasional deep subterranean delve (~44% of land caves): extends 42-78m deeper into the mountain
  // with an intermediate gallery and a deep crystalline vault (dry highland OR flooded subterranean grotto!)
  if (rng() < 0.44) {
    // Pick the direction with thickest rock cover away from the primary entrance
    let bestHeading = primaryFlank.angle + Math.PI;
    let bestCover = -Infinity;
    for (let k = 0; k < 6; k++) {
      const ang = primaryFlank.angle + Math.PI + (k - 2.5) * 0.52;
      const h25 = sampleTerrain(cx + Math.cos(ang) * 26, cz + Math.sin(ang) * 26, worldSeed).height;
      const h50 = sampleTerrain(cx + Math.cos(ang) * 50, cz + Math.sin(ang) * 50, worldSeed).height;
      const score = h25 + h50 * 0.85;
      if (score > bestCover) {
        bestCover = score;
        bestHeading = ang;
      }
    }

    const wantWetBottom = rng() < 0.45;
    let curX = cx;
    let curY = chamberFloorY;
    let curZ = cz;
    let heading = bestHeading;
    const stages = 2 + (rng() < 0.48 ? 1 : 0);

    for (let st = 0; st < stages; st++) {
      const segLen = 20 + rng() * 9;
      const nextX = curX + Math.cos(heading) * segLen;
      const nextZ = curZ + Math.sin(heading) * segLen;
      const nextSurf = sampleTerrain(nextX, nextZ, worldSeed).height;

      const isFinal = st === stages - 1;
      // Gentle walkable descent <= 14 deg (~0.24 * segLen) so player can walk all the way down AND back out!
      const maxDrop = segLen * 0.24;
      const desiredDrop = isFinal && wantWetBottom
        ? Math.min(maxDrop, Math.max(2.6, curY - (WATER_LEVEL - 2.6)))
        : Math.min(maxDrop, 2.2 + rng() * 2.4);
      const minFloorAllowed = isFinal && wantWetBottom ? WATER_LEVEL - 4.2 : WATER_LEVEL + 1.8;
      const nextY = clamp(curY - desiredDrop, minFloorAllowed, nextSurf - 8.2);

      // Ensure thick rock ceiling so deep delve stays genuinely subterranean
      if (nextSurf - nextY < 8.2) break;

      const tunR = 3.7 + rng() * 1.1;
      const tunH = 5.0 + rng() * 1.3;
      addCurvedPath(
        tunnels,
        curX,
        curY,
        curZ,
        nextX,
        nextY,
        nextZ,
        (rng() - 0.5) * 7.5,
        tunR,
        tunR * 0.95,
        tunH,
        tunH,
        4,
      );

      // Glowing breadcrumb crystals/mushrooms along the deep descent
      decorSpots.push({
        x: (curX + nextX) * 0.5 + (rng() - 0.5) * 1.6,
        y: (curY + nextY) * 0.5,
        z: (curZ + nextZ) * 0.5 + (rng() - 0.5) * 1.6,
        kind: 'crystal',
        scale: 0.72 + rng() * 0.55,
      });

      const chR = isFinal ? 9.5 + rng() * 4.2 : 6.6 + rng() * 2.2;
      const chH = Math.min(nextSurf - nextY - 2.4, isFinal ? 9.8 + rng() * 4.2 : 7.2 + rng() * 2.4);
      const vRot = rng() * Math.PI * 2;
      chambers.push({
        cx: nextX,
        floorY: nextY,
        cz: nextZ,
        rx: chR,
        rz: chR * (0.82 + rng() * 0.26),
        domeH: chH,
        cosRot: Math.cos(vRot),
        sinRot: Math.sin(vRot),
        openSky: false,
      });

      if (isFinal) {
        const pCount = 1 + (rng() < 0.65 ? 1 : 0);
        for (let p = 0; p < pCount; p++) {
          const pa = heading + 1.0 + p * 2.4;
          pillars.push({
            px: nextX + Math.cos(pa) * (chR * 0.44),
            pz: nextZ + Math.sin(pa) * (chR * 0.44),
            y0: nextY - 0.5,
            y1: nextY + chH + 0.5,
            radius: 1.4 + rng() * 0.75,
          });
        }
        // Rich crystal cluster sanctuary in the deep vault (plus corals if flooded!)
        for (let d = 0; d < 9; d++) {
          const da = rng() * Math.PI * 2;
          const dr = 2.0 + rng() * (chR - 2.6);
          const dx = nextX + Math.cos(da) * dr;
          const dz = nextZ + Math.sin(da) * dr;
          decorSpots.push({
            x: dx,
            y: nextY,
            z: dz,
            kind: nextY < WATER_LEVEL - 0.4 && d % 3 === 0 ? 'coral' : d % 4 === 0 ? 'mushroom' : 'crystal',
            scale: 0.9 + rng() * 1.15,
          });
        }
      } else {
        populateChamberDecor(nextX, nextY, nextZ, chR * 0.8, 5);
      }

      curX = nextX;
      curY = nextY;
      curZ = nextZ;
      heading += (rng() < 0.5 ? 1 : -1) * (0.42 + rng() * 0.52);
    }
  }

  return finalizeBounds({
    id: `${preset}-${cellSeed.toString(36)}`,
    preset,
    underwater: false,
    seed: cellSeed,
    tunnels,
    chambers,
    pillars,
    decorSpots,
  });
}

const cellCache = new Map<string, CaveSystem | null>();
const MAX_CACHE_ENTRIES = 512;

function getCellCave(cellX: number, cellZ: number, worldSeed: number): CaveSystem | null {
  const key = `${worldSeed}:${cellX},${cellZ}`;
  const cached = cellCache.get(key);
  if (cached !== undefined) return cached;

  const cellSeed =
    (Math.imul(cellX | 0, 73856093) ^
      Math.imul(cellZ | 0, 19349663) ^
      Math.imul(worldSeed | 0, 83492791) ^
      0x51a7c3d9) >>>
    0;
  const rng = createRng(cellSeed);

  // Jitter anchor inside central region of cell
  let ax = (cellX + 0.24 + rng() * 0.52) * CAVE_CELL_SIZE;
  let az = (cellZ + 0.24 + rng() * 0.52) * CAVE_CELL_SIZE;
  let sample = sampleTerrain(ax, az, worldSeed);

  let result: CaveSystem | null = null;

  if (sample.height < WATER_LEVEL - 3.6) {
    // Sea cave chance (shallow reef arches + deep abyssal grottoes)
    if (hash2D(cellX, cellZ, worldSeed + 7919) < 0.58) {
      result = buildSeaGrotto(ax, az, sample.height, cellSeed, worldSeed, rng);
    }
  } else {
    // Nudge land candidate toward local hilltop peak within ±16m so caves sit naturally inside hills/mountains
    let bestX = ax;
    let bestZ = az;
    let bestSample = sample;
    const offsets = [
      [-14, 0],
      [14, 0],
      [0, -14],
      [0, 14],
      [-11, -11],
      [11, 11],
      [-11, 11],
      [11, -11],
    ];
    for (let i = 0; i < offsets.length; i++) {
      const tx = ax + offsets[i][0];
      const tz = az + offsets[i][1];
      const ts = sampleTerrain(tx, tz, worldSeed);
      if (ts.height > bestSample.height) {
        bestSample = ts;
        bestX = tx;
        bestZ = tz;
      }
    }
    ax = bestX;
    az = bestZ;
    sample = bestSample;

    if (sample.height >= 7.6 && hash2D(cellX, cellZ, worldSeed + 5413) < 0.78) {
      result = buildLandCave(ax, az, sample.height, sample.biome, cellSeed, worldSeed, rng);
    }
  }

  cellCache.set(key, result);
  if (cellCache.size > MAX_CACHE_ENTRIES) {
    const firstKey = cellCache.keys().next().value;
    if (firstKey !== undefined) cellCache.delete(firstKey);
  }
  return result;
}

/**
 * Returns all procedural CaveSystems whose bounding boxes overlap `[minX..maxX] x [minZ..maxZ]`.
 * Ideal for pre-gathering caves once per chunk before meshing or flora placement.
 */
export function getCavesInBounds(
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  worldSeed: number,
): CaveSystem[] {
  const margin = 104; // generous margin for deep multi-stage cave delves across chunk borders
  const cx0 = Math.floor((minX - margin) / CAVE_CELL_SIZE);
  const cx1 = Math.floor((maxX + margin) / CAVE_CELL_SIZE);
  const cz0 = Math.floor((minZ - margin) / CAVE_CELL_SIZE);
  const cz1 = Math.floor((maxZ + margin) / CAVE_CELL_SIZE);

  const out: CaveSystem[] = [];
  for (let cz = cz0; cz <= cz1; cz++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const sys = getCellCave(cx, cz, worldSeed);
      if (!sys) continue;
      if (sys.maxX < minX || sys.minX > maxX || sys.maxZ < minZ || sys.minZ > maxZ) continue;
      out.push(sys);
    }
  }
  return out;
}

/** Fast point query returning all overlapping CaveSystems at `(x, z)` (0..2 entries). */
export function getCavesNearPoint(x: number, z: number, worldSeed: number): CaveSystem[] {
  return getCavesInBounds(x, x, z, z, worldSeed);
}
