import { fbm2D, noise3D, ridged2D } from './noise';

export type BiomeId = 'tidal' | 'meadow' | 'forest' | 'canyon' | 'basalt';

export interface BiomeDefinition {
  id: BiomeId;
  name: string;
  description: string;
  accentColor: string;
  fogTint: [number, number, number];
}

export const WATER_LEVEL = 0;

export const BIOMES: Record<BiomeId, BiomeDefinition> = {
  tidal: {
    id: 'tidal',
    name: 'Tidal Shallows',
    description: 'Bioluminescent silt flats, reefs, and scattered archipelagos.',
    accentColor: '#38e8d6',
    fogTint: [0.46, 0.72, 0.78],
  },
  meadow: {
    id: 'meadow',
    name: 'Spore Meadow',
    description: 'Humid rolling lowlands carpeted in glowing fungal flora.',
    accentColor: '#6ef28b',
    fogTint: [0.48, 0.68, 0.66],
  },
  forest: {
    id: 'forest',
    name: 'Canopy Highlands',
    description: 'Dense highland groves beneath towering bioluminescent trees.',
    accentColor: '#34d399',
    fogTint: [0.38, 0.62, 0.56],
  },
  canyon: {
    id: 'canyon',
    name: 'Ochre Terraces',
    description: 'Sun-baked sandstone mesas and wind-carved plateaus.',
    accentColor: '#f59e56',
    fogTint: [0.78, 0.64, 0.52],
  },
  basalt: {
    id: 'basalt',
    name: 'Basalt Spires',
    description: 'High-altitude volcanic ridges threaded with cyan veins.',
    accentColor: '#9f8bff',
    fogTint: [0.44, 0.48, 0.64],
  },
};

export interface TerrainSample {
  height: number;
  moisture: number;
  heat: number;
  biome: BiomeId;
}

