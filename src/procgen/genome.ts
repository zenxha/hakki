import type { BiomeId } from './biomes';
import { createRng, intRange, pick, range } from './rng';

export type BodyPlan = 'serpent' | 'quadruped' | 'glider' | 'hexapod' | 'leviathan' | 'ray';
export type Locomotion = 'slither' | 'stride' | 'hover' | 'hop' | 'swim';
export type Temperament = 'skittish' | 'curious' | 'territorial' | 'serene';
export type Diet = 'filter-feeder' | 'spore-grazer' | 'lithovore' | 'photovore' | 'pelagic-hunter';
export type Habitat = 'terrestrial' | 'amphibious' | 'aquatic';
export type BehaviorState =
  | 'grazing'
  | 'wandering'
  | 'flocking'
  | 'fleeing'
  | 'investigating'
  | 'displaying'
  | 'calling'
  | 'enraged';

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
  habitat: Habitat;
  speciesIndex: number;
  commonName: string;
  binomial: string;
  bodyPlan: BodyPlan;
  locomotion: Locomotion;
  temperament: Temperament;
  diet: Diet;
  size: number;
  maxHp: number;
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

const AQUATIC_PREFIXES = ['Abyss', 'Batho', 'Pelag', 'Naut', 'Ript', 'Coral', 'Hydro', 'Deep'];

