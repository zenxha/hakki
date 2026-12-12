import type { BehaviorState, CreatureGenome } from '../procgen/genome';

export interface CatalogEntry {
  genome: CreatureGenome;
  customName: string;
  notes: string;
  discoveredAt: number;
  discoveredCoords: { x: number; z: number };
  observedBehaviors: BehaviorState[];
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
  initialBehavior: BehaviorState,
): { catalog: Record<string, CatalogEntry>; isNewSpecies: boolean; newBehavior: BehaviorState | null } {
  const existing = catalog[genome.id];
  if (!existing) {
    const entry: CatalogEntry = {
      genome,
      customName: '',
      notes: '',
      discoveredAt: Date.now(),
      discoveredCoords: { x: Math.round(x), z: Math.round(z) },
      observedBehaviors: [initialBehavior],
      sightings: 1,
    };
    const next = { ...catalog, [genome.id]: entry };
    saveCatalog(next);
    return { catalog: next, isNewSpecies: true, newBehavior: initialBehavior };
  }

  const hasBehavior = existing.observedBehaviors.includes(initialBehavior);
  const nextEntry: CatalogEntry = {
    ...existing,
    sightings: existing.sightings + 1,
    observedBehaviors: hasBehavior
      ? existing.observedBehaviors
      : [...existing.observedBehaviors, initialBehavior],
  };
  const next = { ...catalog, [genome.id]: nextEntry };
  saveCatalog(next);
  return { catalog: next, isNewSpecies: false, newBehavior: hasBehavior ? null : initialBehavior };
}

export function recordObservedBehavior(
  catalog: Record<string, CatalogEntry>,
  speciesId: string,
  behavior: BehaviorState,
): { catalog: Record<string, CatalogEntry>; added: boolean } {
  const existing = catalog[speciesId];
  if (!existing || existing.observedBehaviors.includes(behavior)) {
    return { catalog, added: false };
  }
  const nextEntry: CatalogEntry = {
    ...existing,
    observedBehaviors: [...existing.observedBehaviors, behavior],
  };
  const next = { ...catalog, [speciesId]: nextEntry };
  saveCatalog(next);
  return { catalog: next, added: true };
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
