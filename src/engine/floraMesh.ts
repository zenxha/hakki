import { sampleTerrain, WATER_LEVEL } from '../procgen/biomes';
import { createRng, hash2D } from '../procgen/rng';
import { createIndexBuffer, createVertexBuffer } from './gpu';
import { CHUNK_SIZE } from './terrainMesh';

export type FloraKind = 0 | 1 | 2 | 3 | 4 | 5;
// 0: mushroom, 1: crystal spire, 2: reed, 3: tall canopy tree, 4: sky-frond spire, 5: canyon pillar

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
  offsetX = 0,
  offsetZ = 0,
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
      verts.push(offsetX + ca * r, y, offsetZ + sa * r, ca / len, ny / len, sa / len, tip);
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

  // 3: Giant Canopy Tree (tall trunk + 3 wide tiered foliage crowns)
  const treeV: number[] = [];
  const treeI: number[] = [];
  buildConeOrCylinder(treeV, treeI, 8, 0, 0.52, 6.2, 0.22, 0.0, 0.15);
  buildConeOrCylinder(treeV, treeI, 10, 4.4, 2.6, 5.9, 0.7, 0.45, 0.75);
  buildConeOrCylinder(treeV, treeI, 10, 5.7, 2.1, 7.4, 0.5, 0.65, 0.92);
  buildConeOrCylinder(treeV, treeI, 10, 7.1, 1.35, 8.8, 0.05, 0.85, 1.0);

  // 4: Sky-Frond Spire (very tall slender trunk + wide umbrella crowns)
  const spireV: number[] = [];
  const spireI: number[] = [];
  buildConeOrCylinder(spireV, spireI, 7, 0, 0.36, 9.2, 0.14, 0.0, 0.2);
  buildConeOrCylinder(spireV, spireI, 9, 6.6, 2.2, 7.4, 0.18, 0.65, 0.88);
  buildConeOrCylinder(spireV, spireI, 9, 8.6, 2.85, 9.6, 0.2, 0.8, 1.0);

  // 5: Canyon Pillar / Branching Totem
  const cacV: number[] = [];
  const cacI: number[] = [];
  buildConeOrCylinder(cacV, cacI, 7, 0, 0.36, 4.6, 0.26, 0.0, 0.65);
  buildConeOrCylinder(cacV, cacI, 7, 4.6, 0.26, 5.0, 0.03, 0.65, 1.0);
  buildConeOrCylinder(cacV, cacI, 6, 2.1, 0.2, 3.6, 0.14, 0.4, 0.95, 0.65, 0);
  buildConeOrCylinder(cacV, cacI, 6, 2.5, 0.18, 3.9, 0.12, 0.4, 0.95, -0.62, 0.12);

  const make = (v: number[], i: number[]): FloraMeshAsset => ({
    vertexBuffer: createVertexBuffer(device, new Float32Array(v)),
    indexBuffer: createIndexBuffer(device, new Uint16Array(i)),
    indexCount: i.length,
  });

  return {
    0: make(mushV, mushI),
    1: make(crysV, crysI),
    2: make(reedV, reedI),
    3: make(treeV, treeI),
    4: make(spireV, spireI),
    5: make(cacV, cacI),
  };
}

export interface ChunkFloraBuckets {
  0: Float32Array;
  1: Float32Array;
  2: Float32Array;
  3: Float32Array;
  4: Float32Array;
  5: Float32Array;
}

export function generateChunkFlora(cx: number, cz: number, worldSeed: number): ChunkFloraBuckets {
  const seed = Math.floor(hash2D(cx, cz, worldSeed + 4099) * 0xffffffff);
  const rng = createRng(seed);
  const buckets: Record<FloraKind, number[]> = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [] };

  const originX = cx * CHUNK_SIZE;
  const originZ = cz * CHUNK_SIZE;

  for (let i = 0; i < 76; i++) {
    const wx = originX + rng() * CHUNK_SIZE;
    const wz = originZ + rng() * CHUNK_SIZE;
    const s = sampleTerrain(wx, wz, worldSeed);
    if (s.height < WATER_LEVEL - 0.35) continue;

    let kind: FloraKind = 0;
    let color: [number, number, number] = [0.35, 0.9, 0.55];
    let glow = 0.6;
    let scale = 0.75 + rng() * 0.9;

    if (s.biome === 'tidal') {
      if (rng() < 0.18) {
        kind = 4;
        color = [0.18, 0.85, 0.72];
        glow = 0.65;
        scale = 0.75 + rng() * 0.55;
      } else {
        kind = 2;
        color = [0.22, 0.85, 0.78];
        glow = 0.45;
        scale = 0.8 + rng() * 0.85;
      }
    } else if (s.biome === 'forest') {
      if (rng() < 0.58) {
        kind = 3;
        color = rng() < 0.5 ? [0.18, 0.72, 0.45] : [0.24, 0.82, 0.58];
        glow = 0.55;
        scale = 0.95 + rng() * 0.9;
      } else if (rng() < 0.82) {
        kind = 4;
        color = [0.32, 0.92, 0.68];
        glow = 0.75;
        scale = 0.85 + rng() * 0.75;
      } else {
        kind = 0;
        color = [0.42, 0.96, 0.68];
        glow = 0.85;
      }
    } else if (s.biome === 'meadow') {
      if (rng() < 0.16) {
        kind = 3;
        color = [0.26, 0.78, 0.52];
        glow = 0.6;
        scale = 0.8 + rng() * 0.6;
      } else {
        kind = 0;
        color = rng() < 0.5 ? [0.32, 0.92, 0.62] : [0.76, 0.45, 0.96];
        glow = 0.85;
      }
    } else if (s.biome === 'canyon') {
      const r = rng();
      if (r < 0.48) {
        kind = 5;
        color = [0.45, 0.74, 0.36];
        glow = 0.25;
        scale = 0.7 + rng() * 0.65;
      } else if (r < 0.85) {
        kind = 1;
        color = [0.95, 0.58, 0.28];
        glow = 0.38;
      } else {
        kind = 2;
        color = [0.85, 0.62, 0.35];
        glow = 0.2;
      }
    } else {
      kind = 1;
      color = [0.42, 0.58, 1.0];
      glow = 0.95;
      scale = 0.85 + rng() * 1.15;
    }

    buckets[kind].push(
      wx,
      s.height - 0.15,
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
    3: new Float32Array(buckets[3]),
    4: new Float32Array(buckets[4]),
    5: new Float32Array(buckets[5]),
  };
}
