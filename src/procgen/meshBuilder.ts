import type { CreatureGenome } from './genome';

export interface ProceduralMesh {
  vertices: Float32Array; // 8 floats per vertex: pos(3), normal(3), partInfo(2)
  indices: Uint16Array;
  indexCount: number;
  groundOffset: number;
  radius: number;
}

class MeshAccumulator {
  private pos: number[] = [];
  private norm: number[] = [];
  private partInfo: number[] = [];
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
  ): number {
    const i = this.vertexCount;
    const len = Math.hypot(nx, ny, nz) || 1;
    this.pos.push(x, y, z);
    this.norm.push(nx / len, ny / len, nz / len);
    this.partInfo.push(infoX, infoY);
    return i;
  }

  addTriangle(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  addQuad(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, b, c, a, c, d);
  }

  build(): ProceduralMesh {
    const count = this.vertexCount;
    const vertices = new Float32Array(count * 8);
    let minY = Infinity;
    let maxR2 = 0;

    for (let i = 0; i < count; i++) {
      const px = this.pos[i * 3];
      const py = this.pos[i * 3 + 1];
      const pz = this.pos[i * 3 + 2];
      if (py < minY) minY = py;
      const r2 = px * px + py * py + pz * pz;
      if (r2 > maxR2) maxR2 = r2;

      const base = i * 8;
      vertices[base] = px;
      vertices[base + 1] = py;
      vertices[base + 2] = pz;
      vertices[base + 3] = this.norm[i * 3];
      vertices[base + 4] = this.norm[i * 3 + 1];
      vertices[base + 5] = this.norm[i * 3 + 2];
      vertices[base + 6] = this.partInfo[i * 2];
      vertices[base + 7] = this.partInfo[i * 2 + 1];
    }

    return {
      vertices,
      indices: new Uint16Array(this.idx),
      indexCount: this.idx.length,
      groundOffset: minY < 0 ? -minY : 0,
      radius: Math.sqrt(maxR2),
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
      );
    }
  }
  const stride = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = start + r * stride + s;
      const b = a + stride;
      // Outward CCW winding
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
    const tag = tagBase + Math.min(0.95, frac * 0.95);

    for (let s = 0; s <= segs; s++) {
      const ang = (s / segs) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const nx = tx * ca + bx * sa;
      const ny = ty * ca + by * sa;
      const nz = tz * ca + bz * sa;
      mesh.addVertex(px + nx * rad, py + ny * rad, pz + nz * rad, nx, ny, nz, infoX, tag);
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

  // Cap start and tip so segments are watertight
  const cap0 = mesh.addVertex(x0, y0, z0, -ax, -ay, -az, infoX, tagBase);
  for (let s = 0; s < segs; s++) {
    mesh.addTriangle(cap0, start + s + 1, start + s);
  }
  const endRing = start + rings * stride;
  const cap1 = mesh.addVertex(x1, y1, z1, ax, ay, az, infoX, tagBase + 0.95);
  for (let s = 0; s < segs; s++) {
    mesh.addTriangle(cap1, endRing + s, endRing + s + 1);
  }
}

