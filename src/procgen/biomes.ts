import { fbm2D, ridged2D } from './noise';

export type BiomeId = 'tidal' | 'meadow' | 'canyon' | 'basalt';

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
    description: 'Bioluminescent silt flats and shallow coastal basins.',
    accentColor: '#38e8d6',
    fogTint: [0.46, 0.72, 0.78],
  },
  meadow: {
    id: 'meadow',
    name: 'Spore Meadow',
    description: 'Humid basins carpeted in drifting fungal flora.',
    accentColor: '#6ef28b',
    fogTint: [0.48, 0.68, 0.66],
  },
  canyon: {
    id: 'canyon',
    name: 'Ochre Terraces',
    description: 'Sun-baked sandstone plateaus carved by ancient winds.',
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
  const scale = 0.0052;
  const warpX = fbm2D(x * 0.003, z * 0.003, seed + 17, 3) * 38;
  const warpZ = fbm2D(x * 0.003 + 11.3, z * 0.003 - 7.1, seed + 53, 3) * 38;

  const wx = (x + warpX) * scale;
  const wz = (z + warpZ) * scale;

  const base = fbm2D(wx, wz, seed + 101, 5);
  const ridge = ridged2D(wx * 1.15, wz * 1.15, seed + 307, 4);
  const moisture = Math.min(1, Math.max(0, fbm2D(x * 0.0035, z * 0.0035, seed + 709, 3) * 0.5 + 0.5));
  const heat = Math.min(1, Math.max(0, fbm2D(x * 0.0028 + 4.1, z * 0.0028 - 2.7, seed + 911, 3) * 0.5 + 0.5));

  // Blend rolling hills with sharp mountain ridges
  const mountainMask = Math.max(0, Math.min(1, (base + 0.15) * 1.4));
  let height = base * 22 + ridge * ridge * 36 * mountainMask - 1.5;

  // Deepen submerged basins so aquatic ecosystems have room to swim
  if (height < 0) {
    height *= 1.75;
  }

  // Gentle plateau terracing in dry mid-elevations
  if (moisture < 0.48 && height > 2 && height < 24) {
    const terrace = Math.floor(height / 3.5) * 3.5 + ((height % 3.5) / 3.5) ** 2 * 3.5;
    const blend = Math.min(1, (0.48 - moisture) * 3.2);
    height = height * (1 - blend * 0.55) + terrace * (blend * 0.55);
  }

  let biome: BiomeId = 'meadow';
  if (height < 2.4) {
    biome = 'tidal';
  } else if (height > 20 || (height > 14 && ridge > 0.66)) {
    biome = 'basalt';
  } else if (moisture < 0.46 || heat > 0.62) {
    biome = 'canyon';
  } else {
    biome = 'meadow';
  }

  return { height, moisture, heat, biome };
}

export function sampleTerrainNormal(x: number, z: number, seed: number): [number, number, number] {
  const eps = 0.6;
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

  for (let r = 0; r <= 120; r += 12) {
    const steps = r === 0 ? 1 : 12;
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      const s = sampleTerrain(x, z, seed);
      // Prefer dry land around height 3..11 not too steep
      if (s.height >= 2.5 && s.height <= 14) {
        const score = 10 - Math.abs(s.height - 6.5) - r * 0.03;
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
