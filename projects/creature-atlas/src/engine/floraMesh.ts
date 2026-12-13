import {
  type BiomeId,
  sampleTerrain,
  sampleTerrainDensity,
  sampleTerrainDensityFromHeight,
  WATER_LEVEL,
} from '../procgen/biomes';
import { getCavesInBounds } from '../procgen/caves';
import { fbm2D } from '../procgen/noise';
import { createRng, hash2D } from '../procgen/rng';
import { createIndexBuffer, createVertexBuffer } from './gpu';
import { CHUNK_SIZE } from './terrainMesh';
import { buildTreeGeometries } from './treeMeshes';

// 0: mushroom, 1: crystal spire, 2: reed, 3: tall canopy tree, 4: sky-frond spire, 5: canyon pillar,
// 6: coral cluster, 7: underwater kelp/sea plant,
// 8..17: trees from treeMeshes.ts (willow, corkscrew pine, parasol acacia, bottle baobab, stilt mangrove,
// antler tree, bellcap drifter, pagoda tree, halo tree, tree fern)
// 18: sea anemone / tube-sponge colony, 19: lacy sea fan / deep crinoid plume
export const ALL_FLORA_KINDS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19] as const;
export type FloraKind = (typeof ALL_FLORA_KINDS)[number];
export type LandFloraKind = Exclude<FloraKind, 6 | 7 | 18 | 19>;

export const LANTERN_WILLOW = 8;
export const CORKSCREW_PINE = 9;
export const PARASOL_ACACIA = 10;
export const BOTTLE_BAOBAB = 11;
export const STILT_MANGROVE = 12;
export const ANTLER_TREE = 13;
export const BELLCAP_DRIFTER = 14;
export const PAGODA_TREE = 15;
export const HALO_TREE = 16;
export const TREE_FERN = 17;

/** Build a record with one entry per flora kind. */
export function floraRecord<T>(make: (kind: FloraKind) => T): Record<FloraKind, T> {
  const out = {} as Record<FloraKind, T>;
  for (const kind of ALL_FLORA_KINDS) out[kind] = make(kind);
  return out;
}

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