export function sampleTerrain(x: number, z: number, seed: number): TerrainSample {
  // Macro-continental scale for distinct oceans, archipelagos, plains, and mountain ranges
  const continent = fbm2D(x * 0.0011, z * 0.0011, seed + 13, 3);
  const archipelago = ridged2D(x * 0.0022 + 5.2, z * 0.0022 - 3.1, seed + 31, 3);

  const warpX = fbm2D(x * 0.0028, z * 0.0028, seed + 17, 3) * 42;
  const warpZ = fbm2D(x * 0.0028 + 11.3, z * 0.0028 - 7.1, seed + 53, 3) * 42;

  const wx = (x + warpX) * 0.0048;
  const wz = (z + warpZ) * 0.0048;

  const detail = fbm2D(wx, wz, seed + 101, 5);
  const ridge = ridged2D(wx * 1.25, wz * 1.25, seed + 307, 4);
  const moisture = Math.min(1, Math.max(0, fbm2D(x * 0.0026, z * 0.0026, seed + 709, 3) * 0.5 + 0.5));
  const heat = Math.min(1, Math.max(0, fbm2D(x * 0.0022 + 4.1, z * 0.0022 - 2.7, seed + 911, 3) * 0.5 + 0.5));

  // Combine continental shelves + jagged alpine mountain peaks + island chains
  const mountainMask = Math.max(0, Math.min(1, (continent + 0.25) * 1.35));
  const alpineBoost = Math.pow(ridge, 2.0) * 58 * Math.max(0, Math.min(1.25, continent + 0.28));
  const islandBoost = continent < -0.08 ? (archipelago * archipelago * 14 - 4.0) : 0;
  let height = continent * 18 + detail * 15 + ridge * ridge * 40 * mountainMask + alpineBoost + islandBoost - 0.8;

  // Flat canyon mesas / plateaus in warm dry regions
  if (moisture < 0.45 && height > 2.5 && height < 28) {
    const stepSize = 4.2;
    const terrace = Math.floor(height / stepSize) * stepSize + ((height % stepSize) / stepSize) ** 2.6 * stepSize;
    const blend = Math.min(1, (0.45 - moisture) * 3.0);
    height = height * (1 - blend * 0.65) + terrace * (blend * 0.65);
  }

  // Deepen sea basins into coastal shelves -> deep reefs -> abyssal basins -> extreme hadal chasms
  if (height < 0) {
    height *= 1.85;
    if (height < -3.5) {
      const deepFactor = smoothstep01(-3.5, -14.5, height);
      const abyssNoise = ridged2D(x * 0.0018 - 6.4, z * 0.0018 + 3.9, seed + 509, 3);
      const trench = Math.pow(Math.max(0, 1.0 - abyssNoise), 2.0);
      height -= deepFactor * (11.0 + trench * 19.0);

      // Select hadal sinkholes and deep ocean chasms plunging down to ~-75m..-88m
      const hadalRegion = smoothstep01(0.14, 0.52, fbm2D(x * 0.0009 + 9.1, z * 0.0009 - 4.7, seed + 613, 2));
      const hadalCleft = Math.pow(Math.max(0, 1.0 - ridged2D(x * 0.0023 + 2.3, z * 0.0023 - 8.1, seed + 739, 3)), 2.2);
      height -= deepFactor * hadalRegion * (14.0 + hadalCleft * 34.0);
    }
  }

  let biome: BiomeId = 'meadow';
  if (height < 2.2) {
    biome = 'tidal';
  } else if (height > 23 || (height > 15 && ridge > 0.68)) {
    biome = 'basalt';
  } else if (moisture < 0.44 || heat > 0.64) {
    biome = 'canyon';
  } else if (moisture > 0.56 && height > 4.2 && height < 22) {
    biome = 'forest';
  } else {
    biome = 'meadow';
  }

  return { height, moisture, heat, biome };
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Signed rock density using a pre-sampled column surface height (`> 0` solid rock, `<= 0` air/cave).
 * Caves carve 3D winding tunnels and deep chambers inside hills & mountains while keeping low plains
 * and underwater seafloors sealed.
 */
export function sampleTerrainDensityFromHeight(
  x: number,
  y: number,
  z: number,
  surfaceH: number,
  seed: number,
  precomputedMouth?: number,
): number {
  const base = surfaceH - y;
  if (y > surfaceH + 1.5) return base;

  // --- Underwater sea caves & grottoes in deeper ocean regions ---
  if (surfaceH < WATER_LEVEL - 3.5) {
    if (y > surfaceH + 0.5 || y < surfaceH - 20.0) return base;
    const seaDepthMask = smoothstep01(WATER_LEVEL - 3.5, WATER_LEVEL - 7.5, surfaceH);
    const bedFloorSeal = smoothstep01(surfaceH - 18.5, surfaceH - 13.5, y);
    if (bedFloorSeal <= 0) return Math.max(base, surfaceH - 17.5 - y);

    const roofDepth = surfaceH - y;
    const seaMouthN = precomputedMouth ?? fbm2D(x * 0.017, z * 0.017, seed + 2503, 2);
    const seaMouth = smoothstep01(0.22, 0.42, seaMouthN);
    const seaRoofGate = Math.max(smoothstep01(3.8, 7.2, roofDepth), seaMouth * smoothstep01(0.0, 2.2, roofDepth));
    if (seaRoofGate <= 0) return base;

    const u1 = noise3D(x * 0.022, y * 0.075, z * 0.022, seed + 1601);
    const u2 = noise3D(x * 0.022 + 11.4, y * 0.075 - 5.7, z * 0.022 + 9.2, seed + 1811);
    const uDist = Math.hypot(u1, u2);
    const uTunnel = Math.max(0, 0.34 - uDist) * 34.0;
    const uVault = Math.max(0, noise3D(x * 0.016, y * 0.055, z * 0.016, seed + 2113) - 0.28) * 20.0 * smoothstep01(4.2, 8.0, roofDepth);
    return base - (uTunnel + uVault) * seaDepthMask * bedFloorSeal * seaRoofGate;
  }

  // --- Land & mountain caves: wide roofed caverns inside mountains (no narrow hillside slits) ---
  if (surfaceH < 9.0) return base;

  const floorSeal = smoothstep01(WATER_LEVEL + 1.0, WATER_LEVEL + 3.6, y);
  if (floorSeal <= 0) {
    return Math.max(base, WATER_LEVEL + 1.6 - y);
  }

  const roofDepth = surfaceH - y;
  const mountainMass = smoothstep01(9.0, 16.5, surfaceH);
  // Open broad cave mouths only at lower flanks of taller mountains/hills, never slashing peaks or flat hills
  const flankMouthBand = smoothstep01(3.2, 6.0, y) * (1.0 - smoothstep01(11.5, 16.5, y));
  const landMouthN = precomputedMouth ?? fbm2D(x * 0.013, z * 0.013, seed + 1907, 2);
  const mouthOpen =
    smoothstep01(0.28, 0.48, landMouthN) *
    flankMouthBand *
    smoothstep01(0.0, 2.0, roofDepth);
  const roofGate = Math.max(smoothstep01(5.8, 10.0, roofDepth), mouthOpen);
  if (roofGate <= 0) return base;

  // Wide gently-sloped multi-level arches inside mountain massifs
  const c1 = noise3D(x * 0.017, y * 0.065, z * 0.017, seed + 503);
  const c2 = noise3D(x * 0.017 + 17.3, y * 0.065 - 9.1, z * 0.017 + 13.7, seed + 809);
  const tunnelDist = Math.hypot(c1, c2);
  const tunnelCarve = Math.max(0, 0.37 - tunnelDist) * 40.0;

  // Broad deep subterranean caverns strictly beneath >= 6.5m rock roofs
  const deepRoof = smoothstep01(6.5, 12.0, roofDepth);
  const vault = noise3D(x * 0.013, y * 0.045, z * 0.013, seed + 1201);
  const vaultCarve = Math.max(0, vault - 0.25) * 26.0 * deepRoof;

  const carve = (tunnelCarve + vaultCarve) * mountainMass * floorSeal * roofGate;
  return base - carve;
}

/** Full 3D rock density at world `(x, y, z)` (`> 0` is solid ground/rock, `<= 0` is open air/cave). */
export function sampleTerrainDensity(x: number, y: number, z: number, seed: number): number {
  const surfaceH = sampleTerrain(x, z, seed).height;
  return sampleTerrainDensityFromHeight(x, y, z, surfaceH, seed);
}

/** Outward air-pointing surface normal `(nx, ny, nz)` of the 3D terrain density field. */
export function sampleTerrainDensityGradient(
  x: number,
  y: number,
  z: number,
  seed: number,
  eps = 0.55,
): { nx: number; ny: number; nz: number; gradMag: number } {
  const dx = sampleTerrainDensity(x - eps, y, z, seed) - sampleTerrainDensity(x + eps, y, z, seed);
  const dy = sampleTerrainDensity(x, y - eps, z, seed) - sampleTerrainDensity(x, y + eps, z, seed);
  const dz = sampleTerrainDensity(x, y, z - eps, seed) - sampleTerrainDensity(x, y, z + eps, seed);
  const span = 2 * eps;
  const gx = dx / span;
  const gy = dy / span;
  const gz = dz / span;
  const gradMag = Math.hypot(gx, gy, gz) || 1;
  return {
    nx: gx / gradMag,
    ny: gy / gradMag,
    nz: gz / gradMag,
    gradMag,
  };
}

export interface TerrainHit {
  x: number;
  y: number;
  z: number;
  dist: number;
  nx: number;
  ny: number;
  nz: number;
}

/** Raycasts against the 3D terrain + cave + mountain SDF using adaptive marching + binary refinement. */
export function raycastTerrain(
  origin: [number, number, number],
  dir: [number, number, number],
  maxDist: number,
  seed: number,
): TerrainHit | null {
  let prevT = 0;
  const step = 0.9;
  for (let t = 0.5; t <= maxDist; t += step) {
    const px = origin[0] + dir[0] * t;
    const py = origin[1] + dir[1] * t;
    const pz = origin[2] + dir[2] * t;
    if (sampleTerrainDensity(px, py, pz, seed) > 0) {
      let lo = prevT;
      let hi = t;
      for (let it = 0; it < 6; it++) {
        const mid = (lo + hi) * 0.5;
        const mx = origin[0] + dir[0] * mid;
        const my = origin[1] + dir[1] * mid;
        const mz = origin[2] + dir[2] * mid;
        if (sampleTerrainDensity(mx, my, mz, seed) > 0) hi = mid;
        else lo = mid;
      }
      const hitDist = (lo + hi) * 0.5;
      const hx = origin[0] + dir[0] * hitDist;
      const hy = origin[1] + dir[1] * hitDist;
      const hz = origin[2] + dir[2] * hitDist;
      const g = sampleTerrainDensityGradient(hx, hy, hz, seed);
      return { x: hx, y: hy, z: hz, dist: hitDist, nx: g.nx, ny: g.ny, nz: g.nz };
    }
    prevT = t;
  }
  return null;
}

export function sampleTerrainNormal(x: number, z: number, seed: number): [number, number, number] {
  const eps = 0.65;
  const hL = sampleTerrain(x - eps, z, seed).height;
  const hR = sampleTerrain(x + eps, z, seed).height;
  const hD = sampleTerrain(x, z - eps, seed).height;
  const hU = sampleTerrain(x, z + eps, seed).height;

  const nx = hL - hR;
  const ny = 2 * eps;
  const nz = hD - hU;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

/** Finds a pleasant dry starting point near world origin. */
export function findSpawnPoint(seed: number): { x: number; y: number; z: number } {
  let bestX = 0;
  let bestZ = 0;
  let bestScore = -Infinity;

  for (let r = 0; r <= 180; r += 14) {
    const steps = r === 0 ? 1 : 14;
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      const s = sampleTerrain(x, z, seed);
      if (s.height >= 2.5 && s.height <= 15) {
        const score = 10 - Math.abs(s.height - 6.5) - r * 0.025;
        if (score > bestScore) {
          bestScore = score;
          bestX = x;
          bestZ = z;
        }
      }
    }
  }

  const finalSample = sampleTerrain(bestX, bestZ, seed);
  return {
    x: bestX,
    y: Math.max(WATER_LEVEL + 1.5, finalSample.height),
    z: bestZ,
  };
}
