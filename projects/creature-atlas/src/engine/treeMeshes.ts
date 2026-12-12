import { createRng } from '../procgen/rng';

/**
 * Procedural tree geometry for flora kinds 8..17.
 *
 * Pure CPU code: every builder returns interleaved vertices
 * (pos.xyz, normal.xyz, tipMask) and triangle indices, the same layout
 * as the other flora meshes. Nothing here touches the GPU.
 *
 * tipMask conventions, shared with flora.wgsl:
 *   0.00 .. 0.30  bark (tree kinds blend to a per-kind bark color)
 *   0.30 .. 1.00  living tissue in the instance color, glow and sway rise with the value
 *   1.00 .. 2.00  emissive pods: brightest glow, gentle pulse
 *   >= 2.50       spinning parts: the shader subtracts TIP_SPIN, then orbits the part around the trunk
 */

export type Vec3 = [number, number, number];

export interface FloraGeometry {
  vertices: number[];
  indices: number[];
}

export const TIP_POD = 1.6;
export const TIP_SPIN = 3.0;

export const TREE_KINDS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17] as const;
export type TreeKind = (typeof TREE_KINDS)[number];

export const TREE_NAMES: Record<TreeKind, string> = {
  8: 'Lantern Willow',
  9: 'Corkscrew Pine',
  10: 'Parasol Acacia',
  11: 'Bottle Baobab',
  12: 'Stilt Mangrove',
  13: 'Antler Tree',
  14: 'Bellcap Drifter',
  15: 'Pagoda Tree',
  16: 'Halo Tree',
  17: 'Tree Fern',
};

// ------------------------------------------------------------------ vec3 --

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

function norm(a: Vec3, fallback: Vec3 = [0, 1, 0]): Vec3 {
  const l = len(a);
  return l > 1e-6 ? [a[0] / l, a[1] / l, a[2] / l] : fallback;
}

function anyPerp(t: Vec3): Vec3 {
  const axis: Vec3 = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  return norm(cross(t, axis), [1, 0, 0]);
}

/** Tilt `d` away from itself by `angle`, toward the side picked by `phi`. */
function tilt(d: Vec3, angle: number, phi: number): Vec3 {
  const n = anyPerp(d);
  const b = cross(d, n);
  const side = add(mul(n, Math.cos(phi)), mul(b, Math.sin(phi)));
  return norm(add(mul(d, Math.cos(angle)), mul(side, Math.sin(angle))));
}

function bezier(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number): Vec3 {
  const u = 1 - t;
  return add(
    add(mul(p0, u * u * u), mul(p1, 3 * u * u * t)),
    add(mul(p2, 3 * u * t * t), mul(p3, t * t * t)),
  );
}

// -------------------------------------------------------------- builder --

class Geo {
  vertices: number[] = [];
  indices: number[] = [];

  get count(): number {
    return this.vertices.length / 7;
  }

  vert(p: Vec3, n: Vec3, tip: number): void {
    this.vertices.push(p[0], p[1], p[2], n[0], n[1], n[2], tip);
  }

  /** Stitch `rows` rings of `cols + 1` vertices each, starting at `start`. */
  grid(start: number, rows: number, cols: number): void {
    const stride = cols + 1;
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols; c++) {
        const a = start + r * stride + c;
        const b = a + stride;
        this.indices.push(a, a + 1, b + 1, a, b + 1, b);
      }
    }
  }

  done(): FloraGeometry {
    if (this.count > 65535) {
      throw new Error(`Tree mesh has ${this.count} vertices, over the uint16 index limit.`);
    }
    return { vertices: this.vertices, indices: this.indices };
  }
}

interface TubePoint {
  p: Vec3;
  r: number;
  tip: number;
}

/** Sweep a circle along a polyline, with frames carried along the path so it never twists. */
function tube(g: Geo, pts: TubePoint[], segs: number): void {
  const n = pts.length;
  if (n < 2) return;
  const start = g.count;
  let normal: Vec3 | null = null;
  for (let k = 0; k < n; k++) {
    const t = norm(sub(pts[Math.min(n - 1, k + 1)].p, pts[Math.max(0, k - 1)].p));
    normal = normal ? norm(sub(normal, mul(t, dot(normal, t))), anyPerp(t)) : anyPerp(t);
    const binormal = cross(t, normal);
    const { p, r, tip } = pts[k];
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const d = add(mul(normal, Math.cos(a)), mul(binormal, Math.sin(a)));
      g.vert(add(p, mul(d, r)), d, tip);
    }
  }
  g.grid(start, n, segs);
}

interface LathePoint {
  y: number;
  r: number;
  tip: number;
}

interface LatheOptions {
  at?: Vec3;
  sx?: number;
  sy?: number;
  sz?: number;
  /** Radius multiplier by angle and profile height: grooves, scallops, buttresses. */
  radial?: (a: number, y: number) => number;
  /** Turn the surface inside out, for linings seen from below. */
  flip?: boolean;
}

