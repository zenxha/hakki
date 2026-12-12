import type { BiomeId } from './biomes';
import { createRng, intRange, pick, range } from './rng';

export type BodyPlan =
  | 'serpent'
  | 'quadruped'
  | 'glider'
  | 'hexapod'
  | 'leviathan'
  | 'ray'
  | 'biped'
  | 'crawler'
  | 'jelly'
  | 'colossus';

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
  isGargantuan: boolean;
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
  wingPairs: number;
  crestSize: number;
  hornCount: number; // 0: none, 1: single, 2: twin, 3: antlers/mandibles
  eyeCount: number; // 2, 4, or 6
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
}

const PREFIXES: Record<BiomeId, string[]> = {
  tidal: ['Vela', 'Cor', 'Nere', 'Brine', 'Lumi', 'Silt', 'Thal', 'Pelag', 'Tide'],
  meadow: ['Spor', 'Myco', 'Verd', 'Glim', 'Moss', 'Dew', 'Chlor', 'Bryo', 'Nect'],
  forest: ['Sylva', 'Bough', 'Canop', 'Arbor', 'Thorn', 'Fern', 'Grove', 'Lichen', 'Bark'],
  canyon: ['Ochr', 'Terr', 'Dune', 'Cind', 'Silt', 'Cald', 'Arid', 'Mesa', 'Siroc'],
  basalt: ['Obsid', 'Pyro', 'Crys', 'Bas', 'Vitr', 'Cinder', 'Aeth', 'Krag', 'Magm'],
};

const AQUATIC_PREFIXES = ['Abyss', 'Batho', 'Pelag', 'Naut', 'Ript', 'Coral', 'Hydro', 'Deep', 'Trench'];
const GARGANTUAN_PREFIXES = ['Titan', 'Behem', 'Coloss', 'Elder', 'Archon', 'Sover', 'Monolith', 'Aegis'];

