import type { BiomeId } from '../procgen/biomes';
import { type CreatureGenome, generateSpeciesFromSeed } from '../procgen/genome';

export interface CatalogEntry {
  genome: CreatureGenome;
  customName: string;
  notes: string;
  discoveredAt: number;
  discoveredCoords: { x: number; z: number };
  sightings: number;
}

const STORAGE_KEY = 'hakki.field-atlas.v1';

/**
 * Rehydrates a stored CreatureGenome (including legacy v1 saves missing newer fields)
 * against a fresh schema-complete genome generated from its seed.
 */
export function rehydrateCreatureGenome(
  raw: Partial<CreatureGenome> | undefined | null,
  fallbackSeed = 1,
): CreatureGenome {
  const seed = typeof raw?.seed === 'number' && Number.isFinite(raw.seed) ? raw.seed : fallbackSeed;
  const biome: BiomeId =
    raw?.biome === 'meadow' ||
    raw?.biome === 'forest' ||
    raw?.biome === 'tidal' ||
    raw?.biome === 'canyon' ||
    raw?.biome === 'basalt'
      ? raw.biome
      : 'meadow';
  const aquatic =
    raw?.habitat === 'aquatic' ||
    raw?.bodyPlan === 'jelly' ||
    raw?.bodyPlan === 'ray' ||
    raw?.bodyPlan === 'leviathan' ||
    raw?.bodyPlan === 'benthic';
  const abyssTier: 0 | 1 | 2 = raw?.abyssTier === 2 ? 2 : raw?.abyssTier === 1 ? 1 : 0;
  const forceNocturnal = raw?.activityCycle === 'nocturnal';
  const base = generateSpeciesFromSeed(
    seed,
    biome,
    aquatic,
    Boolean(raw?.isGargantuan),
    raw?.bodyPlan === 'anomaly',
    abyssTier,
    forceNocturnal,
  );
  if (!raw || typeof raw !== 'object') return base;

  const merged = { ...base } as Record<string, unknown>;
  for (const [k, v] of Object.entries(raw)) {
    const defVal = merged[k];
    if (v === undefined || v === null) continue;
    if (typeof defVal === 'number') {
      if (typeof v === 'number' && Number.isFinite(v)) merged[k] = v;
    } else if (typeof defVal === 'string') {
      if (typeof v === 'string' && v.length > 0) merged[k] = v;
    } else if (typeof defVal === 'boolean') {
      if (typeof v === 'boolean') merged[k] = v;
    } else if (Array.isArray(defVal)) {
      if (
        Array.isArray(v) &&
        v.length === defVal.length &&
        v.every((n) => typeof n === 'number' && Number.isFinite(n))
      ) {
        merged[k] = v;
      }
    } else if (typeof defVal === 'object' && defVal !== null) {
      const nested = { ...(defVal as unknown as Record<string, unknown>) };
      if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
        for (const [nk, nv] of Object.entries(v as unknown as Record<string, unknown>)) {
          if (typeof nested[nk] === typeof nv && (typeof nv !== 'number' || Number.isFinite(nv))) {
            nested[nk] = nv;
          }
        }
      }
      merged[k] = nested;
    }
  }
  return merged as unknown as CreatureGenome;
}

export function loadCatalog(): Record<string, CatalogEntry> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CatalogEntry>;
    const clean: Record<string, CatalogEntry> = {};
    let idx = 1;
    for (const [id, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry !== 'object') continue;
      clean[id] = {
        ...entry,
        genome: rehydrateCreatureGenome(entry.genome, idx++ * 7919),
      };
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveCatalog(catalog: Record<string, CatalogEntry>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(catalog));
  } catch {
    // Ignore storage quota errors
  }
}

export function recordSpeciesDiscovery(
  catalog: Record<string, CatalogEntry>,
  genome: CreatureGenome,
  x: number,
  z: number,
): { catalog: Record<string, CatalogEntry>; isNewSpecies: boolean } {
  const existing = catalog[genome.id];
  if (existing) {
    return { catalog, isNewSpecies: false };
  }
  const entry: CatalogEntry = {
    genome,
    customName: '',
    notes: '',
    discoveredAt: Date.now(),
    discoveredCoords: { x: Math.round(x), z: Math.round(z) },
    sightings: 1,
  };
  const next = { ...catalog, [genome.id]: entry };
  saveCatalog(next);
  return { catalog: next, isNewSpecies: true };
}

export function updateEntryMeta(
  catalog: Record<string, CatalogEntry>,
  speciesId: string,
  customName: string,
  notes: string,
): Record<string, CatalogEntry> {
  const existing = catalog[speciesId];
  if (!existing) return catalog;
  const next = {
    ...catalog,
    [speciesId]: { ...existing, customName, notes },
  };
  saveCatalog(next);
  return next;
}