/** Spin a profile (listed bottom to top along the outer surface) around the vertical axis. */
function lathe(g: Geo, prof: LathePoint[], segs: number, o: LatheOptions = {}): void {
  const at = o.at ?? [0, 0, 0];
  const sx = o.sx ?? 1;
  const sy = o.sy ?? 1;
  const sz = o.sz ?? 1;
  const start = g.count;
  for (let k = 0; k < prof.length; k++) {
    const prev = prof[Math.max(0, k - 1)];
    const next = prof[Math.min(prof.length - 1, k + 1)];
    let nr = next.y - prev.y;
    let ny = -(next.r - prev.r);
    const nl = Math.hypot(nr, ny) || 1;
    nr /= nl;
    ny /= nl;
    if (o.flip) {
      nr = -nr;
      ny = -ny;
    }
    const { y, r, tip } = prof[k];
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const m = o.radial ? o.radial(a, y) : 1;
      const c = Math.cos(a);
      const si = Math.sin(a);
      const p: Vec3 = [at[0] + c * r * m * sx, at[1] + y * sy, at[2] + si * r * m * sz];
      g.vert(p, norm([(c * nr) / sx, ny / sy, (si * nr) / sz]), tip);
    }
  }
  g.grid(start, prof.length, segs);
}

function ellipsoid(g: Geo, at: Vec3, rx: number, ry: number, tip: number, segs = 8, rings = 6): void {
  const prof: LathePoint[] = [];
  for (let j = 0; j <= rings; j++) {
    const th = -Math.PI / 2 + (Math.PI * j) / rings;
    prof.push({ y: Math.sin(th) * ry, r: Math.cos(th) * rx, tip });
  }
  lathe(g, prof, segs, { at });
}

function torus(
  g: Geo,
  at: Vec3,
  major: number,
  minor: number,
  tiltX: number,
  tiltZ: number,
  tip: number,
  segsMajor = 32,
  segsMinor = 6,
): void {
  const cx = Math.cos(tiltX);
  const sx = Math.sin(tiltX);
  const cz = Math.cos(tiltZ);
  const sz = Math.sin(tiltZ);
  const rot = (v: Vec3): Vec3 => {
    const y1 = v[1] * cx - v[2] * sx;
    const z1 = v[1] * sx + v[2] * cx;
    return [v[0] * cz - y1 * sz, v[0] * sz + y1 * cz, z1];
  };
  const start = g.count;
  for (let i = 0; i <= segsMajor; i++) {
    const u = (i / segsMajor) * Math.PI * 2;
    for (let j = 0; j <= segsMinor; j++) {
      const v = (j / segsMinor) * Math.PI * 2;
      const n: Vec3 = [Math.cos(u) * Math.cos(v), Math.sin(v), Math.sin(u) * Math.cos(v)];
      const p: Vec3 = [Math.cos(u) * major + n[0] * minor, n[1] * minor, Math.sin(u) * major + n[2] * minor];
      g.vert(add(at, rot(p)), rot(n), tip);
    }
  }
  g.grid(start, segsMajor + 1, segsMinor);
}

interface RibbonPoint {
  p: Vec3;
  w: number;
  tip: number;
}

/** A flat strip along a path; `side` sets which way it is wide. Normals face up. */
function ribbon(g: Geo, pts: RibbonPoint[], side: Vec3): void {
  const start = g.count;
  for (let k = 0; k < pts.length; k++) {
    const t = norm(sub(pts[Math.min(pts.length - 1, k + 1)].p, pts[Math.max(0, k - 1)].p));
    const s = norm(sub(side, mul(t, dot(side, t))), anyPerp(t));
    let n = norm(cross(t, s));
    if (n[1] < 0) n = mul(n, -1);
    const { p, w, tip } = pts[k];
    g.vert(add(p, mul(s, -w / 2)), n, tip);
    g.vert(add(p, mul(s, w / 2)), n, tip);
  }
  g.grid(start, pts.length, 1);
}

/** Sample a cubic bezier into tube points with linearly varying radius and tip. */
function curve(
  p0: Vec3,
  p1: Vec3,
  p2: Vec3,
  p3: Vec3,
  steps: number,
  r0: number,
  r1: number,
  tip0: number,
  tip1: number,
): TubePoint[] {
  const out: TubePoint[] = [];
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    out.push({ p: bezier(p0, p1, p2, p3, t), r: lerp(r0, r1, t), tip: lerp(tip0, tip1, t) });
  }
  return out;
}

interface BranchOptions {
  maxLevel: number;
  children: (level: number) => number;
  spread: number;
  lengthDecay: number;
  radiusDecay: number;
  /** Added to the direction's y each step: negative droops, positive lifts. */
  gravity: number;
  wobble: number;
  tipFrom: number;
  tipTo: number;
  segs: (level: number) => number;
  /** Called at the end of every limb, twigs included. */
  onNode?: (level: number, end: Vec3, dir: Vec3, r: number) => void;
}