export function buildCreatureMesh(genome: CreatureGenome): ProceduralMesh {
  const mesh = new MeshAccumulator();
  const s = genome.size;
  const halfLen = genome.lengthRatio * s;
  const baseW = genome.widthRatio * s * 0.55;
  const baseH = genome.heightRatio * s * 0.52;

  // 1. Lofted watertight torso along Z from tail (-halfLen) to nose (+halfLen)
  const spineSteps = 16;
  const radialSegs = 12;
  const torsoStart = mesh.vertexCount;

  const spineCenterY = (t: number): number => {
    const headLift =
      genome.habitat === 'aquatic' ? 0 : Math.max(0, (t - 0.65) / 0.35) * 0.28 * s;
    const arch = Math.sin(t * Math.PI) * (genome.habitat === 'aquatic' ? 0.06 : 0.14) * s;
    return arch + headLift;
  };

  for (let i = 0; i <= spineSteps; i++) {
    const t = i / spineSteps;
    const z = (t * 2 - 1) * halfLen;
    const cy = spineCenterY(t);

    let profile = Math.sin(Math.pow(t, 0.72) * Math.PI);
    if (t < 0.25) {
      profile *= genome.tailTaper + (1 - genome.tailTaper) * (t / 0.25);
    }
    if (t > 0.65 && t < 0.85) {
      const neckDip = Math.sin(((t - 0.65) / 0.2) * Math.PI);
      profile *= 1 - neckDip * (genome.bodyPlan === 'serpent' || genome.habitat === 'aquatic' ? 0.08 : 0.22);
    }

    // Taper smoothly down at nose and tail tips so caps close cleanly
    const tipClose =
      t === 0 ? 0.25 : t === 1 ? 0.35 : 1.0;
    const rx = Math.max(0.02 * s, baseW * (0.12 + profile * 0.92) * tipClose);
    const ry = Math.max(0.02 * s, baseH * (0.12 + profile * 0.92) * tipClose);

    for (let j = 0; j <= radialSegs; j++) {
      const theta = (j / radialSegs) * Math.PI * 2;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      const px = ct * rx;
      const py = cy + st * ry;
      mesh.addVertex(px, py, z, ct / rx, st / ry, (0.5 - t) * 0.35, t, 0.0);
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

  // Watertight tail cap (-Z) and snout cap (+Z)
  const tailCenter = mesh.addVertex(0, spineCenterY(0), -halfLen - 0.04 * s, 0, 0, -1, 0, 0.0);
  for (let j = 0; j < radialSegs; j++) {
    mesh.addTriangle(tailCenter, torsoStart + j + 1, torsoStart + j);
  }

  const noseRingStart = torsoStart + spineSteps * stride;
  const noseCenter = mesh.addVertex(0, spineCenterY(1), halfLen + 0.08 * s, 0, 0, 1, 1, 0.0);
  for (let j = 0; j < radialSegs; j++) {
    mesh.addTriangle(noseCenter, noseRingStart + j, noseRingStart + j + 1);
  }

  // 2. Eyes on head (around t = 0.85)
  const headT = 0.85;
  const headZ = (headT * 2 - 1) * halfLen;
  const headY = spineCenterY(headT) + baseH * 0.24;
  const eyeX = baseW * 0.44;
  const eyeR = genome.eyeScale * s;
  addEllipsoid(mesh, -eyeX, headY, headZ, eyeR, eyeR, eyeR, 6, 8, 0, 3.0);
  addEllipsoid(mesh, eyeX, headY, headZ, eyeR, eyeR, eyeR, 6, 8, 0, 3.0);

  // 3. Optional horns / antennae
  if (genome.hornCount > 0) {
    const hornLen = 0.45 * s;
    if (genome.hornCount === 1) {
      addTaperedSegment(
        mesh,
        0,
        headY + baseH * 0.2,
        headZ + 0.05 * s,
        0.09 * s,
        0,
        headY + baseH * 0.2 + hornLen,
        headZ + 0.18 * s,
        0.015 * s,
        6,
        3,
        0,
        4.0,
      );
    } else {
      for (const side of [-1, 1]) {
        addTaperedSegment(
          mesh,
          side * eyeX * 0.7,
          headY + baseH * 0.16,
          headZ - 0.04 * s,
          0.07 * s,
          side * eyeX * 1.45,
          headY + baseH * 0.16 + hornLen,
          headZ - 0.15 * s,
          0.015 * s,
          6,
          3,
          0,
          4.0,
        );
      }
    }
  }

  // 4. Optional dorsal crest / fins along back
  if (genome.crestSize > 0) {
    const crestCount = genome.bodyPlan === 'serpent' || genome.bodyPlan === 'leviathan' ? 5 : 3;
    for (let c = 0; c < crestCount; c++) {
      const ct = 0.28 + (c / Math.max(1, crestCount - 1)) * 0.46;
      const cz = (ct * 2 - 1) * halfLen;
      const cy = spineCenterY(ct) + baseH * 0.58;
      const tipH = genome.crestSize * s * (1 - Math.abs(ct - 0.52) * 0.7);
      addTaperedSegment(mesh, 0, cy - 0.05 * s, cz, 0.08 * s, 0, cy + tipH, cz - 0.16 * s, 0.015 * s, 5, 2, ct, 4.0);
    }
  }

  // 5. Limbs
  for (let p = 0; p < genome.limbPairs; p++) {
    const t = genome.limbPairs === 1 ? 0.55 : 0.34 + (p / (genome.limbPairs - 1)) * 0.36;
    const zPos = (t * 2 - 1) * halfLen;
    const shoulderY = spineCenterY(t) - baseH * 0.18;
    const legLen = genome.limbLength * s;

    for (const side of [-1, 1]) {
      const shoulderX = side * baseW * 0.62;
      const footX = side * (baseW * 0.92 + legLen * 0.38);
      const footY = shoulderY - legLen;
      const footZ = zPos + (p === genome.limbPairs - 1 ? 0.1 : -0.05) * s;
      const phase = ((p % 2 === 0 ? 0 : Math.PI) + (side > 0 ? Math.PI : 0)) % (Math.PI * 2);

      addTaperedSegment(
        mesh,
        shoulderX,
        shoulderY,
        zPos,
        0.13 * s,
        footX,
        footY,
        footZ,
        0.045 * s,
        6,
        4,
        phase,
        1.0,
      );
    }
  }

  // 6. Wings or pectoral fins
  if (genome.finWingSize > 0) {
    const t = 0.56;
    const zCenter = (t * 2 - 1) * halfLen;
    const yCenter = spineCenterY(t) + (genome.habitat === 'aquatic' ? 0 : baseH * 0.15);
    const span = genome.finWingSize * s * 1.4;
    const chord = halfLen * 0.52;

    for (const side of [-1, 1]) {
      const rootX = side * baseW * 0.56;
      const midX = side * (baseW * 0.56 + span * 0.55);
      const tipX = side * (baseW * 0.56 + span);
      const thickness = 0.04 * s;

      const rLead = mesh.addVertex(rootX, yCenter + thickness, zCenter + chord * 0.45, 0, 1, 0, side, 2.0);
      const rTrail = mesh.addVertex(rootX, yCenter, zCenter - chord * 0.55, 0, 1, 0, side, 2.0);
      const mLead = mesh.addVertex(midX, yCenter + thickness * 1.4, zCenter + chord * 0.25, 0, 1, 0, side, 2.48);
      const mTrail = mesh.addVertex(midX, yCenter, zCenter - chord * 0.45, 0, 1, 0, side, 2.48);
      const tTip = mesh.addVertex(tipX, yCenter + thickness, zCenter - chord * 0.25, 0, 1, 0, side, 2.95);

      mesh.addQuad(rLead, mLead, mTrail, rTrail);
      mesh.addQuad(rTrail, mTrail, mLead, rLead);
      mesh.addTriangle(mLead, tTip, mTrail);
      mesh.addTriangle(mTrail, tTip, mLead);
    }
  }

  // 7. Aquatic caudal tail fluke
  if (genome.habitat === 'aquatic') {
    const tailZ = -halfLen;
    const flukeLen = 0.65 * s;
    const flukeSpan = 0.58 * s;
    const rootTop = mesh.addVertex(0, spineCenterY(0) + 0.08 * s, tailZ, 1, 0, 0, 0, 0.0);
    const rootBot = mesh.addVertex(0, spineCenterY(0) - 0.08 * s, tailZ, 1, 0, 0, 0, 0.0);
    if (genome.bodyPlan === 'ray') {
      // Wide flat tail ribbon
      const tipL = mesh.addVertex(-flukeSpan * 0.5, spineCenterY(0), tailZ - flukeLen, 0, 1, 0, 0, 0.0);
      const tipR = mesh.addVertex(flukeSpan * 0.5, spineCenterY(0), tailZ - flukeLen, 0, 1, 0, 0, 0.0);
      mesh.addTriangle(rootTop, tipL, tipR);
      mesh.addTriangle(rootBot, tipR, tipL);
    } else {
      // Vertical shark/leviathan tail fluke
      const tipTop = mesh.addVertex(0, spineCenterY(0) + flukeSpan, tailZ - flukeLen, 1, 0, 0, 0, 0.0);
      const tipBot = mesh.addVertex(0, spineCenterY(0) - flukeSpan * 0.7, tailZ - flukeLen * 0.85, 1, 0, 0, 0, 0.0);
      mesh.addQuad(rootTop, tipTop, tipBot, rootBot);
      mesh.addQuad(rootBot, tipBot, tipTop, rootTop);
    }
  }

  return mesh.build();
}
