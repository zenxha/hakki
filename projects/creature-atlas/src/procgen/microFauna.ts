import type { BiomeId } from './biomes';
import { createRng, hash2D } from './rng';

function randRange(rng: () => number, min: number, max: number): number {
  return min + rng() * (max - min);
}

export const MICRO_SPECIES_COUNT = 8;
export const MICRO_SPECIES_FLOATS = 32; // 8 x vec4<f32> = 128 bytes per species
export const MICRO_SPECIES_BYTES = MICRO_SPECIES_FLOATS * 4;

export type MicroDomain = 0 | 1 | 2; // 0 = aerial, 1 = terrestrial (land), 2 = aquatic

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
  pairMode: number; // 0, 1, or 2 (meaning depends on domain)
  baseSpeed: number;
  flapFreq: number;
  flapAmp: number;
  dartiness: number;
  activity: number; // -1 = nocturnal, 0 = all-day, 1 = diurnal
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
 * Procedurally generates a region- and biome-specific palette of 8 unique micro-fauna species
 * spanning aerial (3), terrestrial/land (3), and aquatic (2) niches — zero hardcoded Earth presets.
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

  // 3 aerial, 3 terrestrial (land), 2 aquatic
  const domains: MicroDomain[] = [0, 0, 0, 1, 1, 1, 2, 2];
  const specs: MicroSpeciesSpec[] = [];

  for (let i = 0; i < MICRO_SPECIES_COUNT; i++) {
    const domain = domains[i];
    const baseHue = (i % 2 === 0 ? anchorA : anchorB) + randRange(rng, -0.18, 0.18);
    const accentShift = rng() < 0.5 ? randRange(rng, 0.08, 0.22) : randRange(rng, 0.42, 0.58);
    const glowHue = baseHue + randRange(rng, -0.12, 0.28);

    // Guarantee rich day/night variety in aerial & land domains
    let activity = 0;
    if (domain === 0) {
      activity = i === 0 ? 1 : i === 1 ? -1 : rng() < 0.5 ? 1 : 0;
    } else if (domain === 1) {
      activity = i === 3 ? 1 : i === 4 ? 0 : rng() < 0.65 ? -1 : 0;
    } else {
      activity = 0; // Aquatic micro-fauna active across day & night
    }

    const nocturnal = activity < -0.5;
    const isBiolum = nocturnal ? rng() < 0.88 : domain === 2 ? rng() < 0.55 : rng() < 0.26;
    const glowStrength = isBiolum
      ? nocturnal
        ? randRange(rng, 1.15, 2.25)
        : randRange(rng, 0.32, 0.95)
      : randRange(rng, 0.0, 0.12);
    const blinkFreq = isBiolum && rng() < 0.58 ? randRange(rng, 1.4, 4.6) : 0.0;

    const colorA = hslToRgb(
      baseHue,
      randRange(rng, 0.45, 0.88),
      domain === 1 ? randRange(rng, 0.26, 0.58) : randRange(rng, 0.35, 0.66),
    );
    const colorB = hslToRgb(
      baseHue + accentShift,
      randRange(rng, 0.55, 0.96),
      randRange(rng, 0.46, 0.78),
    );
    const glowColor = hslToRgb(glowHue, randRange(rng, 0.78, 1.0), randRange(rng, 0.58, 0.76));

    if (domain === 0) {
      // Aerial procedural micro-fauna: 0 = floating drifter/orb, 1 = single-wing skimmer, 2 = double-wing flier
      const pairMode = i === 0 ? (rng() < 0.5 ? 2 : 1) : i === 1 ? (rng() < 0.4 ? 0 : 2) : Math.floor(rng() * 3);
      const sleek = rng() < 0.45;
      specs.push({
        domain,
        colorA,
        colorB,
        glowColor,
        sizeScale: randRange(rng, 0.09, 0.19),
        glowStrength,
        bodyWidth: pairMode === 0 ? randRange(rng, 0.34, 0.55) : sleek ? randRange(rng, 0.10, 0.20) : randRange(rng, 0.18, 0.32),
        bodyHeight: pairMode === 0 ? randRange(rng, 0.30, 0.50) : randRange(rng, 0.10, 0.24),
        bodyLength: pairMode === 0 ? randRange(rng, 0.45, 0.78) : sleek ? randRange(rng, 1.05, 1.75) : randRange(rng, 0.68, 1.15),
        tailScale: rng() < 0.55 ? randRange(rng, 0.45, 1.25) : randRange(rng, 0.0, 0.25),
        span: pairMode === 0 ? randRange(rng, 0.45, 0.85) : randRange(rng, 0.68, 1.52),
        chord: sleek ? randRange(rng, 0.24, 0.52) : randRange(rng, 0.52, 1.02),
        sweep: randRange(rng, -0.28, 0.52),
        pairMode,
        baseSpeed: pairMode === 0 ? randRange(rng, 0.7, 1.5) : randRange(rng, 1.5, 4.9),
        flapFreq: pairMode === 0 ? randRange(rng, 3.0, 7.5) : sleek ? randRange(rng, 22.0, 38.0) : randRange(rng, 9.0, 20.0),
        flapAmp: pairMode === 0 ? randRange(rng, 0.22, 0.48) : sleek ? randRange(rng, 0.38, 0.68) : randRange(rng, 0.72, 1.22),
        dartiness: randRange(rng, 0.0, 1.0),
        activity,
        lanternAffinity: nocturnal ? randRange(rng, 0.45, 1.0) : randRange(rng, 0.0, 0.35),
        altPref: randRange(rng, 1.1, 7.2),
        schooling: randRange(rng, 0.1, 0.85),
        blinkFreq,
        hopHeight: 0,
        undulateAmp: pairMode === 0 ? randRange(rng, 0.15, 0.42) : randRange(rng, 0.0, 0.14),
        fleeRadius: randRange(rng, 2.8, 5.0),
      });
    } else if (domain === 1) {
      // Terrestrial (land) procedural micro-fauna:
      // pairMode 0 = undulating ground crawler/grub, 1 = spring-legged hopper, 2 = multi-legged scuttler
      const pairMode = i - 3; // Ensures each region has a crawler, a hopper, AND a scuttler!
      const isHopper = pairMode === 1;
      const isCrawler = pairMode === 0;
      specs.push({
        domain,
        colorA,
        colorB,
        glowColor,
        sizeScale: randRange(rng, 0.09, 0.18),
        glowStrength,
        bodyWidth: isCrawler ? randRange(rng, 0.16, 0.30) : randRange(rng, 0.26, 0.50),
        bodyHeight: isCrawler ? randRange(rng, 0.14, 0.28) : randRange(rng, 0.22, 0.46),
        bodyLength: isCrawler ? randRange(rng, 1.15, 1.85) : randRange(rng, 0.68, 1.18),
        tailScale: isCrawler ? randRange(rng, 0.45, 0.95) : randRange(rng, 0.25, 0.88),
        span: isCrawler ? randRange(rng, 0.22, 0.45) : randRange(rng, 0.58, 1.05),
        chord: randRange(rng, 0.20, 0.45),
        sweep: randRange(rng, -0.35, 0.35),
        pairMode,
        baseSpeed: isCrawler ? randRange(rng, 0.65, 1.45) : isHopper ? randRange(rng, 1.4, 2.8) : randRange(rng, 1.8, 3.8),
        flapFreq: isCrawler ? randRange(rng, 5.0, 10.0) : isHopper ? randRange(rng, 2.2, 4.4) : randRange(rng, 16.0, 28.0),
        flapAmp: isCrawler ? randRange(rng, 0.25, 0.55) : randRange(rng, 0.45, 0.95),
        dartiness: isCrawler ? randRange(rng, 0.0, 0.25) : randRange(rng, 0.35, 0.95),
        activity,
        lanternAffinity: nocturnal ? randRange(rng, 0.25, 0.8) : randRange(rng, 0.0, 0.15),
        altPref: 0.0, // Grounded directly on terrain heightfield
        schooling: randRange(rng, 0.05, 0.55),
        blinkFreq,
        hopHeight: isHopper ? randRange(rng, 0.42, 1.15) : 0.0,
        undulateAmp: isCrawler ? randRange(rng, 0.32, 0.62) : randRange(rng, 0.04, 0.16),
        fleeRadius: randRange(rng, 3.2, 5.6),
      });
    } else {
      // Aquatic procedural micro-fauna:
      // pairMode 0 = pulsing micro-medusa/drifter, 1 = sleek dart-swimmer, 2 = broad-finned micro-ray/shoaler
      const pairMode = i === 6 ? (rng() < 0.6 ? 1 : 2) : rng() < 0.45 ? 0 : 2;
      specs.push({
        domain,
        colorA,
        colorB,
        glowColor,
        sizeScale: randRange(rng, 0.10, 0.19),
        glowStrength: Math.max(glowStrength, randRange(rng, 0.18, 0.72)),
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
        lanternAffinity: randRange(rng, 0.15, 0.75),
        altPref: randRange(rng, 0.8, 5.8), // Preferred depth below WATER_LEVEL
        schooling: pairMode === 0 ? randRange(rng, 0.15, 0.45) : randRange(rng, 0.55, 0.98),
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