/** Recursive crooked limbs: each one ends in a fork until maxLevel. */
function branch(
  g: Geo,
  rng: () => number,
  base: Vec3,
  dir: Vec3,
  length: number,
  radius: number,
  level: number,
  o: BranchOptions,
): void {
  const steps = 4;
  const tipAt = (l: number) => lerp(o.tipFrom, o.tipTo, Math.min(1, l / (o.maxLevel + 1)));
  const pts: TubePoint[] = [];
  let p = base;
  let d = norm(dir);
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    pts.push({ p, r: radius * lerp(1, o.radiusDecay, t), tip: lerp(tipAt(level), tipAt(level + 1), t) });
    if (s < steps) {
      d = norm(add(d, [(rng() - 0.5) * o.wobble, o.gravity, (rng() - 0.5) * o.wobble]));
      p = add(p, mul(d, length / steps));
    }
  }
  tube(g, pts, o.segs(level));
  const endR = radius * o.radiusDecay;
  o.onNode?.(level, p, d, endR);
  if (level >= o.maxLevel) return;
  const kids = o.children(level);
  const phi0 = rng() * Math.PI * 2;
  for (let c = 0; c < kids; c++) {
    const phi = phi0 + (c / kids) * Math.PI * 2 + (rng() - 0.5) * 0.6;
    const nd = tilt(d, o.spread * (0.7 + rng() * 0.6), phi);
    branch(g, rng, p, nd, length * o.lengthDecay * (0.85 + rng() * 0.3), endR, level + 1, o);
  }
}

function hangingPod(g: Geo, anchor: Vec3, drop: number, rx: number, ry: number): void {
  const bottom = add(anchor, [0, -drop, 0]);
  tube(g, [
    { p: anchor, r: 0.025, tip: 0.4 },
    { p: lerp3(anchor, bottom, 0.5), r: 0.02, tip: 0.5 },
    { p: bottom, r: 0.018, tip: 0.6 },
  ], 4);
  ellipsoid(g, add(bottom, [0, -ry * 0.9, 0]), rx, ry, TIP_POD, 7, 5);
}

// ----------------------------------------------------------------- trees --

/** 8: arched crown of drooping strands, each ending in a glowing lantern. */
function lanternWillow(): FloraGeometry {
  const g = new Geo();
  const rng = createRng(8101);

  tube(g, [
    { p: [0, -0.2, 0], r: 0.58, tip: 0 },
    { p: [0.18, 1.2, 0.06], r: 0.44, tip: 0.02 },
    { p: [-0.12, 2.6, 0.12], r: 0.37, tip: 0.05 },
    { p: [0.22, 3.8, -0.06], r: 0.31, tip: 0.08 },
    { p: [0.1, 4.7, 0], r: 0.26, tip: 0.1 },
  ], 10);
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + 0.3;
    const c = Math.cos(a);
    const s = Math.sin(a);
    tube(g, [
      { p: [c * 0.25, 0.8, s * 0.25], r: 0.24, tip: 0 },
      { p: [c * 0.75, 0.15, s * 0.75], r: 0.15, tip: 0 },
      { p: [c * 1.05, -0.15, s * 1.05], r: 0.06, tip: 0 },
    ], 6);
  }

  const top: Vec3 = [0.1, 4.6, 0];
  const limbs = 12;
  for (let k = 0; k < limbs; k++) {
    const a = (k / limbs) * Math.PI * 2 + rng() * 0.4;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const reach = 2.4 + rng() * 1.3;
    const rise = 1.1 + rng() * 0.9;
    const p1: Vec3 = [top[0] + c * reach * 0.3, top[1] + rise, top[2] + s * reach * 0.3];
    const p2: Vec3 = [top[0] + c * reach * 0.75, top[1] + rise * 0.95, top[2] + s * reach * 0.75];
    const p3: Vec3 = [top[0] + c * reach, top[1] + rise * 0.3, top[2] + s * reach];
    const arc = curve(top, p1, p2, p3, 6, 0.17, 0.035, 0.12, 0.3);
    tube(g, arc, 5);

    for (const at of [3, 4, 5, 6]) {
      const anchor = arc[at].p;
      const bottomY = 0.8 + rng() * 2.4;
      const drop = anchor[1] - bottomY;
      const strand: TubePoint[] = [];
      for (let j = 0; j <= 5; j++) {
        const t = j / 5;
        strand.push({
          p: [anchor[0] - c * 0.15 * t * t, anchor[1] - drop * t, anchor[2] - s * 0.15 * t * t],
          r: lerp(0.035, 0.018, t),
          tip: lerp(0.45, 0.95, t),
        });
      }
      tube(g, strand, 4);
      const end = strand[5].p;
      lathe(g, [
        { y: -0.34, r: 0.0, tip: TIP_POD },
        { y: -0.26, r: 0.1, tip: TIP_POD },
        { y: -0.1, r: 0.13, tip: TIP_POD },
        { y: 0.02, r: 0.07, tip: TIP_POD },
        { y: 0.06, r: 0.0, tip: TIP_POD },
      ], 6, { at: end });
    }
  }
  return g.done();
}

