<script lang="ts">
  import { bioSynth } from '../audio/bioSynth';
  import type { WorldRenderer } from '../engine/renderer';
  import type { EcosystemSim } from '../game/ecosystem';
  import type { CatalogEntry } from '../game/storage';
  import { BIOMES, type BiomeId } from '../procgen/biomes';
  import type { CreatureGenome } from '../procgen/genome';
  import SpecimenViewer from './SpecimenViewer.svelte';

  interface Props {
    sim: EcosystemSim;
    catalog: Record<string, CatalogEntry>;
    worldSeed: number;
    renderer: WorldRenderer;
    onClose: () => void;
    onUpdateEntry: (speciesId: string, customName: string, notes: string) => void;
  }

  let {
    sim,
    catalog,
    worldSeed,
    renderer,
    onClose,
    onUpdateEntry,
  }: Props = $props();

  let biomeFilter = $state<BiomeId | 'all'>('all');
  let selectedId = $state<string | null>(null);
  let cryPulseAt = $state(0);
  let copiedLink = $state(false);

  const allEntries = $derived(
    Object.values(catalog).sort((a, b) => b.discoveredAt - a.discoveredAt),
  );

  const filteredEntries = $derived(
    biomeFilter === 'all' ? allEntries : allEntries.filter((e) => e.genome.biome === biomeFilter),
  );

  const activeEntry = $derived.by(() => {
    if (selectedId && catalog[selectedId]) {
      return catalog[selectedId];
    }
    return filteredEntries[0] ?? null;
  });

  const activeSpecies = $derived(activeEntry?.genome ?? null);
  const activeMesh = $derived(activeSpecies ? sim.getMesh(activeSpecies) : null);

  let editName = $state('');
  let editNotes = $state('');

  $effect(() => {
    if (activeEntry) {
      editName = activeEntry.customName || activeEntry.genome.commonName;
      editNotes = activeEntry.notes;
    }
  });

  function rgbCss(c: [number, number, number]): string {
    return `rgb(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)})`;
  }

  function playCry(genome: CreatureGenome): void {
    bioSynth.playCreatureCry(genome.vocal, 0.22);
    cryPulseAt = performance.now();
  }

  function saveEdits(): void {
    if (!activeSpecies) return;
    const cleaned = editName.trim();
    const customName = cleaned === activeSpecies.commonName ? '' : cleaned;
    onUpdateEntry(activeSpecies.id, customName, editNotes);
  }

  async function copyHabitatUrl(entry: CatalogEntry): Promise<void> {
    const url = new URL(window.location.href);
    url.searchParams.set('seed', String(worldSeed));
    url.searchParams.set('x', String(entry.discoveredCoords.x));
    url.searchParams.set('z', String(entry.discoveredCoords.z));
    try {
      await navigator.clipboard.writeText(url.toString());
      copiedLink = true;
      setTimeout(() => {
        copiedLink = false;
      }, 1800);
    } catch {
      // Clipboard blocked
    }
  }
</script>

