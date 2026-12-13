import type { BiomeId } from './biomes';
import { createRng, intRange, pick, range } from './rng';

export type BodyPlan =
  | 'walker'
  | 'bounder'
  | 'humanoid'
  | 'anomaly'
  | 'glider'
  | 'serpent'
  | 'leviathan'
  | 'ray'
  | 'jelly'
  | 'colossus'
  | 'benthic';

export type Locomotion = 'slither' | 'stride' | 'hover' | 'hop' | 'swim';
export type Temperament = 'skittish' | 'curious' | 'territorial' | 'serene' | '???';
export type Diet = 'filter-feeder' | 'spore-grazer' | 'lithovore' | 'photovore' | 'pelagic-hunter';
export type Habitat = 'terrestrial' | 'amphibious' | 'aquatic';
export type ActivityCycle = 'diurnal' | 'nocturnal' | 'crepuscular';
export type SocialStructure = 'solitary' | 'pair' | 'pack' | 'school' | 'herd';
export type PinnaType = 'none' | 'swept' | 'upright' | 'cupped' | 'tufted';
export type CoatType = 'fur' | 'hide' | 'chitin' | 'scales';
export type EyeStyle = 'realistic' | 'beady' | 'compound' | 'glowing' | 'ringed';
export type MouthType = 'none' | 'beak' | 'jaw-teeth' | 'maw' | 'mandibles' | 'proboscis';
export type JointStyle = 'hock' | 'column' | 'splayed' | 'curved';

export type BehaviorState =
  | 'grazing'
  | 'wandering'
  | 'flocking'
  | 'fleeing'
  | 'investigating'
  | 'displaying'
  | 'calling'
  | 'enraged'
  | 'sleeping';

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
  activityCycle: ActivityCycle;
  abyssTier: 0 | 1 | 2;
  isGargantuan: boolean;
  unindexable: boolean;
  socialStructure: SocialStructure;
  commonName: string;
  binomial: string;
  bodyPlan: BodyPlan;
  locomotion: Locomotion;
  temperament: Temperament;
  diet: Diet;
  size: number;
  maxHp: number;

  // Continuous combinatorial spine & body morphology
  lengthRatio: number;
  widthRatio: number;
  heightRatio: number;
  rearMass: number;
  midMass: number;
  frontMass: number;
  spineTilt: number;
  spineArch: number;
  neckLength: number;
  neckRise: number;
  neckPinch: number;
  headBulk: number;
  snoutLength: number;
  rostrumTaper: number;
  rostrumPitch: number;

  // Independent limb & joint configuration
  limbPairs: number;
  limbLength: number;
  legSpread: number;
  kneeBend: number;
  legThickness: number;
  jointStyle: JointStyle;
  foreHindScale: number;
  hasArms: boolean;
  armLength: number;

  // Appendages & sensory organs
  mouthType: MouthType;
  finWingSize: number;
  wingPairs: number;
  wingSweep: number;
  wingChordRatio: number;
  crestSize: number;
  crestCount: number;
  crestTilt: number;
  hornCount: number;
  hornLength: number;
  hornForwardSweep: number;
  hornSpread: number;
  eyeCount: number;
  eyeStyle: EyeStyle;
  eyeScale: number;
  eyeOffsetZ: number;
  eyeSpread: number;
  eyeForwardBias: number;
  slitPupil: boolean;
  coatType: CoatType;
  pinnaType: PinnaType;
  pinnaLength: number;
  pinnaSweep: number;
  tailTaper: number;
  tailLength: number;
  tailBushiness: number;
  tailArch: number;

  colorA: [number, number, number];
  colorB: [number, number, number];
  glowColor: [number, number, number];
  iridescence: number;
  patternType: number; // 0: stripes, 1: spots, 2: bands, 3: biolum-rings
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
const NOCTURNAL_PREFIXES = ['Noct', 'Umbr', 'Vesp', 'Nyx', 'Lune', 'Dusk', 'Gloom', 'Stell', 'Moth', 'Shad'];
const GARGANTUAN_PREFIXES = ['Titan', 'Behem', 'Coloss', 'Elder', 'Archon', 'Sover', 'Monolith', 'Aegis'];