/** 9: star-shaped foliage tiers that wind up the trunk, wrapped by a glowing vine. */
function corkscrewPine(): FloraGeometry {
  const g = new Geo();
  const height = 9.8;
  const trunkR = (y: number) => lerp(0.44, 0.05, y / height);
  const prof: LathePoint[] = [];
  for (let k = 0; k <= 8; k++) {
    const y = (k / 8) * height;
    prof.push({ y, r: trunkR(y), tip: lerp(0, 0.24, k / 8) });
  }
  lathe(g, prof, 10, { radial: (a) => 1 + 0.07 * Math.cos(7 * a) });

  // One foliage ribbon winds up the trunk like a spiral staircase, with gaps between turns.
  {
    const phase = 0;
    const steps = 160;
    const y0 = 1.5;
    const y1 = height - 0.5;
    const turns = 3.6;
    const start = g.count;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const y = lerp(y0, y1, t);
      const th = phase + t * turns * Math.PI * 2;
      const c = Math.cos(th);
      const si = Math.sin(th);
      const tuft = 1 + 0.14 * Math.cos(k * 1.7);
      const outer = (lerp(2.9, 0.4, t) + 0.3) * tuft;
      const inner = trunkR(y) * 0.8;
      const mid = (inner + outer) * 0.5;
      const up: Vec3 = norm([c * 0.25, 1, si * 0.25]);
      const tilt3: Vec3 = norm([c * 0.6, 1, si * 0.6]);
      g.vert([c * inner, y + 0.1, si * inner], [0, 1, 0], 0.42);
      g.vert([c * mid, y + 0.22, si * mid], up, 0.6);
      g.vert([c * outer, y - 0.6 * tuft, si * outer], tilt3, 0.95);
    }
    g.grid(start, steps + 1, 2);
  }

  const vine: TubePoint[] = [];
  for (let s = 0; s <= 70; s++) {
    const y = 0.3 + s * 0.13;
    const a = s * 0.42;
    const r = trunkR(y) + 0.06;
    vine.push({ p: [Math.cos(a) * r, y, Math.sin(a) * r], r: 0.06, tip: 1.0 });
  }
  tube(g, vine, 4);
  ellipsoid(g, [0, height + 0.2, 0], 0.2, 0.32, TIP_POD);
  return g.done();
}

/** 10: leaning savanna trunk, a broad flat canopy of pads, and twisted glowing seed pods. */
function parasolAcacia(): FloraGeometry {
  const g = new Geo();
  const rng = createRng(1010);
  const fork: Vec3 = [1.1, 3.2, 0];
  tube(g, [
    { p: [0, -0.2, 0], r: 0.42, tip: 0 },
    { p: [0.4, 1.4, 0.1], r: 0.33, tip: 0.02 },
    { p: [0.9, 2.6, 0.05], r: 0.28, tip: 0.05 },
    { p: fork, r: 0.26, tip: 0.08 },
  ], 9);

  const pads: Array<{ at: Vec3; R: number }> = [{ at: [fork[0], 5.05, fork[2]], R: 2.5 }];
  const limbs = 5;
  for (let k = 0; k < limbs; k++) {
    const a = (k / limbs) * Math.PI * 2 + 0.4;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const mid: Vec3 = [fork[0] + c * 1.6, 4.35, fork[2] + s * 1.6];
    tube(g, curve(fork, [fork[0] + c * 0.5, 3.9, fork[2] + s * 0.5], [mid[0] - c * 0.3, 4.3, mid[2] - s * 0.3], mid, 4, 0.2, 0.12, 0.08, 0.16), 6);
    for (const side of [-0.45, 0.45]) {
      const a2 = a + side;
      const reach = 1.1 + rng() * 0.7;
      const end: Vec3 = [mid[0] + Math.cos(a2) * reach, 4.75 + rng() * 0.2, mid[2] + Math.sin(a2) * reach];
      tube(g, curve(mid, add(mid, [Math.cos(a2) * 0.4, 0.35, Math.sin(a2) * 0.4]), add(end, [0, -0.1, 0]), end, 3, 0.12, 0.05, 0.16, 0.26), 5);
      pads.push({ at: end, R: 1.1 + rng() * 0.5 });
    }
  }

  for (const pad of pads) {
    const { at, R } = pad;
    lathe(g, [
      { y: -0.05, r: 0.0, tip: 0.55 },
      { y: 0.0, r: R * 0.7, tip: 0.6 },
      { y: 0.14, r: R, tip: 0.78 },
      { y: 0.32, r: R * 0.82, tip: 0.7 },
      { y: 0.4, r: 0.0, tip: 0.62 },
    ], 22, { at, radial: (a) => 1 + 0.09 * Math.cos(11 * a) + 0.05 * Math.cos(4 * a + R) });
    const podCount = 3;
    for (let j = 0; j < podCount; j++) {
      const a = rng() * Math.PI * 2;
      const rr = R * (0.35 + rng() * 0.45);
      const anchor: Vec3 = [at[0] + Math.cos(a) * rr, at[1] - 0.02, at[2] + Math.sin(a) * rr];
      const pod: TubePoint[] = [];
      for (let t = 0; t <= 10; t++) {
        const u = t / 10;
        pod.push({
          p: [anchor[0] + Math.cos(u * 9) * 0.07, anchor[1] - u * 0.7, anchor[2] + Math.sin(u * 9) * 0.07],
          r: lerp(0.02, 0.045, Math.sin(u * Math.PI)),
          tip: u < 0.25 ? 0.5 : TIP_POD,
        });
      }
      tube(g, pod, 4);
    }
  }
  return g.done();
}