function buildBranchSegment(
  verts: number[],
  idxs: number[],
  x0: number,
  y0: number,
  z0: number,
  r0: number,
  x1: number,
  y1: number,
  z1: number,
  r1: number,
  segs: number,
  tip0: number,
  tip1: number,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dy, dz) || 1;
  const ax = dx / len;
  const ay = dy / len;
  const az = dz / len;
  const upX = Math.abs(ay) < 0.9 ? 0 : 1;
  const upY = Math.abs(ay) < 0.9 ? 1 : 0;
  let tx = ay * 0 - az * upY;
  let ty = az * upX - ax * 0;
  let tz = ax * upY - ay * upX;
  const tLen = Math.hypot(tx, ty, tz) || 1;
  tx /= tLen;
  ty /= tLen;
  tz /= tLen;
  const bx = ay * tz - az * ty;
  const by = az * tx - ax * tz;
  const bz = ax * ty - ay * tx;

  const start = verts.length / 7;
  for (let ring = 0; ring <= 1; ring++) {
    const px = ring === 0 ? x0 : x1;
    const py = ring === 0 ? y0 : y1;
    const pz = ring === 0 ? z0 : z1;
    const r = ring === 0 ? r0 : r1;
    const tip = ring === 0 ? tip0 : tip1;
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const nx = tx * ca + bx * sa;
      const ny = ty * ca + by * sa;
      const nz = tz * ca + bz * sa;
      verts.push(px + nx * r, py + ny * r, pz + nz * r, nx, ny, nz, tip);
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

  // Helper for flat-faceted hexagonal crystal shards (true planar per-face normals!)
  const addCrystalShard = (
    verts: number[],
    idxs: number[],
    ox: number,
    oy: number,
    oz: number,
    tiltX: number,
    tiltZ: number,
    sides: number,
    rBase: number,
    rShoulder: number,
    hShoulder: number,
    hTip: number,
    rotOffset: number,
  ) => {
    const tiltLen = Math.hypot(tiltX, 1, tiltZ) || 1;
    const ux = tiltX / tiltLen;
    const uy = 1 / tiltLen;
    const uz = tiltZ / tiltLen;
    // Orthonormal basis around shard axis
    const txLen = Math.hypot(uy, -ux) || 1;
    const tx = uy / txLen;
    const ty = -ux / txLen;
    const tz = 0;
    const bx = uy * tz - uz * ty;
    const by = uz * tx - ux * tz;
    const bz = ux * ty - uy * tx;

    const toWorld = (lx: number, ly: number, lz: number): [number, number, number] => [
      ox + tx * lx + ux * ly + bx * lz,
      oy + ty * lx + uy * ly + by * lz,
      oz + tz * lx + uz * ly + bz * lz,
    ];

    const pushFlatTri = (
      p0: [number, number, number],
      p1: [number, number, number],
      p2: [number, number, number],
      t0: number,
      t1: number,
      t2: number,
    ) => {
      const e1x = p1[0] - p0[0], e1y = p1[1] - p0[1], e1z = p1[2] - p0[2];
      const e2x = p2[0] - p0[0], e2y = p2[1] - p0[1], e2z = p2[2] - p0[2];
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen; ny /= nLen; nz /= nLen;
      const base = verts.length / 7;
      verts.push(p0[0], p0[1], p0[2], nx, ny, nz, t0);
      verts.push(p1[0], p1[1], p1[2], nx, ny, nz, t1);
      verts.push(p2[0], p2[1], p2[2], nx, ny, nz, t2);
      idxs.push(base, base + 1, base + 2);
    };

    const tipPt = toWorld(0, hTip, 0);
    for (let s = 0; s < sides; s++) {
      const a0 = rotOffset + (s / sides) * Math.PI * 2;
      const a1 = rotOffset + ((s + 1) / sides) * Math.PI * 2;
      // Asymmetric hexagonal crystal prism radius variation
      const rMod0 = 0.88 + 0.22 * ((s % 2) === 0 ? 1 : 0);
      const rMod1 = 0.88 + 0.22 * (((s + 1) % 2) === 0 ? 1 : 0);
      const b0 = toWorld(Math.cos(a0) * rBase * rMod0, 0, Math.sin(a0) * rBase * rMod0);
      const b1 = toWorld(Math.cos(a1) * rBase * rMod1, 0, Math.sin(a1) * rBase * rMod1);
      const s0 = toWorld(Math.cos(a0) * rShoulder * rMod0, hShoulder, Math.sin(a0) * rShoulder * rMod0);
      const s1 = toWorld(Math.cos(a1) * rShoulder * rMod1, hShoulder, Math.sin(a1) * rShoulder * rMod1);
      // Prism wall quad (2 flat-faceted triangles)
      pushFlatTri(b0, b1, s1, 0.08, 0.08, 0.72);
      pushFlatTri(b0, s1, s0, 0.08, 0.72, 0.72);
      // Terminated pyramidal apex facet
      pushFlatTri(s0, s1, tipPt, 0.72, 0.72, 1.0);
    }
  };

  // 1: Faceted Hexagonal Crystal Cluster (main prismatic spire + 3 angled daughter shards)
  const crysV: number[] = [];
  const crysI: number[] = [];
  addCrystalShard(crysV, crysI, 0, -0.05, 0, 0.06, -0.04, 6, 0.42, 0.34, 2.15, 2.95, 0.15);
  addCrystalShard(crysV, crysI, 0.34, -0.05, 0.18, 0.42, 0.24, 6, 0.26, 0.21, 1.35, 1.92, 0.7);
  addCrystalShard(crysV, crysI, -0.30, -0.05, 0.22, -0.36, 0.32, 6, 0.24, 0.19, 1.15, 1.68, 1.35);
  addCrystalShard(crysV, crysI, -0.10, -0.05, -0.34, -0.18, -0.44, 5, 0.21, 0.16, 0.92, 1.38, 2.1);

  // 2: Coastal Reed Cluster
  const reedV: number[] = [];
  const reedI: number[] = [];
  buildConeOrCylinder(reedV, reedI, 5, 0, 0.07, 1.65, 0.02, 0.0, 1.0);

  // 3: Giant Canopy Tree
  const treeV: number[] = [];
  const treeI: number[] = [];
  buildConeOrCylinder(treeV, treeI, 8, 0, 0.52, 6.2, 0.22, 0.0, 0.15);
  buildConeOrCylinder(treeV, treeI, 10, 4.4, 2.6, 5.9, 0.7, 0.45, 0.75);
  buildConeOrCylinder(treeV, treeI, 10, 5.7, 2.1, 7.4, 0.5, 0.65, 0.92);
  buildConeOrCylinder(treeV, treeI, 10, 7.1, 1.35, 8.8, 0.05, 0.85, 1.0);

  // 4: Sky-Frond Spire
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

  // 6: Branching Coral Cluster
  const coralV: number[] = [];
  const coralI: number[] = [];
  buildBranchSegment(coralV, coralI, 0, 0, 0, 0.28, 0, 0.75, 0, 0.18, 6, 0.1, 0.6);
  const arms = 5;
  for (let a = 0; a < arms; a++) {
    const ang = (a / arms) * Math.PI * 2 + 0.3;
    const mx = Math.cos(ang) * 0.55;
    const mz = Math.sin(ang) * 0.55;
    buildBranchSegment(coralV, coralI, 0, 0.55, 0, 0.16, mx, 1.35, mz, 0.11, 5, 0.5, 0.85);
    buildBranchSegment(coralV, coralI, mx, 1.35, mz, 0.11, mx * 1.45, 1.85, mz * 1.45, 0.04, 5, 0.85, 1.0);
    buildBranchSegment(coralV, coralI, mx, 1.15, mz, 0.09, mx * 0.75 - mz * 0.35, 1.72, mz * 0.75 + mx * 0.35, 0.03, 5, 0.7, 1.0);
  }

  // 7: Underwater Kelp / Sea Plant Fronds (tall segmented swaying stalks)
  const kelpV: number[] = [];
  const kelpI: number[] = [];
  for (let s = 0; s < 3; s++) {
    const ang = (s / 3) * Math.PI * 2;
    const ox = Math.cos(ang) * 0.18;
    const oz = Math.sin(ang) * 0.18;
    const hScale = 1.0 - s * 0.16;
    buildBranchSegment(kelpV, kelpI, ox, 0, oz, 0.09, ox * 1.4, 1.1 * hScale, oz * 1.4, 0.14, 4, 0.0, 0.35);
    buildBranchSegment(kelpV, kelpI, ox * 1.4, 1.1 * hScale, oz * 1.4, 0.14, -ox * 0.6, 2.2 * hScale, oz * 1.8, 0.11, 4, 0.35, 0.7);
    buildBranchSegment(kelpV, kelpI, -ox * 0.6, 2.2 * hScale, oz * 1.8, 0.11, ox * 0.8, 3.2 * hScale, -oz * 0.5, 0.02, 4, 0.7, 1.0);
  }

  // 18: Tube-Sponge / Sea Anemone Colony (flared fluted tubes + bioluminescent polyp rims)
  const spongeV: number[] = [];
  const spongeI: number[] = [];
  const tubeCount = 6;
  for (let t = 0; t < tubeCount; t++) {
    const ang = (t / tubeCount) * Math.PI * 2 + 0.25;
    const isCenter = t === 0;
    const ox = isCenter ? 0 : Math.cos(ang) * 0.28;
    const oz = isCenter ? 0 : Math.sin(ang) * 0.28;
    const hTube = isCenter ? 1.85 : 1.05 + (t % 3) * 0.28;
    const midX = ox * 1.45;
    const midZ = oz * 1.45;
    buildBranchSegment(spongeV, spongeI, ox * 0.5, 0, oz * 0.5, 0.14, midX, hTube * 0.58, midZ, 0.21, 6, 0.12, 0.58);
    buildBranchSegment(spongeV, spongeI, midX, hTube * 0.58, midZ, 0.21, ox * 1.65, hTube, oz * 1.65, 0.25, 6, 0.58, 1.05);
  }

  // 19: Lacy Sea Fan / Deep Crinoid Plume (wide fan of branching feathery plumes)
  const fanV: number[] = [];
  const fanI: number[] = [];
  buildBranchSegment(fanV, fanI, 0, 0, 0, 0.14, 0, 0.65, 0, 0.1, 5, 0.08, 0.42);
  const fanRibs = [-1.0, -0.5, 0.0, 0.5, 1.0];
  for (const rib of fanRibs) {
    const mx = rib * 0.68;
    const my = 1.48 - Math.abs(rib) * 0.24;
    const mz = Math.abs(rib) * 0.14;
    buildBranchSegment(fanV, fanI, 0, 0.6, 0, 0.09, mx, my, mz, 0.06, 5, 0.42, 0.78);
    buildBranchSegment(fanV, fanI, mx, my, mz, 0.06, mx * 1.42, my + 0.68, mz * 1.3, 0.025, 4, 0.78, 1.1);
    buildBranchSegment(
      fanV,
      fanI,
      mx * 0.85,
      my - 0.12,
      mz,
      0.05,
      mx * 1.2 + (rib >= 0 ? 0.18 : -0.18),
      my + 0.42,
      mz - 0.12,
      0.02,
      4,
      0.65,
      1.05,
    );
  }

  const make = (v: number[], i: number[]): FloraMeshAsset => ({
    vertexBuffer: createVertexBuffer(device, new Float32Array(v)),
    indexBuffer: createIndexBuffer(device, new Uint16Array(i)),
    indexCount: i.length,
  });

  const trees = buildTreeGeometries();
  return {
    0: make(mushV, mushI),
    1: make(crysV, crysI),
    2: make(reedV, reedI),
    3: make(treeV, treeI),
    4: make(spireV, spireI),
    5: make(cacV, cacI),
    6: make(coralV, coralI),
    7: make(kelpV, kelpI),
    8: make(trees[8].vertices, trees[8].indices),
    9: make(trees[9].vertices, trees[9].indices),
    10: make(trees[10].vertices, trees[10].indices),
    11: make(trees[11].vertices, trees[11].indices),
    12: make(trees[12].vertices, trees[12].indices),
    13: make(trees[13].vertices, trees[13].indices),
    14: make(trees[14].vertices, trees[14].indices),
    15: make(trees[15].vertices, trees[15].indices),
    16: make(trees[16].vertices, trees[16].indices),
    17: make(trees[17].vertices, trees[17].indices),
    18: make(spongeV, spongeI),
    19: make(fanV, fanI),
  };
}