const SUFFIXES: Record<BodyPlan, string[]> = {
  serpent: ['wyrm', 'ribbon', 'coil', 'eel', 'glider', 'strake'],
  quadruped: ['stalker', 'grazer', 'runner', 'hopper', 'buck', 'strider'],
  glider: ['manta', 'kestrel', 'sail', 'drifter', 'moth', 'veil'],
  hexapod: ['crawler', 'carapace', 'skitter', 'mantis', 'beetle', 'walker'],
  leviathan: ['shark', 'leviathan', 'pike', 'eel', 'thresher', 'barracuda'],
  ray: ['ray', 'skate', 'mantle', 'fluke', 'ribbon', 'wing'],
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
  'pelagius',
  'abyssus',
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

function generatePalette(biome: BiomeId, aquatic: boolean, rng: () => number): {
  colorA: [number, number, number];
  colorB: [number, number, number];
  glowColor: [number, number, number];
} {
  let hueBase = 0.5;
  if (aquatic) hueBase = range(rng, 0.48, 0.66);
  else if (biome === 'tidal') hueBase = range(rng, 0.44, 0.58);
  else if (biome === 'meadow') hueBase = range(rng, 0.24, 0.42);
  else if (biome === 'canyon') hueBase = range(rng, 0.03, 0.13);
  else hueBase = range(rng, 0.62, 0.82);

  const colorA = hslToRgb(hueBase, range(rng, 0.48, 0.82), range(rng, 0.28, 0.54));
  const colorB = hslToRgb(
    hueBase + range(rng, -0.15, 0.25),
    range(rng, 0.55, 0.92),
    range(rng, 0.5, 0.78),
  );
  const glowHue = aquatic
    ? pick(rng, [0.48, 0.54, 0.85, 0.14])
    : biome === 'canyon'
      ? range(rng, 0.08, 0.17)
      : hueBase + range(rng, 0.15, 0.45);
  const glowColor = hslToRgb(glowHue, range(rng, 0.85, 1.0), range(rng, 0.58, 0.74));

  return { colorA, colorB, glowColor };
}

export function generateSpeciesGenome(
  worldSeed: number,
  biome: BiomeId,
  speciesIndex: number,
  forceAquatic = false,
): CreatureGenome {
  const biomeSalt = biome === 'tidal' ? 101 : biome === 'meadow' ? 202 : biome === 'canyon' ? 303 : 404;
  const aqSalt = forceAquatic ? 777 : 0;
  const seed = (worldSeed * 73856093) ^ (biomeSalt * 19349663) ^ (speciesIndex * 83492791) ^ aqSalt;
  const rng = createRng(seed);

  const habitat: Habitat = forceAquatic ? 'aquatic' : biome === 'tidal' ? 'amphibious' : 'terrestrial';

  const bodyPlanPool: Record<BiomeId, BodyPlan[]> = {
    tidal: ['serpent', 'glider', 'quadruped'],
    meadow: ['quadruped', 'hexapod', 'glider'],
    canyon: ['quadruped', 'hexapod', 'serpent'],
    basalt: ['glider', 'hexapod', 'serpent'],
  };

  const bodyPlan: BodyPlan = forceAquatic
    ? pick(rng, ['leviathan', 'ray', 'serpent'] as const)
    : pick(rng, bodyPlanPool[biome]);

  const locomotion: Locomotion = forceAquatic
    ? 'swim'
    : bodyPlan === 'serpent'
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
  const diet: Diet = forceAquatic
    ? temperament === 'territorial'
      ? 'pelagic-hunter'
      : 'filter-feeder'
    : pick(rng, dietPool[biome]);

  const size = forceAquatic && bodyPlan === 'leviathan' ? range(rng, 1.0, 2.2) : range(rng, 0.7, 1.85);
  const maxHp = Math.round(45 + size * 55 + (temperament === 'territorial' ? 35 : 0));

  const lengthRatio =
    bodyPlan === 'serpent' || bodyPlan === 'leviathan'
      ? range(rng, 1.7, 2.55)
      : bodyPlan === 'glider' || bodyPlan === 'ray'
        ? range(rng, 0.95, 1.4)
        : range(rng, 1.0, 1.55);
  const widthRatio =
    bodyPlan === 'glider' || bodyPlan === 'ray'
      ? range(rng, 1.15, 1.7)
      : bodyPlan === 'serpent' || bodyPlan === 'leviathan'
        ? range(rng, 0.38, 0.62)
        : range(rng, 0.55, 0.9);
  const heightRatio =
    bodyPlan === 'ray'
      ? range(rng, 0.22, 0.38)
      : bodyPlan === 'serpent'
        ? range(rng, 0.35, 0.55)
        : range(rng, 0.45, 0.82);

  const limbPairs =
    forceAquatic || bodyPlan === 'serpent'
      ? 0
      : bodyPlan === 'glider'
        ? intRange(rng, 1, 2)
        : bodyPlan === 'hexapod'
          ? 3
          : 2;
  const limbLength = limbPairs === 0 ? 0 : range(rng, 0.45, 0.95);
  const finWingSize =
    bodyPlan === 'glider' || bodyPlan === 'ray'
      ? range(rng, 0.95, 1.65)
      : forceAquatic
        ? range(rng, 0.55, 1.1)
        : rng() < 0.45
          ? range(rng, 0.25, 0.65)
          : 0;
  const crestSize = forceAquatic ? range(rng, 0.25, 0.6) : rng() < 0.65 ? range(rng, 0.15, 0.5) : 0;
  const hornCount = !forceAquatic && rng() < 0.45 ? intRange(rng, 1, 2) : 0;
  const eyeScale = range(rng, 0.08, 0.15);
  const tailTaper = range(rng, 0.12, 0.36);

  const palette = generatePalette(biome, forceAquatic, rng);
  const patternType = forceAquatic ? pick(rng, [0, 1, 3]) : intRange(rng, 0, 3);
  const patternScale = range(rng, 3.0, 8.5);

  const hoverHeight = locomotion === 'hover' ? range(rng, 1.5, 3.6) : 0;
  const baseSpeed = forceAquatic
    ? range(rng, 3.4, 6.2)
    : locomotion === 'hover'
      ? range(rng, 3.8, 6.4)
      : locomotion === 'hop'
        ? range(rng, 3.2, 5.2)
        : range(rng, 2.4, 4.6);

  const socialAffinity = temperament === 'territorial' ? range(rng, 0.05, 0.25) : range(rng, 0.4, 0.95);

  const prefix = forceAquatic ? pick(rng, AQUATIC_PREFIXES) : pick(rng, PREFIXES[biome]);
  const suffix = pick(rng, SUFFIXES[bodyPlan]);
  const commonName = `${prefix}${suffix}`;
  const binomial = `${prefix}us ${pick(rng, LATIN_ROOTS)}`;

  const sizePitchScale = 1.35 / (0.6 + size * 0.6);
  const baseFreq = range(rng, forceAquatic ? 110 : 180, forceAquatic ? 380 : 620) * sizePitchScale;
  const endFreq = baseFreq * (temperament === 'skittish' ? range(rng, 1.25, 1.8) : range(rng, 0.52, 1.3));
  const waveform: VocalProfile['waveform'] =
    temperament === 'territorial' ? 'sawtooth' : temperament === 'serene' || forceAquatic ? 'triangle' : 'square';

  const vocal: VocalProfile = {
    baseFreq,
    endFreq,
    waveform,
    chirps: intRange(rng, 1, 3),
    chirpDuration: range(rng, 0.07, 0.18),
    noiseMix: temperament === 'territorial' ? range(rng, 0.25, 0.55) : range(rng, 0.03, 0.18),
    vibratoHz: bodyPlan === 'glider' || forceAquatic ? range(rng, 8, 22) : range(rng, 0, 10),
  };

  const observableBehaviors: BehaviorState[] = ['wandering', 'grazing', 'calling'];
  if (socialAffinity > 0.45) observableBehaviors.push('flocking');
  if (temperament === 'skittish' || temperament === 'serene') observableBehaviors.push('fleeing');
  if (temperament === 'curious') observableBehaviors.push('investigating');
  if (temperament === 'territorial') observableBehaviors.push('displaying', 'enraged');
  else if (temperament === 'curious') observableBehaviors.push('enraged');

  return {
    id: `${forceAquatic ? 'aqua' : biome}-${speciesIndex}-${(seed >>> 0).toString(36)}`,
    seed: seed >>> 0,
    biome,
    habitat,
    speciesIndex,
    commonName,
    binomial,
    bodyPlan,
    locomotion,
    temperament,
    diet,
    size,
    maxHp,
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
      catalog.push(generateSpeciesGenome(worldSeed, biome, i, false));
    }
  }
  for (let i = 0; i < 4; i++) {
    catalog.push(generateSpeciesGenome(worldSeed, 'tidal', i, true));
  }
  return catalog;
}