/** 11: swollen bottle trunk with buttresses, a crown of crooked root-like limbs, and hanging gourds. */
function bottleBaobab(): FloraGeometry {
  const g = new Geo();
  const rng = createRng(1111);
  lathe(g, [
    { y: -0.3, r: 1.22, tip: 0 },
    { y: 0.2, r: 1.04, tip: 0 },
    { y: 1.0, r: 1.2, tip: 0.01 },
    { y: 2.0, r: 1.32, tip: 0.02 },
    { y: 3.0, r: 1.18, tip: 0.03 },
    { y: 3.8, r: 0.84, tip: 0.05 },
    { y: 4.4, r: 0.52, tip: 0.07 },
    { y: 4.8, r: 0.44, tip: 0.08 },
    { y: 5.05, r: 0.46, tip: 0.09 },
    { y: 5.2, r: 0.2, tip: 0.1 },
  ], 26, {
    radial: (a, y) => {
      const grooves = 1 + 0.05 * Math.cos(11 * a) + 0.03 * Math.cos(5 * a + 1);
      const buttress = y < 0.9 ? ((0.9 - y) / 0.9) * 0.28 * Math.max(0, Math.cos(5 * a)) ** 3 : 0;
      return grooves + buttress;
    },
  });

  const crown: Vec3 = [0, 4.95, 0];
  const limbs = 5;
  for (let k = 0; k < limbs; k++) {
    const a = (k / limbs) * Math.PI * 2 + rng() * 0.5;
    const dir = norm([Math.cos(a), 0.38 + rng() * 0.2, Math.sin(a)]);
    branch(g, rng, add(crown, [Math.cos(a) * 0.2, 0, Math.sin(a) * 0.2]), dir, 1.9, 0.34, 0, {
      maxLevel: 2,
      children: () => 2,
      spread: 0.6,
      lengthDecay: 0.62,
      radiusDecay: 0.58,
      gravity: 0.03,
      wobble: 0.5,
      tipFrom: 0.08,
      tipTo: 0.42,
      segs: (l) => (l === 0 ? 7 : 5),
      onNode: (level, end, dir, r) => {
        if (level === 2) {
          for (let t = 0; t < 2; t++) {
            const d = tilt(dir, 0.5, rng() * Math.PI * 2);
            tube(g, [
              { p: end, r: r, tip: 0.42 },
              { p: add(end, mul(d, 0.25)), r: r * 0.6, tip: 0.7 },
              { p: add(end, mul(d, 0.5)), r: 0.01, tip: 1.0 },
            ], 4);
          }
        }
        if (level >= 1 && rng() < 0.7) {
          hangingPod(g, add(end, [0, -0.05, 0]), 0.7 + rng() * 0.7, 0.15, 0.27);
        }
      },
    });
  }
  return g.done();
}

/** 12: trunk held above the tide on arched prop roots, lumpy canopy, glowing snorkel roots. */
function stiltMangrove(): FloraGeometry {
  const g = new Geo();
  const rng = createRng(1212);
  const trunkTop: Vec3 = [0.1, 4.4, 0];
  tube(g, [
    { p: [0, 1.0, 0], r: 0.3, tip: 0 },
    { p: [-0.05, 2.2, 0.05], r: 0.28, tip: 0.03 },
    { p: [0.15, 3.4, 0], r: 0.22, tip: 0.06 },
    { p: trunkTop, r: 0.18, tip: 0.09 },
  ], 8);

  const roots = 10;
  for (let k = 0; k < roots; k++) {
    const a = (k / roots) * Math.PI * 2 + rng() * 0.35;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const ys = 1.2 + rng() * 1.5;
    const R = 1.6 + rng() * 0.9;
    const start: Vec3 = [c * 0.2, ys, s * 0.2];
    tube(g, curve(start, [c * R * 0.45, ys + 0.55, s * R * 0.45], [c * R * 0.9, ys * 0.6, s * R * 0.9], [c * R, -0.5, s * R], 8, 0.11, 0.07, 0.02, 0.04), 6);
  }

  const blobs: Vec3[] = [];
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + 0.6;
    const dir = norm([Math.cos(a), 0.9, Math.sin(a)]);
    const end = add(trunkTop, mul(dir, 1.5 + rng() * 0.5));
    tube(g, curve(add(trunkTop, [0, -0.3 - k * 0.15, 0]), add(trunkTop, mul(dir, 0.6)), add(end, [0, -0.2, 0]), end, 3, 0.13, 0.06, 0.08, 0.2), 5);
    blobs.push(end);
    const hang = add(trunkTop, mul([dir[0], 0.35, dir[2]], 1.2));
    const bottomY = 1.4 + rng();
    tube(g, [
      { p: hang, r: 0.03, tip: 0.3 },
      { p: [hang[0] + dir[0] * 0.1, (hang[1] + bottomY) / 2, hang[2] + dir[2] * 0.1], r: 0.025, tip: 0.5 },
      { p: [hang[0] + dir[0] * 0.15, bottomY, hang[2] + dir[2] * 0.15], r: 0.02, tip: 0.85 },
    ], 4);
  }
  blobs.push(add(trunkTop, [0, 1.7, 0]));
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + 0.2;
    blobs.push(add(trunkTop, [Math.cos(a) * 1.05, 1.0 + rng() * 0.6, Math.sin(a) * 1.05]));
  }
  for (const b of blobs) {
    const R = 0.75 + rng() * 0.4;
    const prof: LathePoint[] = [];
    for (let j = 0; j <= 6; j++) {
      const th = -Math.PI / 2 + (Math.PI * j) / 6;
      prof.push({ y: Math.sin(th) * R * 0.62, r: Math.cos(th) * R, tip: lerp(0.55, 0.82, j / 6) });
    }
    lathe(g, prof, 14, { at: b, radial: (a, y) => 1 + 0.16 * Math.cos(7 * a + y * 5) + 0.06 * Math.cos(13 * a) });
  }

  for (let k = 0; k < 16; k++) {
    const a = rng() * Math.PI * 2;
    const rr = 1.0 + rng() * 1.8;
    const base: Vec3 = [Math.cos(a) * rr, -0.4, Math.sin(a) * rr];
    tube(g, [
      { p: base, r: 0.045, tip: 0.55 },
      { p: add(base, [0, 0.45, 0]), r: 0.03, tip: 0.8 },
      { p: add(base, [0, 0.8 + rng() * 0.3, 0]), r: 0.008, tip: 1.0 },
    ], 4);
  }
  return g.done();
}

