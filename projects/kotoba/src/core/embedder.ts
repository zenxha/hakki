import type { EmbedderProgress, EmbeddingVector, TextEmbedder } from '../types.ts';

export const DEFAULT_MODEL_ID = 'Xenova/multilingual-e5-small';
export const DEFAULT_DIMENSIONS = 384;

/** Compute dot product of two equal-length vectors (cosine similarity if L2-normalized). */
export function dotProduct(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}

/** L2-normalize a vector into a fresh Float32Array. */
export function l2Normalize(vec: ArrayLike<number>): Float32Array {
  const out = new Float32Array(vec.length);
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i];
    normSq += v * v;
  }
  const inv = normSq > 1e-12 ? 1 / Math.sqrt(normSq) : 0;
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i] * inv;
  }
  return out;
}

/** Cosine similarity safely normalized. */
export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    const av = a[i];
    const bv = b[i];
    dot += av * bv;
    na += av * av;
    nb += bv * bv;
  }
  if (na <= 1e-12 || nb <= 1e-12) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** Quantize an L2-normalized embedding to compact int8 [-127..127]. */
export function quantizeInt8(vec: ArrayLike<number>): number[] {
  const out = new Array<number>(vec.length);
  let maxAbs = 0;
  for (let i = 0; i < vec.length; i++) {
    const a = Math.abs(vec[i]);
    if (a > maxAbs) maxAbs = a;
  }
  // Since L2-normalized vectors have component magnitudes <= 1 (typically <= 0.35),
  // we use direct fixed scale 127 so dequantization + L2 re-normalization preserves direction with <0.001 cosine error.
  const scale = maxAbs > 1 ? 127 / maxAbs : 127;
  for (let i = 0; i < vec.length; i++) {
    out[i] = Math.max(-127, Math.min(127, Math.round(vec[i] * scale)));
  }
  return out;
}

/** Dequantize int8 array back to L2-normalized Float32Array. */
export function dequantizeInt8(q: readonly number[]): Float32Array {
  const f = new Float32Array(q.length);
  for (let i = 0; i < q.length; i++) {
    f[i] = q[i] / 127;
  }
  return l2Normalize(f);
}

/**
 * Rank-calibrate a raw cosine similarity against a sorted 101-point percentile curve (p0..p100)
 * into a 0..100 score using linear interpolation.
 */
export function calibrateSimilarity(rawCosine: number, percentiles: readonly number[]): number {
  if (percentiles.length < 2) {
    return Math.max(0, Math.min(100, rawCosine * 100));
  }
  const lastIdx = percentiles.length - 1;
  if (rawCosine <= percentiles[0]) return 0;
  if (rawCosine >= percentiles[lastIdx]) return 100;

  let lo = 0;
  let hi = lastIdx;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (percentiles[mid] <= rawCosine) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const lowVal = percentiles[lo];
  const highVal = percentiles[hi];
  const frac = highVal > lowVal ? (rawCosine - lowVal) / (highVal - lowVal) : 0;
  const pct = ((lo + frac) / lastIdx) * 100;
  return Math.max(0, Math.min(100, pct));
}

/**
 * Format text with E5 prefix (`query: ` or `passage: `) when using multilingual-e5 models.
 */
export function formatE5Input(text: string, kind: 'query' | 'passage' = 'query'): string {
  const trimmed = text.trim();
  if (/^(query|passage):\s/i.test(trimmed)) return trimmed;
  return `${kind}: ${trimmed}`;
}

export interface E5EmbedderOptions {
  modelId?: string;
  dtype?: 'q8' | 'fp32' | 'fp16' | 'q4';
  cacheDir?: string;
  localFilesOnly?: boolean;
  onProgress?: (progress: EmbedderProgress) => void;
}

/**
 * Shared Transformers.js ONNX embedder running Xenova/multilingual-e5-small
 * in both Browser (WASM/WebGPU with Cache API) and Node (onnxruntime-node).
 */
export class TransformersE5Embedder implements TextEmbedder {
  readonly modelId: string;
  readonly dimensions = DEFAULT_DIMENSIONS;
  private readonly dtype: 'q8' | 'fp32' | 'fp16' | 'q4';
  private readonly cacheDir?: string;
  private readonly localFilesOnly: boolean;
  private readonly onProgress?: (progress: EmbedderProgress) => void;
  private extractorPromise: Promise<unknown> | null = null;
  private readonly cache = new Map<string, Float32Array>();

  constructor(options: E5EmbedderOptions = {}) {
    this.modelId = options.modelId ?? DEFAULT_MODEL_ID;
    this.dtype = options.dtype ?? 'q8';
    this.cacheDir = options.cacheDir;
    this.localFilesOnly = options.localFilesOnly ?? false;
    this.onProgress = options.onProgress;
  }

