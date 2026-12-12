import type { CreatureGenome } from './genome';

export interface ProceduralMesh {
  vertices: Float32Array; // 12 floats per vertex: pos(3), normal(3), partInfo(2), boneData(4)
  indices: Uint16Array;
  indexCount: number;
  groundOffset: number;
  radius: number;
  centerY: number;
  neckPivotY: number;
  neckPivotZ: number;
  neckStartT: number;
}

type BoneVec = [number, number, number, number];
const ZERO_BONE: BoneVec = [0, 0, 0, 0];

class MeshAccumulator {
  private pos: number[] = [];
  private norm: number[] = [];
  private partInfo: number[] = [];
  private bone: number[] = [];
  private idx: number[] = [];

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  addVertex(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    infoX: number,
    infoY: number,
    boneData: BoneVec = ZERO_BONE,
  ): number {
    const i = this.vertexCount;
    const len = Math.hypot(nx, ny, nz) || 1;
    this.pos.push(x, y, z);
    this.norm.push(nx / len, ny / len, nz / len);
    this.partInfo.push(infoX, infoY);
    this.bone.push(boneData[0], boneData[1], boneData[2], boneData[3]);
    return i;
  }

  addTriangle(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  addQuad(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, b, c, a, c, d);
  }

  build(neckPivotY = 0, neckPivotZ = 0, neckStartT = 0.68): ProceduralMesh {
    const count = this.vertexCount;
    const vertices = new Float32Array(count * 12);
    let minY = Infinity;
    let maxY = -Infinity;
    let maxR2 = 0;

    for (let i = 0; i < count; i++) {
      const px = this.pos[i * 3];
      const py = this.pos[i * 3 + 1];
      const pz = this.pos[i * 3 + 2];
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
      const r2 = px * px + py * py + pz * pz;
      if (r2 > maxR2) maxR2 = r2;

      const base = i * 12;
      vertices[base] = px;
      vertices[base + 1] = py;
      vertices[base + 2] = pz;
      vertices[base + 3] = this.norm[i * 3];
      vertices[base + 4] = this.norm[i * 3 + 1];
      vertices[base + 5] = this.norm[i * 3 + 2];
      vertices[base + 6] = this.partInfo[i * 2];
      vertices[base + 7] = this.partInfo[i * 2 + 1];
      vertices[base + 8] = this.bone[i * 4];
      vertices[base + 9] = this.bone[i * 4 + 1];
      vertices[base + 10] = this.bone[i * 4 + 2];
      vertices[base + 11] = this.bone[i * 4 + 3];
    }

    const safeMinY = Number.isFinite(minY) ? minY : 0;
    const safeMaxY = Number.isFinite(maxY) ? maxY : 0;
    return {
      vertices,
      indices: new Uint16Array(this.idx),
      indexCount: this.idx.length,
      groundOffset: safeMinY < 0 ? -safeMinY : 0,
      radius: Math.sqrt(maxR2),
      centerY: (safeMinY + safeMaxY) * 0.5,
      neckPivotY,
      neckPivotZ,
      neckStartT,
    };
  }
}

function addEllipsoid(
  mesh: MeshAccumulator,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
  rings: number,
  segs: number,
  infoX: number,
  infoY: number,
  boneData: BoneVec = ZERO_BONE,
): void {
  const start = mesh.vertexCount;
  for (let r = 0; r <= rings; r++) {
    const v = r / rings;
    const phi = v * Math.PI;
    const sp = Math.sin(phi);
    const cp = Math.cos(phi);
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const theta = u * Math.PI * 2;
      const nx = sp * Math.cos(theta);
      const ny = cp;
      const nz = sp * Math.sin(theta);
      mesh.addVertex(
        cx + nx * rx,
        cy + ny * ry,
        cz + nz * rz,
        nx / (rx || 1),
        ny / (ry || 1),
        nz / (rz || 1),
        infoX,
        infoY,
        boneData,
      );
    }
  }
  const stride = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = start + r * stride + s;
      const b = a + stride;
      mesh.addQuad(a, a + 1, b + 1, b);
    }
  }
}

function addTaperedSegment(
  mesh: MeshAccumulator,
  x0: number,
  y0: number,
  z0: number,
  r0: number,
  x1: number,
  y1: number,
  z1: number,
  r1: number,
  segs: number,
  rings: number,
  infoX: number,
  tagBase: number,
  tagSpan = 0.95,
  boneData: BoneVec = ZERO_BONE,
  squashX = 1.0,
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
  const upZ = 0;

  let tx = ay * upZ - az * upY;
  let ty = az * upX - ax * upZ;
  let tz = ax * upY - ay * upX;
  const tLen = Math.hypot(tx, ty, tz) || 1;
  tx /= tLen;
  ty /= tLen;
  tz /= tLen;

  const bx = ay * tz - az * ty;
  const by = az * tx - ax * tz;
  const bz = ax * ty - ay * tx;

  const start = mesh.vertexCount;
  for (let r = 0; r <= rings; r++) {
    const frac = r / rings;
    const px = x0 + dx * frac;
    const py = y0 + dy * frac;
    const pz = z0 + dz * frac;
    const rad = r0 + (r1 - r0) * frac;
    const tag = tagBase + Math.min(0.95, frac * tagSpan);

    for (let s = 0; s <= segs; s++) {
      const ang = (s / segs) * Math.PI * 2;
      const ca = Math.cos(ang) * squashX;
      const sa = Math.sin(ang);
      const nx = tx * ca + bx * sa;
      const ny = ty * ca + by * sa;
      const nz = tz * ca + bz * sa;
      mesh.addVertex(
        px + nx * rad,
        py + ny * rad,
        pz + nz * rad,
        nx,
        ny,
        nz,
        infoX,
        tag,
        boneData,
      );
    }
  }

  const stride = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = start + r * stride + s;
      const b = a + stride;
      mesh.addQuad(a, a + 1, b + 1, b);
    }
  }

  const cap0 = mesh.addVertex(x0, y0, z0, -ax, -ay, -az, infoX, tagBase, boneData);
  for (let s = 0; s < segs; s++) {
    mesh.addTriangle(cap0, start + s + 1, start + s);
  }
  const endRing = start + rings * stride;
  const cap1 = mesh.addVertex(x1, y1, z1, ax, ay, az, infoX, tagBase + tagSpan, boneData);
  for (let s = 0; s < segs; s++) {
    mesh.addTriangle(cap1, endRing + s, endRing + s + 1);
  }
}

interface TubePoint {
  x: number;
  y: number;
  z: number;
  r: number;
  infoX: number;
  tag: number;
}

