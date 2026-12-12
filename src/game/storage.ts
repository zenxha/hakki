import type { CreatureGenome } from '../procgen/genome';

export interface CatalogEntry {
  genome: CreatureGenome;
  customName: string;
  notes: string;
  discoveredAt: number;
  discoveredCoords: { x: number; z: number };
  sightings: number;
}

const STORAGE_KEY = 'hakki.field-atlas.v1';

export function loadCatalog(): Record<string, CatalogEntry> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, CatalogEntry>;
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