const SUFFIXES: Record<BodyPlan, string[]> = {
  serpent: ['wyrm', 'ribbon', 'coil', 'eel', 'strake', 'adder'],
  quadruped: ['stalker', 'grazer', 'runner', 'hopper', 'buck', 'strider'],
  glider: ['manta', 'kestrel', 'sail', 'drifter', 'moth', 'veil'],
  hexapod: ['crawler', 'carapace', 'skitter', 'mantis', 'beetle', 'walker'],
  leviathan: ['shark', 'leviathan', 'pike', 'thresher', 'barracuda', 'maw'],
  ray: ['ray', 'skate', 'mantle', 'fluke', 'ribbon', 'wing'],
  biped: ['strider', 'heron', 'raptor', 'walker', 'stork', 'sentinel'],
  crawler: ['mite', 'isopod', 'trilobite', 'crab', 'scarab', 'chiton'],
  jelly: ['medusa', 'bell', 'drifter', 'lantern', 'plume', 'bloom'],
  colossus: ['goliath', 'sauropod', 'titan', 'boulder', 'walker', 'bastion'],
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
  'giganteus',
  'nemoralis',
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

function generateWildPalette(biome: BiomeId, aquatic: boolean, rng: () => number): {
  colorA: [number, number, number];
  colorB: [number, number, number];
  glowColor: [number, number, number];
} {
  // Full-spectrum variety with subtle biome lean + bold complementary/triadic accents
  const biomeAnchor: Record<BiomeId, number> = {
    tidal: 0.5,
    meadow: 0.32,
    forest: 0.36,
    canyon: 0.08,
    basalt: 0.72,
  };
  const useWildHue = rng() < 0.45;
  const hueA = useWildHue ? rng() : biomeAnchor[biome] + range(rng, -0.18, 0.18);
  const contrastShift = pick(rng, [0.14, 0.33, 0.5, -0.28, 0.42]);
  const hueB = hueA + contrastShift;
  const glowHue = aquatic ? pick(rng, [0.48, 0.56, 0.86, 0.12]) : hueB + range(rng, 0.1, 0.35);

  const colorA = hslToRgb(hueA, range(rng, 0.35, 0.92), range(rng, 0.22, 0.62));
  const colorB = hslToRgb(hueB, range(rng, 0.45, 0.96), range(rng, 0.38, 0.82));
  const glowColor = hslToRgb(glowHue, range(rng, 0.85, 1.0), range(rng, 0.56, 0.78));

  return { colorA, colorB, glowColor };
}

export function generateRegionalSpecies(
  worldSeed: number,
  biome: BiomeId,
  regionX: number,
  regionZ: number,
  slot: number,
  options: { aquatic?: boolean; gargantuan?: boolean } = {},
): CreatureGenome {
  const aquatic = Boolean(options.aquatic);
  const isGargantuan = Boolean(options.gargantuan);
  const biomeSalt =
    biome === 'tidal' ? 101 : biome === 'meadow' ? 202 : biome === 'forest' ? 303 : biome === 'canyon' ? 404 : 505;
  const rx = Math.imul(regionX | 0, 73856093);
  const rz = Math.imul(regionZ | 0, 19349663);
  const seed =
    (Math.imul(worldSeed, 83492791) ^
      rx ^
      rz ^
      Math.imul(biomeSalt, 2654435761) ^
      Math.imul(slot + 1, 97531) ^
      (aquatic ? 0x55aa55aa : 0) ^
      (isGargantuan ? 0xdeadbeef : 0)) >>>
    0;

  const rng = createRng(seed);
  const habitat: Habitat = aquatic ? 'aquatic' : biome === 'tidal' ? 'amphibious' : 'terrestrial';

  const landPools: Record<BiomeId, BodyPlan[]> = {
    tidal: ['serpent', 'glider', 'quadruped', 'crawler', 'jelly'],
    meadow: ['quadruped', 'hexapod', 'glider', 'biped', 'jelly'],
    forest: ['biped', 'glider', 'quadruped', 'hexapod', 'serpent', 'colossus'],
    canyon: ['crawler', 'biped', 'quadruped', 'hexapod', 'serpent'],
    basalt: ['glider', 'hexapod', 'crawler', 'biped', 'colossus'],
  };

  const bodyPlan: BodyPlan = isGargantuan
    ? aquatic
      ? pick(rng, ['leviathan', 'jelly', 'ray'] as const)
      : pick(rng, ['colossus', 'glider', 'serpent'] as const)
    : aquatic
      ? pick(rng, ['leviathan', 'ray', 'serpent', 'jelly'] as const)
      : pick(rng, landPools[biome]);

  const locomotion: Locomotion = aquatic
    ? 'swim'
    : bodyPlan === 'serpent'
      ? 'slither'
      : bodyPlan === 'glider' || bodyPlan === 'jelly'
        ? 'hover'
        : bodyPlan === 'biped' || (bodyPlan === 'quadruped' && rng() < 0.38)
          ? 'hop'
          : 'stride';

  const temperament: Temperament = isGargantuan
    ? pick(rng, ['serene', 'territorial'] as const)
    : pick(rng, ['skittish', 'curious', 'territorial', 'serene'] as const);

  const dietPool: Record<BiomeId, Diet[]> = {
    tidal: ['filter-feeder', 'photovore'],
    meadow: ['spore-grazer', 'photovore'],
    forest: ['spore-grazer', 'photovore', 'filter-feeder'],
    canyon: ['lithovore', 'spore-grazer'],
    basalt: ['lithovore', 'photovore'],
  };
  const diet: Diet = aquatic
    ? temperament === 'territorial'
      ? 'pelagic-hunter'
      : 'filter-feeder'
    : pick(rng, dietPool[biome]);

  const size = isGargantuan
    ? range(rng, 4.8, 7.6)
    : range(rng, 0.45, 2.25);

  const maxHp = isGargantuan
    ? Math.round(550 + size * 70)
    : Math.round(35 + size * 52 + (temperament === 'territorial' ? 35 : 0));

  const lengthRatio =
    bodyPlan === 'serpent' || bodyPlan === 'leviathan'
      ? range(rng, 1.8, 2.8)
      : bodyPlan === 'jelly'
        ? range(rng, 0.65, 1.05)
        : bodyPlan === 'biped'
          ? range(rng, 0.75, 1.2)
          : bodyPlan === 'crawler'
            ? range(rng, 1.1, 1.7)
            : range(rng, 0.95, 1.65);

  const widthRatio =
    bodyPlan === 'glider' || bodyPlan === 'ray' || bodyPlan === 'crawler'
      ? range(rng, 1.1, 1.85)
      : bodyPlan === 'jelly'
        ? range(rng, 0.95, 1.45)
        : bodyPlan === 'serpent' || bodyPlan === 'leviathan'
          ? range(rng, 0.32, 0.62)
          : range(rng, 0.45, 0.98);

  const heightRatio =
    bodyPlan === 'jelly' || bodyPlan === 'biped' || bodyPlan === 'colossus'
      ? range(rng, 0.75, 1.35)
      : bodyPlan === 'ray' || bodyPlan === 'crawler'
        ? range(rng, 0.22, 0.42)
        : range(rng, 0.38, 0.85);

  const limbPairs =
    aquatic || bodyPlan === 'serpent'
      ? 0
      : bodyPlan === 'biped'
        ? 1
        : bodyPlan === 'jelly'
          ? intRange(rng, 3, 4) // Tentacles!
          : bodyPlan === 'crawler'
            ? intRange(rng, 3, 4)
            : bodyPlan === 'hexapod'
              ? 3
              : bodyPlan === 'glider'
                ? intRange(rng, 0, 2)
                : 2;

  const limbLength =
    limbPairs === 0
      ? 0
      : bodyPlan === 'jelly'
        ? range(rng, 0.95, 1.65)
        : bodyPlan === 'biped' || bodyPlan === 'colossus'
          ? range(rng, 0.85, 1.45)
          : range(rng, 0.38, 1.05);

  const finWingSize =
    bodyPlan === 'glider' || bodyPlan === 'ray'
      ? range(rng, 1.0, 1.8)
      : aquatic
        ? range(rng, 0.5, 1.15)
        : rng() < 0.38
          ? range(rng, 0.3, 0.85)
          : 0;
  const wingPairs = finWingSize > 0 && rng() < 0.35 ? 2 : finWingSize > 0 ? 1 : 0;

  const crestSize =
    bodyPlan === 'colossus' || aquatic || rng() < 0.6
      ? range(rng, 0.22, 0.75)
      : 0;
  const hornCount = !aquatic && rng() < 0.6 ? intRange(rng, 1, 3) : 0;
  const eyeCount = pick(rng, [2, 2, 4, 6]);
  const eyeScale = range(rng, 0.06, 0.16);
  const tailTaper = range(rng, 0.08, 0.42);

  const palette = generateWildPalette(biome, aquatic, rng);
  const patternType = intRange(rng, 0, 3);
  const patternScale = range(rng, 2.2, 10.5);

  const hoverHeight =
    locomotion === 'hover'
      ? isGargantuan
        ? range(rng, 9.0, 15.0)
        : range(rng, 1.4, 4.5)
      : 0;

  const baseSpeed = isGargantuan
    ? range(rng, 0.65, 1.2)
    : aquatic
      ? range(rng, 3.2, 6.4)
      : locomotion === 'hover'
        ? range(rng, 3.4, 6.8)
        : range(rng, 2.0, 5.2);

  const socialAffinity = isGargantuan
    ? 0.05
    : temperament === 'territorial'
      ? range(rng, 0.05, 0.3)
      : range(rng, 0.35, 0.95);

  const prefix = isGargantuan
    ? pick(rng, GARGANTUAN_PREFIXES)
    : aquatic
      ? pick(rng, AQUATIC_PREFIXES)
      : pick(rng, PREFIXES[biome]);
  const suffix = pick(rng, SUFFIXES[bodyPlan]);
  const commonName = `${prefix}${suffix}`;
  const binomial = `${prefix}us ${pick(rng, LATIN_ROOTS)}`;

  const sizePitchScale = isGargantuan ? 0.28 : 1.35 / (0.55 + size * 0.55);
  const baseFreq = range(rng, 160, 580) * sizePitchScale;
  const endFreq = baseFreq * (temperament === 'skittish' ? range(rng, 1.25, 1.85) : range(rng, 0.45, 1.25));
  const waveform: VocalProfile['waveform'] =
    isGargantuan || temperament === 'territorial'
      ? 'sawtooth'
      : temperament === 'serene' || aquatic
        ? 'triangle'
        : 'square';

  const vocal: VocalProfile = {
    baseFreq,
    endFreq,
    waveform,
    chirps: isGargantuan ? 1 : intRange(rng, 1, 3),
    chirpDuration: isGargantuan ? range(rng, 0.35, 0.65) : range(rng, 0.06, 0.17),
    noiseMix: isGargantuan ? 0.35 : temperament === 'territorial' ? range(rng, 0.22, 0.5) : range(rng, 0.03, 0.16),
    vibratoHz: bodyPlan === 'glider' || aquatic || bodyPlan === 'jelly' ? range(rng, 8, 22) : range(rng, 0, 10),
  };

  return {
    id: `${isGargantuan ? 'giant' : aquatic ? 'aqua' : biome}-${seed.toString(36)}`,
    seed,
    biome,
    habitat,
    isGargantuan,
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
    wingPairs,
    crestSize,
    hornCount,
    eyeCount,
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
  };
}
