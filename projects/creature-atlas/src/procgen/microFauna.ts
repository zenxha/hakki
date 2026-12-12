import type { BiomeId } from './biomes';
import { createRng, hash2D } from './rng';

function randRange(rng: () => number, min: number, max: number): number {
  return min + rng() * (max - min);
}

export const MICRO_SPECIES_COUNT = 6;
export const MICRO_SPECIES_FLOATS = 32; // 8 x vec4<f32> = 128 bytes per species
export const MICRO_SPECIES_BYTES = MICRO_SPECIES_FLOATS * 4;

export type MicroDomain = 0 | 2; // 0 = aerial, 2 = aquatic (no land micro-fauna)

export interface MicroSpeciesSpec {
  domain: MicroDomain;
  colorA: [number, number, number];
  colorB: [number, number, number];
  glowColor: [number, number, number];
  sizeScale: number;
  glowStrength: number;
  bodyWidth: number;
  bodyHeight: number;
  bodyLength: number;
  tailScale: number;
  span: number;
  chord: number;
  sweep: number;
  pairMode: number; // 0: drifter/medusa, 1: single-wing/dart-swimmer, 2: double-wing/micro-ray
  baseSpeed: number;
  flapFreq: number;
  flapAmp: number;
  dartiness: number;
  activity: number; // -1 = rare nocturnal glowing only, 1 = diurnal
  lanternAffinity: number;
  altPref: number;
  schooling: number;
  blinkFreq: number;
  hopHeight: number;
  undulateAmp: number;
  fleeRadius: number;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = ((h % 1) + 1) % 1;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue * 6) % 2) - 1));
  const m = l - c * 0.5;
  let r = 0;
  let g = 0;
  let b = 0;
  const sector = Math.floor(hue * 6);
  if (sector === 0) {
    r = c; g = x;
  } else if (sector === 1) {
    r = x; g = c;
  } else if (sector === 2) {
    g = c; b = x;
  } else if (sector === 3) {
    g = x; b = c;
  } else if (sector === 4) {
    r = x; b = c;
  } else {
    r = c; b = x;
  }
  return [r + m, g + m, b + m];
}

const BIOME_HUE_ANCHORS: Record<BiomeId, [number, number]> = {
  tidal: [0.46, 0.08],
  meadow: [0.28, 0.84],
  forest: [0.36, 0.14],
  canyon: [0.06, 0.56],
  basalt: [0.68, 0.50],
};

/**
 * Procedurally generates 6 region-specific aerial & aquatic micro-species (no land micro-fauna).
 * Indices 0..2: diurnal aerial | Index 3: rare nocturnal glowing aerial
 * Index 4: diurnal aquatic | Index 5: rare nocturnal / deep-sea glowing aquatic
 */