export type ChunkFloraBuckets = Record<FloraKind, Float32Array>;

function jitterColor(rng: () => number, base: [number, number, number], spread = 0.22): [number, number, number] {
  return [
    Math.min(1, Math.max(0.05, base[0] + (rng() - 0.5) * spread)),
    Math.min(1, Math.max(0.05, base[1] + (rng() - 0.5) * spread)),
    Math.min(1, Math.max(0.05, base[2] + (rng() - 0.5) * spread)),
  ];
}

interface FloraStyle {
  palette: Array<[number, number, number]>;
  glow: number;
  sizeXZ: [number, number];
  sizeY: [number, number];
}

const FLORA_STYLES: Record<LandFloraKind, FloraStyle> = {
  0: {
    palette: [[0.32, 0.92, 0.62], [0.76, 0.45, 0.96], [0.96, 0.58, 0.48], [0.36, 0.84, 0.96]],
    glow: 0.85,
    sizeXZ: [0.65, 1.5],
    sizeY: [0.65, 1.7],
  },
  1: {
    palette: [[0.95, 0.58, 0.28], [0.96, 0.38, 0.45], [0.42, 0.58, 1.0], [0.68, 0.44, 1.0]],
    glow: 0.72,
    sizeXZ: [0.65, 1.55],
    sizeY: [0.75, 2.05],
  },
  2: {
    palette: [[0.22, 0.85, 0.78], [0.38, 0.82, 0.52], [0.85, 0.62, 0.35]],
    glow: 0.0,
    sizeXZ: [0.65, 1.45],
    sizeY: [0.65, 1.65],
  },
  3: {
    palette: [[0.16, 0.72, 0.44], [0.26, 0.84, 0.56], [0.14, 0.64, 0.58], [0.42, 0.82, 0.36]],
    glow: 0.0,
    sizeXZ: [0.75, 1.65],
    sizeY: [0.85, 1.9],
  },
  4: {
    palette: [[0.18, 0.85, 0.72], [0.32, 0.76, 0.94], [0.28, 0.92, 0.66]],
    glow: 0.58,
    sizeXZ: [0.68, 1.5],
    sizeY: [0.75, 1.72],
  },
  5: {
    palette: [[0.45, 0.74, 0.36], [0.68, 0.78, 0.34]],
    glow: 0.0,
    sizeXZ: [0.65, 1.4],
    sizeY: [0.68, 1.63],
  },
  8: { palette: [[0.3, 0.9, 0.6], [0.45, 0.95, 0.78], [0.62, 0.86, 0.98]], glow: 0.82, sizeXZ: [0.78, 1.24], sizeY: [0.78, 1.26] },
  9: { palette: [[0.2, 0.82, 0.62], [0.16, 0.7, 0.5], [0.3, 0.88, 0.8]], glow: 0.0, sizeXZ: [0.76, 1.28], sizeY: [0.78, 1.32] },
  10: { palette: [[0.95, 0.62, 0.3], [0.86, 0.72, 0.32], [0.98, 0.5, 0.36]], glow: 0.0, sizeXZ: [0.82, 1.28], sizeY: [0.8, 1.28] },
  11: { palette: [[0.98, 0.78, 0.36], [0.98, 0.6, 0.4], [0.92, 0.88, 0.5]], glow: 0.0, sizeXZ: [0.78, 1.18], sizeY: [0.78, 1.18] },
  12: { palette: [[0.2, 0.74, 0.52], [0.18, 0.7, 0.66], [0.32, 0.82, 0.5]], glow: 0.0, sizeXZ: [0.82, 1.24], sizeY: [0.8, 1.26] },
  13: { palette: [[0.42, 0.9, 1.0], [0.55, 0.7, 1.0], [0.36, 1.0, 0.86]], glow: 0.95, sizeXZ: [0.82, 1.32], sizeY: [0.82, 1.32] },
  14: { palette: [[0.75, 0.52, 0.98], [0.96, 0.52, 0.82], [0.48, 0.72, 1.0]], glow: 0.85, sizeXZ: [0.68, 1.18], sizeY: [0.68, 1.18] },
  15: { palette: [[0.3, 0.86, 0.56], [0.24, 0.78, 0.7], [0.5, 0.88, 0.4]], glow: 0.0, sizeXZ: [0.78, 1.24], sizeY: [0.78, 1.26] },
  16: { palette: [[0.62, 0.54, 1.0], [0.42, 0.78, 1.0], [0.82, 0.5, 0.98]], glow: 0.95, sizeXZ: [0.82, 1.28], sizeY: [0.82, 1.28] },
  17: { palette: [[0.42, 0.94, 0.5], [0.3, 0.86, 0.6], [0.56, 0.9, 0.38]], glow: 0.0, sizeXZ: [0.78, 1.24], sizeY: [0.78, 1.24] },
};

