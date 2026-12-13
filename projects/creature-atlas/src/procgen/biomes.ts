import {
  type CaveSystem,
  evaluateCavesListSDF,
  getCavesInBounds,
  getCavesNearPoint,
  smin,
} from './caves';
import { fbm2D, ridged2D } from './noise';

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

export interface TerrainCrater {
  x: number;
  y: number;
  z: number;
  radius: number;
  depth: number;
  rimHeight: number;
}

let activeCraters: TerrainCrater[] = [];

export function addTerrainCrater(crater: TerrainCrater): TerrainCrater | null {
  activeCraters.push(crater);
  if (activeCraters.length > 64) {
    return activeCraters.shift() ?? null;
  }
  return null;
}

export function setTerrainCraters(craters: readonly TerrainCrater[]): void {
  activeCraters = craters.map((c) => ({ ...c }));
}

export function getTerrainCraters(): readonly TerrainCrater[] {
  return activeCraters;
}

export function clearTerrainCraters(): void {
  activeCraters = [];
}

/** True if `(x, z)` lies inside any nuclear crater's scorched flora-clearing radius. */
export function isPointInCraterBlast(x: number, z: number, radiusMult = 1.16): boolean {
  for (let i = 0; i < activeCraters.length; i++) {
    const c = activeCraters[i];
    const r = c.radius * radiusMult;
    const dx = x - c.x;
    const dz = z - c.z;
    if (dx * dx + dz * dz <= r * r) return true;
  }
  return false;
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
  let moisture = Math.min(1, Math.max(0, fbm2D(x * 0.0026, z * 0.0026, seed + 709, 3) * 0.5 + 0.5));
  let heat = Math.min(1, Math.max(0, fbm2D(x * 0.0022 + 4.1, z * 0.0022 - 2.7, seed + 911, 3) * 0.5 + 0.5));

  // Combine continental shelves + jagged alpine mountain peaks + smooth ocean island chains
  const mountainMask = Math.max(0, Math.min(1, (continent + 0.25) * 1.35));
  const alpineBoost = Math.pow(ridge, 2.0) * 58 * Math.max(0, Math.min(1.25, continent + 0.28));
  const islandMask = smoothstep01(-0.04, -0.22, continent);
  const islandBoost = islandMask * (archipelago * archipelago * 14 - 4.0);
  let height = continent * 18 + detail * 15 + ridge * ridge * 40 * mountainMask + alpineBoost + islandBoost - 0.8;

  // Flat canyon mesas / plateaus in warm dry regions (smoothly faded at elevation & moisture boundaries)
  if (moisture < 0.45 && height > 2.0 && height < 31) {
    const stepSize = 4.2;
    const frac = (((height % stepSize) + stepSize) % stepSize) / stepSize;
    const smoothFrac = frac * frac * (3 - 2 * frac);
    const terrace = Math.floor(height / stepSize) * stepSize + (frac * 0.25 + smoothFrac * smoothFrac * 0.75) * stepSize;
    const moistBlend = smoothstep01(0.45, 0.15, moisture);
    const heightFade = smoothstep01(2.0, 5.5, height) * smoothstep01(31.0, 26.0, height);
    const blend = moistBlend * heightFade * 0.65;
    height = height * (1 - blend) + terrace * blend;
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

  // Apply nuclear crater leveling, bowl excavation, scorched basalt interior, and raised ejecta rim
  if (activeCraters.length > 0) {
    for (let i = 0; i < activeCraters.length; i++) {
      const c = activeCraters[i];
      const maxR = c.radius * 1.48;
      const dx = x - c.x;
      const dz = z - c.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= maxR * maxR) continue;
      const u = Math.sqrt(d2) / Math.max(0.1, c.radius);
      const floorY = Math.max(-85, c.y - c.depth);
      const bowlWall = 1.0 - smoothstep01(0.56, 1.02, u);
      const levelBlend = 1.0 - smoothstep01(0.52, 1.08, u);
      const targetH = Math.min(height, floorY + (1.0 - bowlWall) * c.depth);
      height = height * (1.0 - levelBlend) + targetH * levelBlend;

      // Raised blast rim around crater lip
      if (u > 0.78 && u < 1.46) {
        const rimT = (u - 1.08) / 0.17;
        height += Math.exp(-rimT * rimT) * c.rimHeight;
      }

      // Charred scorched volcanic floor inside crater
      if (u < 0.96) {
        biome = 'basalt';
        moisture = Math.min(moisture, 0.12);
        heat = Math.max(heat, 0.78);
      }
    }
  }

  return { height, moisture, heat, biome };
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Returns a smoothly blended biome fog/sky tint based on continuous elevation, moisture, and heat
 * (matching terrain.wgsl's smooth biome blending so atmosphere transitions seamlessly across borders).
 */
export function sampleBlendedFogTint(sample: TerrainSample): [number, number, number] {
  const h = sample.height;
  const forcedBasalt = sample.biome === 'basalt' ? 1.0 : 0.0;
  const wTidal = (1.0 - smoothstep01(1.2, 4.2, h)) * (1.0 - forcedBasalt);
  const wBasalt = Math.max(smoothstep01(16.5, 24.5, h), forcedBasalt);
  const dryWeight = smoothstep01(0.54, 0.32, sample.moisture) + smoothstep01(0.56, 0.72, sample.heat) * 0.6;
  const wCanyon = Math.max(0, Math.min(1, dryWeight)) * (1.0 - wTidal) * (1.0 - wBasalt);
  const lushRem = Math.max(0, 1.0 - wTidal - wBasalt - wCanyon);
  const wForest = lushRem * smoothstep01(0.50, 0.66, sample.moisture) * smoothstep01(3.0, 6.2, h);
  const wMeadow = Math.max(0, lushRem - wForest);

  const sum = wTidal + wBasalt + wCanyon + wForest + wMeadow || 1;
  const t = BIOMES.tidal.fogTint;
  const b = BIOMES.basalt.fogTint;
  const c = BIOMES.canyon.fogTint;
  const f = BIOMES.forest.fogTint;
  const m = BIOMES.meadow.fogTint;

  return [
    (t[0] * wTidal + b[0] * wBasalt + c[0] * wCanyon + f[0] * wForest + m[0] * wMeadow) / sum,
    (t[1] * wTidal + b[1] * wBasalt + c[1] * wCanyon + f[1] * wForest + m[1] * wMeadow) / sum,
    (t[2] * wTidal + b[2] * wBasalt + c[2] * wCanyon + f[2] * wForest + m[2] * wMeadow) / sum,
  ];
}

/**
 * Signed rock density using a pre-sampled column surface height (`> 0` solid rock, `<= 0` air/cave).
 * Combines the surface heightfield with procedural cave structure presets via smooth CSG subtraction
 * (`smin`), preserving metric signed-distance behavior and crisp, walkable entrances everywhere.
 */
export function sampleTerrainDensityFromHeight(
  x: number,
  y: number,
  z: number,
  surfaceH: number,
  seed: number,
  precomputedCaves?: readonly CaveSystem[],
): number {
  const base = surfaceH - y;
  if (y > surfaceH + 2.0) return base;
  if (y < -112) return Math.max(base, -110 - y);

  const caves = precomputedCaves ?? getCavesNearPoint(x, z, seed);
  if (caves.length === 0) return base;

  const caveVoid = evaluateCavesListSDF(x, y, z, caves);
  if (caveVoid >= base + 0.85) return base;

  return smin(base, caveVoid, 0.85);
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
  eps = 0.28,
): { nx: number; ny: number; nz: number; gradMag: number } {
  const caves = getCavesInBounds(x - eps, x + eps, z - eps, z + eps, seed);
  const hCenter = sampleTerrain(x, z, seed).height;
  const hXm = sampleTerrain(x - eps, z, seed).height;
  const hXp = sampleTerrain(x + eps, z, seed).height;
  const hZm = sampleTerrain(x, z - eps, seed).height;
  const hZp = sampleTerrain(x, z + eps, seed).height;

  const dx =
    sampleTerrainDensityFromHeight(x - eps, y, z, hXm, seed, caves) -
    sampleTerrainDensityFromHeight(x + eps, y, z, hXp, seed, caves);
  const dy =
    sampleTerrainDensityFromHeight(x, y - eps, z, hCenter, seed, caves) -
    sampleTerrainDensityFromHeight(x, y + eps, z, hCenter, seed, caves);
  const dz =
    sampleTerrainDensityFromHeight(x, y, z - eps, hZm, seed, caves) -
    sampleTerrainDensityFromHeight(x, y, z + eps, hZp, seed, caves);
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

/** Raycasts against the 3D terrain + cave + mountain SDF using adaptive stepping + binary refinement. */
export function raycastTerrain(
  origin: [number, number, number],
  dir: [number, number, number],
  maxDist: number,
  seed: number,
): TerrainHit | null {
  let prevT = 0;
  let t = 0.35;
  while (t <= maxDist) {
    const px = origin[0] + dir[0] * t;
    const py = origin[1] + dir[1] * t;
    const pz = origin[2] + dir[2] * t;
    const d = sampleTerrainDensity(px, py, pz, seed);
    if (d > 0) {
      let lo = prevT;
      let hi = t;
      for (let it = 0; it < 7; it++) {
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
    t += Math.max(0.42, Math.min(1.8, -d * 0.62));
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
      if (
        s.height >= 2.5 &&
        s.height <= 15 &&
        sampleTerrainDensityFromHeight(x, s.height - 0.8, z, s.height, seed) > 0.25
      ) {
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
