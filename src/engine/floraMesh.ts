import { sampleTerrain, WATER_LEVEL } from '../procgen/biomes';
import { createRng, hash2D } from '../procgen/rng';
import { createIndexBuffer, createVertexBuffer } from './gpu';
import { CHUNK_SIZE } from './terrainMesh';

export type FloraKind = 0 | 1 | 2; // 0: giant mushroom, 1: crystal spire, 2: reed stalk

export interface FloraMeshAsset {
  vertexBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  indexCount: number;
}

function buildConeOrCylinder(
  verts: number[],
  idxs: number[],
  segs: number,
  y0: number,
  r0: number,
  y1: number,
  r1: number,
  tip0: number,
  tip1: number,
): void {
  const start = verts.length / 7;
  for (let ring = 0; ring <= 1; ring++) {
    const y = ring === 0 ? y0 : y1;
    const r = ring === 0 ? r0 : r1;
    const tip = ring === 0 ? tip0 : tip1;
    const ny = ring === 0 ? 0.1 : 0.4;
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const len = Math.hypot(ca, ny, sa) || 1;
      verts.push(ca * r, y, sa * r, ca / len, ny / len, sa / len, tip);
    }
  }
  const stride = segs + 1;
  for (let s = 0; s < segs; s++) {
    const a = start + s;
    const b = start + stride + s;
    idxs.push(a, a + 1, b + 1, a, b + 1, b);
  }
}

export function createFloraMeshes(device: GPUDevice): Record<FloraKind, FloraMeshAsset> {
  // 0: Bioluminescent Mushroom
  const mushV: number[] = [];
  const mushI: number[] = [];
  buildConeOrCylinder(mushV, mushI, 8, 0, 0.22, 1.5, 0.14, 0.0, 0.4);
  buildConeOrCylinder(mushV, mushI, 10, 1.45, 0.95, 1.95, 0.55, 0.7, 1.0);
  buildConeOrCylinder(mushV, mushI, 10, 1.95, 0.55, 2.15, 0.02, 1.0, 1.0);

  // 1: Crystal Spire
  const crysV: number[] = [];
  const crysI: number[] = [];
  buildConeOrCylinder(crysV, crysI, 5, 0, 0.42, 2.2, 0.28, 0.1, 0.7);
  buildConeOrCylinder(crysV, crysI, 5, 2.2, 0.28, 2.85, 0.01, 0.7, 1.0);

  // 2: Coastal Reed Cluster
  const reedV: number[] = [];
  const reedI: number[] = [];
  buildConeOrCylinder(reedV, reedI, 5, 0, 0.07, 1.65, 0.02, 0.0, 1.0);

  return {
    0: {
      vertexBuffer: createVertexBuffer(device, new Float32Array(mushV)),
      indexBuffer: createIndexBuffer(device, new Uint16Array(mushI)),
      indexCount: mushI.length,
    },
    1: {
      vertexBuffer: createVertexBuffer(device, new Float32Array(crysV)),
      indexBuffer: createIndexBuffer(device, new Uint16Array(crysI)),
      indexCount: crysI.length,
    },
    2: {
      vertexBuffer: createVertexBuffer(device, new Float32Array(reedV)),
      indexBuffer: createIndexBuffer(device, new Uint16Array(reedI)),
      indexCount: reedI.length,
    },
  };
}

export interface ChunkFloraBuckets {
  0: Float32Array; // 12 floats per instance
  1: Float32Array;
  2: Float32Array;
}

export function generateChunkFlora(cx: number, cz: number, worldSeed: number): ChunkFloraBuckets {
  const seed = Math.floor(hash2D(cx, cz, worldSeed + 4099) * 0xffffffff);
  const rng = createRng(seed);
  const buckets: Record<FloraKind, number[]> = { 0: [], 1: [], 2: [] };

  const originX = cx * CHUNK_SIZE;
  const originZ = cz * CHUNK_SIZE;

  for (let i = 0; i < 42; i++) {
    const wx = originX + rng() * CHUNK_SIZE;
    const wz = originZ + rng() * CHUNK_SIZE;
    const s = sampleTerrain(wx, wz, worldSeed);
    if (s.height < WATER_LEVEL - 0.35) continue;

    let kind: FloraKind = 0;
    let color: [number, number, number] = [0.35, 0.9, 0.55];
    let glow = 0.6;
    let scale = 0.7 + rng() * 0.9;

    if (s.biome === 'tidal') {
      kind = 2;
      color = [0.22, 0.85, 0.78];
      glow = 0.45;
      scale = 0.8 + rng() * 0.8;
    } else if (s.biome === 'meadow') {
      kind = 0;
      color = rng() < 0.5 ? [0.32, 0.92, 0.62] : [0.76, 0.45, 0.96];
      glow = 0.85;
    } else if (s.biome === 'canyon') {
      kind = rng() < 0.75 ? 1 : 2;
      color = [0.95, 0.58, 0.28];
      glow = 0.35;
      scale = 0.6 + rng() * 0.7;
    } else {
      kind = 1;
      color = [0.42, 0.58, 1.0];
      glow = 0.95;
      scale = 0.8 + rng() * 1.1;
    }

    buckets[kind].push(
      wx,
      s.height - 0.1,
      wz,
      scale,
      color[0],
      color[1],
      color[2],
      glow,
      rng() * Math.PI * 2,
      rng() * 10,
      kind,
      0,
    );
  }

  return {
    0: new Float32Array(buckets[0]),
    1: new Float32Array(buckets[1]),
    2: new Float32Array(buckets[2]),
  };
}
