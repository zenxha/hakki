import {
  sampleTerrain,
  sampleTerrainDensityFromHeight,
  WATER_LEVEL,
} from '../procgen/biomes';
import { type CaveSystem, getCavesInBounds } from '../procgen/caves';
import { createIndexBuffer, createVertexBuffer } from './gpu';

export const CHUNK_SIZE = 96;
export const CHUNK_SUBDIVS = 44;
export const WATER_SUBDIVS = 48;
export const WATER_HALF_SPAN = 190;

export interface TerrainChunkData {
  key: string;
  cx: number;
  cz: number;
  vertices: Float32Array<ArrayBuffer>;
  indices: Uint32Array<ArrayBuffer>;
}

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
 * Pure-CPU Surface Nets terrain chunk builder (safe to run inside a Web Worker).
 * Supports steep mountain peaks, cliff overhangs, and multi-level walkable cave tunnels/chambers.
 */
export function buildTerrainChunkData(
  cx: number,
  cz: number,
  worldSeed: number,
): TerrainChunkData {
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

  // Sample 3D density across grid corners (skipping cave SDF outside each column's cave Y-span)
  const sliceStride = gridG * gridG;
  const densities = new Float32Array(gridG * nyCorners * gridG);
  const colCaves: CaveSystem[] = [];

  for (let gz = 0; gz < gridG; gz++) {
    const wz = originZ + gz * cellXZ;
    const rowOff = gz * gridG;
    for (let gx = 0; gx < gridG; gx++) {
      const wx = originX + gx * cellXZ;
      const surfH = colSample[rowOff + gx].height;
      colCaves.length = 0;
      let caveMinY = Infinity;
      let caveMaxY = -Infinity;
      for (let i = 0; i < chunkCaves.length; i++) {
        const s = chunkCaves[i];
        if (wx >= s.minX && wx <= s.maxX && wz >= s.minZ && wz <= s.maxZ) {
          colCaves.push(s);
          if (s.minY < caveMinY) caveMinY = s.minY;
          if (s.maxY > caveMaxY) caveMaxY = s.maxY;
        }
      }
      const baseColIdx = rowOff + gx;
      if (colCaves.length === 0) {
        for (let gy = 0; gy < nyCorners; gy++) {
          densities[gy * sliceStride + baseColIdx] = surfH - (yFloor + gy * cellY);
        }
      } else {
        for (let gy = 0; gy < nyCorners; gy++) {
          const wy = yFloor + gy * cellY;
          densities[gy * sliceStride + baseColIdx] =
            wy >= caveMinY && wy <= caveMaxY
              ? sampleTerrainDensityFromHeight(wx, wy, wz, surfH, worldSeed, colCaves)
              : surfH - wy;
        }
      }
    }
  }

  const cellSliceStride = cellsXZ * cellsXZ;
  const cellVert = new Int32Array(cellsXZ * nyCells * cellsXZ).fill(-1);
  const verts: number[] = [];
  const cD = new Float64Array(8);

  for (let iy = 0; iy < nyCells; iy++) {
    const baseY = yFloor + iy * cellY;
    const ySlice0 = iy * sliceStride;
    const ySlice1 = ySlice0 + sliceStride;
    const cellYOff = iy * cellSliceStride;
    for (let iz = 0; iz < cellsXZ; iz++) {
      const baseZ = originZ + iz * cellXZ;
      const zOff0 = iz * gridG;
      const zOff1 = zOff0 + gridG;
      const cellRowOff = cellYOff + iz * cellsXZ;
      for (let ix = 0; ix < cellsXZ; ix++) {
        const d0 = densities[ySlice0 + zOff0 + ix];
        const d1 = densities[ySlice0 + zOff0 + ix + 1];
        const d2 = densities[ySlice1 + zOff0 + ix];
        const d3 = densities[ySlice1 + zOff0 + ix + 1];
        const d4 = densities[ySlice0 + zOff1 + ix];
        const d5 = densities[ySlice0 + zOff1 + ix + 1];
        const d6 = densities[ySlice1 + zOff1 + ix];
        const d7 = densities[ySlice1 + zOff1 + ix + 1];

        // Fast scalar sign check skips ~97% of empty/solid cells with zero allocations
        if (d0 > 0) {
          if (d1 > 0 && d2 > 0 && d3 > 0 && d4 > 0 && d5 > 0 && d6 > 0 && d7 > 0) continue;
        } else {
          if (d1 <= 0 && d2 <= 0 && d3 <= 0 && d4 <= 0 && d5 <= 0 && d6 <= 0 && d7 <= 0) continue;
        }

        cD[0] = d0;
        cD[1] = d1;
        cD[2] = d2;
        cD[3] = d3;
        cD[4] = d4;
        cD[5] = d5;
        cD[6] = d6;
        cD[7] = d7;

        let sx = 0;
        let sy = 0;
        let sz = 0;
        let crossings = 0;
        for (let e = 0; e < 12; e++) {
          const edge = CUBE_EDGES[e];
          const a = edge[0];
          const b = edge[1];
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

        const invCross = 1 / crossings;
        const fx = sx * invCross;
        const fy = sy * invCross;
        const fz = sz * invCross;
        const vx = originX + (ix + fx) * cellXZ;
        const vy = baseY + fy * cellY;
        const vz = baseZ + fz * cellXZ;

        const gxN = (d0 + d2 + d4 + d6 - (d1 + d3 + d5 + d7)) / (4 * cellXZ);
        const gyN = (d0 + d1 + d4 + d5 - (d2 + d3 + d6 + d7)) / (4 * cellY);
        const gzN = (d0 + d1 + d2 + d3 - (d4 + d5 + d6 + d7)) / (4 * cellXZ);
        const gLen = Math.hypot(gxN, gyN, gzN) || 1;
        const invGLen = 1 / gLen;
        const nx = gxN * invGLen;
        const ny = gyN * invGLen;
        const nz = gzN * invGLen;
        const c00 = colSample[zOff0 + ix];
        const c10 = colSample[zOff0 + ix + 1];
        const c01 = colSample[zOff1 + ix];
        const c11 = colSample[zOff1 + ix + 1];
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
        cellVert[cellRowOff + ix] = vIdx;
        verts.push(vx, vy, vz, nx, ny, nz, c00.moisture, c00.heat, biomeNum, caveFactor);
      }
    }
  }

  const indices: number[] = [];

  // X-edges: shared by cells (ix, iy-1..iy, iz-1..iz)
  for (let iy = 1; iy < nyCells; iy++) {
    const ySlice = iy * sliceStride;
    const cy1 = iy * cellSliceStride;
    const cy0 = cy1 - cellSliceStride;
    for (let iz = 1; iz < cellsXZ; iz++) {
      const zOff = ySlice + iz * gridG;
      const cz1 = iz * cellsXZ;
      const cz0 = cz1 - cellsXZ;
      for (let ix = 0; ix < N; ix++) {
        const dA = densities[zOff + ix];
        const dB = densities[zOff + ix + 1];
        if ((dA > 0) === (dB > 0)) continue;
        const a = cellVert[cy0 + cz0 + ix];
        const b = cellVert[cy1 + cz0 + ix];
        const c = cellVert[cy1 + cz1 + ix];
        const d = cellVert[cy0 + cz1 + ix];
        if (a < 0 || b < 0 || c < 0 || d < 0) continue;
        if (dA > 0) indices.push(a, b, c, a, c, d);
        else indices.push(a, d, c, a, c, b);
      }
    }
  }

  // Y-edges: shared by cells (ix-1..ix, iy, iz-1..iz)
  for (let iy = 0; iy < nyCells - 1; iy++) {
    const ySlice0 = iy * sliceStride;
    const ySlice1 = ySlice0 + sliceStride;
    const cy = iy * cellSliceStride;
    for (let iz = 1; iz < cellsXZ; iz++) {
      const zRow = iz * gridG;
      const cz1 = cy + iz * cellsXZ;
      const cz0 = cz1 - cellsXZ;
      for (let ix = 1; ix < cellsXZ; ix++) {
        const dA = densities[ySlice0 + zRow + ix];
        const dB = densities[ySlice1 + zRow + ix];
        if ((dA > 0) === (dB > 0)) continue;
        const a = cellVert[cz0 + ix - 1];
        const b = cellVert[cz1 + ix - 1];
        const c = cellVert[cz1 + ix];
        const d = cellVert[cz0 + ix];
        if (a < 0 || b < 0 || c < 0 || d < 0) continue;
        if (dA > 0) indices.push(a, b, c, a, c, d);
        else indices.push(a, d, c, a, c, b);
      }
    }
  }

  // Z-edges: shared by cells (ix-1..ix, iy-1..iy, iz)
  for (let iy = 1; iy < nyCells; iy++) {
    const ySlice = iy * sliceStride;
    const cy1 = iy * cellSliceStride;
    const cy0 = cy1 - cellSliceStride;
    for (let iz = 0; iz < N; iz++) {
      const zOff0 = ySlice + iz * gridG;
      const zOff1 = zOff0 + gridG;
      const cz = iz * cellsXZ;
      for (let ix = 1; ix < cellsXZ; ix++) {
        const dA = densities[zOff0 + ix];
        const dB = densities[zOff1 + ix];
        if ((dA > 0) === (dB > 0)) continue;
        const a = cellVert[cy0 + cz + ix - 1];
        const b = cellVert[cy0 + cz + ix];
        const c = cellVert[cy1 + cz + ix];
        const d = cellVert[cy1 + cz + ix - 1];
        if (a < 0 || b < 0 || c < 0 || d < 0) continue;
        if (dA > 0) indices.push(a, b, c, a, c, d);
        else indices.push(a, d, c, a, c, b);
      }
    }
  }

  const finalVerts = new Float32Array(verts.length > 0 ? verts : [originX, 0, originZ, 0, 1, 0, 0.5, 0.5, 1, 0]);
  const finalIdx = new Uint32Array(indices);

  return {
    key: `${cx},${cz}`,
    cx,
    cz,
    vertices: finalVerts,
    indices: finalIdx,
  };
}

/** Uploads CPU-generated terrain chunk buffers to WebGPU. */
export function uploadTerrainChunk(device: GPUDevice, data: TerrainChunkData): TerrainChunkGpu {
  return {
    key: data.key,
    cx: data.cx,
    cz: data.cz,
    vertexBuffer: createVertexBuffer(device, data.vertices),
    indexBuffer: createIndexBuffer(device, data.indices),
    indexCount: data.indices.length,
  };
}

/** Synchronous convenience helper (used for initial spawn frame before async worker streaming). */
export function buildTerrainChunk(
  device: GPUDevice,
  cx: number,
  cz: number,
  worldSeed: number,
): TerrainChunkGpu {
  return uploadTerrainChunk(device, buildTerrainChunkData(cx, cz, worldSeed));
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
