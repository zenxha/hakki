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

  // Combine continental shelves + jagged ridges + island chains
  const mountainMask = Math.max(0, Math.min(1, (continent + 0.25) * 1.35));
  const islandBoost = continent < -0.08 ? (archipelago * archipelago * 14 - 4.0) : 0;
  let height = continent * 18 + detail * 15 + ridge * ridge * 40 * mountainMask + islandBoost - 0.8;

  // Flat canyon mesas / plateaus in warm dry regions
  if (moisture < 0.45 && height > 2.5 && height < 28) {
    const stepSize = 4.2;
    const terrace = Math.floor(height / stepSize) * stepSize + ((height % stepSize) / stepSize) ** 2.6 * stepSize;
    const blend = Math.min(1, (0.45 - moisture) * 3.0);
    height = height * (1 - blend * 0.65) + terrace * (blend * 0.65);
  }

  // Deepen sea basins for rich underwater reefs & trenches
  if (height < 0) {
    height *= 1.85;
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
