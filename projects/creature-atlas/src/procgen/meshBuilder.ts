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

  const cap0 = mesh.addVertex(x0, y0, z0, -ax, -ay, -az, infoX, tagBase);
  for (let s = 0; s < segs; s++) {
    mesh.addTriangle(cap0, start + s + 1, start + s);
  }
  const endRing = start + rings * stride;
  const cap1 = mesh.addVertex(x1, y1, z1, ax, ay, az, infoX, tagBase + tagSpan);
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

  if (genome.bodyPlan === 'jelly') {
    // Dome bell + radial trailing tentacles
    addEllipsoid(mesh, 0, 0.25 * s, 0, baseW * 1.15, baseH * 0.85, baseW * 1.15, 10, 14, 0.5, 0.0);
    // Glowing inner core
    addEllipsoid(mesh, 0, -0.05 * s, 0, baseW * 0.55, baseH * 0.45, baseW * 0.55, 6, 10, 0.5, 3.0);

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
        0.09 * s,
        rx * 1.25,
        -len,
        rz * 1.25 - 0.18 * s,
        0.02 * s,
        5,
        4,
        ang,
        1.0,
      );
    }

    // Ring of eyes around bell rim
    for (let i = 0; i < genome.eyeCount; i++) {
      const a = (i / genome.eyeCount) * Math.PI * 2;
      addEllipsoid(
        mesh,
        Math.cos(a) * baseW * 0.96,
        0.14 * s,
        Math.sin(a) * baseW * 0.96,
        genome.eyeScale * s,
        genome.eyeScale * s,
        genome.eyeScale * s,
        5,
        6,
        0,
        3.0,
      );
    }
    return mesh.build();
  }

  // Lofted watertight torso along Z from tail (-halfLen) to nose (+halfLen)
  const spineSteps = 16;
  const radialSegs = 12;
  const torsoStart = mesh.vertexCount;

  const spineCenterY = (t: number): number => {
    if (genome.bodyPlan === 'biped') {
      return (t - 0.35) * 0.95 * s + Math.sin(t * Math.PI) * genome.spineArch * s;
    }
    const headLift =
      genome.habitat === 'aquatic' ? 0 : Math.max(0, (t - 0.65) / 0.35) * (0.18 + genome.spineArch * 0.6) * s;
    const arch = Math.sin(t * Math.PI) * (genome.habitat === 'aquatic' ? 0.06 : genome.spineArch) * s;
    return arch + headLift;
  };

  for (let i = 0; i <= spineSteps; i++) {
    const t = i / spineSteps;
    const zBase = (t * 2 - 1) * halfLen;
    // Extend nose forward by snoutLength
    const z = t > 0.78 ? zBase + (t - 0.78) * (genome.snoutLength - 1.0) * halfLen * 1.4 : zBase;
    const cy = spineCenterY(t);

    let profile = Math.sin(Math.pow(t, 0.72) * Math.PI);
    if (genome.bodyPlan === 'colossus') {
      profile = 0.55 + Math.sin(t * Math.PI) * 0.65;
    } else if (t < 0.25) {
      profile *= genome.tailTaper + (1 - genome.tailTaper) * (t / 0.25);
    }
    if (t > 0.65 && t < 0.85) {
      const neckDip = Math.sin(((t - 0.65) / 0.2) * Math.PI);
      profile *= 1 - neckDip * genome.neckPinch;
    }

    const tipClose = t === 0 ? 0.25 : t === 1 ? 0.35 : 1.0;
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

  const noseTipZ = halfLen + (genome.snoutLength - 1.0) * halfLen * 0.31 + 0.08 * s;
  const noseRingStart = torsoStart + spineSteps * stride;
  const noseCenter = mesh.addVertex(0, spineCenterY(1), noseTipZ, 0, 0, 1, 1, 0.0);
  for (let j = 0; j < radialSegs; j++) {
    mesh.addTriangle(noseCenter, noseRingStart + j, noseRingStart + j + 1);
  }

  // 2. Eyes (2, 4, or 6) with parameterized offset & spread
  const headT = genome.eyeOffsetZ;
  const headZ = (headT * 2 - 1) * halfLen;
  const headY = spineCenterY(headT) + baseH * 0.24;
  const eyeX = baseW * genome.eyeSpread;
  const eyeR = genome.eyeScale * s;
  const eyePairs = Math.floor(genome.eyeCount / 2);
  for (let e = 0; e < eyePairs; e++) {
    const zOff = e * eyeR * 2.1;
    const xScale = 1 - e * 0.18;
    const yOff = e * eyeR * 0.7;
    addEllipsoid(mesh, -eyeX * xScale, headY + yOff, headZ - zOff, eyeR, eyeR, eyeR, 5, 7, 0, 3.0);
    addEllipsoid(mesh, eyeX * xScale, headY + yOff, headZ - zOff, eyeR, eyeR, eyeR, 5, 7, 0, 3.0);
  }

  // 3. Horns / antlers / mandibles with parameterized length, sweep & spread
  if (genome.hornCount > 0) {
    const hornLen = genome.hornLength * s;
    const sweepZ = genome.hornForwardSweep * s;
    if (genome.hornCount === 1) {
      addTaperedSegment(
        mesh,
        0,
        headY + baseH * 0.2,
        headZ + 0.05 * s,
        0.09 * s,
        0,
        headY + baseH * 0.2 + hornLen,
        headZ + 0.05 * s + sweepZ,
        0.015 * s,
        6,
        3,
        0,
        4.0,
      );
    } else if (genome.hornCount === 2) {
      for (const side of [-1, 1]) {
        addTaperedSegment(
          mesh,
          side * eyeX * 0.7,
          headY + baseH * 0.16,
          headZ - 0.04 * s,
          0.07 * s,
          side * eyeX * genome.hornSpread,
          headY + baseH * 0.16 + hornLen,
          headZ - 0.04 * s + sweepZ,
          0.015 * s,
          6,
          3,
          0,
          4.0,
        );
      }
    } else {
      for (const side of [-1, 1]) {
        const bx = side * eyeX * 0.8;
        const by = headY + baseH * 0.18;
        const mx = side * eyeX * Math.max(1.2, genome.hornSpread);
        const my = by + hornLen * 0.75;
        addTaperedSegment(mesh, bx, by, headZ, 0.06 * s, mx, my, headZ + sweepZ * 0.5, 0.03 * s, 5, 2, 0, 4.0);
        addTaperedSegment(mesh, mx, my, headZ + sweepZ * 0.5, 0.03 * s, mx + side * 0.25 * s, my + 0.35 * s, headZ + sweepZ + 0.15 * s, 0.01 * s, 5, 2, 0, 4.0);
        addTaperedSegment(mesh, mx, my, headZ + sweepZ * 0.5, 0.03 * s, mx - side * 0.1 * s, my + 0.38 * s, headZ + sweepZ - 0.2 * s, 0.01 * s, 5, 2, 0, 4.0);
      }
    }
  }

  // 4. Dorsal crest / armor plates with parameterized count & tilt
  if (genome.crestSize > 0 && genome.crestCount > 0) {
    const crestCount = genome.crestCount;
    for (let c = 0; c < crestCount; c++) {
      const ct = 0.22 + (c / Math.max(1, crestCount - 1)) * 0.54;
      const cz = (ct * 2 - 1) * halfLen;
      const cy = spineCenterY(ct) + baseH * 0.56;
      const tipH = genome.crestSize * s * (1 - Math.abs(ct - 0.52) * 0.65);
      addTaperedSegment(
        mesh,
        0,
        cy - 0.05 * s,
        cz,
        (genome.bodyPlan === 'colossus' ? 0.18 : 0.08) * s,
        0,
        cy + tipH,
        cz + genome.crestTilt * s,
        0.02 * s,
        5,
        2,
        ct,
        4.0,
      );
    }
  }

  // 5. Articulated limbs with parameterized spread, knee bend, & thickness
  for (let p = 0; p < genome.limbPairs; p++) {
    const t = genome.limbPairs === 1 ? 0.45 : 0.26 + (p / (genome.limbPairs - 1)) * 0.48;
    const zPos = (t * 2 - 1) * halfLen;
    const shoulderY = spineCenterY(t) - baseH * 0.18;
    const legLen = genome.limbLength * s;

    for (const side of [-1, 1]) {
      const shoulderX = side * baseW * 0.6;
      const kneeX = side * (baseW * 0.68 + legLen * genome.legSpread);
      const kneeY = shoulderY - legLen * (0.42 - genome.kneeBend * 0.45);
      const kneeZ = zPos + genome.kneeBend * legLen * 0.5;

      const footX = side * (baseW * 0.78 + legLen * genome.legSpread * 1.15);
      const footY = shoulderY - legLen;
      const footZ = zPos + (p === genome.limbPairs - 1 ? 0.08 : -0.04) * s;

      const phase = ((p % 2 === 0 ? 0 : Math.PI) + (side > 0 ? Math.PI : 0)) % (Math.PI * 2);
      const thick = genome.legThickness * s;

      addTaperedSegment(mesh, shoulderX, shoulderY, zPos, thick, kneeX, kneeY, kneeZ, thick * 0.72, 6, 2, phase, 1.0, 0.45);
      addTaperedSegment(mesh, kneeX, kneeY, kneeZ, thick * 0.72, footX, footY, footZ, thick * 0.36, 6, 2, phase, 1.45, 0.5);
    }
  }

  // 6. Wings / pectoral fins with parameterized sweep & chord
  if (genome.finWingSize > 0) {
    const pairTs = genome.wingPairs === 2 ? [0.64, 0.42] : [0.56];
    for (let wp = 0; wp < pairTs.length; wp++) {
      const t = pairTs[wp];
      const scaleMult = wp === 0 ? 1.0 : 0.72;
      const zCenter = (t * 2 - 1) * halfLen;
      const yCenter = spineCenterY(t) + (genome.habitat === 'aquatic' ? 0 : baseH * 0.15);
      const span = genome.finWingSize * s * 1.4 * scaleMult;
      const chord = halfLen * genome.wingChordRatio * scaleMult;
      const sweepOffset = genome.wingSweep * span;

      for (const side of [-1, 1]) {
        const rootX = side * baseW * 0.56;
        const midX = side * (baseW * 0.56 + span * 0.55);
        const tipX = side * (baseW * 0.56 + span);
        const thickness = 0.04 * s;

        const rLead = mesh.addVertex(rootX, yCenter + thickness, zCenter + chord * 0.45, 0, 1, 0, side, 2.0);
        const rTrail = mesh.addVertex(rootX, yCenter, zCenter - chord * 0.55, 0, 1, 0, side, 2.0);
        const mLead = mesh.addVertex(midX, yCenter + thickness * 1.4, zCenter + chord * 0.25 + sweepOffset * 0.5, 0, 1, 0, side, 2.48);
        const mTrail = mesh.addVertex(midX, yCenter, zCenter - chord * 0.45 + sweepOffset * 0.5, 0, 1, 0, side, 2.48);
        const tTip = mesh.addVertex(tipX, yCenter + thickness, zCenter - chord * 0.2 + sweepOffset, 0, 1, 0, side, 2.95);

        mesh.addQuad(rLead, mLead, mTrail, rTrail);
        mesh.addQuad(rTrail, mTrail, mLead, rLead);
        mesh.addTriangle(mLead, tTip, mTrail);
        mesh.addTriangle(mTrail, tTip, mLead);
      }
    }
  }

  // 7. Aquatic caudal tail fluke
  if (genome.habitat === 'aquatic') {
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

  return mesh.build();
}