/** 13: obsidian trunk forking into antlers, each tine capped with a crystal shard. */
function antlerTree(): FloraGeometry {
  const g = new Geo();
  const rng = createRng(1313);
  const top: Vec3 = [0.1, 2.3, 0];
  tube(g, [
    { p: [0, -0.2, 0], r: 0.46, tip: 0 },
    { p: [-0.1, 1.0, 0.05], r: 0.38, tip: 0.03 },
    { p: top, r: 0.32, tip: 0.06 },
  ], 8);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.5;
    branch(g, rng, top, tilt([0, 1, 0], 0.55, a), 1.7, 0.26, 0, {
      maxLevel: 4,
      children: () => 2,
      spread: 0.45,
      lengthDecay: 0.74,
      radiusDecay: 0.64,
      gravity: 0.06,
      wobble: 0.35,
      tipFrom: 0.04,
      tipTo: 1.0,
      segs: (l) => Math.max(4, 7 - l),
      onNode: (level, end, dir, r) => {
        if (level === 4) {
          tube(g, [
            { p: end, r: Math.max(r, 0.04) * 1.3, tip: TIP_POD },
            { p: add(end, mul(dir, 0.18)), r: Math.max(r, 0.04) * 1.5, tip: TIP_POD },
            { p: add(end, mul(dir, 0.5)), r: 0.0, tip: TIP_POD },
          ], 5);
        }
      },
    });
  }
  return g.done();
}

/** 14: a jellyfish bell on a slender stem, with a glowing core, lining, and drifting tendrils. */
function bellcapDrifter(): FloraGeometry {
  const g = new Geo();
  const stem = curve([0, -0.1, 0], [0.5, 2.2, 0.1], [-0.5, 4.2, -0.1], [0, 6.4, 0], 10, 0.2, 0.1, 0.05, 0.32);
  tube(g, stem, 7);

  const bell = (at: Vec3, s: number, tendrils: number, seed: number) => {
    const rng = createRng(seed);
    const R = 1.9 * s;
    const dome: LathePoint[] = [
      { y: 0, r: R, tip: 0.95 },
      { y: 0.25 * s, r: R * 0.97, tip: 0.85 },
      { y: 0.9 * s, r: R * 0.82, tip: 0.75 },
      { y: 1.4 * s, r: R * 0.53, tip: 0.7 },
      { y: 1.66 * s, r: R * 0.24, tip: 0.72 },
      { y: 1.72 * s, r: 0, tip: 0.75 },
    ];
    const scallop = (a: number, y: number) => 1 + 0.08 * Math.cos(12 * a) * Math.max(0, 1 - y / (0.9 * s));
    lathe(g, dome, 26, { at, radial: scallop });
    lathe(g, dome.map((p) => ({ y: p.y - 0.06 * s, r: p.r * 0.9, tip: 1.0 })), 26, { at, radial: scallop, flip: true });
    ellipsoid(g, add(at, [0, 0.65 * s, 0]), 0.4 * s, 0.5 * s, TIP_POD, 9, 6);

    for (let k = 0; k < tendrils; k++) {
      const a = (k / tendrils) * Math.PI * 2 + 0.13;
      const c = Math.cos(a);
      const si = Math.sin(a);
      const drop = (2.4 + rng() * 1.3) * s;
      const pts: TubePoint[] = [];
      for (let j = 0; j <= 8; j++) {
        const t = j / 8;
        const wave = Math.sin(t * 7 + k) * 0.18 * s * t;
        const rr = R * 0.92 + wave + 0.2 * s * t;
        pts.push({ p: [at[0] + c * rr, at[1] - drop * t, at[2] + si * rr], r: lerp(0.05, 0.015, t) * Math.max(s, 0.6), tip: lerp(0.6, 1.0, t) });
      }
      tube(g, pts, 4);
    }
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2;
      const pts: TubePoint[] = [];
      for (let j = 0; j <= 6; j++) {
        const t = j / 6;
        const sway = Math.sin(t * 5 + k * 1.7) * 0.2 * s;
        pts.push({
          p: [at[0] + Math.cos(a) * (0.2 * s + sway), at[1] + 0.4 * s - 1.7 * s * t, at[2] + Math.sin(a) * (0.2 * s + sway)],
          r: lerp(0.11, 0.03, t) * s,
          tip: 0.85,
        });
      }
      tube(g, pts, 5);
    }
  };

  bell([0, 6.35, 0], 1, 12, 1414);
  const budAt = stem[5].p;
  tube(g, [
    { p: budAt, r: 0.06, tip: 0.3 },
    { p: add(budAt, [0.5, 0.25, 0.2]), r: 0.045, tip: 0.4 },
    { p: add(budAt, [0.9, 0.2, 0.35]), r: 0.035, tip: 0.5 },
  ], 5);
  bell(add(budAt, [0.9, 0.1, 0.35]), 0.33, 5, 1415);
  return g.done();
}

