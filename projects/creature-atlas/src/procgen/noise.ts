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