interface FloraNiche {
  kind: LandFloraKind;
  /** Home biome affinities plus subtle neighboring biome spillover for ecotone diversity. */
  biomes: Partial<Record<BiomeId, number>>;
  idealMoisture: number;
  sigmaMoisture: number;
  idealHeat: number;
  sigmaHeat: number;
  idealHeight: number;
  sigmaHeight: number;
  /** Cohesive stand niche center along spatial grove field [-1..1]. */
  groveCenter: number;
  groveSigma: number;
  canopy: boolean;
}

const BIOME_CANOPY_RATE: Record<BiomeId, number> = {
  tidal: 0.34,
  meadow: 0.24,
  forest: 0.74,
  canyon: 0.26,
  basalt: 0.24,
};

// Continuous Gaussian niches: trees form cohesive regional stands instead of mixing back-to-back,
// while low neighbor-biome weights + shared climate tails let ecotone species blend organically.
const FLORA_NICHES: readonly FloraNiche[] = [
  // --- Groundcover & non-tree flora (scattered underneath stands and across clearings) ---
  {
    kind: 0,
    biomes: { meadow: 1.0, forest: 0.65, tidal: 0.14 },
    idealMoisture: 0.64, sigmaMoisture: 0.28,
    idealHeat: 0.48, sigmaHeat: 0.30,
    idealHeight: 6.5, sigmaHeight: 9.0,
    groveCenter: 0.0, groveSigma: 1.6,
    canopy: false,
  },
  {
    kind: 1,
    biomes: { basalt: 1.0, canyon: 0.72, forest: 0.06 },
    idealMoisture: 0.30, sigmaMoisture: 0.26,
    idealHeat: 0.54, sigmaHeat: 0.38,
    idealHeight: 16.0, sigmaHeight: 15.0,
    groveCenter: 0.0, groveSigma: 1.6,
    canopy: false,
  },
  {
    kind: 2,
    biomes: { tidal: 1.0, meadow: 0.38, canyon: 0.24 },
    idealMoisture: 0.68, sigmaMoisture: 0.34,
    idealHeat: 0.56, sigmaHeat: 0.34,
    idealHeight: 3.0, sigmaHeight: 6.5,
    groveCenter: 0.0, groveSigma: 1.6,
    canopy: false,
  },
  {
    kind: 4,
    biomes: { forest: 0.75, tidal: 0.52, meadow: 0.18 },
    idealMoisture: 0.70, sigmaMoisture: 0.26,
    idealHeat: 0.50, sigmaHeat: 0.30,
    idealHeight: 7.5, sigmaHeight: 8.5,
    groveCenter: 0.0, groveSigma: 1.6,
    canopy: false,
  },
  {
    kind: 5,
    biomes: { canyon: 1.0, basalt: 0.16, meadow: 0.08 },
    idealMoisture: 0.24, sigmaMoisture: 0.20,
    idealHeat: 0.72, sigmaHeat: 0.26,
    idealHeight: 10.0, sigmaHeight: 9.0,
    groveCenter: 0.0, groveSigma: 1.6,
    canopy: false,
  },

  // --- Canopy & signature trees (strong Gaussian grove partitioning -> unified single-species stands) ---
  {
    kind: 3, // Foundational canopy tree anchors forest highlands and scattered meadow copses
    biomes: { forest: 1.35, meadow: 0.62, tidal: 0.12 },
    idealMoisture: 0.66, sigmaMoisture: 0.24,
    idealHeat: 0.48, sigmaHeat: 0.26,
    idealHeight: 10.5, sigmaHeight: 8.5,
    groveCenter: -0.05, groveSigma: 0.62,
    canopy: true,
  },
  {
    kind: CORKSCREW_PINE,
    biomes: { forest: 1.10, basalt: 0.24, meadow: 0.10 },
    idealMoisture: 0.58, sigmaMoisture: 0.22,
    idealHeat: 0.34, sigmaHeat: 0.24,
    idealHeight: 14.5, sigmaHeight: 7.5,
    groveCenter: -0.78, groveSigma: 0.32,
    canopy: true,
  },
  {
    kind: PAGODA_TREE,
    biomes: { forest: 0.92, meadow: 0.18 },
    idealMoisture: 0.70, sigmaMoisture: 0.20,
    idealHeat: 0.50, sigmaHeat: 0.22,
    idealHeight: 10.0, sigmaHeight: 6.5,
    groveCenter: 0.76, groveSigma: 0.28,
    canopy: true,
  },
  {
    kind: LANTERN_WILLOW,
    biomes: { forest: 0.86, meadow: 0.54, tidal: 0.20 },
    idealMoisture: 0.78, sigmaMoisture: 0.20,
    idealHeat: 0.48, sigmaHeat: 0.24,
    idealHeight: 5.5, sigmaHeight: 5.5,
    groveCenter: -0.36, groveSigma: 0.28,
    canopy: true,
  },
  {
    kind: BELLCAP_DRIFTER,
    biomes: { meadow: 0.85, forest: 0.12 },
    idealMoisture: 0.68, sigmaMoisture: 0.22,
    idealHeat: 0.46, sigmaHeat: 0.24,
    idealHeight: 6.0, sigmaHeight: 5.5,
    groveCenter: 0.58, groveSigma: 0.24,
    canopy: true,
  },
  {
    kind: STILT_MANGROVE,
    biomes: { tidal: 1.35, forest: 0.12 },
    idealMoisture: 0.76, sigmaMoisture: 0.26,
    idealHeat: 0.60, sigmaHeat: 0.30,
    idealHeight: 0.5, sigmaHeight: 1.35,
    groveCenter: -0.25, groveSigma: 0.55,
    canopy: true,
  },
  {
    kind: TREE_FERN,
    biomes: { tidal: 0.92, forest: 0.68, meadow: 0.22 },
    idealMoisture: 0.72, sigmaMoisture: 0.24,
    idealHeat: 0.58, sigmaHeat: 0.26,
    idealHeight: 4.5, sigmaHeight: 5.5,
    groveCenter: 0.42, groveSigma: 0.34,
    canopy: true,
  },
  {
    kind: PARASOL_ACACIA,
    biomes: { canyon: 1.20, meadow: 0.24 },
    idealMoisture: 0.28, sigmaMoisture: 0.20,
    idealHeat: 0.70, sigmaHeat: 0.22,
    idealHeight: 9.0, sigmaHeight: 7.5,
    groveCenter: -0.45, groveSigma: 0.36,
    canopy: true,
  },
  {
    kind: BOTTLE_BAOBAB,
    biomes: { canyon: 0.95, meadow: 0.12 },
    idealMoisture: 0.22, sigmaMoisture: 0.18,
    idealHeat: 0.76, sigmaHeat: 0.22,
    idealHeight: 12.0, sigmaHeight: 8.5,
    groveCenter: 0.55, groveSigma: 0.28,
    canopy: true,
  },
  {
    kind: ANTLER_TREE,
    biomes: { basalt: 1.05, forest: 0.10 },
    idealMoisture: 0.36, sigmaMoisture: 0.25,
    idealHeat: 0.34, sigmaHeat: 0.28,
    idealHeight: 22.0, sigmaHeight: 9.5,
    groveCenter: -0.45, groveSigma: 0.32,
    canopy: true,
  },
  {
    kind: HALO_TREE,
    biomes: { basalt: 0.88, canyon: 0.10 },
    idealMoisture: 0.32, sigmaMoisture: 0.24,
    idealHeat: 0.42, sigmaHeat: 0.28,
    idealHeight: 24.0, sigmaHeight: 9.5,
    groveCenter: 0.52, groveSigma: 0.26,
    canopy: true,
  },
];