/** 15: whorled tiers of star-shaped leaf plates, with a bell hanging under every eave. */
function pagodaTree(): FloraGeometry {
  const g = new Geo();
  const height = 9.2;
  const trunkR = (y: number) => lerp(0.36, 0.06, y / height);
  const prof: LathePoint[] = [];
  for (let k = 0; k <= 8; k++) {
    const y = -0.2 + (k / 8) * (height + 0.2);
    prof.push({ y, r: trunkR(y), tip: lerp(0, 0.22, k / 8) });
  }
  lathe(g, prof, 10, { radial: (a) => 1 + 0.05 * Math.cos(6 * a) });

  const golden = Math.PI * (3 - Math.sqrt(5));
  const tiers = 6;
  for (let i = 0; i < tiers; i++) {
    const y = 2.1 + i * 1.12;
    const R = 3.1 - i * 0.44;
    const rot = i * golden;
    const arms = 5;
    for (let k = 0; k < arms; k++) {
      const a = rot + (k / arms) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const tipP: Vec3 = [c * R * 0.92, y + 0.28, s * R * 0.92];
      tube(g, curve([c * 0.1, y - 0.15, s * 0.1], [c * R * 0.4, y - 0.05, s * R * 0.4], [c * R * 0.75, y + 0.05, s * R * 0.75], tipP, 4, 0.11, 0.04, 0.08, 0.28), 5);
      const eave: Vec3 = [c * R * 1.02, y + 0.2, s * R * 1.02];
      tube(g, [
        { p: eave, r: 0.02, tip: 0.5 },
        { p: add(eave, [0, -0.35, 0]), r: 0.016, tip: 0.6 },
      ], 4);
      lathe(g, [
        { y: -0.62, r: 0.16, tip: TIP_POD },
        { y: -0.5, r: 0.14, tip: TIP_POD },
        { y: -0.4, r: 0.09, tip: TIP_POD },
        { y: -0.34, r: 0.0, tip: TIP_POD },
      ], 8, { at: eave });
    }
    lathe(g, [
      { y: -0.04, r: 0.2, tip: 0.5 },
      { y: 0.02, r: R * 0.6, tip: 0.56 },
      { y: 0.14, r: R, tip: 0.88 },
      { y: 0.26, r: R * 0.82, tip: 0.72 },
      { y: 0.32, r: 0.2, tip: 0.56 },
    ], 30, {
      at: [0, y, 0],
      radial: (a) => 0.82 + 0.22 * Math.max(0, Math.cos((5 * (a - rot)) / 2)) ** 2 + 0.03 * Math.cos(17 * a),
    });
  }
  tube(g, [
    { p: [0, height - 0.2, 0], r: 0.06, tip: 0.4 },
    { p: [0, height + 0.8, 0], r: 0.0, tip: 0.9 },
  ], 5);
  ellipsoid(g, [0, height + 0.25, 0], 0.18, 0.24, TIP_POD);
  return g.done();
}

/** 16: twisted obsidian spire inside tilted, orbiting rings, cradling a glowing orb. */
function haloTree(): FloraGeometry {
  const g = new Geo();
  const height = 7.6;
  const prof: LathePoint[] = [];
  for (let k = 0; k <= 16; k++) {
    const y = -0.2 + (k / 16) * (height + 0.2);
    prof.push({ y, r: lerp(0.48, 0.13, k / 16) + (k === 0 ? 0.12 : 0), tip: lerp(0, 0.24, k / 16) });
  }
  lathe(g, prof, 20, { radial: (a, y) => 1 + 0.13 * Math.cos(5 * a + y * 1.4) });

  const rings: Array<[number, number, number, number, number]> = [
    // y, major, minor, tiltX, tiltZ
    [3.1, 1.95, 0.075, 0.26, -0.12],
    [4.75, 1.45, 0.065, -0.32, 0.22],
    [6.1, 0.95, 0.055, 0.16, 0.38],
  ];
  for (const [y, R, r, tx, tz] of rings) {
    torus(g, [0, y, 0], R, r, tx, tz, TIP_SPIN + 0.92, 40, 6);
  }
  for (let k = 0; k < 6; k++) {
    const u = (k / 6) * Math.PI * 2;
    const [y, R, , tx, tz] = rings[0];
    const p: Vec3 = [Math.cos(u) * R, 0, Math.sin(u) * R];
    const y1 = p[1] * Math.cos(tx) - p[2] * Math.sin(tx);
    const z1 = p[1] * Math.sin(tx) + p[2] * Math.cos(tx);
    const q: Vec3 = [p[0] * Math.cos(tz) - y1 * Math.sin(tz), y + p[0] * Math.sin(tz) + y1 * Math.cos(tz), z1];
    ellipsoid(g, q, 0.13, 0.13, TIP_SPIN + TIP_POD, 6, 4);
  }

  const crown: Vec3 = [0, height - 0.1, 0];
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.3;
    const c = Math.cos(a);
    const s = Math.sin(a);
    tube(g, curve(crown, [c * 0.95, height + 0.4, s * 0.95], [c * 0.8, height + 1.4, s * 0.8], [c * 0.22, height + 1.75, s * 0.22], 8, 0.11, 0.02, 0.18, 0.95), 5);
  }
  ellipsoid(g, [0, height + 0.95, 0], 0.52, 0.52, TIP_POD, 12, 8);
  return g.done();
}

