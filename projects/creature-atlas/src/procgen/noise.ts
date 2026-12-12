function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function grad2(ix: number, iz: number, dx: number, dz: number, seed: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1274126177);
  h = (h ^ (h >>> 13)) * 1274126177;
  const angle = (((h ^ (h >>> 16)) >>> 0) / 4294967296) * Math.PI * 2;
  return Math.cos(angle) * dx + Math.sin(angle) * dz;
}

/** Smooth 2D gradient noise in [-1, 1]. */
export function noise2D(x: number, z: number, seed: number): number {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const dx = x - x0;
  const dz = z - z0;

  const u = fade(dx);
  const v = fade(dz);

  const n00 = grad2(x0, z0, dx, dz, seed);
  const n10 = grad2(x0 + 1, z0, dx - 1, dz, seed);
  const n01 = grad2(x0, z0 + 1, dx, dz - 1, seed);
  const n11 = grad2(x0 + 1, z0 + 1, dx - 1, dz - 1, seed);

  return lerp(lerp(n00, n10, u), lerp(n01, n11, u), v) * 1.414;
}

/** Multi-octave fractional Brownian motion in roughly [-1, 1]. */
export function fbm2D(
  x: number,
  z: number,
  seed: number,
  octaves = 4,
  lacunarity = 2.02,
  gain = 0.5,
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2D(x * freq, z * freq, seed + i * 101);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

/** Ridged noise in [0, 1] useful for peaks and canyons. */
export function ridged2D(x: number, z: number, seed: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(noise2D(x * freq, z * freq, seed + i * 211));
    sum += amp * n * n;
    norm += amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return sum / norm;
}

function grad3(ix: number, iy: number, iz: number, dx: number, dy: number, dz: number, seed: number): number {
  let h =
    Math.imul(ix, 374761393) +
    Math.imul(iy, 1442695041) +
    Math.imul(iz, 668265263) +
    Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  const idx = ((h ^ (h >>> 16)) >>> 0) % 12;
  // 12 Perlin 3D edge gradients
  switch (idx) {
    case 0: return dx + dy;
    case 1: return -dx + dy;
    case 2: return dx - dy;
    case 3: return -dx - dy;
    case 4: return dx + dz;
    case 5: return -dx + dz;
    case 6: return dx - dz;
    case 7: return -dx - dz;
    case 8: return dy + dz;
    case 9: return -dy + dz;
    case 10: return dy - dz;
    default: return -dy - dz;
  }
}

/** Smooth 3D gradient noise in roughly [-1, 1] for caves and overhangs. */
export function noise3D(x: number, y: number, z: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const z0 = Math.floor(z);
  const dx = x - x0;
  const dy = y - y0;
  const dz = z - z0;

  const u = fade(dx);
  const v = fade(dy);
  const w = fade(dz);

  const n000 = grad3(x0, y0, z0, dx, dy, dz, seed);
  const n100 = grad3(x0 + 1, y0, z0, dx - 1, dy, dz, seed);
  const n010 = grad3(x0, y0 + 1, z0, dx, dy - 1, dz, seed);
  const n110 = grad3(x0 + 1, y0 + 1, z0, dx - 1, dy - 1, dz, seed);
  const n001 = grad3(x0, y0, z0 + 1, dx, dy, dz - 1, seed);
  const n101 = grad3(x0 + 1, y0, z0 + 1, dx - 1, dy, dz - 1, seed);
  const n011 = grad3(x0, y0 + 1, z0 + 1, dx, dy - 1, dz - 1, seed);
  const n111 = grad3(x0 + 1, y0 + 1, z0 + 1, dx - 1, dy - 1, dz - 1, seed);

  const nx00 = lerp(n000, n100, u);
  const nx10 = lerp(n010, n110, u);
  const nx01 = lerp(n001, n101, u);
  const nx11 = lerp(n011, n111, u);

  return lerp(lerp(nx00, nx10, v), lerp(nx01, nx11, v), w) * 0.96;
}
