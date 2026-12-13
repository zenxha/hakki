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

  addScreenQuad(cx: number, cy: number, cz: number, hx: number, hy: number): void {
    const base = this.verts.length / 10;
    const corners: Array<[number, number, number, number]> = [
      [-hx, -hy, 0, 0],
      [hx, -hy, 1, 0],
      [hx, hy, 1, 1],
      [-hx, hy, 0, 1],
    ];
    for (const [px, py, u, v] of corners) {
      this.verts.push(cx + px, cy + py, cz, 0, 0, 1, u, v, 0, 2.0);
    }
    this.idxs.push(base, base + 1, base + 2, base, base + 2, base + 3);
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

  // Grapple Launcher: compact rail + glowing teal winch drum + 3-prong claw tip
  const grapple = new SimpleMeshBuilder();
  grapple.addBox(0, -0.07, 0.02, 0.02, 0.075, 0.026, 0.14, 0.18, 0.22);
  grapple.addBox(0, 0.01, -0.08, 0.036, 0.04, 0.16, 0.22, 0.28, 0.34);
  grapple.addCylinderZ(-0.048, 0.01, -0.04, -0.14, 0.028, 0.028, 10, 0.16, 0.85, 0.78, 0.55);
  grapple.addCylinderZ(0, 0.02, -0.24, -0.46, 0.022, 0.016, 8, 0.42, 0.48, 0.54);
  // Three flared grappling prongs
  grapple.addBox(0, 0.052, -0.49, 0.01, 0.032, 0.035, 0.2, 0.96, 0.88, 0.9);
  grapple.addBox(-0.034, -0.008, -0.49, 0.028, 0.012, 0.035, 0.2, 0.96, 0.88, 0.9);
  grapple.addBox(0.034, -0.008, -0.49, 0.028, 0.012, 0.035, 0.2, 0.96, 0.88, 0.9);

  // Electric Guitar: crimson-obsidian offset body, twin humbuckers, chrome bridge, 22-fret neck, glowing inlays
  const guitar = new SimpleMeshBuilder();
  // Offset lower & upper body wings
  guitar.addBox(0, -0.02, 0.04, 0.11, 0.024, 0.16, 0.62, 0.10, 0.22, 0.15);
  guitar.addBox(-0.045, -0.02, -0.09, 0.055, 0.024, 0.09, 0.78, 0.14, 0.30, 0.2);
  guitar.addBox(0.055, -0.02, -0.06, 0.045, 0.024, 0.075, 0.78, 0.14, 0.30, 0.2);
  // Pickguard & knobs
  guitar.addBox(0.015, 0.008, 0.02, 0.072, 0.006, 0.10, 0.10, 0.12, 0.16);
  // Twin humbucker pickups & chrome bridge
  guitar.addBox(0, 0.012, 0.10, 0.052, 0.008, 0.018, 0.72, 0.76, 0.82);
  guitar.addBox(0, 0.014, 0.02, 0.048, 0.010, 0.022, 0.16, 0.18, 0.24);
  guitar.addBox(0, 0.014, -0.06, 0.048, 0.010, 0.022, 0.16, 0.18, 0.24);
  // Dark fretboard neck extending along -Z
  guitar.addBox(0, 0.002, -0.38, 0.030, 0.014, 0.28, 0.14, 0.11, 0.10);
  // Glowing neon fret markers along neck
  for (const fz of [-0.18, -0.27, -0.36, -0.45, -0.55]) {
    guitar.addBox(0, 0.017, fz, 0.010, 0.002, 0.006, 0.96, 0.48, 0.82, 0.9);
  }
  // Guitar strings
  for (let s = -2; s <= 2; s++) {
    guitar.addBox(s * 0.009, 0.022, -0.26, 0.0014, 0.0014, 0.37, 0.85, 0.88, 0.95, 0.25);
  }
  // Angled headstock + glowing tuners
  guitar.addBox(0, -0.004, -0.71, 0.036, 0.012, 0.065, 0.62, 0.10, 0.22, 0.15);
  guitar.addBox(-0.042, -0.002, -0.71, 0.008, 0.008, 0.048, 0.96, 0.65, 0.30, 0.7);
  guitar.addBox(0.042, -0.002, -0.71, 0.008, 0.008, 0.048, 0.96, 0.65, 0.30, 0.7);

  // Smartphone: brushed titanium chassis + side buttons + front OLED Reels screen (emissive = 2.0 encodes UV in rgb)
  const phone = new SimpleMeshBuilder();
  phone.addBox(0, 0, 0, 0.082, 0.148, 0.009, 0.14, 0.16, 0.20);
  // Thin inner frame bezel
  phone.addBox(0, 0, 0.006, 0.076, 0.141, 0.005, 0.04, 0.045, 0.06);
  // Side lock/volume buttons
  phone.addBox(0.084, 0.025, 0, 0.004, 0.018, 0.004, 0.36, 0.40, 0.48);
  phone.addBox(-0.084, 0.032, 0, 0.004, 0.014, 0.004, 0.36, 0.40, 0.48);
  phone.addBox(-0.084, 0.0, 0, 0.004, 0.014, 0.004, 0.36, 0.40, 0.48);
  // Dedicated OLED screen quad facing +Z with UV in color.xy and emissive = 2.0
  phone.addScreenQuad(0, 0, 0.0115, 0.071, 0.134);

  // Field Lantern: wrought-iron base/cap, 4 cage struts, handle bail & warm glowing amber glass/flame core
  const lantern = new SimpleMeshBuilder();
  // Base plinth & foot
  lantern.addBox(0, -0.145, 0, 0.088, 0.016, 0.088, 0.14, 0.15, 0.18);
  lantern.addBox(0, -0.118, 0, 0.072, 0.014, 0.072, 0.20, 0.22, 0.26);
  // Warm amber frosted glass lantern body
  lantern.addBox(0, 0.0, 0, 0.056, 0.105, 0.056, 1.0, 0.72, 0.30, 0.95);
  // Bright inner ember flame core
  lantern.addBox(0, -0.01, 0, 0.026, 0.055, 0.026, 1.0, 0.94, 0.72, 1.35);
  // Four wrought-iron corner cage bars + mid-ring
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      lantern.addBox(sx * 0.062, 0.0, sz * 0.062, 0.008, 0.115, 0.008, 0.12, 0.13, 0.16);
    }
  }
  lantern.addBox(0, 0.0, 0.064, 0.066, 0.007, 0.006, 0.16, 0.17, 0.20);
  lantern.addBox(0, 0.0, -0.064, 0.066, 0.007, 0.006, 0.16, 0.17, 0.20);
  lantern.addBox(0.064, 0.0, 0, 0.006, 0.007, 0.066, 0.16, 0.17, 0.20);
  lantern.addBox(-0.064, 0.0, 0, 0.006, 0.007, 0.066, 0.16, 0.17, 0.20);
  // Stepped iron cap, chimney & top carry bail
  lantern.addBox(0, 0.122, 0, 0.084, 0.014, 0.084, 0.14, 0.15, 0.18);
  lantern.addBox(0, 0.146, 0, 0.054, 0.015, 0.054, 0.18, 0.19, 0.22);
  lantern.addBox(0, 0.172, 0, 0.028, 0.014, 0.028, 0.24, 0.25, 0.28);
  lantern.addBox(-0.044, 0.20, 0, 0.007, 0.032, 0.007, 0.36, 0.34, 0.30);
  lantern.addBox(0.044, 0.20, 0, 0.007, 0.032, 0.007, 0.36, 0.34, 0.30);
  lantern.addBox(0, 0.232, 0, 0.050, 0.008, 0.008, 0.44, 0.38, 0.30);

  // Crystal Pickaxe: dark alloy haft, wrap grip, curved twin-pointed titanium/cyan pick head
  const pickaxe = new SimpleMeshBuilder();
  pickaxe.addBox(0, -0.14, 0.02, 0.018, 0.24, 0.022, 0.36, 0.24, 0.14);
  pickaxe.addBox(0, -0.26, 0.02, 0.024, 0.07, 0.028, 0.16, 0.18, 0.22);
  pickaxe.addBox(0, 0.12, 0.02, 0.032, 0.044, 0.036, 0.28, 0.34, 0.42);
  // Forward curved pick spike (pointing along -Z)
  pickaxe.addBox(0, 0.135, -0.09, 0.020, 0.024, 0.10, 0.56, 0.66, 0.78);
  pickaxe.addBox(0, 0.11, -0.22, 0.014, 0.018, 0.075, 0.42, 0.88, 1.0, 0.55);
  pickaxe.addBox(0, 0.075, -0.30, 0.008, 0.012, 0.045, 0.68, 0.96, 1.0, 0.85);
  // Rear hammer/chisel counter-head
  pickaxe.addBox(0, 0.13, 0.12, 0.022, 0.026, 0.075, 0.48, 0.54, 0.64);
  pickaxe.addBox(0, 0.12, 0.19, 0.016, 0.020, 0.035, 0.36, 0.78, 0.94, 0.35);

  // Orbital Nuke Strike Detonator: rugged handheld transmitter box with glowing red push-button & antenna
  const nuke = new SimpleMeshBuilder();
  // Tactical housing body + yellow/black hazard bumper rails
  nuke.addBox(0, -0.02, 0.0, 0.076, 0.092, 0.042, 0.16, 0.18, 0.22);
  nuke.addBox(-0.078, -0.02, 0.0, 0.010, 0.094, 0.046, 0.92, 0.72, 0.12, 0.2);
  nuke.addBox(0.078, -0.02, 0.0, 0.010, 0.094, 0.046, 0.92, 0.72, 0.12, 0.2);
  // Recessed dark button collar
  nuke.addBox(0, 0.01, 0.046, 0.046, 0.046, 0.010, 0.08, 0.09, 0.12);
  // Big glowing red launch button protruding toward user (+Z / up)
  nuke.addBox(0, 0.01, 0.062, 0.034, 0.034, 0.018, 1.0, 0.14, 0.10, 1.15);
  // Top telemetry antenna + amber armed LED strip
  nuke.addBox(0.042, 0.125, -0.01, 0.007, 0.065, 0.007, 0.42, 0.46, 0.54);
  nuke.addBox(0.042, 0.195, -0.01, 0.012, 0.012, 0.012, 1.0, 0.32, 0.12, 1.1);
  nuke.addBox(-0.026, 0.078, 0.044, 0.024, 0.009, 0.005, 1.0, 0.68, 0.14, 0.95);

  return {
    sword: sword.build(device),
    shotgun: shotgun.build(device),
    bazooka: bazooka.build(device),
    grapple: grapple.build(device),
    guitar: guitar.build(device),
    phone: phone.build(device),
    lantern: lantern.build(device),
    pickaxe: pickaxe.build(device),
    nuke: nuke.build(device),
  };
}