const SUFFIXES: Record<BodyPlan, string[]> = {
  serpent: ['wyrm', 'ribbon', 'coil', 'eel', 'strake', 'adder'],
  walker: ['stalker', 'grazer', 'runner', 'prowler', 'strider', 'crawler', 'skitter'],
  bounder: ['leaper', 'springer', 'vaulter', 'hopper', 'dasher', 'ricochet'],
  humanoid: ['biped', 'strider', 'stalker', 'climber', 'walker', 'sentinel'],
  anomaly: ['???', '???', '???'],
  glider: ['manta', 'kestrel', 'sail', 'drifter', 'moth', 'veil'],
  leviathan: ['shark', 'leviathan', 'pike', 'thresher', 'barracuda', 'maw'],
  ray: ['ray', 'skate', 'mantle', 'fluke', 'ribbon', 'wing'],
  jelly: ['medusa', 'bell', 'drifter', 'lantern', 'plume', 'bloom'],
  colossus: ['goliath', 'sauropod', 'titan', 'boulder', 'walker', 'bastion'],
  benthic: ['crawler', 'crab', 'isopod', 'skuttler', 'trilobe', 'urchin', 'lurker'],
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

function generateWildPalette(
  biome: BiomeId,
  aquatic: boolean,
  coatType: CoatType,
  rng: () => number,
): {
  colorA: [number, number, number];
  colorB: [number, number, number];
  glowColor: [number, number, number];
} {
  const biomeAnchor: Record<BiomeId, number> = {
    tidal: 0.5,
    meadow: 0.32,
    forest: 0.36,
    canyon: 0.08,
    basalt: 0.72,
  };
  if (coatType === 'fur' && rng() < 0.36) {
    const hueA = biomeAnchor[biome] + range(rng, -0.35, 0.35);
    const colorA = hslToRgb(hueA, range(rng, 0.2, 0.62), range(rng, 0.2, 0.58));
    const contrast = rng() < 0.65 ? range(rng, 0.62, 0.88) : range(rng, 0.1, 0.28);
    const colorB = hslToRgb(hueA + range(rng, -0.14, 0.24), range(rng, 0.14, 0.48), contrast);
    const glowColor = hslToRgb(rng(), range(rng, 0.72, 0.98), range(rng, 0.5, 0.72));
    return { colorA, colorB, glowColor };
  }

  const useWildHue = rng() < 0.64;
  const hueA = useWildHue ? rng() : biomeAnchor[biome] + range(rng, -0.25, 0.25);
  const contrastShift = range(rng, -0.45, 0.55);
  const hueB = hueA + (Math.abs(contrastShift) < 0.1 ? 0.25 : contrastShift);
  const glowHue = aquatic ? pick(rng, [0.48, 0.56, 0.86, 0.12, 0.32]) : hueB + range(rng, 0.1, 0.45);

  const colorA = hslToRgb(hueA, range(rng, 0.28, 0.94), range(rng, 0.18, 0.64));
  const colorB = hslToRgb(hueB, range(rng, 0.36, 0.96), range(rng, 0.32, 0.84));
  const glowColor = hslToRgb(glowHue, range(rng, 0.8, 1.0), range(rng, 0.52, 0.78));

  return { colorA, colorB, glowColor };
}

function deriveSocialStructure(
  isGargantuan: boolean,
  size: number,
  temperament: Temperament,
  diet: Diet,
  locomotion: Locomotion,
  habitat: Habitat,
  rng: () => number,
): { structure: SocialStructure; affinity: number } {
  if (isGargantuan) {
    return { structure: 'solitary', affinity: 0.05 };
  }
  if (
    (habitat === 'aquatic' || locomotion === 'hover') &&
    size < 1.5 &&
    (diet === 'filter-feeder' || diet === 'photovore' || temperament === 'skittish' || temperament === 'serene')
  ) {
    return rng() < 0.78
      ? { structure: 'school', affinity: range(rng, 0.78, 0.98) }
      : { structure: 'pair', affinity: range(rng, 0.45, 0.65) };
  }
  if (temperament === 'territorial' || diet === 'pelagic-hunter') {
    if (size < 1.45 && rng() < 0.62) {
      return { structure: 'pack', affinity: range(rng, 0.6, 0.85) };
    }
    return { structure: 'solitary', affinity: range(rng, 0.05, 0.25) };
  }
  if (temperament === 'skittish' || diet === 'spore-grazer' || diet === 'lithovore') {
    if (rng() < 0.7) {
      return { structure: 'herd', affinity: range(rng, 0.65, 0.92) };
    }
  }
  if (temperament === 'curious' && rng() < 0.65) {
    return { structure: 'pair', affinity: range(rng, 0.45, 0.68) };
  }
  return rng() < 0.45
    ? { structure: 'herd', affinity: range(rng, 0.55, 0.8) }
    : { structure: 'solitary', affinity: range(rng, 0.1, 0.3) };
}

export function generateRegionalSpecies(
  worldSeed: number,
  biome: BiomeId,
  regionX: number,
  regionZ: number,
  slot: number,
  options: {
    aquatic?: boolean;
    gargantuan?: boolean;
    anomaly?: boolean;
    nocturnal?: boolean;
    abyssTier?: 0 | 1 | 2;
  } = {},
): CreatureGenome {
  const aquatic = Boolean(options.aquatic);
  const isGargantuan = Boolean(options.gargantuan);
  const isAnomaly = Boolean(options.anomaly);
  const isNocturnal = Boolean(options.nocturnal);
  const abyssTier = options.abyssTier ?? 0;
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
      (isGargantuan ? 0xdeadbeef : 0) ^
      (isAnomaly ? 0x7a11f00d : 0) ^
      (isNocturnal ? 0x4e4f4354 : 0) ^
      Math.imul(abyssTier, 0x3c6ef372)) >>>
    0;

  return generateSpeciesFromSeed(seed, biome, aquatic, isGargantuan, isAnomaly, abyssTier, isNocturnal);
}

