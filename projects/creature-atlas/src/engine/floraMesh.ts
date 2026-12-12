import { sampleTerrain, WATER_LEVEL } from '../procgen/biomes';
import { fbm2D } from '../procgen/noise';
import { createRng, hash2D } from '../procgen/rng';
import { createIndexBuffer, createVertexBuffer } from './gpu';
import { CHUNK_SIZE } from './terrainMesh';
import { buildTreeGeometries, type TreeKind } from './treeMeshes';

// 0: mushroom, 1: crystal spire, 2: reed, 3: tall canopy tree, 4: sky-frond spire, 5: canyon pillar,
// 6: coral cluster, 7: underwater kelp/sea plant,
// 8..17: trees from treeMeshes.ts (willow, corkscrew pine, parasol acacia, bottle baobab, stilt mangrove,
// antler tree, bellcap drifter, pagoda tree, halo tree, tree fern)
export const ALL_FLORA_KINDS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17] as const;
export type FloraKind = (typeof ALL_FLORA_KINDS)[number];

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

  // 1: Crystal Spire
  const crysV: number[] = [];
  const crysI: number[] = [];
  buildConeOrCylinder(crysV, crysI, 5, 0, 0.42, 2.2, 0.28, 0.1, 0.7);
  buildConeOrCylinder(crysV, crysI, 5, 2.2, 0.28, 2.85, 0.01, 0.7, 1.0);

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

interface TreeStyle {
  palette: Array<[number, number, number]>;
  glow: number;
  /** Uniform size range; each axis then varies a little on its own. */
  size: [number, number];
}

const TREE_STYLES: Record<TreeKind, TreeStyle> = {
  8: { palette: [[0.3, 0.9, 0.6], [0.45, 0.95, 0.78], [0.62, 0.86, 0.98]], glow: 0.8, size: [0.8, 1.2] },
  9: { palette: [[0.2, 0.82, 0.62], [0.16, 0.7, 0.5], [0.3, 0.88, 0.8]], glow: 0.55, size: [0.8, 1.25] },
  10: { palette: [[0.95, 0.62, 0.3], [0.86, 0.72, 0.32], [0.98, 0.5, 0.36]], glow: 0.45, size: [0.85, 1.25] },
  11: { palette: [[0.98, 0.78, 0.36], [0.98, 0.6, 0.4], [0.92, 0.88, 0.5]], glow: 0.7, size: [0.8, 1.15] },
  12: { palette: [[0.2, 0.74, 0.52], [0.18, 0.7, 0.66], [0.32, 0.82, 0.5]], glow: 0.6, size: [0.85, 1.2] },
  13: { palette: [[0.42, 0.9, 1.0], [0.55, 0.7, 1.0], [0.36, 1.0, 0.86]], glow: 0.95, size: [0.85, 1.3] },
  14: { palette: [[0.75, 0.52, 0.98], [0.96, 0.52, 0.82], [0.48, 0.72, 1.0]], glow: 0.85, size: [0.7, 1.15] },
  15: { palette: [[0.3, 0.86, 0.56], [0.24, 0.78, 0.7], [0.5, 0.88, 0.4]], glow: 0.6, size: [0.8, 1.2] },
  16: { palette: [[0.62, 0.54, 1.0], [0.42, 0.78, 1.0], [0.82, 0.5, 0.98]], glow: 0.95, size: [0.85, 1.25] },
  17: { palette: [[0.42, 0.94, 0.5], [0.3, 0.86, 0.6], [0.56, 0.9, 0.38]], glow: 0.6, size: [0.8, 1.2] },
};