function gaussian(x: number, mu: number, sigma: number): number {
  const d = (x - mu) / sigma;
  return Math.exp(-d * d);
}

function selectNicheFlora(
  rng: () => number,
  s: { height: number; moisture: number; heat: number; biome: BiomeId },
  standField: number,
  canopyDensity: number,
): LandFloraKind {
  // Smooth Gaussian grove density shifts between open groundcover glades and forested canopy stands
  const canopyBoost = Math.max(0.18, Math.min(1.65, 0.85 + canopyDensity * 0.95));
  const wantsCanopy = rng() < Math.min(0.88, BIOME_CANOPY_RATE[s.biome] * canopyBoost);

  const candidates: Array<{ kind: LandFloraKind; weight: number }> = [];
  let total = 0;

  for (const niche of FLORA_NICHES) {
    if (niche.canopy !== wantsCanopy) continue;
    const biomeAff = niche.biomes[s.biome] ?? 0;
    if (biomeAff <= 0) continue;

    let env =
      biomeAff *
      gaussian(s.moisture, niche.idealMoisture, niche.sigmaMoisture) *
      gaussian(s.heat, niche.idealHeat, niche.sigmaHeat) *
      gaussian(s.height, niche.idealHeight, niche.sigmaHeight);

    if (niche.canopy) {
      // Sharpen grove peak so nearby trees overwhelmingly form single-species stands
      env *= gaussian(standField, niche.groveCenter, niche.groveSigma);
      env = Math.pow(env, 2.2);
    }

    if (env > 1e-4) {
      candidates.push({ kind: niche.kind, weight: env });
      total += env;
    }
  }

  if (total <= 0) {
    return wantsCanopy ? 3 : 0;
  }

  let roll = rng() * total;
  for (const c of candidates) {
    roll -= c.weight;
    if (roll <= 0) return c.kind;
  }
  return candidates[candidates.length - 1].kind;
}

type UnderwaterFloraKind = 6 | 7 | 18 | 19;

const UNDERWATER_PALETTES: Record<UnderwaterFloraKind, Array<[number, number, number]>> = {
  6: [
    [0.95, 0.36, 0.56],
    [0.98, 0.62, 0.25],
    [0.64, 0.42, 0.96],
    [0.24, 0.88, 0.84],
    [0.95, 0.82, 0.34],
  ],
  7: [
    [0.14, 0.78, 0.58],
    [0.18, 0.86, 0.76],
    [0.32, 0.68, 0.96],
    [0.28, 0.88, 0.44],
  ],
  18: [
    [0.32, 0.92, 0.96],
    [0.96, 0.48, 0.76],
    [0.58, 0.52, 1.0],
    [0.28, 0.96, 0.68],
  ],
  19: [
    [0.96, 0.52, 0.44],
    [0.44, 0.78, 1.0],
    [0.88, 0.56, 0.98],
    [0.26, 0.92, 0.82],
  ],
};

