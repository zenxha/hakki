import { sampleTerrain, sampleTerrainNormal, WATER_LEVEL } from '../procgen/biomes';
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

export function buildTerrainChunk(
  device: GPUDevice,
  cx: number,
  cz: number,
  worldSeed: number,
): TerrainChunkGpu {
  const n = CHUNK_SUBDIVS;
  const vertsPerSide = n + 1;
  const floatsPerVertex = 10; // pos(3), normal(3), info(4)
  const vertices = new Float32Array(vertsPerSide * vertsPerSide * floatsPerVertex);

  const originX = cx * CHUNK_SIZE;
  const originZ = cz * CHUNK_SIZE;
  const step = CHUNK_SIZE / n;

  for (let gz = 0; gz <= n; gz++) {
    for (let gx = 0; gx <= n; gx++) {
      const wx = originX + gx * step;
      const wz = originZ + gz * step;
      const sample = sampleTerrain(wx, wz, worldSeed);
      const normal = sampleTerrainNormal(wx, wz, worldSeed);

      const biomeNum =
        sample.biome === 'tidal'
          ? 0
          : sample.biome === 'meadow'
            ? 1
            : sample.biome === 'forest'
              ? 2
              : sample.biome === 'canyon'
                ? 3
                : 4;

      const idx = (gz * vertsPerSide + gx) * floatsPerVertex;
      vertices[idx] = wx;
      vertices[idx + 1] = sample.height;
      vertices[idx + 2] = wz;
      vertices[idx + 3] = normal[0];
      vertices[idx + 4] = normal[1];
      vertices[idx + 5] = normal[2];
      vertices[idx + 6] = sample.moisture;
      vertices[idx + 7] = sample.heat;
      vertices[idx + 8] = biomeNum;
      vertices[idx + 9] = 0;
    }
  }

  const indices = new Uint16Array(n * n * 6);
  let ptr = 0;
  for (let gz = 0; gz < n; gz++) {
    for (let gx = 0; gx < n; gx++) {
      const a = gz * vertsPerSide + gx;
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
    key: `${cx},${cz}`,
    cx,
    cz,
    vertexBuffer: createVertexBuffer(device, vertices),
    indexBuffer: createIndexBuffer(device, indices),
    indexCount: indices.length,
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