export function generateChunkFlora(cx: number, cz: number, worldSeed: number): ChunkFloraBuckets {
  const seed = Math.floor(hash2D(cx, cz, worldSeed + 4099) * 0xffffffff);
  const rng = createRng(seed);
  const buckets = floraRecord<number[]>(() => []);

  const originX = cx * CHUNK_SIZE;
  const originZ = cz * CHUNK_SIZE;

  for (let i = 0; i < 110; i++) {
    const wx = originX + rng() * CHUNK_SIZE;
    const wz = originZ + rng() * CHUNK_SIZE;
    const s = sampleTerrain(wx, wz, worldSeed);

    // Underwater seafloor reef patches (leaving open bare silt/sand elsewhere)
    if (s.height < WATER_LEVEL - 0.55) {
      const patch = fbm2D(wx * 0.022, wz * 0.022, worldSeed + 881, 2);
      if (patch < 0.02) continue;

      const waterDepth = WATER_LEVEL - s.height;
      const isKelp = waterDepth > 2.0 && rng() < 0.58;
      const kind: FloraKind = isKelp ? 7 : 6;
      const maxKelpScaleY = Math.max(0.55, Math.min(1.85, (waterDepth - 0.45) / 3.1));
      const scaleXZ = 0.65 + rng() * 0.85;
      const scaleY = isKelp ? (0.65 + rng() * 0.85) * maxKelpScaleY : 0.6 + rng() * 1.1;

      const coralPalette: Array<[number, number, number]> = [
        [0.95, 0.36, 0.56],
        [0.98, 0.62, 0.25],
        [0.64, 0.42, 0.96],
        [0.24, 0.88, 0.84],
        [0.95, 0.82, 0.34],
      ];
      const kelpPalette: Array<[number, number, number]> = [
        [0.14, 0.78, 0.58],
        [0.18, 0.86, 0.76],
        [0.32, 0.68, 0.96],
        [0.28, 0.88, 0.44],
      ];
      const baseCol = isKelp
        ? kelpPalette[Math.floor(rng() * kelpPalette.length)]
        : coralPalette[Math.floor(rng() * coralPalette.length)];
      const color = jitterColor(rng, baseCol, 0.26);
      const glow = isKelp ? 0.55 : 0.72;

      buckets[kind].push(
        wx,
        s.height - 0.12,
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
      continue;
    }

    let kind: FloraKind = 0;
    let baseColor: [number, number, number] = [0.35, 0.9, 0.55];
    let glow = 0.6;
    let scaleXZ = 0.65 + rng() * 0.85;
    let scaleY = 0.65 + rng() * 1.05;

    const r = rng();
    let tree: FloraKind | null = null;

    if (s.biome === 'tidal') {
      if (s.height < 1.1 && r < 0.3) {
        tree = STILT_MANGROVE;
      } else if (r < 0.42) {
        tree = TREE_FERN;
      } else if (r < 0.56) {
        kind = 4;
        baseColor = rng() < 0.5 ? [0.18, 0.85, 0.72] : [0.32, 0.76, 0.94];
        glow = 0.65;
        scaleXZ = 0.68 + rng() * 0.65;
        scaleY = 0.72 + rng() * 0.75;
      } else {
        kind = 2;
        baseColor = [0.22, 0.85, 0.78];
        glow = 0.45;
      }
    } else if (s.biome === 'forest') {
      if (r < 0.26) {
        kind = 3;
        const greens: Array<[number, number, number]> = [
          [0.16, 0.72, 0.44],
          [0.26, 0.84, 0.56],
          [0.14, 0.64, 0.58],
          [0.42, 0.82, 0.36],
        ];
        baseColor = greens[Math.floor(rng() * greens.length)];
        glow = 0.52;
        scaleXZ = 0.72 + rng() * 0.95;
        scaleY = 0.85 + rng() * 1.1;
      } else if (r < 0.38) {
        tree = CORKSCREW_PINE;
      } else if (r < 0.48) {
        tree = PAGODA_TREE;
      } else if (r < 0.58) {
        tree = LANTERN_WILLOW;
      } else if (r < 0.67) {
        tree = TREE_FERN;
      } else if (r < 0.82) {
        kind = 4;
        baseColor = rng() < 0.5 ? [0.28, 0.92, 0.66] : [0.25, 0.82, 0.94];
        glow = 0.75;
        scaleXZ = 0.7 + rng() * 0.85;
        scaleY = 0.8 + rng() * 0.95;
      } else {
        kind = 0;
        baseColor = rng() < 0.5 ? [0.42, 0.96, 0.68] : [0.82, 0.46, 0.96];
        glow = 0.85;
      }
    } else if (s.biome === 'meadow') {
      if (r < 0.11) {
        tree = BELLCAP_DRIFTER;
      } else if (r < 0.17) {
        tree = LANTERN_WILLOW;
      } else if (r < 0.27) {
        kind = 3;
        baseColor = [0.26, 0.78, 0.52];
        glow = 0.6;
        scaleXZ = 0.7 + rng() * 0.75;
        scaleY = 0.7 + rng() * 0.85;
      } else {
        kind = 0;
        const caps: Array<[number, number, number]> = [
          [0.32, 0.92, 0.62],
          [0.76, 0.45, 0.96],
          [0.96, 0.58, 0.48],
          [0.36, 0.84, 0.96],
        ];
        baseColor = caps[Math.floor(rng() * caps.length)];
        glow = 0.85;
      }
    } else if (s.biome === 'canyon') {
      if (r < 0.3) {
        kind = 5;
        baseColor = rng() < 0.6 ? [0.45, 0.74, 0.36] : [0.68, 0.78, 0.34];
        glow = 0.25;
        scaleXZ = 0.65 + rng() * 0.75;
        scaleY = 0.68 + rng() * 0.95;
      } else if (r < 0.42) {
        tree = PARASOL_ACACIA;
      } else if (r < 0.52) {
        tree = BOTTLE_BAOBAB;
      } else if (r < 0.82) {
        kind = 1;
        baseColor = rng() < 0.5 ? [0.95, 0.58, 0.28] : [0.96, 0.38, 0.45];
        glow = 0.38;
      } else {
        kind = 2;
        baseColor = [0.85, 0.62, 0.35];
        glow = 0.2;
      }
    } else {
      if (r < 0.18) {
        tree = ANTLER_TREE;
      } else if (r < 0.3) {
        tree = HALO_TREE;
      } else {
        kind = 1;
        baseColor = rng() < 0.5 ? [0.42, 0.58, 1.0] : [0.68, 0.44, 1.0];
        glow = 0.95;
        scaleXZ = 0.68 + rng() * 0.9;
        scaleY = 0.8 + rng() * 1.35;
      }
    }

    if (tree !== null) {
      const style = TREE_STYLES[tree as TreeKind];
      kind = tree;
      baseColor = style.palette[Math.floor(rng() * style.palette.length)];
      glow = style.glow;
      const size = style.size[0] + rng() * (style.size[1] - style.size[0]);
      scaleXZ = size * (0.9 + rng() * 0.2);
      scaleY = size * (0.88 + rng() * 0.24);
    }

    const color = jitterColor(rng, baseColor, 0.22);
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

  return floraRecord((kind) => new Float32Array(buckets[kind]));
}