export function generateRegionalMicroSpecies(
  worldSeed: number,
  regionX: number,
  regionZ: number,
  biome: BiomeId,
): MicroSpeciesSpec[] {
  const seedFloat = hash2D(regionX * 37 + 19, regionZ * 53 - 11, worldSeed ^ 0x51a7b3);
  const rng = createRng(Math.floor(seedFloat * 0x7fffffff) ^ (worldSeed * 1664525));
  const [anchorA, anchorB] = BIOME_HUE_ANCHORS[biome];

  const domains: MicroDomain[] = [0, 0, 0, 0, 2, 2];
  const specs: MicroSpeciesSpec[] = [];

  for (let i = 0; i < MICRO_SPECIES_COUNT; i++) {
    const domain = domains[i];
    const nocturnal = i === 3 || i === 5;
    const activity = nocturnal ? -1 : 1;

    const baseHue = (i % 2 === 0 ? anchorA : anchorB) + randRange(rng, -0.18, 0.18);
    const accentShift = rng() < 0.5 ? randRange(rng, 0.08, 0.22) : randRange(rng, 0.42, 0.58);
    const glowHue = baseHue + randRange(rng, -0.10, 0.26);

    // At night ONLY glowing nocturnal micro-fauna appear; daytime micro-fauna are mostly non-emissive
    const glowStrength = nocturnal
      ? randRange(rng, 1.55, 2.55)
      : domain === 2
        ? randRange(rng, 0.08, 0.22)
        : randRange(rng, 0.0, 0.06);
    const blinkFreq = nocturnal && rng() < 0.65 ? randRange(rng, 1.3, 3.8) : 0.0;

    const colorA = hslToRgb(baseHue, randRange(rng, 0.48, 0.88), randRange(rng, 0.34, 0.64));
    const colorB = hslToRgb(baseHue + accentShift, randRange(rng, 0.55, 0.96), randRange(rng, 0.48, 0.78));
    const glowColor = hslToRgb(glowHue, randRange(rng, 0.82, 1.0), randRange(rng, 0.60, 0.78));

    if (domain === 0) {
      const pairMode = i === 0 ? (rng() < 0.5 ? 2 : 1) : nocturnal ? (rng() < 0.45 ? 0 : 2) : Math.floor(rng() * 3);
      const sleek = rng() < 0.45;
      specs.push({
        domain,
        colorA,
        colorB,
        glowColor,
        sizeScale: nocturnal ? randRange(rng, 0.09, 0.15) : randRange(rng, 0.09, 0.18),
        glowStrength,
        bodyWidth: pairMode === 0 ? randRange(rng, 0.34, 0.55) : sleek ? randRange(rng, 0.10, 0.20) : randRange(rng, 0.18, 0.32),
        bodyHeight: pairMode === 0 ? randRange(rng, 0.30, 0.50) : randRange(rng, 0.10, 0.24),
        bodyLength: pairMode === 0 ? randRange(rng, 0.45, 0.78) : sleek ? randRange(rng, 1.05, 1.75) : randRange(rng, 0.68, 1.15),
        tailScale: rng() < 0.55 ? randRange(rng, 0.45, 1.25) : randRange(rng, 0.0, 0.25),
        span: pairMode === 0 ? randRange(rng, 0.45, 0.85) : randRange(rng, 0.68, 1.52),
        chord: sleek ? randRange(rng, 0.24, 0.52) : randRange(rng, 0.52, 1.02),
        sweep: randRange(rng, -0.28, 0.52),
        pairMode,
        baseSpeed: pairMode === 0 ? randRange(rng, 0.65, 1.4) : randRange(rng, 1.5, 4.6),
        flapFreq: pairMode === 0 ? randRange(rng, 3.0, 7.0) : sleek ? randRange(rng, 22.0, 36.0) : randRange(rng, 9.0, 20.0),
        flapAmp: pairMode === 0 ? randRange(rng, 0.22, 0.48) : sleek ? randRange(rng, 0.38, 0.68) : randRange(rng, 0.72, 1.18),
        dartiness: randRange(rng, 0.0, 1.0),
        activity,
        lanternAffinity: nocturnal ? randRange(rng, 0.62, 1.0) : randRange(rng, 0.0, 0.15),
        altPref: randRange(rng, 1.2, 7.5),
        schooling: randRange(rng, 0.1, 0.8),
        blinkFreq,
        hopHeight: 0,
        undulateAmp: pairMode === 0 ? randRange(rng, 0.15, 0.42) : randRange(rng, 0.0, 0.14),
        fleeRadius: randRange(rng, 2.8, 5.0),
      });
    } else {
      const pairMode = nocturnal ? (rng() < 0.55 ? 0 : 2) : rng() < 0.55 ? 1 : 2;
      specs.push({
        domain,
        colorA,
        colorB,
        glowColor,
        sizeScale: randRange(rng, 0.10, 0.18),
        glowStrength,
        bodyWidth: pairMode === 2 ? randRange(rng, 0.34, 0.58) : randRange(rng, 0.16, 0.30),
        bodyHeight: pairMode === 0 ? randRange(rng, 0.38, 0.62) : randRange(rng, 0.24, 0.48),
        bodyLength: pairMode === 0 ? randRange(rng, 0.62, 0.98) : randRange(rng, 0.95, 1.55),
        tailScale: randRange(rng, 0.65, 1.35),
        span: pairMode === 2 ? randRange(rng, 0.72, 1.32) : randRange(rng, 0.32, 0.68),
        chord: randRange(rng, 0.30, 0.78),
        sweep: randRange(rng, -0.45, 0.20),
        pairMode,
        baseSpeed: pairMode === 0 ? randRange(rng, 0.55, 1.25) : randRange(rng, 1.75, 3.65),
        flapFreq: pairMode === 0 ? randRange(rng, 2.8, 5.5) : randRange(rng, 12.0, 24.0),
        flapAmp: randRange(rng, 0.35, 0.85),
        dartiness: randRange(rng, 0.1, 0.75),
        activity,
        lanternAffinity: nocturnal ? randRange(rng, 0.35, 0.85) : 0.0,
        altPref: randRange(rng, 0.9, 6.2),
        schooling: pairMode === 0 ? randRange(rng, 0.15, 0.45) : randRange(rng, 0.55, 0.95),
        blinkFreq,
        hopHeight: 0,
        undulateAmp: randRange(rng, 0.22, 0.52),
        fleeRadius: randRange(rng, 3.5, 5.8),
      });
    }
  }

  return specs;
}

export function packMicroSpeciesBuffer(specs: readonly MicroSpeciesSpec[]): Float32Array<ArrayBuffer> {
  const out = new Float32Array(MICRO_SPECIES_COUNT * MICRO_SPECIES_FLOATS);
  for (let i = 0; i < Math.min(specs.length, MICRO_SPECIES_COUNT); i++) {
    const s = specs[i];
    const b = i * MICRO_SPECIES_FLOATS;
    out[b + 0] = s.colorA[0];
    out[b + 1] = s.colorA[1];
    out[b + 2] = s.colorA[2];
    out[b + 3] = s.domain;

    out[b + 4] = s.colorB[0];
    out[b + 5] = s.colorB[1];
    out[b + 6] = s.colorB[2];
    out[b + 7] = s.sizeScale;

    out[b + 8] = s.glowColor[0];
    out[b + 9] = s.glowColor[1];
    out[b + 10] = s.glowColor[2];
    out[b + 11] = s.glowStrength;

    out[b + 12] = s.bodyWidth;
    out[b + 13] = s.bodyHeight;
    out[b + 14] = s.bodyLength;
    out[b + 15] = s.tailScale;

    out[b + 16] = s.span;
    out[b + 17] = s.chord;
    out[b + 18] = s.sweep;
    out[b + 19] = s.pairMode;

    out[b + 20] = s.baseSpeed;
    out[b + 21] = s.flapFreq;
    out[b + 22] = s.flapAmp;
    out[b + 23] = s.dartiness;

    out[b + 24] = s.activity;
    out[b + 25] = s.lanternAffinity;
    out[b + 26] = s.altPref;
    out[b + 27] = s.schooling;

    out[b + 28] = s.blinkFreq;
    out[b + 29] = s.hopHeight;
    out[b + 30] = s.undulateAmp;
    out[b + 31] = s.fleeRadius;
  }
  return out;
}