<div class="overlay" role="dialog" aria-modal="true" aria-label="Xenobiology Field Atlas">
  <div class="panel">
    <header class="header">
      <div>
        <div class="eyebrow mono">WORLD SEED #{worldSeed} // XENOBIOLOGY ARCHIVE</div>
        <h2>Field Atlas <span class="count mono">{allEntries.length} Catalogued</span></h2>
      </div>
      <button class="close-btn" onclick={onClose}>Resume [Tab]</button>
    </header>

    <div class="filters">
      <button class:active={biomeFilter === 'all'} onclick={() => (biomeFilter = 'all')}>All Biomes</button>
      {#each Object.values(BIOMES) as biome}
        <button
          class:active={biomeFilter === biome.id}
          style="--b-accent: {biome.accentColor}"
          onclick={() => (biomeFilter = biome.id)}
        >
          {biome.name}
        </button>
      {/each}
    </div>

    <div class="body">
      <div class="list">
        {#if filteredEntries.length === 0}
          <div class="empty-list mono">No identified specimens in this filter yet.</div>
        {:else}
          {#each filteredEntries as entry (entry.genome.id)}
            {@const species = entry.genome}
            {@const biome = BIOMES[species.biome]}
            <button
              class="card discovered"
              class:selected={activeSpecies?.id === species.id}
              onclick={() => (selectedId = species.id)}
            >
              <span class="swatch" style="background: linear-gradient(135deg, {rgbCss(species.colorA)}, {rgbCss(species.glowColor)})"></span>
              <div class="card-info">
                <div class="card-title">
                  {entry.customName || species.commonName}
                  {#if species.isGargantuan}
                    <span class="giant-badge mono">GARGANTUAN</span>
                  {/if}
                </div>
                <div class="card-sub mono">
                  <span style="color: {biome.accentColor}">{biome.name}</span>
                  <span>· {species.bodyPlan}</span>
                  {#if species.activityCycle === 'nocturnal'}
                    <span>· nocturnal</span>
                  {/if}
                </div>
              </div>
            </button>
          {/each}
        {/if}
      </div>

      <div class="detail">
        {#if activeSpecies && activeEntry && activeMesh}
          <SpecimenViewer genome={activeSpecies} mesh={activeMesh} {renderer} {cryPulseAt} />

          <div class="detail-head">
            <div>
              <input
                class="name-input"
                type="text"
                bind:value={editName}
                onblur={saveEdits}
                aria-label="Species Name"
              />
              <div class="binomial mono">{activeSpecies.binomial}</div>
            </div>
            <div class="actions">
              <button class="cry-btn" onclick={() => playCry(activeSpecies)}>Play Bio-Cry</button>
              <button class="share-btn" onclick={() => copyHabitatUrl(activeEntry)}>
                {copiedLink ? 'Copied!' : 'Copy Habitat Link'}
              </button>
            </div>
          </div>

          <div class="traits-grid mono">
            <div><span>Biome</span><strong>{BIOMES[activeSpecies.biome]?.name ?? activeSpecies.biome}</strong></div>
            <div><span>Habitat</span><strong>{activeSpecies.habitat}</strong></div>
            <div><span>Body Plan</span><strong>{activeSpecies.bodyPlan}</strong></div>
            <div><span>Locomotion</span><strong>{activeSpecies.locomotion}</strong></div>
            <div><span>Temperament</span><strong>{activeSpecies.temperament}</strong></div>
            <div><span>Diet</span><strong>{activeSpecies.diet}</strong></div>
            <div><span>Social</span><strong>{activeSpecies.socialStructure}</strong></div>
          </div>

          <div class="notes">
            <label class="section-label mono" for="field-notes">FIELD NOTES</label>
            <textarea
              id="field-notes"
              rows="3"
              placeholder="Record ecological notes, habitat landmarks, or quirks..."
              bind:value={editNotes}
              onblur={saveEdits}
            ></textarea>
          </div>
        {:else}
          <div class="empty-detail">
            <h3>No Specimens Catalogued Yet</h3>
            <p>
              Explore the world, aim your reticle at any uncatalogued creature, and hold <strong>E</strong> or
              <strong>Left Click</strong> with Identify equipped to add it to your Field Atlas.
            </p>
            <p class="mono hint-tip">Tip: Press C to crouch and sneak closer to skittish fauna.</p>
          </div>
        {/if}
      </div>
    </div>
  </div>
</div>

<style>
  .overlay {
    position: fixed;
    inset: 0;
    background: rgba(5, 9, 16, 0.72);
    backdrop-filter: blur(10px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    z-index: 30;
  }

  .panel {
    width: min(980px, 100%);
    max-height: min(720px, 92vh);
    background: var(--bg-panel);
    border: 1px solid var(--border-subtle);
    border-radius: 16px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-shadow: 0 24px 70px rgba(0, 0, 0, 0.55);
  }

  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 18px 22px 12px;
    border-bottom: 1px solid var(--border-subtle);
  }

  .eyebrow {
    font-size: 11px;
    letter-spacing: 0.08em;
    color: var(--accent);
  }

  h2 {
    margin: 4px 0 0;
    font-size: 22px;
    display: flex;
    align-items: baseline;
    gap: 12px;
  }

  .count {
    font-size: 13px;
    color: var(--text-muted);
    font-weight: 500;
  }

  .close-btn {
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid var(--border-subtle);
    border-radius: 8px;
    padding: 8px 14px;
    cursor: pointer;
    font-size: 13px;
  }

  .close-btn:hover {
    background: rgba(56, 232, 214, 0.16);
    border-color: var(--accent);
  }

  .filters {
    display: flex;
    gap: 8px;
    padding: 12px 22px;
    border-bottom: 1px solid var(--border-subtle);
    flex-wrap: wrap;
  }

  .filters button {
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid var(--border-subtle);
    border-radius: 999px;
    padding: 6px 12px;
    font-size: 12px;
    cursor: pointer;
    color: var(--text-muted);
  }

  .filters button.active {
    background: rgba(56, 232, 214, 0.16);
    border-color: var(--b-accent, var(--accent));
    color: var(--text-main);
  }

  .body {
    display: grid;
    grid-template-columns: 310px 1fr;
    flex: 1;
    min-height: 0;
  }

  .list {
    border-right: 1px solid var(--border-subtle);
    overflow-y: auto;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .empty-list {
    padding: 18px 10px;
    text-align: center;
    font-size: 12px;
    color: var(--text-muted);
  }

  .card {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: rgba(255, 255, 255, 0.03);
    text-align: left;
    cursor: pointer;
  }

  .card:hover,
  .card.selected {
    background: rgba(56, 232, 214, 0.1);
    border-color: var(--accent);
  }

  .swatch {
    width: 34px;
    height: 34px;
    border-radius: 8px;
    flex-shrink: 0;
  }

  .card-title {
    font-size: 14px;
    font-weight: 600;
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .giant-badge {
    font-size: 9px;
    padding: 1px 5px;
    border-radius: 4px;
    background: rgba(251, 191, 36, 0.2);
    color: #fde68a;
  }

  .card-sub {
    font-size: 11px;
    color: var(--text-muted);
    margin-top: 2px;
  }

  .detail {
    padding: 18px 22px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .detail-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .name-input {
    background: transparent;
    border: 1px solid transparent;
    border-bottom: 1px dashed rgba(148, 197, 255, 0.3);
    font-size: 20px;
    font-weight: 700;
    padding: 2px 4px;
    width: 240px;
  }

  .name-input:focus {
    outline: none;
    border-color: var(--accent);
    background: rgba(255, 255, 255, 0.04);
    border-radius: 6px;
  }

  .binomial {
    font-size: 12px;
    font-style: italic;
    color: var(--text-muted);
    padding-left: 4px;
  }

  .actions {
    display: flex;
    gap: 8px;
  }

  .cry-btn,
  .share-btn {
    border-radius: 8px;
    padding: 8px 12px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid var(--border-subtle);
  }

  .cry-btn {
    background: rgba(56, 232, 214, 0.18);
    border-color: var(--accent);
    color: #b7fff7;
  }

  .share-btn {
    background: rgba(255, 255, 255, 0.06);
  }

  .traits-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid var(--border-subtle);
    border-radius: 10px;
    padding: 10px 12px;
    font-size: 11px;
  }

  .traits-grid div {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .traits-grid span {
    color: var(--text-muted);
    text-transform: uppercase;
    font-size: 10px;
  }

  .traits-grid strong {
    text-transform: capitalize;
    font-size: 12px;
  }

  .section-label {
    font-size: 11px;
    color: var(--text-muted);
    letter-spacing: 0.05em;
    margin-bottom: 6px;
    display: block;
  }

  textarea {
    width: 100%;
    resize: vertical;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid var(--border-subtle);
    border-radius: 8px;
    padding: 8px 10px;
    font-size: 13px;
  }

  textarea:focus {
    outline: none;
    border-color: var(--accent);
  }

  .empty-detail {
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    color: var(--text-muted);
    padding: 24px;
  }

  .empty-detail h3 {
    color: var(--text-main);
    margin-bottom: 8px;
  }

  .hint-tip {
    font-size: 12px;
    color: var(--accent);
  }

  @media (max-width: 780px) {
    .body {
      grid-template-columns: 1fr;
    }
    .list {
      max-height: 200px;
      border-right: none;
      border-bottom: 1px solid var(--border-subtle);
    }
  }
</style>
