import type { BiomeId } from './biomes';
import { createRng, intRange, pick, range } from './rng';

export type BodyPlan = 'serpent' | 'quadruped' | 'glider' | 'hexapod';
export type Locomotion = 'slither' | 'stride' | 'hover' | 'hop';
export type Temperament = 'skittish' | 'curious' | 'territorial' | 'serene';
export type Diet = 'filter-feeder' | 'spore-grazer' | 'lithovore' | 'photovore';
export type BehaviorState =
  | 'grazing'
  | 'wandering'
  | 'flocking'
  | 'fleeing'
  | 'investigating'
  | 'displaying'
  | 'calling';

export interface VocalProfile {
  baseFreq: number;
  endFreq: number;
  waveform: 'square' | 'triangle' | 'sawtooth';
  chirps: number;
  chirpDuration: number;
  noiseMix: number;
  vibratoHz: number;
}

export interface CreatureGenome {
  id: string;
  seed: number;
  biome: BiomeId;
  speciesIndex: number;
  commonName: string;
  binomial: string;
  bodyPlan: BodyPlan;
  locomotion: Locomotion;
  temperament: Temperament;
  diet: Diet;
  size: number;
  lengthRatio: number;
  widthRatio: number;
  heightRatio: number;
  limbPairs: number;
  limbLength: number;
  finWingSize: number;
  crestSize: number;
  hornCount: number;
  eyeScale: number;
  tailTaper: number;
  colorA: [number, number, number];
  colorB: [number, number, number];
  glowColor: [number, number, number];
  patternType: number; // 0: stripes, 1: spots, 2: bands, 3: rings
  patternScale: number;
  hoverHeight: number;
  baseSpeed: number;
  socialAffinity: number;
  vocal: VocalProfile;
  observableBehaviors: BehaviorState[];
}

const PREFIXES: Record<BiomeId, string[]> = {
  tidal: ['Vela', 'Cor', 'Nere', 'Brine', 'Lumi', 'Silt', 'Thal', 'Pelag'],
  meadow: ['Spor', 'Myco', 'Verd', 'Glim', 'Moss', 'Dew', 'Chlor', 'Bryo'],
  canyon: ['Ochr', 'Terr', 'Dune', 'Cind', 'Silt', 'Cald', 'Arid', 'Mesa'],
  basalt: ['Obsid', 'Pyro', 'Crys', 'Bas', 'Vitr', 'Cinder', 'Aeth', 'Krag'],
};

const SUFFIXES: Record<BodyPlan, string[]> = {
  serpent: ['wyrm', 'ribbon', 'coil', 'eel', 'glider', 'strake'],
  quadruped: ['stalker', 'grazer', 'runner', 'hopper', 'buck', 'strider'],
  glider: ['manta', 'kestrel', 'sail', 'drifter', 'moth', 'veil'],
  hexapod: ['crawler', 'carapace', 'skitter', 'mantis', 'beetle', 'walker'],
};

const LATIN_ROOTS = [
  'luminis',
  'vagans',
  'saltus',
  'velox',
  'silvestris',
  'caverna',
  'cristatus',
  'mollis',
  'durus',
  'noctis',
  'aureus',
  'viridis',
];

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = ((h % 1) + 1) % 1;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue * 6) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  const sector = Math.floor(hue * 6);
  if (sector === 0) [r, g, b] = [c, x, 0];
  else if (sector === 1) [r, g, b] = [x, c, 0];
  else if (sector === 2) [r, g, b] = [0, c, x];
  else if (sector === 3) [r, g, b] = [0, x, c];
  else if (sector === 4) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [r + m, g + m, b + m];
}

function generateBiomePalette(biome: BiomeId, rng: () => number): {
  colorA: [number, number, number];
  colorB: [number, number, number];
  glowColor: [number, number, number];
} {
  let hueBase = 0.5;
  if (biome === 'tidal') hueBase = range(rng, 0.44, 0.58);
  else if (biome === 'meadow') hueBase = range(rng, 0.24, 0.42);
  else if (biome === 'canyon') hueBase = range(rng, 0.03, 0.13);
  else hueBase = range(rng, 0.62, 0.82);

  const colorA = hslToRgb(hueBase, range(rng, 0.45, 0.78), range(rng, 0.34, 0.58));
  const colorB = hslToRgb(
    hueBase + range(rng, -0.14, 0.22),
    range(rng, 0.5, 0.88),
    range(rng, 0.52, 0.78),
  );
  const glowHue = biome === 'canyon' ? range(rng, 0.08, 0.17) : hueBase + range(rng, 0.15, 0.45);
  const glowColor = hslToRgb(glowHue, range(rng, 0.8, 1.0), range(rng, 0.58, 0.72));

  return { colorA, colorB, glowColor };
}