/** Generate a completely self-contained species directly from an arbitrary seed. */
export function generateSpeciesFromSeed(
  seed: number,
  biome: BiomeId = 'meadow',
  aquatic = false,
  isGargantuan = false,
  forceAnomaly = false,
  abyssTier: 0 | 1 | 2 = 0,
  forceNocturnal = false,
): CreatureGenome {
  const rng = createRng(seed >>> 0);
  const habitat: Habitat = aquatic ? 'aquatic' : biome === 'tidal' ? 'amphibious' : 'terrestrial';

  const isAnomaly = forceAnomaly || (!aquatic && !isGargantuan && !forceNocturnal && rng() < 0.015);
  const activityCycle: ActivityCycle = isAnomaly
    ? 'nocturnal'
    : forceNocturnal
      ? 'nocturnal'
      : rng() < 0.22
        ? 'crepuscular'
        : 'diurnal';
  const isNocturnal = activityCycle === 'nocturnal' && !isAnomaly;
  const bodyPlan: BodyPlan = isAnomaly
    ? 'anomaly'
    : isGargantuan
      ? aquatic
        ? pick(rng, ['leviathan', 'jelly', 'ray', 'serpent'] as const)
        : pick(rng, ['colossus', 'glider', 'serpent'] as const)
      : aquatic
        ? pick(rng, ['leviathan', 'ray', 'serpent', 'jelly', 'benthic', 'benthic', 'walker', 'bounder', 'glider'] as const)
        : pick(rng, ['walker', 'walker', 'walker', 'bounder', 'glider', 'serpent', 'jelly', 'colossus', 'humanoid'] as const);
  const isHumanoid = bodyPlan === 'humanoid';

  const isCrawlerType = bodyPlan === 'walker' || bodyPlan === 'bounder' || bodyPlan === 'colossus';
  const isBenthic = aquatic && !isGargantuan && (bodyPlan === 'benthic' || bodyPlan === 'walker' || bodyPlan === 'bounder');

  const coatType: CoatType = isAnomaly
    ? 'hide'
    : pick(
        rng,
        aquatic
          ? isBenthic
            ? (['chitin', 'chitin', 'scales', 'hide'] as const)
            : (['scales', 'hide', 'chitin'] as const)
          : bodyPlan === 'jelly'
            ? (['hide'] as const)
            : (['fur', 'hide', 'scales', 'chitin'] as const),
      );

  const locomotion: Locomotion =
    isAnomaly || isHumanoid
      ? 'stride'
      : aquatic
        ? isBenthic
          ? pick(rng, coatType === 'chitin' ? (['stride', 'stride', 'hop'] as const) : (['stride', 'hop', 'slither'] as const))
          : 'swim'
        : bodyPlan === 'serpent'
          ? 'slither'
          : bodyPlan === 'glider' || bodyPlan === 'jelly'
            ? 'hover'
            : bodyPlan === 'bounder'
              ? 'hop'
              : 'stride';

  const temperament: Temperament = isAnomaly
    ? '???'
    : isGargantuan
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

  const size = isAnomaly
    ? range(rng, 1.68, 2.18)
    : isHumanoid
      ? range(rng, 1.35, 2.15)
      : isGargantuan
        ? aquatic
          ? abyssTier >= 2
            ? range(rng, 8.6, 13.8)
            : abyssTier === 1
              ? range(rng, 6.4, 9.8)
              : range(rng, 5.4, 8.2)
          : range(rng, 4.8, 7.6)
        : range(rng, 0.45, 2.25);
  const maxHp = isAnomaly
    ? Math.round(240 + size * 80)
    : isHumanoid
      ? Math.round(90 + size * 60)
      : isGargantuan
        ? Math.round(550 + size * 70)
        : Math.round(35 + size * 52 + (temperament === 'territorial' ? 35 : 0));

  const social = isAnomaly
    ? { structure: 'solitary' as const, affinity: 0.0 }
    : deriveSocialStructure(isGargantuan, size, temperament, diet, locomotion, habitat, rng);

  // Continuous, unbundled torso, spine & head proportions
  const lengthRatio = isAnomaly
    ? range(rng, 0.28, 0.38)
    : isHumanoid
      ? range(rng, 0.56, 0.78)
      : bodyPlan === 'serpent' || bodyPlan === 'leviathan'
        ? range(rng, 1.75, 2.95)
        : bodyPlan === 'jelly'
          ? range(rng, 0.65, 1.1)
          : isBenthic
            ? range(rng, 0.68, 1.38)
            : range(rng, 0.72, 1.78);

  const widthRatio = isAnomaly
    ? range(rng, 0.44, 0.58)
    : isHumanoid
      ? range(rng, 0.34, 0.50)
      : bodyPlan === 'glider' || bodyPlan === 'ray'
        ? range(rng, 0.9, 1.85)
        : bodyPlan === 'serpent' || bodyPlan === 'leviathan'
          ? range(rng, 0.26, 0.62)
          : isBenthic
            ? range(rng, 0.72, 1.55)
            : range(rng, 0.34, 1.25);

  const heightRatio = isAnomaly
    ? range(rng, 0.58, 0.72)
    : isHumanoid
      ? range(rng, 0.48, 0.72)
      : bodyPlan === 'ray'
        ? range(rng, 0.2, 0.44)
        : isBenthic
          ? range(rng, 0.24, 0.64)
          : range(rng, 0.28, 1.15);

  const rearMass = isAnomaly
    ? range(rng, 0.48, 0.62)
    : isHumanoid
      ? range(rng, 0.42, 0.66)
      : range(rng, 0.42, 1.12);
  const midMass = isAnomaly
    ? range(rng, 0.34, 0.46)
    : isHumanoid
      ? range(rng, 0.38, 0.58)
      : range(rng, 0.38, 1.15);
  const frontMass = isAnomaly
    ? range(rng, 0.78, 0.98)
    : isHumanoid
      ? range(rng, 0.72, 1.05)
      : range(rng, 0.42, 1.18);

  // Limb pairs: rare anomaly strictly 2 legs + 2 arms; humanoids 2 or 4 legs + arms; others 0..4
  let limbPairs = 0;
  if (isAnomaly) {
    limbPairs = 1;
  } else if (isHumanoid) {
    limbPairs = pick(rng, [1, 1, 2]);
  } else if (bodyPlan === 'jelly') {
    limbPairs = intRange(rng, 3, 5);
  } else if (isBenthic) {
    limbPairs = locomotion === 'slither' ? 0 : pick(rng, [2, 3, 3, 4]);
  } else if (aquatic || bodyPlan === 'serpent') {
    limbPairs = 0;
  } else if (bodyPlan === 'glider') {
    limbPairs = pick(rng, [0, 0, 1, 2]);
  } else if (bodyPlan === 'bounder') {
    limbPairs = pick(rng, [1, 1, 2]);
  } else {
    limbPairs = pick(rng, [1, 2, 2, 3, 3, 4]);
  }

  const spineTilt = isAnomaly
    ? range(rng, 0.96, 1.14)
    : isHumanoid
      ? limbPairs === 1
        ? range(rng, 0.62, 0.88)
        : range(rng, 0.16, 0.40)
      : aquatic || bodyPlan === 'serpent' || bodyPlan === 'ray'
        ? 0
        : limbPairs === 1
          ? range(rng, 0.18, 0.75)
          : range(rng, -0.08, 0.35);
  const spineArch = isAnomaly ? 0.02 : isHumanoid ? range(rng, 0.05, 0.24) : range(rng, -0.14, 0.36);
  const neckLength = isAnomaly
    ? 0.14
    : isHumanoid
      ? range(rng, 0.12, 0.24)
      : bodyPlan === 'serpent' || aquatic
        ? range(rng, 0.04, 0.24)
        : range(rng, 0.06, 0.28);
  const neckRise = isAnomaly
    ? 0.22
    : isHumanoid
      ? range(rng, 0.18, 0.46)
      : aquatic || bodyPlan === 'serpent'
        ? range(rng, -0.06, 0.06)
        : range(rng, -0.12, 0.62);
  const neckPinch = isAnomaly
    ? range(rng, 0.38, 0.50)
    : isHumanoid
      ? range(rng, 0.24, 0.42)
      : bodyPlan === 'serpent' || aquatic
        ? range(rng, 0.0, 0.16)
        : range(rng, 0.04, 0.42);
  const headBulk = isAnomaly
    ? range(rng, 0.58, 0.72)
    : isHumanoid
      ? range(rng, 0.48, 0.74)
      : range(rng, 0.38, 0.98);
  const snoutLength = isAnomaly
    ? range(rng, 0.30, 0.42)
    : isHumanoid
      ? range(rng, 0.48, 0.74)
      : range(rng, 0.55, 1.68);
  const rostrumTaper = isAnomaly
    ? range(rng, 0.72, 0.88)
    : isHumanoid
      ? range(rng, 0.55, 0.84)
      : range(rng, 0.16, 0.82);
  const rostrumPitch = isAnomaly
    ? -0.04
    : isHumanoid
      ? range(rng, -0.22, 0.02)
      : range(rng, -0.32, 0.22);

  const jointStyle: JointStyle = isAnomaly
    ? 'column'
    : isHumanoid
      ? pick(rng, ['hock', 'column'] as const)
      : isBenthic
        ? pick(rng, ['splayed', 'curved', 'splayed', 'hock'] as const)
        : pick(rng, ['hock', 'column', 'splayed', 'curved']);
  const limbLength =
    limbPairs === 0
      ? 0
      : isAnomaly
        ? range(rng, 0.88, 1.12)
        : isHumanoid
          ? range(rng, 0.82, 1.25)
          : bodyPlan === 'jelly'
            ? range(rng, 0.9, 1.75)
            : range(rng, 0.36, 1.48);

  const legSpread = isAnomaly
    ? range(rng, -0.01, 0.04)
    : isHumanoid
      ? range(rng, -0.02, 0.12)
      : jointStyle === 'splayed'
        ? range(rng, 0.26, 0.62)
        : jointStyle === 'curved'
          ? range(rng, 0.42, 0.85)
          : range(rng, -0.04, 0.24);
  const kneeBend = isAnomaly ? 0.06 : range(rng, -0.32, 0.44);
  const legMultiTrim = limbPairs >= 3 ? 0.76 : 1.0;
  const legThickness =
    (isAnomaly
      ? range(rng, 0.056, 0.078)
      : isHumanoid
        ? range(rng, 0.052, 0.088)
        : bodyPlan === 'colossus'
          ? range(rng, 0.15, 0.24)
          : range(rng, 0.055, 0.17)) * legMultiTrim;
  const foreHindScale = limbPairs > 1 ? range(rng, 0.58, 1.32) : 1.0;
  const hasArms = isAnomaly || isHumanoid || (isBenthic && rng() < 0.42);
  const armLength = isAnomaly ? range(rng, 0.84, 1.08) : isHumanoid ? range(rng, 0.78, 1.18) : hasArms ? range(rng, 0.62, 1.05) : 0;

  const finWingSize =
    isAnomaly
      ? 0
      : bodyPlan === 'glider' || bodyPlan === 'ray'
        ? range(rng, 0.95, 1.85)
        : isBenthic
          ? rng() < 0.25
            ? range(rng, 0.25, 0.58)
            : 0
          : aquatic && bodyPlan !== 'jelly'
          ? range(rng, 0.45, 1.2)
          : bodyPlan !== 'jelly' && !isHumanoid && rng() < 0.24
            ? range(rng, 0.35, 1.05)
            : 0;
  const wingPairs = finWingSize > 0 && rng() < 0.35 ? 2 : finWingSize > 0 ? 1 : 0;
  const wingSweep = range(rng, -0.45, 0.4);
  const wingChordRatio = range(rng, 0.3, 0.72);

  const crestSize =
    isAnomaly
      ? 0
      : bodyPlan === 'colossus' || aquatic || rng() < 0.48
        ? range(rng, 0.14, 0.85)
        : 0;
  const crestCount = crestSize > 0 ? intRange(rng, 2, 7) : 0;
  const crestTilt = range(rng, -0.35, 0.32);

  const hornCount = !isAnomaly && bodyPlan !== 'jelly' && rng() < (aquatic ? 0.34 : 0.42) ? intRange(rng, 1, 3) : 0;
  const hornLength = range(rng, 0.24, 0.92);
  const hornForwardSweep = range(rng, -0.38, 0.45);
  const hornSpread = range(rng, 0.55, 1.85);

  const pinnaType: PinnaType =
    !isAnomaly && !aquatic && bodyPlan !== 'jelly' && rng() < (isNocturnal ? 0.74 : 0.42)
      ? pick(rng, isNocturnal ? (['upright', 'cupped', 'tufted', 'swept'] as const) : (['swept', 'upright', 'cupped', 'tufted'] as const))
      : 'none';
  const pinnaLength =
    (pinnaType === 'none'
      ? 0
      : pinnaType === 'swept'
        ? range(rng, 0.3, 0.7)
        : pinnaType === 'cupped'
          ? range(rng, 0.15, 0.32)
          : range(rng, 0.2, 0.48)) * (isNocturnal ? 1.28 : 1.0);
  const pinnaSweep = range(rng, -0.58, 0.12);

  const tailLength = !isAnomaly && !isHumanoid && (isCrawlerType || isBenthic) && locomotion !== 'swim' && rng() < 0.72 ? range(rng, 0.18, 0.98) : 0;
  const tailBushiness = range(rng, 0.15, 0.92);
  const tailArch = range(rng, -0.22, 0.32);
  const tailTaper = range(rng, 0.08, 0.45);

  // Optional mouth matched sensibly to facial geometry, coat, & diet
  let mouthType: MouthType = 'none';
  if (isAnomaly) {
    mouthType = rng() < 0.62 ? 'none' : pick(rng, ['jaw-teeth', 'maw'] as const);
  } else if (bodyPlan !== 'jelly') {
    if (rostrumTaper < 0.38 && snoutLength > 0.88 && rng() < 0.62) {
      mouthType = rng() < 0.75 ? 'beak' : 'jaw-teeth';
    } else if ((coatType === 'chitin' || jointStyle === 'curved') && rng() < 0.58) {
      mouthType = rng() < 0.72 ? 'mandibles' : 'jaw-teeth';
    } else if ((temperament === 'territorial' || diet === 'pelagic-hunter' || diet === 'lithovore') && rng() < 0.62) {
      mouthType = rng() < 0.65 ? 'jaw-teeth' : 'maw';
    } else if ((diet === 'filter-feeder' || diet === 'photovore') && rng() < 0.36) {
      mouthType = rng() < 0.65 ? 'proboscis' : 'maw';
    } else if (rng() < 0.28) {
      mouthType = pick(rng, ['jaw-teeth', 'beak', 'maw'] as const);
    }
  }

  // Varied eyes across all species (nocturnal species favor large glowing/ringed night-adapted eyes)
  const eyeStyle: EyeStyle = isAnomaly
    ? pick(rng, ['beady', 'ringed', 'glowing'] as const)
    : isNocturnal
      ? pick(rng, ['glowing', 'glowing', 'glowing', 'ringed', 'ringed', 'realistic', 'compound'] as const)
      : pick(rng, ['realistic', 'realistic', 'beady', 'beady', 'glowing', 'compound', 'ringed']);
  const eyeCount = isAnomaly
    ? rng() < 0.55
      ? 0
      : 2
    : isNocturnal
      ? pick(rng, [2, 2, 2, 4, 6])
      : pick(rng, [0, 2, 2, 2, 4, 6]);
  const eyeScale =
    (isAnomaly
      ? range(rng, 0.036, 0.056)
      : eyeStyle === 'beady'
        ? range(rng, 0.048, 0.088)
        : range(rng, 0.058, 0.145)) * (isNocturnal ? 1.28 : 1.0);
  const eyeOffsetZ = isAnomaly ? range(rng, 0.84, 0.89) : range(rng, 0.76, 0.91);
  const isPredator = temperament === 'territorial' || diet === 'pelagic-hunter';
  const eyeSpread = isAnomaly
    ? range(rng, 0.26, 0.38)
    : isPredator
      ? range(rng, 0.25, 0.46)
      : range(rng, 0.42, 0.72);
  const eyeForwardBias = isAnomaly
    ? 0.9
    : isPredator
      ? range(rng, 0.58, 0.88)
      : range(rng, 0.24, 0.56);
  const slitPupil = isAnomaly ? rng() < 0.25 : isNocturnal ? rng() < 0.68 : rng() < 0.42;

  const palette = isAnomaly
    ? {
        colorA: hslToRgb(range(rng, 0.05, 0.12), range(rng, 0.06, 0.2), range(rng, 0.22, 0.62)),
        colorB: hslToRgb(range(rng, 0.05, 0.12), range(rng, 0.04, 0.16), range(rng, 0.18, 0.56)),
        glowColor: hslToRgb(pick(rng, [0.02, 0.12, 0.56]), range(rng, 0.35, 0.7), range(rng, 0.4, 0.62)),
      }
    : isNocturnal
      ? (() => {
          // Dark nocturnal camouflage coat paired with vivid night-signaling bioluminescence
          const hueA = pick(rng, [0.62, 0.68, 0.75, 0.54, 0.82]) + range(rng, -0.08, 0.08);
          const glowHue = pick(rng, [0.48, 0.55, 0.78, 0.88, 0.34, 0.12]);
          return {
            colorA: hslToRgb(hueA, range(rng, 0.18, 0.52), range(rng, 0.07, 0.20)),
            colorB: hslToRgb(hueA + range(rng, -0.15, 0.18), range(rng, 0.25, 0.68), range(rng, 0.16, 0.34)),
            glowColor: hslToRgb(glowHue, range(rng, 0.88, 1.0), range(rng, 0.56, 0.78)),
          };
        })()
      : generateWildPalette(biome, aquatic, coatType, rng);
  const iridescence =
    isAnomaly
      ? 0.0
      : coatType === 'fur'
        ? range(rng, 0.0, 0.12)
        : coatType === 'chitin' || coatType === 'scales' || aquatic
          ? range(rng, 0.22, 0.92)
          : range(rng, 0.04, 0.5);
  const patternType = isAnomaly
    ? 2
    : isNocturnal && rng() < 0.72
      ? 3
      : aquatic && (abyssTier >= 2 || (abyssTier === 1 && rng() < 0.72) || (isGargantuan && rng() < 0.8))
        ? 3
        : intRange(rng, 0, 3);
  const patternScale = range(rng, 2.0, 11.5);

  let hoverHeight = 0;
  if (locomotion === 'hover') {
    if (isGargantuan) {
      hoverHeight = range(rng, 11.0, 20.0);
    } else {
      const tier = rng();
      if (tier < 0.34) hoverHeight = range(rng, 2.2, 4.4);
      else if (tier < 0.72) hoverHeight = range(rng, 5.4, 10.5);
      else hoverHeight = range(rng, 11.5, 19.5);
    }
  }

  const baseSpeed = isAnomaly
    ? range(rng, 1.1, 1.85)
    : isGargantuan
      ? range(rng, 0.65, 1.2)
      : aquatic
        ? range(rng, 3.2, 6.4)
        : locomotion === 'hover'
          ? range(rng, 3.6, 6.8)
          : range(rng, 2.0, 5.2);

  const prefix = isGargantuan
    ? pick(rng, GARGANTUAN_PREFIXES)
    : isNocturnal && !aquatic
      ? pick(rng, NOCTURNAL_PREFIXES)
      : aquatic
        ? pick(rng, AQUATIC_PREFIXES)
        : pick(rng, PREFIXES[biome]);
  const suffix = pick(rng, SUFFIXES[bodyPlan]);
  const commonName = isAnomaly ? '???' : `${prefix}${suffix}`;
  const binomial = isAnomaly ? 'incognita' : `${prefix}us ${isNocturnal ? 'noctis' : pick(rng, LATIN_ROOTS)}`;

  const sizePitchScale = isGargantuan ? 0.28 : 1.35 / (0.55 + size * 0.55);
  const baseFreq = range(rng, 160, 580) * sizePitchScale * (isNocturnal ? 0.88 : 1.0);
  const endFreq = baseFreq * (temperament === 'skittish' ? range(rng, 1.25, 1.85) : range(rng, 0.45, 1.25));
  const waveform: VocalProfile['waveform'] =
    isGargantuan || temperament === 'territorial'
      ? 'sawtooth'
      : temperament === 'serene' || aquatic || isNocturnal
        ? 'triangle'
        : 'square';

  const vocal: VocalProfile = {
    baseFreq,
    endFreq,
    waveform,
    chirps: isGargantuan ? 1 : intRange(rng, 1, 3),
    chirpDuration: isGargantuan ? range(rng, 0.35, 0.65) : isNocturnal ? range(rng, 0.14, 0.28) : range(rng, 0.06, 0.17),
    noiseMix: isAnomaly ? 0.02 : isGargantuan ? 0.35 : temperament === 'territorial' ? range(rng, 0.22, 0.5) : range(rng, 0.03, 0.16),
    vibratoHz: bodyPlan === 'glider' || aquatic || bodyPlan === 'jelly' || isNocturnal ? range(rng, 10, 24) : range(rng, 0, 10),
  };

  return {
    id: `${isAnomaly ? 'anom' : isGargantuan ? 'giant' : isNocturnal ? 'noct' : aquatic ? 'aqua' : biome}-${seed.toString(36)}`,
    seed,
    biome,
    habitat,
    activityCycle,
    abyssTier,
    isGargantuan,
    unindexable: isAnomaly,
    socialStructure: social.structure,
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
    rearMass,
    midMass,
    frontMass,
    spineTilt,
    spineArch,
    neckLength,
    neckRise,
    neckPinch,
    headBulk,
    snoutLength,
    rostrumTaper,
    rostrumPitch,
    limbPairs,
    limbLength,
    legSpread,
    kneeBend,
    legThickness,
    jointStyle,
    foreHindScale,
    hasArms,
    armLength,
    mouthType,
    finWingSize,
    wingPairs,
    wingSweep,
    wingChordRatio,
    crestSize,
    crestCount,
    crestTilt,
    hornCount,
    hornLength,
    hornForwardSweep,
    hornSpread,
    eyeCount,
    eyeStyle,
    eyeScale,
    eyeOffsetZ,
    eyeSpread,
    eyeForwardBias,
    slitPupil,
    coatType,
    pinnaType,
    pinnaLength,
    pinnaSweep,
    tailTaper,
    tailLength,
    tailBushiness,
    tailArch,
    colorA: palette.colorA,
    colorB: palette.colorB,
    glowColor: palette.glowColor,
    iridescence,
    patternType,
    patternScale,
    hoverHeight,
    baseSpeed,
    socialAffinity: social.affinity,
    vocal,
  };
}