function placeUnderwaterFlora(
  buckets: Record<FloraKind, number[]>,
  rng: () => number,
  wx: number,
  wz: number,
  height: number,
  worldSeed: number,
): void {
  const patch = fbm2D(wx * 0.024, wz * 0.024, worldSeed + 881, 2);
  if (patch < -0.34) return;
  if (sampleTerrainDensityFromHeight(wx, height - 0.5, wz, height, worldSeed) <= 0) return;

  const waterDepth = WATER_LEVEL - height;
  const zoneWave = fbm2D(wx * 0.036 + 2.1, wz * 0.036 - 1.7, worldSeed + 1451, 2);
  const r = rng();

  let kind: UnderwaterFloraKind = 6;
  if (waterDepth > 2.4 && zoneWave > -0.05 && waterDepth < 26.0 && r < 0.56) {
    kind = 7;
  } else if (waterDepth > 14.0) {
    kind = r < 0.44 ? 18 : r < 0.78 ? 19 : 6;
  } else if (r < 0.36) {
    kind = 6;
  } else if (r < 0.66) {
    kind = 19;
  } else if (r < 0.86) {
    kind = 18;
  } else if (waterDepth > 2.0) {
    kind = 7;
  }

  const maxKelpScaleY = Math.max(0.55, Math.min(3.15, (waterDepth - 0.45) / 2.8));
  const hadalScaleBoost = waterDepth > 32.0 ? 1.0 + Math.min(0.65, (waterDepth - 32.0) * 0.018) : 1.0;
  const scaleXZ =
    (kind === 19 ? 0.72 + rng() * 0.95 : kind === 18 ? 0.62 + rng() * 0.88 : 0.68 + rng() * 0.92) * hadalScaleBoost;
  const scaleY =
    kind === 7
      ? (0.68 + rng() * 0.88) * maxKelpScaleY
      : (kind === 18 || kind === 19 ? 0.72 + rng() * 1.15 : 0.65 + rng() * 1.25) * hadalScaleBoost;

  const palette = UNDERWATER_PALETTES[kind];
  const baseCol = palette[Math.floor(rng() * palette.length)];
  const color = jitterColor(rng, baseCol, 0.24);
  const deepGlowBoost = Math.min(1.45, Math.max(0, (waterDepth - 10.0) * 0.028));
  const glow = (kind === 7 ? 0.55 : kind === 18 ? 0.92 : kind === 19 ? 0.78 : 0.72) + deepGlowBoost;

  buckets[kind].push(
    wx,
    height - 0.14,
    wz,
    scaleXZ,
    color[0],
    color[1],
    color[2],
    glow,
    rng() * Math.PI * 2,
    rng() * 10,
    kind,
    scaleY,
  );
}

export function generateChunkFlora(cx: number, cz: number, worldSeed: number): ChunkFloraBuckets {
  const seed = Math.floor(hash2D(cx, cz, worldSeed + 4099) * 0xffffffff);
  const rng = createRng(seed);
  const buckets = floraRecord<number[]>(() => []);

  const originX = cx * CHUNK_SIZE;
  const originZ = cz * CHUNK_SIZE;

  let anyUnderwater = false;
  for (let gz = 0; gz <= 2 && !anyUnderwater; gz++) {
    for (let gx = 0; gx <= 2 && !anyUnderwater; gx++) {
      if (sampleTerrain(originX + (gx * CHUNK_SIZE) / 2, originZ + (gz * CHUNK_SIZE) / 2, worldSeed).height < WATER_LEVEL - 0.4) {
        anyUnderwater = true;
      }
    }
  }

  for (let i = 0; i < 110; i++) {
    const wx = originX + rng() * CHUNK_SIZE;
    const wz = originZ + rng() * CHUNK_SIZE;
    const s = sampleTerrain(wx, wz, worldSeed);

    if (s.height < WATER_LEVEL - 0.45) {
      anyUnderwater = true;
      placeUnderwaterFlora(buckets, rng, wx, wz, s.height, worldSeed);
      continue;
    }

    // Skip open cave mouths, thin archway lips, and sinkhole skylights so trees stay rooted on solid terrain
    if (
      sampleTerrainDensityFromHeight(wx, s.height - 0.65, wz, s.height, worldSeed) <= 0.1 ||
      sampleTerrainDensityFromHeight(wx, s.height - 1.5, wz, s.height, worldSeed) <= 0.0
    ) {
      continue;
    }

    // Spatial stand field (~170m groves) + clearing density mask + harmonized stand tint
    const standField = Math.max(-1, Math.min(1, fbm2D(wx * 0.0058, wz * 0.0058, worldSeed + 1709, 2) * 1.45));
    const canopyDensity = fbm2D(wx * 0.011 + 3.7, wz * 0.011 - 2.4, worldSeed + 2311, 2);
    const tintWave = Math.max(0, Math.min(0.999, fbm2D(wx * 0.013 - 1.9, wz * 0.013 + 4.2, worldSeed + 3191, 2) * 0.5 + 0.5));

    const kind = selectNicheFlora(rng, s, standField, canopyDensity);
    const style = FLORA_STYLES[kind];

    const palIdx = Math.min(style.palette.length - 1, Math.floor(tintWave * style.palette.length));
    const baseColor = style.palette[palIdx];
    const glow = style.glow;

    // Trees stay closely scaled within their grove; small ground flora keeps looser variation
    const uniformSize = style.sizeXZ[0] + rng() * (style.sizeXZ[1] - style.sizeXZ[0]);
    const isTree = kind === 3 || kind >= 8;
    const scaleXZ = isTree ? uniformSize * (0.92 + rng() * 0.16) : uniformSize;
    const scaleY = isTree
      ? uniformSize * (0.9 + rng() * 0.2)
      : style.sizeY[0] + rng() * (style.sizeY[1] - style.sizeY[0]);

    const color = jitterColor(rng, baseColor, isTree ? 0.12 : 0.22);
    buckets[kind].push(
      wx,
      s.height - 0.15,
      wz,
      scaleXZ,
      color[0],
      color[1],
      color[2],
      glow,
      rng() * Math.PI * 2,
      rng() * 10,
      kind,
      scaleY,
    );
  }

  // Dedicated denser underwater reef, kelp-forest & abyssal sponge pass when chunk has water
  if (anyUnderwater) {
    for (let i = 0; i < 165; i++) {
      const wx = originX + rng() * CHUNK_SIZE;
      const wz = originZ + rng() * CHUNK_SIZE;
      const s = sampleTerrain(wx, wz, worldSeed);
      if (s.height < WATER_LEVEL - 0.45) {
        placeUnderwaterFlora(buckets, rng, wx, wz, s.height, worldSeed);
      }
    }
  }

  // Populate procedural cave chamber floors with glowing mushrooms, crystal spires, and sea-cave corals
  const chunkCaves = getCavesInBounds(originX, originX + CHUNK_SIZE, originZ, originZ + CHUNK_SIZE, worldSeed);
  for (let cIdx = 0; cIdx < chunkCaves.length; cIdx++) {
    const sys = chunkCaves[cIdx];
    for (let sIdx = 0; sIdx < sys.decorSpots.length; sIdx++) {
      const spot = sys.decorSpots[sIdx];
      if (
        spot.x < originX ||
        spot.x >= originX + CHUNK_SIZE ||
        spot.z < originZ ||
        spot.z >= originZ + CHUNK_SIZE
      ) {
        continue;
      }
      // Verify solid floor below and open cavern headroom above
      const dBelow = sampleTerrainDensity(spot.x, spot.y - 0.85, spot.z, worldSeed);
      const dAbove = sampleTerrainDensity(spot.x, spot.y + 1.4, spot.z, worldSeed);
      if (dBelow <= 0.08 || dAbove >= -0.25) continue;

      // Binary refine exact cave floor Y so decor sits flush on the stone floor
      let lo = spot.y - 0.85;
      let hi = spot.y + 1.4;
      for (let it = 0; it < 6; it++) {
        const mid = (lo + hi) * 0.5;
        if (sampleTerrainDensity(spot.x, mid, spot.z, worldSeed) > 0) lo = mid;
        else hi = mid;
      }
      const floorY = (lo + hi) * 0.5;

      if (spot.kind === 'coral') {
        const kind: FloraKind = rng() < 0.55 ? 18 : 6;
        const pal = UNDERWATER_PALETTES[kind];
        const col = jitterColor(rng, pal[Math.floor(rng() * pal.length)], 0.2);
        buckets[kind].push(
          spot.x,
          floorY - 0.12,
          spot.z,
          spot.scale * 0.9,
          col[0],
          col[1],
          col[2],
          1.35,
          rng() * Math.PI * 2,
          rng() * 10,
          kind,
          spot.scale * (0.85 + rng() * 0.4),
        );
      } else if (spot.kind === 'crystal') {
        const palettes: Array<[number, number, number]> = [
          [0.36, 0.88, 1.0],
          [0.68, 0.48, 1.0],
          [0.24, 0.96, 0.78],
          [0.98, 0.68, 0.34],
        ];
        const col = jitterColor(rng, palettes[Math.floor(rng() * palettes.length)], 0.16);
        buckets[1].push(
          spot.x,
          floorY - 0.16,
          spot.z,
          spot.scale * (0.65 + rng() * 0.45),
          col[0],
          col[1],
          col[2],
          1.55,
          rng() * Math.PI * 2,
          rng() * 10,
          1,
          spot.scale * (0.75 + rng() * 0.75),
        );
      } else {
        const palettes: Array<[number, number, number]> = [
          [0.22, 0.96, 0.76],
          [0.38, 0.78, 1.0],
          [0.58, 0.98, 0.48],
          [0.74, 0.52, 1.0],
        ];
        const col = jitterColor(rng, palettes[Math.floor(rng() * palettes.length)], 0.16);
        buckets[0].push(
          spot.x,
          floorY - 0.12,
          spot.z,
          spot.scale * (0.75 + rng() * 0.55),
          col[0],
          col[1],
          col[2],
          1.45,
          rng() * Math.PI * 2,
          rng() * 10,
          0,
          spot.scale * (0.7 + rng() * 0.5),
        );
      }
    }
  }

  return floraRecord((kind) => new Float32Array(buckets[kind]));
}