  async warmUp(): Promise<void> {
    await this.getExtractor();
  }

  private async getExtractor(): Promise<
    (texts: string | string[], opts: { pooling: 'mean'; normalize: boolean }) => Promise<{
      data: Float32Array;
      dims: number[];
    }>
  > {
    if (!this.extractorPromise) {
      this.extractorPromise = (async () => {
        this.onProgress?.({
          status: 'loading',
          progress: 2,
          message: `Loading ${this.modelId} (${this.dtype})...`,
        });

        const transformers = await import('@huggingface/transformers');
        if (this.cacheDir) {
          transformers.env.cacheDir = this.cacheDir;
        }
        if (this.localFilesOnly) {
          transformers.env.allowRemoteModels = false;
        }

        const fileProgress = new Map<string, number>();

        const extractor = await transformers.pipeline('feature-extraction', this.modelId, {
          dtype: this.dtype,
          local_files_only: this.localFilesOnly,
          progress_callback: (info: {
            status?: string;
            file?: string;
            progress?: number;
          }) => {
            if (info.file && typeof info.progress === 'number') {
              fileProgress.set(info.file, info.progress);
              let sum = 0;
              for (const v of fileProgress.values()) sum += v;
              const avg = sum / Math.max(1, fileProgress.size);
              this.onProgress?.({
                status: 'loading',
                progress: Math.min(99, Math.round(avg)),
                file: info.file,
                message: `Downloading ${info.file}`,
              });
            }
          },
        });

        this.onProgress?.({
          status: 'ready',
          progress: 100,
          message: `${this.modelId} ready`,
        });
        return extractor;
      })().catch((err) => {
        this.extractorPromise = null;
        this.onProgress?.({
          status: 'error',
          progress: 0,
          message: err instanceof Error ? err.message : String(err),
        });
        throw err;
      });
    }

    return this.extractorPromise as Promise<
      (texts: string | string[], opts: { pooling: 'mean'; normalize: boolean }) => Promise<{
        data: Float32Array;
        dims: number[];
      }>
    >;
  }

  async embed(text: string, kind: 'query' | 'passage' = 'query'): Promise<EmbeddingVector> {
    const formatted = formatE5Input(text, kind);
    const cached = this.cache.get(formatted);
    if (cached) return cached;

    const extractor = await this.getExtractor();
    const out = await extractor(formatted, { pooling: 'mean', normalize: true });
    const vec = l2Normalize(out.data.slice(0, this.dimensions));
    this.cache.set(formatted, vec);
    return vec;
  }

  async embedBatch(texts: string[], kind: 'query' | 'passage' = 'query'): Promise<EmbeddingVector[]> {
    if (texts.length === 0) return [];
    const formatted = texts.map((t) => formatE5Input(t, kind));
    const missingIdx: number[] = [];
    const missingInputs: string[] = [];
    const results = new Array<Float32Array>(texts.length);

    for (let i = 0; i < formatted.length; i++) {
      const hit = this.cache.get(formatted[i]);
      if (hit) {
        results[i] = hit;
      } else {
        missingIdx.push(i);
        missingInputs.push(formatted[i]);
      }
    }

    if (missingInputs.length > 0) {
      const extractor = await this.getExtractor();
      const out = await extractor(missingInputs, { pooling: 'mean', normalize: true });
      const dim = out.dims[out.dims.length - 1] ?? this.dimensions;
      for (let k = 0; k < missingInputs.length; k++) {
        const slice = out.data.slice(k * dim, (k + 1) * dim);
        const vec = l2Normalize(slice);
        this.cache.set(missingInputs[k], vec);
        results[missingIdx[k]] = vec;
      }
    }

    return results;
  }
}

/**
 * Deterministic lookup-table embedder for fast unit tests when vectors are precomputed.
 */
export class StaticLookupEmbedder implements TextEmbedder {
  readonly modelId = 'static-lookup';
  readonly dimensions: number;
  private readonly table: Map<string, Float32Array>;

  constructor(vectors: Record<string, readonly number[]>, dimensions = DEFAULT_DIMENSIONS) {
    this.dimensions = dimensions;
    this.table = new Map();
    for (const [k, v] of Object.entries(vectors)) {
      this.table.set(k.trim(), l2Normalize(v));
    }
  }

  async embed(text: string): Promise<EmbeddingVector> {
    const key = text.trim();
    const hit = this.table.get(key);
    if (hit) return hit;
    throw new Error(`StaticLookupEmbedder missing vector for: "${key}"`);
  }

  async embedBatch(texts: string[]): Promise<EmbeddingVector[]> {
    return Promise.all(texts.map((t) => this.embed(t)));
  }
}