function addContinuousTube(
  mesh: MeshAccumulator,
  pts: TubePoint[],
  segs: number,
  boneData: BoneVec = ZERO_BONE,
  squashZ = 1.0,
): void {
  if (pts.length < 2) return;
  const start = mesh.vertexCount;
  let prevTx = 1;
  let prevTy = 0;
  let prevTz = 0;

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const pPrev = pts[Math.max(0, i - 1)];
    const pNext = pts[Math.min(pts.length - 1, i + 1)];
    let ax = pNext.x - pPrev.x;
    let ay = pNext.y - pPrev.y;
    let az = pNext.z - pPrev.z;
    const aLen = Math.hypot(ax, ay, az) || 1;
    ax /= aLen;
    ay /= aLen;
    az /= aLen;

    // Parallel-transport frame along curve to avoid twists or gaps
    let tx: number;
    let ty: number;
    let tz: number;
    if (i === 0) {
      const upX = Math.abs(ay) < 0.9 ? 0 : 1;
      const upY = Math.abs(ay) < 0.9 ? 1 : 0;
      tx = ay * 0 - az * upY;
      ty = az * upX - ax * 0;
      tz = ax * upY - ay * upX;
    } else {
      const proj = prevTx * ax + prevTy * ay + prevTz * az;
      tx = prevTx - ax * proj;
      ty = prevTy - ay * proj;
      tz = prevTz - az * proj;
    }
    const tLen = Math.hypot(tx, ty, tz) || 1;
    tx /= tLen;
    ty /= tLen;
    tz /= tLen;
    prevTx = tx;
    prevTy = ty;
    prevTz = tz;

    const bx = ay * tz - az * ty;
    const by = az * tx - ax * tz;
    const bz = ax * ty - ay * tx;

    for (let s = 0; s <= segs; s++) {
      const ang = (s / segs) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const ox = (tx * ca + bx * sa) * p.r;
      const oy = (ty * ca + by * sa) * p.r;
      const oz = (tz * ca + bz * sa) * p.r * squashZ;
      mesh.addVertex(p.x + ox, p.y + oy, p.z + oz, ox, oy, oz / (squashZ || 1), p.infoX, p.tag, boneData);
    }
  }

  const stride = segs + 1;
  for (let i = 0; i < pts.length - 1; i++) {
    for (let s = 0; s < segs; s++) {
      const a = start + i * stride + s;
      const b = a + stride;
      mesh.addQuad(a, a + 1, b + 1, b);
    }
  }

  const p0 = pts[0];
  const p1 = pts[1];
  const cap0 = mesh.addVertex(p0.x, p0.y, p0.z, p0.x - p1.x, p0.y - p1.y, p0.z - p1.z, p0.infoX, p0.tag, boneData);
  for (let s = 0; s < segs; s++) mesh.addTriangle(cap0, start + s + 1, start + s);

  const last = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  const endRing = start + (pts.length - 1) * stride;
  const cap1 = mesh.addVertex(last.x, last.y, last.z, last.x - prev.x, last.y - prev.y, last.z - prev.z, last.infoX, last.tag, boneData);
  for (let s = 0; s < segs; s++) mesh.addTriangle(cap1, endRing + s, endRing + s + 1);
}

function smax(a: number, b: number, k = 0.16): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}