export interface TreeCollider {
  x: number;
  z: number;
  baseY: number;
  topY: number;
  trunkRadius: number;
  canopyY: number;
  canopyRadius: number;
}

const TREE_COLLIDER_PROFILES: Partial<
  Record<FloraKind, { trunkRadius: number; trunkHeight: number; canopyY: number; canopyRadius: number }>
> = {
  0: { trunkRadius: 0.22, trunkHeight: 1.5, canopyY: 1.72, canopyRadius: 0.92 },
  1: { trunkRadius: 0.36, trunkHeight: 2.6, canopyY: 1.55, canopyRadius: 0.42 },
  3: { trunkRadius: 0.44, trunkHeight: 6.2, canopyY: 6.5, canopyRadius: 2.35 },
  4: { trunkRadius: 0.32, trunkHeight: 8.8, canopyY: 8.2, canopyRadius: 2.45 },
  5: { trunkRadius: 0.36, trunkHeight: 4.8, canopyY: 3.1, canopyRadius: 0.92 },
  6: { trunkRadius: 0.34, trunkHeight: 1.7, canopyY: 1.15, canopyRadius: 0.85 },
  8: { trunkRadius: 0.38, trunkHeight: 7.2, canopyY: 7.4, canopyRadius: 2.4 },
  9: { trunkRadius: 0.36, trunkHeight: 9.6, canopyY: 6.8, canopyRadius: 1.95 },
  10: { trunkRadius: 0.36, trunkHeight: 6.8, canopyY: 7.0, canopyRadius: 2.75 },
  11: { trunkRadius: 0.72, trunkHeight: 7.2, canopyY: 7.6, canopyRadius: 2.4 },
  12: { trunkRadius: 0.52, trunkHeight: 6.6, canopyY: 6.8, canopyRadius: 2.25 },
  13: { trunkRadius: 0.38, trunkHeight: 7.8, canopyY: 7.5, canopyRadius: 2.3 },
  14: { trunkRadius: 0.32, trunkHeight: 7.4, canopyY: 7.6, canopyRadius: 2.15 },
  15: { trunkRadius: 0.34, trunkHeight: 9.0, canopyY: 6.6, canopyRadius: 2.1 },
  16: { trunkRadius: 0.35, trunkHeight: 7.6, canopyY: 7.4, canopyRadius: 2.05 },
  17: { trunkRadius: 0.24, trunkHeight: 3.9, canopyY: 4.1, canopyRadius: 1.7 },
};