/** 17: shaggy trunk, arching fronds of paired leaflets, and unfurling glowing fiddleheads. */
function treeFern(): FloraGeometry {
  const g = new Geo();
  const rng = createRng(1717);
  const height = 3.9;
  const prof: LathePoint[] = [];
  for (let k = 0; k <= 10; k++) {
    const y = -0.2 + (k / 10) * (height + 0.2);
    prof.push({ y, r: lerp(0.38, 0.27, k / 10) + (k === 10 ? -0.05 : 0), tip: lerp(0, 0.14, k / 10) });
  }
  lathe(g, prof, 16, { radial: (a, y) => 1 + 0.08 * Math.cos(13 * a + y * 9) + 0.05 * Math.cos(7 * a - y * 5) });

  const top: Vec3 = [0, height, 0];
  const fronds = 13;
  for (let f = 0; f < fronds; f++) {
    const a = (f / fronds) * Math.PI * 2 + rng() * 0.3;
    const out: Vec3 = [Math.cos(a), 0, Math.sin(a)];
    const L = 3.2 + rng() * 0.8;
    const lift = 0.5 + rng() * 0.2;
    const pointAt = (t: number): Vec3 => add(top, [out[0] * L * t, L * (lift * t - 0.85 * t * t), out[2] * L * t]);
    const rachis: TubePoint[] = [];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      rachis.push({ p: pointAt(t), r: lerp(0.065, 0.015, t), tip: lerp(0.3, 0.62, t) });
    }
    tube(g, rachis, 4);

    const side = norm(cross(out, [0, 1, 0]));
    const leaflets = 14;
    for (let j = 0; j < leaflets; j++) {
      const t = 0.1 + (j / leaflets) * 0.86;
      const p = pointAt(t);
      const tangent = norm(sub(pointAt(t + 0.01), p));
      const ll = 0.6 * (1 - t) ** 0.7 + 0.1;
      for (const dir of [-1, 1]) {
        const tipP = add(add(p, mul(side, dir * ll)), add(mul(tangent, ll * 0.35), [0, -ll * 0.2, 0]));
        ribbon(g, [
          { p, w: 0.15, tip: 0.55 },
          { p: lerp3(p, tipP, 0.55), w: 0.13, tip: 0.68 },
          { p: tipP, w: 0.02, tip: 0.82 },
        ], tangent);
      }
    }
  }

  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.9;
    const out: Vec3 = [Math.cos(a), 0, Math.sin(a)];
    const base = add(top, mul(out, 0.12));
    const turns = 3.2 * Math.PI;
    const rad0 = 0.36;
    const centre = add(base, add(mul(out, rad0 + 0.04), [0, 0.95, 0]));
    const pts: TubePoint[] = [];
    for (let j = 0; j < 4; j++) {
      const t = j / 4;
      pts.push({ p: add(base, add(mul(out, 0.04 * t), [0, 0.95 * t, 0])), r: 0.075, tip: lerp(0.35, 0.5, t) });
    }
    for (let j = 0; j <= 26; j++) {
      const t = j / 26;
      const th = t * turns;
      const rad = rad0 * (1 - th / (turns * 1.08));
      const p = add(centre, add(mul(out, -Math.cos(th) * rad), [0, Math.sin(th) * rad, 0]));
      pts.push({ p, r: lerp(0.07, 0.03, t), tip: lerp(0.5, 1.0, t) });
    }
    tube(g, pts, 5);
    ellipsoid(g, pts[pts.length - 1].p, 0.07, 0.07, TIP_POD, 6, 4);
  }
  return g.done();
}

export function buildTreeGeometries(): Record<TreeKind, FloraGeometry> {
  return {
    8: lanternWillow(),
    9: corkscrewPine(),
    10: parasolAcacia(),
    11: bottleBaobab(),
    12: stiltMangrove(),
    13: antlerTree(),
    14: bellcapDrifter(),
    15: pagodaTree(),
    16: haloTree(),
    17: treeFern(),
  };
}
