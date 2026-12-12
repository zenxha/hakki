import type { WeaponId } from '../game/combat';
import { createIndexBuffer, createVertexBuffer } from './gpu';

export interface WeaponGpuMesh {
  vertexBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  indexCount: number;
}

class SimpleMeshBuilder {
  private verts: number[] = [];
  private idxs: number[] = [];

  addBox(
    cx: number,
    cy: number,
    cz: number,
    hx: number,
    hy: number,
    hz: number,
    r: number,
    g: number,
    b: number,
    emissive = 0,
  ): void {
    const faces: Array<{ n: [number, number, number]; corners: Array<[number, number, number]> }> = [
      { n: [0, 0, 1], corners: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
      { n: [0, 0, -1], corners: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] },
      { n: [1, 0, 0], corners: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },
      { n: [-1, 0, 0], corners: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },
      { n: [0, 1, 0], corners: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]] },
      { n: [0, -1, 0], corners: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] },
    ];
    for (const f of faces) {
      const base = this.verts.length / 10;
      for (const [px, py, pz] of f.corners) {
        this.verts.push(cx + px, cy + py, cz + pz, f.n[0], f.n[1], f.n[2], r, g, b, emissive);
      }
      this.idxs.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  addCylinderZ(
    cx: number,
    cy: number,
    z0: number,
    z1: number,
    r0: number,
    r1: number,
    segs: number,
    cr: number,
    cg: number,
    cb: number,
    emissive = 0,
  ): void {
    const start = this.verts.length / 10;
    for (let ring = 0; ring <= 1; ring++) {
      const z = ring === 0 ? z0 : z1;
      const rad = ring === 0 ? r0 : r1;
      for (let s = 0; s <= segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        this.verts.push(cx + ca * rad, cy + sa * rad, z, ca, sa, 0, cr, cg, cb, emissive);
      }
    }
    const stride = segs + 1;
    for (let s = 0; s < segs; s++) {
      const a = start + s;
      const b = start + stride + s;
      this.idxs.push(a, a + 1, b + 1, a, b + 1, b);
    }
  }

  build(device: GPUDevice): WeaponGpuMesh {
    return {
      vertexBuffer: createVertexBuffer(device, new Float32Array(this.verts)),
      indexBuffer: createIndexBuffer(device, new Uint16Array(this.idxs)),
      indexCount: this.idxs.length,
    };
  }
}

export function createWeaponMeshes(device: GPUDevice): Partial<Record<WeaponId, WeaponGpuMesh>> {
  // Sword: dark hilt + steel crossguard + glowing azure blade pointing forward/up
  const sword = new SimpleMeshBuilder();
  sword.addBox(0, -0.14, 0.04, 0.022, 0.12, 0.026, 0.16, 0.18, 0.24);
  sword.addBox(0, -0.01, 0.02, 0.11, 0.018, 0.032, 0.52, 0.58, 0.68);
  sword.addBox(0, 0.34, -0.06, 0.024, 0.36, 0.055, 0.32, 0.78, 1.0, 0.75);
  sword.addBox(0, 0.72, -0.07, 0.012, 0.07, 0.028, 0.68, 0.95, 1.0, 0.95);

  // Shotgun: stock + receiver + twin barrels + pump grip + front sight
  const shotgun = new SimpleMeshBuilder();
  shotgun.addBox(0, -0.05, 0.15, 0.032, 0.055, 0.16, 0.42, 0.24, 0.14);
  shotgun.addBox(0, 0.0, -0.08, 0.038, 0.052, 0.14, 0.2, 0.23, 0.28);
  shotgun.addCylinderZ(-0.022, 0.028, -0.2, -0.78, 0.018, 0.018, 8, 0.34, 0.38, 0.44);
  shotgun.addCylinderZ(0.022, 0.028, -0.2, -0.78, 0.018, 0.018, 8, 0.34, 0.38, 0.44);
  shotgun.addBox(0, -0.015, -0.44, 0.036, 0.03, 0.13, 0.48, 0.28, 0.16);
  shotgun.addBox(0, 0.054, -0.74, 0.008, 0.012, 0.012, 1.0, 0.82, 0.28, 0.7);

  // RPG: shoulder tube + flared rear exhaust + grips + glowing warhead cone
  const bazooka = new SimpleMeshBuilder();
  bazooka.addCylinderZ(0, 0.02, 0.32, -0.68, 0.065, 0.065, 12, 0.24, 0.32, 0.24);
  bazooka.addCylinderZ(0, 0.02, 0.42, 0.32, 0.088, 0.065, 12, 0.18, 0.22, 0.2);
  bazooka.addBox(0, -0.08, -0.18, 0.022, 0.08, 0.026, 0.15, 0.16, 0.18);
  bazooka.addBox(-0.075, 0.05, -0.25, 0.02, 0.024, 0.07, 0.22, 0.26, 0.3);
  bazooka.addCylinderZ(0, 0.02, -0.68, -0.82, 0.055, 0.076, 10, 0.92, 0.34, 0.2, 0.55);
  bazooka.addCylinderZ(0, 0.02, -0.82, -0.98, 0.076, 0.006, 10, 1.0, 0.58, 0.22, 0.9);

  return {
    sword: sword.build(device),
    shotgun: shotgun.build(device),
    bazooka: bazooka.build(device),
  };
}