const COLLIDER_TREE_KINDS: readonly FloraKind[] = [0, 1, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const chunkColliderCache = new Map<string, TreeCollider[]>();

function getChunkTreeColliders(cx: number, cz: number, worldSeed: number): TreeCollider[] {
  const key = `${worldSeed}:${cx},${cz}`;
  const cached = chunkColliderCache.get(key);
  if (cached) return cached;

  const buckets = generateChunkFlora(cx, cz, worldSeed);
  const out: TreeCollider[] = [];
  for (const kind of COLLIDER_TREE_KINDS) {
    const prof = TREE_COLLIDER_PROFILES[kind];
    const buf = buckets[kind];
    if (!prof || buf.length === 0) continue;
    for (let i = 0; i < buf.length; i += 12) {
      const wx = buf[i];
      const baseY = buf[i + 1];
      const wz = buf[i + 2];
      const scaleXZ = buf[i + 3];
      const scaleY = buf[i + 11];
      out.push({
        x: wx,
        z: wz,
        baseY,
        topY: baseY + prof.trunkHeight * scaleY,
        trunkRadius: prof.trunkRadius * scaleXZ,
        canopyY: baseY + prof.canopyY * scaleY,
        canopyRadius: prof.canopyRadius * scaleXZ,
      });
    }
  }

  chunkColliderCache.set(key, out);
  if (chunkColliderCache.size > 48) {
    const firstKey = chunkColliderCache.keys().next().value;
    if (firstKey !== undefined) chunkColliderCache.delete(firstKey);
  }
  return out;
}

/** Returns all tree collision cylinders/canopy hook targets inside the active 3x3 chunk window. */
export function getActiveTreeColliders(px: number, pz: number, worldSeed: number): TreeCollider[] {
  const cx = Math.floor(px / CHUNK_SIZE);
  const cz = Math.floor(pz / CHUNK_SIZE);
  const all: TreeCollider[] = [];
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const list = getChunkTreeColliders(cx + dx, cz + dz, worldSeed);
      for (let i = 0; i < list.length; i++) all.push(list[i]);
    }
  }
  return all;
}

/** Resolves horizontal cylinder collisions against nearby tree trunks for a player capsule. */
export function resolveTreeCollisions(
  colliders: readonly TreeCollider[],
  px: number,
  footY: number,
  topY: number,
  pz: number,
  playerRadius = 0.48,
): { x: number; z: number } {
  let outX = px;
  let outZ = pz;
  for (let i = 0; i < colliders.length; i++) {
    const t = colliders[i];
    if (topY < t.baseY || footY > t.topY) continue;
    const minSep = t.trunkRadius + playerRadius;
    const dx = outX - t.x;
    const dz = outZ - t.z;
    const d2 = dx * dx + dz * dz;
    if (d2 >= minSep * minSep) continue;
    const d = Math.sqrt(d2);
    if (d > 1e-4) {
      const push = minSep - d;
      outX += (dx / d) * push;
      outZ += (dz / d) * push;
    } else {
      outX += minSep;
    }
  }
  return { x: outX, z: outZ };
}

export interface TreeRayHit {
  x: number;
  y: number;
  z: number;
  dist: number;
  part: 'trunk' | 'canopy';
}

/** Raycasts against tree trunks (vertical cylinders) and tree canopies (elevated hook spheres). */
export function raycastTrees(
  colliders: readonly TreeCollider[],
  origin: [number, number, number],
  dir: [number, number, number],
  maxDist: number,
  aimAssistRadius = 0,
): TreeRayHit | null {
  let best: TreeRayHit | null = null;
  let bestDist = maxDist;
  const [ox, oy, oz] = origin;
  const [dx, dy, dz] = dir;
  const aXZ = dx * dx + dz * dz;

  for (let i = 0; i < colliders.length; i++) {
    const t = colliders[i];

    // Quick bounding sphere cull around whole tree
    const midY = (t.baseY + Math.max(t.topY, t.canopyY + t.canopyRadius)) * 0.5;
    const bx = t.x - ox;
    const by = midY - oy;
    const bz = t.z - oz;
    const proj = bx * dx + by * dy + bz * dz;
    const boundR = Math.max(t.topY - t.baseY, t.canopyRadius * 2) + aimAssistRadius + 2.0;
    if (proj < -boundR || proj > bestDist + boundR) continue;

    // 1. Canopy sphere test (great high grapple points)
    const cr = t.canopyRadius * 0.72 + aimAssistRadius;
    const fx = ox - t.x;
    const fy = oy - t.canopyY;
    const fz = oz - t.z;
    const b = fx * dx + fy * dy + fz * dz;
    const c = fx * fx + fy * fy + fz * fz - cr * cr;
    const disc = b * b - c;
    if (disc >= 0) {
      const sqrtD = Math.sqrt(disc);
      const hitT = -b - sqrtD >= 0.4 ? -b - sqrtD : -b + sqrtD;
      if (hitT >= 0.4 && hitT < bestDist) {
        bestDist = hitT;
        best = {
          x: ox + dx * hitT,
          y: oy + dy * hitT,
          z: oz + dz * hitT,
          dist: hitT,
          part: 'canopy',
        };
      }
    }

    // 2. Trunk finite cylinder test
    if (aXZ > 1e-6) {
      const tr = t.trunkRadius + aimAssistRadius * 0.65;
      const rx = ox - t.x;
      const rz = oz - t.z;
      const hb = rx * dx + rz * dz;
      const hc = rx * rx + rz * rz - tr * tr;
      const hDisc = hb * hb - aXZ * hc;
      if (hDisc >= 0) {
        const sqrtH = Math.sqrt(hDisc);
        const tCyl = (-hb - sqrtH) / aXZ;
        if (tCyl >= 0.4 && tCyl < bestDist) {
          const hy = oy + dy * tCyl;
          if (hy >= t.baseY && hy <= t.topY) {
            bestDist = tCyl;
            best = {
              x: ox + dx * tCyl,
              y: hy,
              z: oz + dz * tCyl,
              dist: tCyl,
              part: 'trunk',
            };
          }
        }
      }
    }
  }

  return best;
}
