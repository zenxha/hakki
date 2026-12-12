/**
 * Pure Radix-2 Cooley-Tukey FFT, windowing, and resampling primitives.
 * Zero external dependencies — deterministic and ready to port 1:1 to WASM/Rust later.
 */

const TWO_PI = Math.PI * 2;

export function isPowerOfTwo(n: number): boolean {
  return n > 0 && (n & (n - 1)) === 0;
}

/**
 * In-place iterative radix-2 complex FFT.
 * `re` and `im` must have identical power-of-two length.
 */
export function fftInPlace(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  if (n !== im.length || !isPowerOfTwo(n)) {
    throw new Error(`FFT length must be matching power of 2, got ${re.length} and ${im.length}`);
  }

  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  // Butterfly stages
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = -TWO_PI / len;
    const wLenRe = Math.cos(angle);
    const wLenIm = Math.sin(angle);

    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;

        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;

        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }
}

export function createHannWindow(size: number): Float32Array {
  const win = new Float32Array(size);
  const denom = size > 1 ? size - 1 : 1;
  for (let i = 0; i < size; i++) {
    win[i] = 0.5 * (1 - Math.cos((TWO_PI * i) / denom));
  }
  return win;
}

/**
 * Compute single-sided amplitude spectrum of a real windowed frame,
 * normalized by coherent window gain (2 / sum(window)) so a unit-amplitude sine wave
 * yields magnitude ~1.0 at its exact frequency bin regardless of FFT size.
 */
export function computeNormalizedMagnitude(
  signal: Float32Array,
  centerIdx: number,
  window: Float32Array,
  reBuf: Float32Array,
  imBuf: Float32Array,
  outMag: Float32Array,
  coherentGain: number
): void {
  const n = window.length;
  const start = centerIdx - (n >> 1);
  const len = signal.length;

  for (let i = 0; i < n; i++) {
    const idx = start + i;
    reBuf[i] = idx >= 0 && idx < len ? signal[idx] * window[i] : 0;
    imBuf[i] = 0;
  }

  fftInPlace(reBuf, imBuf);

  const half = (n >> 1) + 1;
  const scale = 2 / coherentGain;
  for (let k = 0; k < half; k++) {
    outMag[k] = Math.hypot(reBuf[k], imBuf[k]) * scale;
  }
}

/**
 * Clean linear + anti-aliased decimation/resampling to target sample rate.
 */
export function resampleMono(
  samples: Float32Array,
  srcRate: number,
  dstRate: number
): Float32Array {
  if (srcRate === dstRate) return samples;
  const ratio = srcRate / dstRate;
  const outLen = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(outLen);

  if (ratio > 1) {
    // Boxcar/tent lowpass anti-aliasing filter before downsampling
    const radius = Math.max(1, Math.ceil(ratio));
    for (let i = 0; i < outLen; i++) {
      const center = i * ratio;
      const start = Math.max(0, Math.floor(center - radius));
      const end = Math.min(samples.length - 1, Math.ceil(center + radius));
      let acc = 0;
      let wSum = 0;
      for (let j = start; j <= end; j++) {
        const w = Math.max(0, 1 - Math.abs(j - center) / (radius + 0.001));
        acc += samples[j] * w;
        wSum += w;
      }
      out[i] = wSum > 0 ? acc / wSum : 0;
    }
  } else {
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = samples[Math.min(samples.length - 1, idx)];
      const b = samples[Math.min(samples.length - 1, idx + 1)];
      out[i] = a + (b - a) * frac;
    }
  }

  return out;
}

/**
 * Simple 4x anti-aliased decimation (for ultra-high-resolution bass FFT band).
 */
export function decimate4x(samples: Float32Array): Float32Array {
  // 9-tap symmetric lowpass kernel (~0.22 * fs cutoff)
  const kernel = [0.02, 0.06, 0.12, 0.19, 0.22, 0.19, 0.12, 0.06, 0.02];
  const halfK = 4;
  const outLen = Math.max(1, Math.floor(samples.length / 4));
  const out = new Float32Array(outLen);
  const len = samples.length;

  for (let i = 0; i < outLen; i++) {
    const center = i * 4;
    let sum = 0;
    for (let k = -halfK; k <= halfK; k++) {
      const idx = center + k;
      if (idx >= 0 && idx < len) {
        sum += samples[idx] * kernel[k + halfK];
      }
    }
    out[i] = sum;
  }
  return out;
}