export function buildCreatureMesh(genome: CreatureGenome): ProceduralMesh {
  const mesh = new MeshAccumulator();
  const s = genome.size;
  const halfLen = genome.lengthRatio * s;
  const baseW = genome.widthRatio * s * 0.55;
  const baseH = genome.heightRatio * s * 0.52;
  const styleIdx =
    genome.eyeStyle === 'realistic'
      ? 0
      : genome.eyeStyle === 'beady'
        ? 1
        : genome.eyeStyle === 'compound'
          ? 2
          : genome.eyeStyle === 'glowing'
            ? 3
            : 4;
  const eyeInfoX = styleIdx + (genome.slitPupil ? 0.5 : 0.0);

  if (genome.bodyPlan === 'jelly') {
    // Dome bell + radial trailing tentacles
    addEllipsoid(mesh, 0, 0.25 * s, 0, baseW * 1.15, baseH * 0.85, baseW * 1.15, 10, 14, 0.5, 0.0);
    // Glowing inner core (tag 3.6 keeps bioluminescent bloom)
    addEllipsoid(mesh, 0, -0.05 * s, 0, baseW * 0.55, baseH * 0.45, baseW * 0.55, 6, 10, 0.5, 3.6);

    const tentacleCount = genome.limbPairs * 2;
    for (let i = 0; i < tentacleCount; i++) {
      const ang = (i / tentacleCount) * Math.PI * 2;
      const rx = Math.cos(ang) * baseW * 0.72;
      const rz = Math.sin(ang) * baseW * 0.72;
      const len = genome.limbLength * s * (0.85 + (i % 2) * 0.35);
      addTaperedSegment(
        mesh,
        rx,
        0,
        rz,
        0.08 * s,
        rx * 1.25,
        -len,
        rz * 1.25 - 0.18 * s,
        0.02 * s,
        5,
        4,
        ang,
        1.0,
        0.9,
        [rx, 0, rz, len],
      );
    }

    // Ring of varied radial eyes around bell rim (boneData.w = -1 signals radial outward aim)
    for (let i = 0; i < genome.eyeCount; i++) {
      const a = (i / genome.eyeCount) * Math.PI * 2;
      const ex = Math.cos(a) * baseW * 0.96;
      const ey = 0.14 * s;
      const ez = Math.sin(a) * baseW * 0.96;
      addEllipsoid(
        mesh,
        ex,
        ey,
        ez,
        genome.eyeScale * s,
        genome.eyeScale * s,
        genome.eyeScale * s,
        6,
        8,
        eyeInfoX,
        3.0,
        [ex, ey, ez, -1.0],
      );
    }
    return mesh.build(0, 0, 2.0);
  }

  // Uniquely human-like upright figure ('anomaly'): 2 arms, 2 legs, minimal/faceless cranium, no animal traits
  if (genome.bodyPlan === 'anomaly') {
    const spineSteps = 22;
    const radialSegs = 16;
    const torsoStart = mesh.vertexCount;
    const torsoH = 0.84 * s;

    const spineHeight = (t: number): number => t * torsoH;

    const spineOffZ = (t: number): number => {
      const lumbar = Math.sin(t * Math.PI * 1.2) * 0.015 * s;
      const neckFwd = t > 0.72 ? ((t - 0.72) / 0.28) * 0.018 * s : 0;
      return lumbar + neckFwd;
    };

    const uprightRadii = (t: number): { rx: number; rz: number } => {
      const pelvis = Math.exp(-Math.pow((t - 0.08) / 0.16, 2)) * 0.148;
      const waist = Math.exp(-Math.pow((t - 0.34) / 0.18, 2)) * 0.122;
      const chest = Math.exp(-Math.pow((t - 0.66) / 0.22, 2)) * 0.225;
      const shoulders = Math.exp(-Math.pow((t - 0.76) / 0.13, 2)) * 0.238;
      let rx = smax(pelvis, smax(waist, smax(chest, shoulders, 0.08), 0.08), 0.06);
      // Smooth trapezius taper into slender human neck
      if (t > 0.78) {
        const u = (t - 0.78) / 0.22;
        const smooth = u * u * (3 - 2 * u);
        rx = rx * (1 - smooth) + 0.056 * smooth;
      }
      if (t < 0.05) rx *= 0.68 + (t / 0.05) * 0.32;

      const depthRatio = t > 0.84 ? 0.98 : 0.48 + 0.14 * Math.exp(-Math.pow((t - 0.60) / 0.22, 2));
      const tipClose = t === 0 ? 0.45 : t === 1 ? 0.85 : 1.0;
      return {
        rx: Math.max(0.022 * s, rx * s * tipClose),
        rz: Math.max(0.022 * s, rx * depthRatio * s * tipClose),
      };
    };

    const eps = 0.004;
    for (let i = 0; i <= spineSteps; i++) {
      const t = i / spineSteps;
      const tPrev = Math.max(0, t - eps);
      const tNext = Math.min(1, t + eps);
      const dtSpan = Math.max(eps, tNext - tPrev);
      const cy = spineHeight(t);
      const cz = spineOffZ(t);
      const { rx, rz } = uprightRadii(t);
      const dyDt = (spineHeight(tNext) - spineHeight(tPrev)) / dtSpan;
      const dczDt = (spineOffZ(tNext) - spineOffZ(tPrev)) / dtSpan;
      const rPrev = uprightRadii(tPrev);
      const rNext = uprightRadii(tNext);
      const drxDt = (rNext.rx - rPrev.rx) / dtSpan;
      const drzDt = (rNext.rz - rPrev.rz) / dtSpan;

      for (let j = 0; j <= radialSegs; j++) {
        const theta = (j / radialSegs) * Math.PI * 2;
        const ct = Math.cos(theta);
        const st = Math.sin(theta);
        const px = ct * rx;
        const pz = cz + st * rz;
        const nx = dyDt * ct * rz;
        const ny = (dczDt + st * drzDt) * (-st * rx) - (ct * drxDt) * (ct * rz);
        const nz = dyDt * st * rx;
        mesh.addVertex(px, cy, pz, nx, ny, nz, t * 0.8, 0.0);
      }
    }

    const stride = radialSegs + 1;
    for (let i = 0; i < spineSteps; i++) {
      for (let j = 0; j < radialSegs; j++) {
        const a = torsoStart + i * stride + j;
        const b = a + stride;
        mesh.addQuad(a, b, b + 1, a + 1);
      }
    }

    const botCenter = mesh.addVertex(0, -0.02 * s, spineOffZ(0), 0, -1, 0, 0, 0.0);
    for (let j = 0; j < radialSegs; j++) {
      mesh.addTriangle(botCenter, torsoStart + j, torsoStart + j + 1);
    }
    const topRingStart = torsoStart + spineSteps * stride;
    const topCenter = mesh.addVertex(0, torsoH, spineOffZ(1), 0, 1, 0, 0.8, 0.0);
    for (let j = 0; j < radialSegs; j++) {
      mesh.addTriangle(topCenter, topRingStart + j + 1, topRingStart + j);
    }

    // Smooth human cranium + subtle lower jaw/chin (no animal snout, no pointed crown)
    const headZCenter = spineOffZ(1) + 0.012 * s;
    const headYCenter = torsoH + 0.105 * s;
    addEllipsoid(mesh, 0, headYCenter, headZCenter, 0.106 * s, 0.128 * s, 0.118 * s, 10, 14, 0.9, 0.0);
    const jawZ = headZCenter + 0.022 * s;
    const jawY = torsoH + 0.048 * s;
    addEllipsoid(mesh, 0, jawY, jawZ, 0.068 * s, 0.062 * s, 0.088 * s, 6, 10, 0.84, 0.0);

    // Optional Eyes (0 or 2 forward-facing recessed human eyes)
    if (genome.eyeCount >= 2) {
      const eyeR = Math.max(0.013 * s, genome.eyeScale * s * 0.40);
      const eyeX = 0.042 * s;
      const eyeY = headYCenter + 0.006 * s;
      const eyeZ = headZCenter + 0.105 * s;
      for (const side of [-1, 1]) {
        const ex = side * eyeX;
        addEllipsoid(mesh, ex, eyeY, eyeZ, eyeR, eyeR * 0.84, eyeR * 0.68, 7, 10, eyeInfoX, 3.0, [ex, eyeY, eyeZ, 1.0]);
      }
    }

    // Optional eerie Mouth ('none', 'jaw-teeth', or 'maw')
    if (genome.mouthType !== 'none') {
      const mY = jawY - 0.012 * s;
      const mZ = jawZ + 0.078 * s;
      const mW = 0.040 * s;
      if (genome.mouthType === 'jaw-teeth') {
        addEllipsoid(mesh, 0, mY, mZ - 0.008 * s, mW, 0.016 * s, 0.018 * s, 5, 8, 1, 0.55);
        for (let ti = 0; ti < 4; ti++) {
          const frac = (ti / 3) * 2 - 1;
          const tx = frac * mW * 0.65;
          addTaperedSegment(mesh, tx, mY + 0.012 * s, mZ + 0.002 * s, 0.005 * s, tx, mY - 0.003 * s, mZ + 0.002 * s, 0.0014 * s, 4, 1, 0, 0.59, 0.02);
          addTaperedSegment(mesh, tx * 0.9, mY - 0.012 * s, mZ + 0.002 * s, 0.004 * s, tx * 0.9, mY + 0.003 * s, mZ + 0.002 * s, 0.0014 * s, 4, 1, 0, 0.59, 0.02);
        }
      } else if (genome.mouthType === 'maw') {
        addEllipsoid(mesh, 0, mY, mZ - 0.006 * s, mW * 0.68, mW * 0.64, 0.018 * s, 6, 8, 1, 0.55);
      }
    }

    // 2 Upright Human-like Legs (hips -> forward knee -> shin -> ankle -> forward foot)
    const legLen = Math.max(0.86, genome.limbLength) * s;
    const legThick = 0.068 * s;
    for (const side of [-1, 1]) {
      const hipX = side * 0.088 * s;
      const hipY = 0.04 * s;
      const hipZ = spineOffZ(0.04);
      const phase = side > 0 ? Math.PI : 0;
      const bone: BoneVec = [hipX, hipY, hipZ, legLen];
      const kneeY = hipY - legLen * 0.47;
      const kneeZ = hipZ + 0.036 * s;
      const ankleY = hipY - legLen * 0.95;
      const ankleZ = hipZ - 0.01 * s;
      const footY = hipY - legLen + legThick * 0.25;
      const toeZ = ankleZ + 0.16 * s;

      addContinuousTube(
        mesh,
        [
          { x: hipX, y: hipY, z: hipZ, r: legThick * 1.18, infoX: phase, tag: 1.0 },
          { x: hipX * 0.96, y: (hipY + kneeY) * 0.5, z: (hipZ + kneeZ) * 0.5, r: legThick * 0.94, infoX: phase, tag: 1.24 },
          { x: hipX * 0.94, y: kneeY, z: kneeZ, r: legThick * 0.74, infoX: phase, tag: 1.48 },
          { x: hipX * 0.96, y: (kneeY + ankleY) * 0.5, z: (kneeZ + ankleZ) * 0.5, r: legThick * 0.58, infoX: phase, tag: 1.72 },
          { x: hipX, y: ankleY, z: ankleZ, r: legThick * 0.44, infoX: phase, tag: 1.9 },
          { x: hipX, y: footY, z: toeZ, r: legThick * 0.52, infoX: phase, tag: 1.95 },
        ],
        8,
        bone,
      );
    }

    // 2 Gaunt Human-like Arms hanging down from the shoulders
    const aLen = Math.min(0.88, Math.max(0.74, genome.armLength)) * s;
    const aThick = 0.044 * s;
    const shY = spineHeight(0.75);
    const shZ = spineOffZ(0.75);
    const chestRx = uprightRadii(0.75).rx;
    for (const side of [-1, 1]) {
      const shX = side * (chestRx + aThick * 0.35);
      const bone: BoneVec = [shX, shY, shZ, aLen];
      addEllipsoid(mesh, shX * 0.92, shY, shZ, aThick * 1.25, aThick * 1.18, aThick * 1.18, 5, 8, 0.6, 0.0);

      const elbX = shX + side * aThick * 0.95;
      const elbY = shY - aLen * 0.46;
      const elbZ = shZ - aLen * 0.04;
      const wristX = shX + side * aThick * 0.55;
      const wristY = shY - aLen * 0.88;
      const wristZ = shZ + aLen * 0.06;
      const handY = shY - aLen * 1.02;
      const handZ = wristZ + aLen * 0.04;

      addContinuousTube(
        mesh,
        [
          { x: shX, y: shY, z: shZ, r: aThick * 1.02, infoX: side, tag: 0.72 },
          { x: (shX + elbX) * 0.5, y: (shY + elbY) * 0.5, z: (shZ + elbZ) * 0.5, r: aThick * 0.82, infoX: side, tag: 0.78 },
          { x: elbX, y: elbY, z: elbZ, r: aThick * 0.72, infoX: side, tag: 0.83 },
          { x: wristX, y: wristY, z: wristZ, r: aThick * 0.52, infoX: side, tag: 0.90 },
          { x: wristX, y: handY, z: handZ, r: aThick * 0.68, infoX: side, tag: 0.95 },
        ],
        7,
        bone,
      );
    }

    return mesh.build(torsoH * 0.96, spineOffZ(0.95), 0.78);
  }

  // Lofted watertight torso + sculpted skull/neck/muzzle along Z with exact surface normals
  // Gargantuans use extra spine segments for smooth articulated turning curves
  const spineSteps = genome.isGargantuan ? 40 : 24;
  const radialSegs = 14;
  const torsoStart = mesh.vertexCount;

  const spineCenterY = (t: number): number => {
    const tilt = genome.spineTilt * (t - 0.35) * s;
    const arch = Math.sin(t * Math.PI) * (genome.habitat === 'aquatic' ? 0.06 : genome.spineArch) * s;
    const neckSpan = Math.max(0.08, genome.neckLength);
    const neckFactor = Math.max(0, Math.min(1, (t - (0.78 - neckSpan)) / neckSpan));
    const neckOffset = (neckFactor * neckFactor * (3 - 2 * neckFactor)) * genome.neckRise * s;
    const rostrumDrop = t > 0.85 ? ((t - 0.85) / 0.15) * genome.rostrumPitch * baseH * 0.65 : 0;
    return tilt + arch + neckOffset + rostrumDrop;
  };

  const spineZ = (t: number): number => {
    const zBase = (t * 2 - 1) * halfLen;
    return t > 0.82 ? zBase + (t - 0.82) * (genome.snoutLength - 1.0) * halfLen * 1.45 : zBase;
  };

  const spineRadii = (t: number): { rx: number; ry: number } => {
    const rearLobe = Math.exp(-Math.pow((t - 0.22) / 0.23, 2)) * genome.rearMass;
    const midLobe = Math.exp(-Math.pow((t - 0.44) / 0.25, 2)) * genome.midMass;
    const frontLobe = Math.exp(-Math.pow((t - 0.62) / 0.23, 2)) * genome.frontMass;
    const bodyProfile = smax(0.18, smax(rearLobe, smax(midLobe, frontLobe, 0.22), 0.22), 0.12);

    const cranium = Math.exp(-Math.pow((t - 0.82) / 0.11, 2)) * genome.headBulk;
    const rostrum =
      t > 0.84
        ? Math.max(
            genome.rostrumTaper * 0.25,
            genome.headBulk * (0.78 - ((t - 0.84) / 0.16) * (0.85 - genome.rostrumTaper * 0.65)),
          )
        : 0;

    let profile = smax(bodyProfile, smax(cranium, rostrum, 0.16), 0.16);

    if (t < 0.22) {
      profile *= genome.tailTaper + (1 - genome.tailTaper) * (t / 0.22);
    }

    const neckCenter = 0.74 - genome.neckLength * 0.25;
    const neckHalf = Math.max(0.06, genome.neckLength * 0.45);
    if (Math.abs(t - neckCenter) < neckHalf) {
      const u = 1 - Math.abs(t - neckCenter) / neckHalf;
      const neckDip = Math.sin(u * Math.PI * 0.5);
      profile *= 1 - neckDip * genome.neckPinch;
    }

    const tipClose = t === 0 ? 0.34 : t === 1 ? Math.max(0.22, genome.rostrumTaper * 0.65) : 1.0;
    return {
      rx: Math.max(0.02 * s, baseW * (0.1 + profile * 0.9) * tipClose),
      ry: Math.max(0.02 * s, baseH * (0.1 + profile * 0.9) * tipClose),
    };
  };

  const eps = 0.004;
  for (let i = 0; i <= spineSteps; i++) {
    const t = i / spineSteps;
    const tPrev = Math.max(0, t - eps);
    const tNext = Math.min(1, t + eps);
    const dtSpan = Math.max(eps, tNext - tPrev);
    const z = spineZ(t);
    const cy = spineCenterY(t);
    const { rx, ry } = spineRadii(t);
    const zPrev = spineZ(tPrev);
    const zNext = spineZ(tNext);
    const cyPrev = spineCenterY(tPrev);
    const cyNext = spineCenterY(tNext);
    const radPrev = spineRadii(tPrev);
    const radNext = spineRadii(tNext);

    for (let j = 0; j <= radialSegs; j++) {
      const theta = (j / radialSegs) * Math.PI * 2;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      const px = ct * rx;
      const py = cy + st * ry;

      // Exact analytic surface tangent along spine (T) and circumference (B) -> smooth normals
      const dPxDt = (ct * (radNext.rx - radPrev.rx)) / dtSpan;
      const dPyDt = ((cyNext + st * radNext.ry) - (cyPrev + st * radPrev.ry)) / dtSpan;
      const dPzDt = (zNext - zPrev) / dtSpan;
      const dPxDth = -st * rx;
      const dPyDth = ct * ry;
      const nx = dPyDth * dPzDt;
      const ny = -dPxDth * dPzDt;
      const nz = dPxDth * dPyDt - dPyDth * dPxDt;
      mesh.addVertex(px, py, z, nx, ny, nz, t, 0.0);
    }
  }

  const stride = radialSegs + 1;
  for (let i = 0; i < spineSteps; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = torsoStart + i * stride + j;
      const b = a + stride;
      mesh.addQuad(a, a + 1, b + 1, b);
    }
  }

  // Watertight rump/tail cap (-Z) and snout cap (+Z)
  const tailCenter = mesh.addVertex(0, spineCenterY(0), -halfLen - 0.03 * s, 0, 0, -1, 0, 0.0);
  for (let j = 0; j < radialSegs; j++) {
    mesh.addTriangle(tailCenter, torsoStart + j + 1, torsoStart + j);
  }

  const noseTipZ = spineZ(1) + 0.05 * s;
  const noseY = spineCenterY(1);
  const noseRingStart = torsoStart + spineSteps * stride;
  const noseCenter = mesh.addVertex(0, noseY, noseTipZ, 0, 0, 1, 1, 0.0);
  for (let j = 0; j < radialSegs; j++) {
    mesh.addTriangle(noseCenter, noseRingStart + j, noseRingStart + j + 1);
  }

  // 2. Varied Cranium Eyes (realistic, beady, compound, glowing, ringed)
  const headT = genome.eyeOffsetZ;
  const headZ = spineZ(headT);
  const headCenterY = spineCenterY(headT);
  const headRad = spineRadii(headT);
  const eyeX = headRad.rx * (0.34 + genome.eyeSpread * 0.56);
  const eyeR = genome.eyeScale * s;
  const eyePairs = Math.floor(genome.eyeCount / 2);

  for (let e = 0; e < eyePairs; e++) {
    const pairT = Math.max(0.68, headT - e * (eyeR * 1.4 / Math.max(0.2, halfLen)));
    const pZ = spineZ(pairT);
    const pRad = spineRadii(pairT);
    const pY = spineCenterY(pairT) + pRad.ry * 0.28 + e * eyeR * 0.35;
    const pX = pRad.rx * (0.34 + genome.eyeSpread * 0.52) * (1 - e * 0.08);
    for (const side of [-1, 1]) {
      const ex = side * pX;
      addEllipsoid(
        mesh,
        ex,
        pY,
        pZ,
        eyeR,
        eyeR * 0.94,
        eyeR,
        8,
        10,
        eyeInfoX,
        3.0,
        [ex, pY, pZ, genome.eyeForwardBias],
      );
    }
  }

  // 2a. Optional Mouth Geometry (beak, jaw-teeth, maw, mandibles, proboscis)
  if (genome.mouthType !== 'none') {
    const mT = 0.93;
    const mRad = spineRadii(mT);
    const mY = spineCenterY(mT) - mRad.ry * 0.22;
    const mZ = spineZ(mT);
    const mW = Math.max(0.04 * s, mRad.rx * 0.72);

    if (genome.mouthType === 'beak') {
      const beakLen = Math.max(0.14 * s, halfLen * 0.26);
      // Upper hooked beak
      addContinuousTube(
        mesh,
        [
          { x: 0, y: mY + mRad.ry * 0.25, z: mZ - 0.02 * s, r: mW * 0.65, infoX: 1, tag: 0.52 },
          { x: 0, y: mY + mRad.ry * 0.14, z: mZ + beakLen * 0.55, r: mW * 0.36, infoX: 1, tag: 0.52 },
          { x: 0, y: mY - mRad.ry * 0.18, z: mZ + beakLen, r: mW * 0.08, infoX: 1, tag: 0.52 },
        ],
        6,
      );
      // Lower beak mandible
      addContinuousTube(
        mesh,
        [
          { x: 0, y: mY - mRad.ry * 0.12, z: mZ - 0.02 * s, r: mW * 0.50, infoX: 1, tag: 0.52 },
          { x: 0, y: mY - mRad.ry * 0.18, z: mZ + beakLen * 0.72, r: mW * 0.12, infoX: 1, tag: 0.52 },
        ],
        5,
      );
    } else if (genome.mouthType === 'jaw-teeth') {
      const jawOut = noseTipZ - 0.02 * s;
      // Recessed dark oral cavity
      addEllipsoid(mesh, 0, mY, jawOut - mW * 0.25, mW * 0.85, mRad.ry * 0.48, mW * 0.45, 5, 7, 1, 0.55);
      // Lower jaw chin shelf
      addEllipsoid(mesh, 0, mY - mRad.ry * 0.36, jawOut - mW * 0.2, mW * 0.9, mRad.ry * 0.32, mW * 0.55, 5, 8, 0.96, 0.0);
      // Row of sharp teeth along upper & lower rim
      const toothCount = 5;
      for (let ti = 0; ti < toothCount; ti++) {
        const frac = (ti / (toothCount - 1)) * 2 - 1;
        const tx = frac * mW * 0.65;
        const tz = jawOut - Math.abs(frac) * mW * 0.24;
        const toothH = mRad.ry * (0.34 - Math.abs(frac) * 0.1);
        addTaperedSegment(mesh, tx, mY + mRad.ry * 0.22, tz, 0.022 * s, tx, mY + mRad.ry * 0.22 - toothH, tz, 0.004 * s, 4, 1, 0, 0.59, 0.02);
        addTaperedSegment(mesh, tx * 0.85, mY - mRad.ry * 0.24, tz * 0.99, 0.018 * s, tx * 0.85, mY - mRad.ry * 0.24 + toothH * 0.8, tz * 0.99, 0.004 * s, 4, 1, 0, 0.59, 0.02);
      }
    } else if (genome.mouthType === 'maw') {
      addEllipsoid(mesh, 0, mY, noseTipZ - 0.01 * s, mW * 0.78, mW * 0.72, mW * 0.35, 6, 8, 1, 0.55);
      const fangs = 6;
      for (let f = 0; f < fangs; f++) {
        const ang = (f / fangs) * Math.PI * 2;
        const fx = Math.cos(ang) * mW * 0.72;
        const fy = mY + Math.sin(ang) * mW * 0.68;
        addTaperedSegment(
          mesh,
          fx,
          fy,
          noseTipZ - 0.01 * s,
          0.025 * s,
          fx * 0.35,
          mY + (fy - mY) * 0.35,
          noseTipZ + mW * 0.32,
          0.004 * s,
          4,
          1,
          0,
          0.59,
          0.02,
        );
      }
    } else if (genome.mouthType === 'mandibles') {
      const mLen = Math.max(0.16 * s, halfLen * 0.24);
      for (const side of [-1, 1]) {
        addContinuousTube(
          mesh,
          [
            { x: side * mW * 0.78, y: mY - 0.02 * s, z: mZ - 0.02 * s, r: 0.045 * s, infoX: side, tag: 0.52 },
            { x: side * mW * 1.32, y: mY - 0.04 * s, z: mZ + mLen * 0.55, r: 0.032 * s, infoX: side, tag: 0.52 },
            { x: side * mW * 0.38, y: mY - 0.02 * s, z: mZ + mLen, r: 0.010 * s, infoX: side, tag: 0.52 },
          ],
          6,
        );
      }
    } else if (genome.mouthType === 'proboscis') {
      const pLen = Math.max(0.22 * s, halfLen * 0.35);
      addContinuousTube(
        mesh,
        [
          { x: 0, y: mY, z: noseTipZ - 0.02 * s, r: mW * 0.45, infoX: 0, tag: 0.04 },
          { x: 0, y: mY - pLen * 0.22, z: noseTipZ + pLen * 0.52, r: mW * 0.28, infoX: 0, tag: 0.04 },
          { x: 0, y: mY - pLen * 0.55, z: noseTipZ + pLen * 0.92, r: mW * 0.16, infoX: 0, tag: 0.52 },
        ],
        6,
      );
    }
  }

  // 2b. Flattened Blade Sensory Pinnae / Acoustic Frills set wide behind cranial dome
  if (genome.pinnaType !== 'none' && genome.pinnaLength > 0) {
    const earT = Math.max(0.70, headT - 0.09);
    const earRad = spineRadii(earT);
    const earY = spineCenterY(earT) + earRad.ry * 0.46;
    const earZ = spineZ(earT);
    const earLen = genome.pinnaLength * s;

    for (const side of [-1, 1]) {
      const bx = side * earRad.rx * 0.72;
      const bone: BoneVec = [bx, earY, earZ, side];
      const outSpread =
        genome.pinnaType === 'swept' ? 0.72 : genome.pinnaType === 'cupped' ? 0.88 : 0.68;
      const sweepZ = genome.pinnaSweep * earLen - 0.22 * earLen;
      const midX = bx + side * earLen * outSpread * 0.55;
      const midY = earY + earLen * (genome.pinnaType === 'cupped' ? 0.42 : 0.52);
      const midZ = earZ + sweepZ * 0.45;
      const tipX = bx + side * earLen * outSpread;
      const tipY = earY + earLen * (genome.pinnaType === 'cupped' ? 0.54 : 0.76);
      const tipZ = earZ + sweepZ;
      const baseR = earLen * (genome.pinnaType === 'cupped' ? 0.44 : 0.34);

      addContinuousTube(
        mesh,
        [
          { x: bx, y: earY, z: earZ, r: baseR * 0.60, infoX: side, tag: 0.21 },
          { x: midX, y: midY, z: midZ, r: baseR, infoX: side, tag: 0.22 },
          { x: tipX, y: tipY, z: tipZ, r: baseR * 0.16, infoX: side, tag: 0.24 },
        ],
        8,
        bone,
        0.22,
      );
      addContinuousTube(
        mesh,
        [
          { x: bx * 0.98, y: earY + 0.01 * s, z: earZ + 0.032 * s, r: baseR * 0.42, infoX: side, tag: 0.27 },
          { x: midX * 0.97, y: midY, z: midZ + 0.040 * s, r: baseR * 0.62, infoX: side, tag: 0.28 },
          { x: tipX * 0.96, y: tipY - 0.04 * earLen, z: tipZ + 0.025 * s, r: baseR * 0.12, infoX: side, tag: 0.29 },
        ],
        6,
        bone,
        0.16,
      );
    }
  }

  // 2c. Continuous Seamless Curved Counterweight Tail
  if (genome.tailLength > 0) {
    const rumpY = spineCenterY(0.05);
    const rumpZ = spineZ(0.05);
    const tLen = genome.tailLength * s;
    const bone: BoneVec = [0, rumpY, rumpZ, tLen];
    const tailPts: TubePoint[] = [];
    const baseTailR = Math.max(0.035 * s, baseW * (0.2 + genome.tailBushiness * 0.22));
    const steps = 8;
    for (let k = 0; k <= steps; k++) {
      const frac = k / steps;
      const archY = Math.sin(frac * Math.PI) * (0.16 + genome.tailArch * 0.4) * tLen + genome.tailArch * tLen * frac * 0.35;
      const taper = 1.0 - Math.pow(frac, 1.35) * (1.0 - genome.tailBushiness * 0.22);
      const r = Math.max(0.015 * s, baseTailR * (k === 0 ? 0.95 : taper));
      tailPts.push({
        x: 0,
        y: rumpY + archY,
        z: rumpZ - tLen * frac,
        r,
        infoX: -frac,
        tag: 0.04,
      });
    }
    addContinuousTube(mesh, tailPts, 8, bone);
  }

  // 3. Horns / antlers / mandibles with parameterized length, sweep & spread (tag 4.2 = head-bound keratin)
  if (genome.hornCount > 0) {
    const hornLen = genome.hornLength * s;
    const sweepZ = genome.hornForwardSweep * s;
    const hornY = headCenterY + headRad.ry * 0.66;
    if (genome.hornCount === 1) {
      addTaperedSegment(
        mesh,
        0,
        hornY,
        headZ + 0.05 * s,
        0.08 * s,
        0,
        hornY + hornLen,
        headZ + 0.05 * s + sweepZ,
        0.015 * s,
        6,
        3,
        0,
        4.2,
      );
    } else if (genome.hornCount === 2) {
      for (const side of [-1, 1]) {
        addTaperedSegment(
          mesh,
          side * headRad.rx * 0.55,
          hornY,
          headZ - 0.04 * s,
          0.065 * s,
          side * Math.max(headRad.rx * 0.9, eyeX * genome.hornSpread),
          hornY + hornLen,
          headZ - 0.04 * s + sweepZ,
          0.014 * s,
          6,
          3,
          0,
          4.2,
        );
      }
    } else {
      for (const side of [-1, 1]) {
        const bx = side * headRad.rx * 0.52;
        const mx = side * headRad.rx * Math.max(1.3, genome.hornSpread);
        const my = hornY + hornLen * 0.62;
        const mz = headZ - 0.05 * s + sweepZ * 0.4;
        addTaperedSegment(mesh, bx, hornY, headZ - 0.05 * s, 0.052 * s, mx, my, mz, 0.026 * s, 5, 2, 0, 4.2);
        addTaperedSegment(
          mesh,
          mx,
          my,
          mz,
          0.026 * s,
          mx + side * 0.24 * hornLen,
          my + 0.42 * hornLen,
          mz + 0.18 * hornLen,
          0.009 * s,
          5,
          2,
          0,
          4.2,
        );
        addTaperedSegment(
          mesh,
          mx,
          my,
          mz,
          0.024 * s,
          mx - side * 0.08 * hornLen,
          my + 0.48 * hornLen,
          mz - 0.22 * hornLen,
          0.009 * s,
          5,
          2,
          0,
          4.2,
        );
      }
    }
  }

  // 4. Dorsal crest / armor plates with parameterized count & tilt
  if (genome.crestSize > 0 && genome.crestCount > 0) {
    const crestCount = genome.crestCount;
    for (let c = 0; c < crestCount; c++) {
      const ct = 0.24 + (c / Math.max(1, crestCount - 1)) * 0.48;
      const cz = spineZ(ct);
      const cy = spineCenterY(ct) + spineRadii(ct).ry * 0.85;
      const tipH = genome.crestSize * s * (1 - Math.abs(ct - 0.55) * 0.65);
      addTaperedSegment(
        mesh,
        0,
        cy - 0.04 * s,
        cz,
        (genome.bodyPlan === 'colossus' ? 0.18 : 0.07) * s,
        0,
        cy + tipH,
        cz + genome.crestTilt * s,
        0.018 * s,
        5,
        2,
        ct,
        4.0,
      );
    }
  }

  // 5. Continuous Unified Limb System across 1..4 pairs & jointStyle variants
  for (let p = 0; p < genome.limbPairs; p++) {
    const t =
      genome.limbPairs === 1
        ? 0.36
        : genome.limbPairs >= 3
          ? 0.16 + (p / (genome.limbPairs - 1)) * 0.54
          : 0.20 + (p / (genome.limbPairs - 1)) * 0.46;
    const zPos = spineZ(t);
    const bodyRad = spineRadii(t);
    const isFront = genome.limbPairs > 1 && p === genome.limbPairs - 1;
    const isHind = p === 0;
    const shoulderY = spineCenterY(t) - bodyRad.ry * 0.22;
    const frontMult = isFront ? genome.foreHindScale : 1.0;
    const legLen = genome.limbLength * s * frontMult;
    const thick = genome.legThickness * s * (isFront ? 0.85 + genome.foreHindScale * 0.15 : 1.0);

    for (const side of [-1, 1]) {
      const shoulderX = side * bodyRad.rx * 0.66;
      const phase = ((p % 2 === 0 ? 0 : Math.PI) + (side > 0 ? Math.PI : 0)) % (Math.PI * 2);
      const bone: BoneVec = [shoulderX, shoulderY, zPos, legLen];

      if (genome.jointStyle === 'hock' || genome.jointStyle === 'column') {
        addEllipsoid(
          mesh,
          shoulderX * 0.84,
          shoulderY + thick * 0.12,
          zPos,
          thick * 1.15,
          thick * 1.25,
          thick * 1.25,
          5,
          8,
          t,
          0.0,
        );
      }

      const latStep = legLen * genome.legSpread;
      const footX = shoulderX + side * latStep * (genome.jointStyle === 'curved' ? 1.15 : 1.0);
      const footY = shoulderY - legLen;

      if (genome.jointStyle === 'hock' || genome.jointStyle === 'column') {
        const kneeX = shoulderX + side * latStep * 0.45;
        const kneeY = shoulderY - legLen * (isHind ? 0.42 : 0.48);
        const kneeZ =
          zPos +
          legLen * (genome.jointStyle === 'hock' ? (isHind ? 0.16 : -0.07) : genome.kneeBend * 0.35);

        const hockX = shoulderX + side * latStep * 0.85;
        const hockY = shoulderY - legLen * (isHind ? 0.78 : 0.84);
        const hockZ =
          zPos +
          legLen *
            (genome.jointStyle === 'hock'
              ? isHind
                ? -0.14 - Math.max(0, -genome.kneeBend) * 0.24
                : 0.02
              : genome.kneeBend * 0.18);

        const footZ = zPos + legLen * (genome.bodyPlan === 'bounder' && isHind ? 0.08 : 0.03);
        const padLen = genome.bodyPlan === 'bounder' && isHind ? Math.min(legLen * 0.20, thick * 2.8) : Math.min(legLen * 0.14, thick * 1.85);

        addContinuousTube(
          mesh,
          [
            { x: shoulderX, y: shoulderY, z: zPos, r: thick * 1.24, infoX: phase, tag: 1.0 },
            { x: (shoulderX + kneeX) * 0.5, y: (shoulderY + kneeY) * 0.5, z: (zPos + kneeZ) * 0.5, r: thick * 1.0, infoX: phase, tag: 1.2 },
            { x: kneeX, y: kneeY, z: kneeZ, r: thick * 0.84, infoX: phase, tag: 1.38 },
            { x: (kneeX + hockX) * 0.5, y: (kneeY + hockY) * 0.5, z: (kneeZ + hockZ) * 0.5, r: thick * 0.68, infoX: phase, tag: 1.56 },
            { x: hockX, y: hockY, z: hockZ, r: thick * 0.54, infoX: phase, tag: 1.74 },
            { x: footX, y: footY + thick * 0.3, z: footZ, r: thick * 0.5, infoX: phase, tag: 1.9 },
            { x: footX, y: footY + thick * 0.2, z: footZ + padLen * 0.75, r: thick * 0.56, infoX: phase, tag: 1.95 },
          ],
          8,
          bone,
        );
      } else {
        // Semi-splayed or arched arthropod-style limb
        const archLift = genome.jointStyle === 'curved' ? 0.14 : -0.42;
        const kneeX = side * (bodyRad.rx * 0.7 + latStep * 0.92);
        const kneeY = shoulderY + legLen * (archLift + genome.kneeBend * 0.35);
        const kneeZ = zPos + genome.kneeBend * legLen * 0.45;
        const footZ = zPos + (p === genome.limbPairs - 1 ? 0.08 : -0.04) * s;

        addContinuousTube(
          mesh,
          [
            { x: shoulderX, y: shoulderY, z: zPos, r: thick, infoX: phase, tag: 1.0 },
            { x: (shoulderX + kneeX) * 0.5, y: (shoulderY + kneeY) * 0.5, z: (zPos + kneeZ) * 0.5, r: thick * 0.86, infoX: phase, tag: 1.22 },
            { x: kneeX, y: kneeY, z: kneeZ, r: thick * 0.72, infoX: phase, tag: 1.45 },
            { x: (kneeX + footX) * 0.5, y: (kneeY + footY) * 0.5, z: (kneeZ + footZ) * 0.5, r: thick * 0.55, infoX: phase, tag: 1.68 },
            { x: footX, y: footY, z: footZ, r: thick * 0.36, infoX: phase, tag: 1.92 },
          ],
          6,
          bone,
        );
      }
    }
  }

  // 5b. Dedicated Articulated Arms (always built on humanoid bodyPlan regardless of 2 or 4 legs)
  if (genome.hasArms && genome.armLength > 0) {
    const armT = genome.limbPairs === 1 ? 0.64 : 0.68;
    const armZ = spineZ(armT);
    const chestRad = spineRadii(armT);
    const shY = spineCenterY(armT) + chestRad.ry * 0.14;
    const aLen = genome.armLength * s;
    const aThick = Math.max(0.036 * s, genome.legThickness * s * 0.92);

    for (const side of [-1, 1]) {
      const shX = side * (chestRad.rx + aThick * 1.1);
      const bone: BoneVec = [shX, shY, armZ, aLen];
      addEllipsoid(mesh, shX * 0.9, shY, armZ, aThick * 1.3, aThick * 1.3, aThick * 1.3, 5, 8, armT, 0.0);

      const elbX = shX + side * aThick * 1.6;
      const elbY = shY - aLen * 0.44;
      const elbZ = armZ - aLen * 0.12;
      const wristX = shX + side * aThick * 0.85;
      const wristY = shY - aLen * 0.86;
      const wristZ = armZ + aLen * 0.14;
      const handY = shY - aLen * 0.98;
      const handZ = wristZ + aLen * 0.08;

      addContinuousTube(
        mesh,
        [
          { x: shX, y: shY, z: armZ, r: aThick * 1.05, infoX: side, tag: 0.72 },
          { x: (shX + elbX) * 0.5, y: (shY + elbY) * 0.5, z: (armZ + elbZ) * 0.5, r: aThick * 0.85, infoX: side, tag: 0.78 },
          { x: elbX, y: elbY, z: elbZ, r: aThick * 0.76, infoX: side, tag: 0.83 },
          { x: wristX, y: wristY, z: wristZ, r: aThick * 0.58, infoX: side, tag: 0.90 },
          { x: wristX, y: handY, z: handZ, r: aThick * 0.72, infoX: side, tag: 0.95 },
        ],
        7,
        bone,
      );
    }
  }

  // 6. Wings / pectoral fins with parameterized sweep & chord
  if (genome.finWingSize > 0) {
    const pairTs = genome.wingPairs === 2 ? [0.64, 0.42] : [0.56];
    for (let wp = 0; wp < pairTs.length; wp++) {
      const t = pairTs[wp];
      const scaleMult = wp === 0 ? 1.0 : 0.72;
      const zCenter = spineZ(t);
      const yCenter = spineCenterY(t) + (genome.habitat === 'aquatic' ? 0 : baseH * 0.15);
      const span = genome.finWingSize * s * 1.4 * scaleMult;
      const chord = halfLen * genome.wingChordRatio * scaleMult;
      const sweepOffset = genome.wingSweep * span;

      for (const side of [-1, 1]) {
        const rootX = side * baseW * 0.56;
        const midX = side * (baseW * 0.56 + span * 0.55);
        const tipX = side * (baseW * 0.56 + span);
        const thickness = 0.04 * s;
        const bone: BoneVec = [rootX, yCenter, zCenter, span];

        const rLead = mesh.addVertex(rootX, yCenter + thickness, zCenter + chord * 0.45, 0, 1, 0, side, 2.0, bone);
        const rTrail = mesh.addVertex(rootX, yCenter, zCenter - chord * 0.55, 0, 1, 0, side, 2.0, bone);
        const mLead = mesh.addVertex(midX, yCenter + thickness * 1.4, zCenter + chord * 0.25 + sweepOffset * 0.5, 0, 1, 0, side, 2.48, bone);
        const mTrail = mesh.addVertex(midX, yCenter, zCenter - chord * 0.45 + sweepOffset * 0.5, 0, 1, 0, side, 2.48, bone);
        const tTip = mesh.addVertex(tipX, yCenter + thickness, zCenter - chord * 0.2 + sweepOffset, 0, 1, 0, side, 2.95, bone);

        mesh.addQuad(rLead, mLead, mTrail, rTrail);
        mesh.addQuad(rTrail, mTrail, mLead, rLead);
        mesh.addTriangle(mLead, tTip, mTrail);
        mesh.addTriangle(mTrail, tTip, mLead);
      }
    }
  }

  // 7. Aquatic caudal tail fluke
  // 7. Aquatic caudal tail fluke (for swimmers; benthic crawlers use articulated tails when present)
  if (genome.habitat === 'aquatic' && (genome.locomotion === 'swim' || genome.bodyPlan === 'leviathan' || genome.bodyPlan === 'ray' || genome.bodyPlan === 'serpent')) {
    const tailZ = -halfLen;
    const flukeLen = 0.68 * s;
    const flukeSpan = 0.62 * s;
    const rootTop = mesh.addVertex(0, spineCenterY(0) + 0.08 * s, tailZ, 1, 0, 0, 0, 0.0);
    const rootBot = mesh.addVertex(0, spineCenterY(0) - 0.08 * s, tailZ, 1, 0, 0, 0, 0.0);
    if (genome.bodyPlan === 'ray') {
      const tipL = mesh.addVertex(-flukeSpan * 0.5, spineCenterY(0), tailZ - flukeLen, 0, 1, 0, 0, 0.0);
      const tipR = mesh.addVertex(flukeSpan * 0.5, spineCenterY(0), tailZ - flukeLen, 0, 1, 0, 0, 0.0);
      mesh.addTriangle(rootTop, tipL, tipR);
      mesh.addTriangle(rootBot, tipR, tipL);
    } else {
      const tipTop = mesh.addVertex(0, spineCenterY(0) + flukeSpan, tailZ - flukeLen, 1, 0, 0, 0, 0.0);
      const tipBot = mesh.addVertex(0, spineCenterY(0) - flukeSpan * 0.7, tailZ - flukeLen * 0.85, 1, 0, 0, 0, 0.0);
      mesh.addQuad(rootTop, tipTop, tipBot, rootBot);
      mesh.addQuad(rootBot, tipBot, tipTop, rootTop);
    }
  }

  const neckStartT = Math.max(0.56, Math.min(0.74, 0.76 - genome.neckLength * 0.85));
  const neckPivotY = spineCenterY(neckStartT);
  const neckPivotZ = spineZ(neckStartT);
  return mesh.build(neckPivotY, neckPivotZ, neckStartT);
}