export function generateSpeciesGenome(
  worldSeed: number,
  biome: BiomeId,
  speciesIndex: number,
): CreatureGenome {
  const biomeSalt = biome === 'tidal' ? 101 : biome === 'meadow' ? 202 : biome === 'canyon' ? 303 : 404;
  const seed = (worldSeed * 73856093) ^ (biomeSalt * 19349663) ^ (speciesIndex * 83492791);
  const rng = createRng(seed);

  const bodyPlanPool: Record<BiomeId, BodyPlan[]> = {
    tidal: ['serpent', 'glider', 'quadruped'],
    meadow: ['quadruped', 'hexapod', 'glider'],
    canyon: ['quadruped', 'hexapod', 'serpent'],
    basalt: ['glider', 'hexapod', 'serpent'],
  };

  const bodyPlan = pick(rng, bodyPlanPool[biome]);
  const locomotion: Locomotion =
    bodyPlan === 'serpent'
      ? 'slither'
      : bodyPlan === 'glider'
        ? 'hover'
        : rng() < 0.35
          ? 'hop'
          : 'stride';

  const temperament = pick(rng, ['skittish', 'curious', 'territorial', 'serene'] as const);
  const dietPool: Record<BiomeId, Diet[]> = {
    tidal: ['filter-feeder', 'photovore'],
    meadow: ['spore-grazer', 'photovore'],
    canyon: ['lithovore', 'spore-grazer'],
    basalt: ['lithovore', 'photovore'],
  };
  const diet = pick(rng, dietPool[biome]);

  const size = range(rng, 0.65, 1.85);
  const lengthRatio =
    bodyPlan === 'serpent' ? range(rng, 1.7, 2.5) : bodyPlan === 'glider' ? range(rng, 0.9, 1.35) : range(rng, 1.0, 1.55);
  const widthRatio =
    bodyPlan === 'glider' ? range(rng, 1.1, 1.65) : bodyPlan === 'serpent' ? range(rng, 0.38, 0.6) : range(rng, 0.55, 0.9);
  const heightRatio = bodyPlan === 'serpent' ? range(rng, 0.35, 0.55) : range(rng, 0.45, 0.85);

  const limbPairs =
    bodyPlan === 'serpent' ? 0 : bodyPlan === 'glider' ? intRange(rng, 1, 2) : bodyPlan === 'hexapod' ? 3 : 2;
  const limbLength = limbPairs === 0 ? 0 : range(rng, 0.45, 0.95);
  const finWingSize = bodyPlan === 'glider' ? range(rng, 0.85, 1.5) : rng() < 0.45 ? range(rng, 0.25, 0.65) : 0;
  const crestSize = rng() < 0.65 ? range(rng, 0.15, 0.5) : 0;
  const hornCount = rng() < 0.45 ? intRange(rng, 1, 2) : 0;
  const eyeScale = range(rng, 0.08, 0.16);
  const tailTaper = range(rng, 0.12, 0.4);

  const palette = generateBiomePalette(biome, rng);
  const patternType = intRange(rng, 0, 3);
  const patternScale = range(rng, 3.0, 8.5);

  const hoverHeight = locomotion === 'hover' ? range(rng, 1.5, 3.8) : 0;
  const baseSpeed =
    locomotion === 'hover'
      ? range(rng, 3.8, 6.4)
      : locomotion === 'hop'
        ? range(rng, 3.2, 5.2)
        : range(rng, 2.2, 4.6);

  const socialAffinity = temperament === 'territorial' ? range(rng, 0.05, 0.25) : range(rng, 0.4, 0.95);

  const prefix = pick(rng, PREFIXES[biome]);
  const suffix = pick(rng, SUFFIXES[bodyPlan]);
  const commonName = `${prefix}${suffix}`;
  const binomial = `${prefix}us ${pick(rng, LATIN_ROOTS)}`;

  // Retro 4-channel bio-synth profile scaled inversely with size
  const sizePitchScale = 1.35 / (0.6 + size * 0.6);
  const baseFreq = range(rng, 180, 620) * sizePitchScale;
  const endFreq = baseFreq * (temperament === 'skittish' ? range(rng, 1.25, 1.8) : range(rng, 0.55, 1.3));
  const waveform: VocalProfile['waveform'] =
    temperament === 'territorial' ? 'sawtooth' : temperament === 'serene' ? 'triangle' : 'square';

  const vocal: VocalProfile = {
    baseFreq,
    endFreq,
    waveform,
    chirps: intRange(rng, 1, 3),
    chirpDuration: range(rng, 0.06, 0.16),
    noiseMix: temperament === 'territorial' ? range(rng, 0.25, 0.55) : range(rng, 0.03, 0.18),
    vibratoHz: bodyPlan === 'glider' ? range(rng, 10, 24) : range(rng, 0, 10),
  };

  const observableBehaviors: BehaviorState[] = ['wandering', 'grazing', 'calling'];
  if (socialAffinity > 0.45) observableBehaviors.push('flocking');
  if (temperament === 'skittish') observableBehaviors.push('fleeing');
  if (temperament === 'curious') observableBehaviors.push('investigating');
  if (temperament === 'territorial') observableBehaviors.push('displaying');

  return {
    id: `${biome}-${speciesIndex}-${(seed >>> 0).toString(36)}`,
    seed: seed >>> 0,
    biome,
    speciesIndex,
    commonName,
    binomial,
    bodyPlan,
    locomotion,
    temperament,
    diet,
    size,
    lengthRatio,
    widthRatio,
    heightRatio,
    limbPairs,
    limbLength,
    finWingSize,
    crestSize,
    hornCount,
    eyeScale,
    tailTaper,
    colorA: palette.colorA,
    colorB: palette.colorB,
    glowColor: palette.glowColor,
    patternType,
    patternScale,
    hoverHeight,
    baseSpeed,
    socialAffinity,
    vocal,
    observableBehaviors,
  };
}

export function generateWorldSpeciesCatalog(worldSeed: number): CreatureGenome[] {
  const biomes: BiomeId[] = ['tidal', 'meadow', 'canyon', 'basalt'];
  const catalog: CreatureGenome[] = [];
  for (const biome of biomes) {
    for (let i = 0; i < 3; i++) {
      catalog.push(generateSpeciesGenome(worldSeed, biome, i));
    }
  }
  return catalog;
}
