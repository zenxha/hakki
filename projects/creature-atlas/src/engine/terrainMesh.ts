import {
  sampleTerrain,
  sampleTerrainDensityFromHeight,
  WATER_LEVEL,
} from '../procgen/biomes';
import { type CaveSystem, getCavesInBounds } from '../procgen/caves';
import { createIndexBuffer, createVertexBuffer } from './gpu';

export const CHUNK_SIZE = 96;
export const CHUNK_SUBDIVS = 44;
export const WATER_SUBDIVS = 72;
export const WATER_HALF_SPAN = 190;

export interface TerrainChunkGpu {
  key: string;
  cx: number;
  cz: number;
  vertexBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  indexCount: number;
}

const CUBE_EDGES: ReadonlyArray<[number, number]> = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

const CUBE_CORNERS: ReadonlyArray<[number, number, number]> = [
  [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
  [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
];

/**
 * Builds a watertight 3D Surface Nets chunk mesh supporting steep mountain peaks,
 * cliff overhangs, and multi-level walkable cave tunnels/chambers.
 */
export function buildTerrainChunk(
  device: GPUDevice,
  cx: number,
  cz: number,
  worldSeed: number,
): TerrainChunkGpu {
  const N = 48;
  const cellXZ = CHUNK_SIZE / N; // 2.0m horizontal grid
  const cellY = 1.5;             // 1.5m vertical resolution
  const gridG = N + 2;           // corner samples 0..N+1 -> N+1 cells 0..N per axis
  const cellsXZ = N + 1;

  const originX = cx * CHUNK_SIZE;
  const originZ = cz * CHUNK_SIZE;

  // Pre-sample 2D column terrain attributes across corner grid
  const colSample = new Array<ReturnType<typeof sampleTerrain>>(gridG * gridG);
  let minH = Infinity;
  let maxH = -Infinity;
  for (let gz = 0; gz < gridG; gz++) {
    const wz = originZ + gz * cellXZ;
    for (let gx = 0; gx < gridG; gx++) {
      const wx = originX + gx * cellXZ;
      const s = sampleTerrain(wx, wz, worldSeed);
      colSample[gz * gridG + gx] = s;
      if (s.height < minH) minH = s.height;
      if (s.height > maxH) maxH = s.height;
    }
  }

  // Pre-gather all procedural caves overlapping this chunk's corner grid
  const chunkMaxX = originX + (gridG - 1) * cellXZ;
  const chunkMaxZ = originZ + (gridG - 1) * cellXZ;
  const chunkCaves = getCavesInBounds(originX, chunkMaxX, originZ, chunkMaxZ, worldSeed);

  // Extend Y floor deep enough beneath lowest terrain AND any overlapping cave floor
  let minBand = Math.min(minH, WATER_LEVEL - 4) - 4;
  for (let i = 0; i < chunkCaves.length; i++) {
    const cMinY = chunkCaves[i].minY - 3.5;
    if (cMinY < minBand) minBand = cMinY;
  }
  minBand = Math.max(-116, minBand);
  const yFloor = Math.floor(minBand / cellY) * cellY;
  const yCeil = Math.ceil((maxH + 4) / cellY) * cellY;
  const nyCorners = Math.max(4, Math.round((yCeil - yFloor) / cellY) + 1);
  const nyCells = nyCorners - 1;

  // Sample 3D density across grid corners
  const densities = new Float32Array(gridG * nyCorners * gridG);
  const cornerIdx = (gx: number, gy: number, gz: number) => (gy * gridG + gz) * gridG + gx;
  const colCaves: CaveSystem[] = [];

  for (let gz = 0; gz < gridG; gz++) {
    const wz = originZ + gz * cellXZ;
    for (let gx = 0; gx < gridG; gx++) {
      const wx = originX + gx * cellXZ;
      const surfH = colSample[gz * gridG + gx].height;
      colCaves.length = 0;
      for (let i = 0; i < chunkCaves.length; i++) {
        const s = chunkCaves[i];
        if (wx >= s.minX && wx <= s.maxX && wz >= s.minZ && wz <= s.maxZ) {
          colCaves.push(s);
        }
      }
      if (colCaves.length === 0) {
        for (let gy = 0; gy < nyCorners; gy++) {
          densities[cornerIdx(gx, gy, gz)] = surfH - (yFloor + gy * cellY);
        }
      } else {
        for (let gy = 0; gy < nyCorners; gy++) {
          const wy = yFloor + gy * cellY;
          densities[cornerIdx(gx, gy, gz)] = sampleTerrainDensityFromHeight(wx, wy, wz, surfH, worldSeed, colCaves);
        }
      }
    }
  }

  const cellVert = new Int32Array(cellsXZ * nyCells * cellsXZ).fill(-1);
  const cellIndex = (ix: number, iy: number, iz: number) => (iy * cellsXZ + iz) * cellsXZ + ix;
  const verts: number[] = [];

  for (let iy = 0; iy < nyCells; iy++) {
    const baseY = yFloor + iy * cellY;
    for (let iz = 0; iz < cellsXZ; iz++) {
      const baseZ = originZ + iz * cellXZ;
      for (let ix = 0; ix < cellsXZ; ix++) {
        const baseX = originX + ix * cellXZ;
        let mask = 0;
        const cD: number[] = [0, 0, 0, 0, 0, 0, 0, 0];
        for (let c = 0; c < 8; c++) {
          const [dx, dy, dz] = CUBE_CORNERS[c];
          const d = densities[cornerIdx(ix + dx, iy + dy, iz + dz)];
          cD[c] = d;
          if (d > 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;

        let sx = 0;
        let sy = 0;
        let sz = 0;
        let crossings = 0;
        for (let e = 0; e < 12; e++) {
          const [a, b] = CUBE_EDGES[e];
          const da = cD[a];
          const db = cD[b];
          if ((da > 0) === (db > 0)) continue;
          const denom = da - db;
          const t = Math.abs(denom) > 1e-6 ? da / denom : 0.5;
          const ca = CUBE_CORNERS[a];
          const cb = CUBE_CORNERS[b];
          sx += ca[0] + (cb[0] - ca[0]) * t;
          sy += ca[1] + (cb[1] - ca[1]) * t;
          sz += ca[2] + (cb[2] - ca[2]) * t;
          crossings++;
        }

        const fx = sx / crossings;
        const fy = sy / crossings;
        const fz = sz / crossings;
        const vx = baseX + fx * cellXZ;
        const vy = baseY + fy * cellY;
        const vz = baseZ + fz * cellXZ;

        const gxN = ((cD[0] + cD[2] + cD[4] + cD[6]) - (cD[1] + cD[3] + cD[5] + cD[7])) / (4 * cellXZ);
        const gyN = ((cD[0] + cD[1] + cD[4] + cD[5]) - (cD[2] + cD[3] + cD[6] + cD[7])) / (4 * cellY);
        const gzN = ((cD[0] + cD[1] + cD[2] + cD[3]) - (cD[4] + cD[5] + cD[6] + cD[7])) / (4 * cellXZ);
        const gLen = Math.hypot(gxN, gyN, gzN) || 1;
        const nx = gxN / gLen;
        const ny = gyN / gLen;
        const nz = gzN / gLen;
        const c00 = colSample[iz * gridG + ix];
        const c10 = colSample[iz * gridG + (ix + 1)];
        const c01 = colSample[(iz + 1) * gridG + ix];
        const c11 = colSample[(iz + 1) * gridG + (ix + 1)];
        const interpSurfH =
          (c00.height * (1 - fx) + c10.height * fx) * (1 - fz) +
          (c01.height * (1 - fx) + c11.height * fx) * fz;
        const biomeNum =
          c00.biome === 'tidal'
            ? 0
            : c00.biome === 'meadow'
              ? 1
              : c00.biome === 'forest'
                ? 2
                : c00.biome === 'canyon'
                  ? 3
                  : 4;
        const caveFactor = Math.max(0, Math.min(1, (interpSurfH - vy - 1.2) / 4.2));

        const vIdx = verts.length / 10;
        cellVert[cellIndex(ix, iy, iz)] = vIdx;
        verts.push(vx, vy, vz, nx, ny, nz, c00.moisture, c00.heat, biomeNum, caveFactor);
      }
    }
  }

  const indices: number[] = [];
  const pushQuad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (!flip) {
      indices.push(a, b, c, a, c, d);
    } else {
      indices.push(a, d, c, a, c, b);
    }
  };

  // X-edges: shared by cells (ix, iy-1..iy, iz-1..iz)
  for (let iy = 1; iy < nyCells; iy++) {
    for (let iz = 1; iz < cellsXZ; iz++) {
      for (let ix = 0; ix < N; ix++) {
        const dA = densities[cornerIdx(ix, iy, iz)];
        const dB = densities[cornerIdx(ix + 1, iy, iz)];
        if ((dA > 0) === (dB > 0)) continue;
        pushQuad(
          cellVert[cellIndex(ix, iy - 1, iz - 1)],
          cellVert[cellIndex(ix, iy, iz - 1)],
          cellVert[cellIndex(ix, iy, iz)],
          cellVert[cellIndex(ix, iy - 1, iz)],
          dA <= 0,
        );
      }
    }
  }

  // Y-edges: shared by cells (ix-1..ix, iy, iz-1..iz)
  for (let iy = 0; iy < nyCells - 1; iy++) {
    for (let iz = 1; iz < cellsXZ; iz++) {
      for (let ix = 1; ix < cellsXZ; ix++) {
        const dA = densities[cornerIdx(ix, iy, iz)];
        const dB = densities[cornerIdx(ix, iy + 1, iz)];
        if ((dA > 0) === (dB > 0)) continue;
        pushQuad(
          cellVert[cellIndex(ix - 1, iy, iz - 1)],
          cellVert[cellIndex(ix - 1, iy, iz)],
          cellVert[cellIndex(ix, iy, iz)],
          cellVert[cellIndex(ix, iy, iz - 1)],
          dA <= 0,
        );
      }
    }
  }

  // Z-edges: shared by cells (ix-1..ix, iy-1..iy, iz)
  for (let iy = 1; iy < nyCells; iy++) {
    for (let iz = 0; iz < N; iz++) {
      for (let ix = 1; ix < cellsXZ; ix++) {
        const dA = densities[cornerIdx(ix, iy, iz)];
        const dB = densities[cornerIdx(ix, iy, iz + 1)];
        if ((dA > 0) === (dB > 0)) continue;
        pushQuad(
          cellVert[cellIndex(ix - 1, iy - 1, iz)],
          cellVert[cellIndex(ix, iy - 1, iz)],
          cellVert[cellIndex(ix, iy, iz)],
          cellVert[cellIndex(ix - 1, iy, iz)],
          dA <= 0,
        );
      }
    }
  }

  const finalVerts = new Float32Array(verts.length > 0 ? verts : [originX, 0, originZ, 0, 1, 0, 0.5, 0.5, 1, 0]);
  const finalIdx = new Uint32Array(indices);

  return {
    key: `${cx},${cz}`,
    cx,
    cz,
    vertexBuffer: createVertexBuffer(device, finalVerts),
    indexBuffer: createIndexBuffer(device, finalIdx),
    indexCount: finalIdx.length,
  };
}

export function buildWaterVertices(
  worldSeed: number,
  centerX: number,
  centerZ: number,
  halfSpan = WATER_HALF_SPAN,
  subdivs = WATER_SUBDIVS,
): Float32Array<ArrayBuffer> {
  const vertsPerSide = subdivs + 1;
  const vertices = new Float32Array(new ArrayBuffer(vertsPerSide * vertsPerSide * 4 * 4)); // x, y, z, depth
  const step = (halfSpan * 2) / subdivs;

  for (let z = 0; z <= subdivs; z++) {
    for (let x = 0; x <= subdivs; x++) {
      const wx = centerX - halfSpan + x * step;
      const wz = centerZ - halfSpan + z * step;
      const h = sampleTerrain(wx, wz, worldSeed).height;
      const i = (z * vertsPerSide + x) * 4;
      vertices[i] = wx;
      vertices[i + 1] = WATER_LEVEL;
      vertices[i + 2] = wz;
      vertices[i + 3] = WATER_LEVEL - h;
    }
  }
  return vertices;
}

export function buildWaterPlane(
  device: GPUDevice,
  worldSeed: number,
  halfSpan = WATER_HALF_SPAN,
  subdivs = WATER_SUBDIVS,
): {
  vertexBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  indexCount: number;
} {
  const vertsPerSide = subdivs + 1;
  const vertices = buildWaterVertices(worldSeed, 0, 0, halfSpan, subdivs);

  const indices = new Uint16Array(subdivs * subdivs * 6);
  let ptr = 0;
  for (let z = 0; z < subdivs; z++) {
    for (let x = 0; x < subdivs; x++) {
      const a = z * vertsPerSide + x;
      const b = a + 1;
      const c = a + vertsPerSide;
      const d = c + 1;
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  return {
    vertexBuffer: createVertexBuffer(device, vertices),
    indexBuffer: createIndexBuffer(device, indices),
    indexCount: indices.length,
  };
}
