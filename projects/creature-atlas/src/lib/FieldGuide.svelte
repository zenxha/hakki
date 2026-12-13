<script lang="ts">
  import { bioSynth } from '../audio/bioSynth';
  import type { WorldRenderer } from '../engine/renderer';
  import type { EcosystemSim } from '../game/ecosystem';
  import {
    BAG_SIZE,
    HOTBAR_SIZE,
    ITEMS,
    type InventorySlot,
  } from '../game/inventory';
  import type { CatalogEntry } from '../game/storage';
  import { BIOMES, type BiomeId } from '../procgen/biomes';
  import type { CreatureGenome } from '../procgen/genome';
  import SpecimenViewer from './SpecimenViewer.svelte';

  export type GuideTab = 'atlas' | 'inventory';

  interface Props {
    sim: EcosystemSim;
    catalog: Record<string, CatalogEntry>;
    worldSeed: number;
    renderer: WorldRenderer;
    activeTab: GuideTab;
    slots: ReadonlyArray<InventorySlot | null>;
    selectedHotbarIndex: number;
    phoneActive?: boolean;
    onSwitchTab: (tab: GuideTab) => void;
    onSwapSlots: (fromIdx: number, toIdx: number) => void;
    onSelectHotbarIndex: (idx: number) => void;
    onClose: () => void;
    onUpdateEntry: (speciesId: string, customName: string, notes: string) => void;
  }

  let {
    sim,
    catalog,
    worldSeed,
    renderer,
    activeTab,
    slots,
    selectedHotbarIndex,
    phoneActive = false,
    onSwitchTab,
    onSwapSlots,
    onSelectHotbarIndex,
    onClose,
    onUpdateEntry,
  }: Props = $props();

  let dragFromIdx = $state<number | null>(null);
  let dragOverIdx = $state<number | null>(null);
  let isDragging = $state(false);
  let dragX = $state(0);
  let dragY = $state(0);
  let pickedIdx = $state<number | null>(null);
  let inspectedIdx = $state<number | null>(null);
  let pointerOriginIdx: number | null = null;
  let activePointerId: number | null = null;
  let pointerStartX = 0;
  let pointerStartY = 0;
  let suppressNextClick = false;
  let suppressClickTimer: ReturnType<typeof setTimeout> | null = null;

  function resetDragState(): void {
    pointerOriginIdx = null;
    activePointerId = null;
    dragFromIdx = null;
    dragOverIdx = null;
    isDragging = false;
  }

  $effect(() => {
    void activeTab;
    resetDragState();
    pickedIdx = null;
  });

  const bagIndices = Array.from({ length: BAG_SIZE }, (_, i) => HOTBAR_SIZE + i);
  const hotbarIndices = Array.from({ length: HOTBAR_SIZE }, (_, i) => i);

  const inspectedSlot = $derived.by(() => {
    const idx = inspectedIdx ?? pickedIdx ?? selectedHotbarIndex;
    return slots[idx] ?? null;
  });

  const draggedSlot = $derived(isDragging && dragFromIdx !== null ? (slots[dragFromIdx] ?? null) : null);

  function hotbarKeyLabel(idx: number): string {
    return idx === 9 ? '0' : String(idx + 1);
  }

  function findSlotIndexAt(clientX: number, clientY: number): number | null {
    const el = document.elementFromPoint(clientX, clientY);
    const slotEl = el?.closest?.('[data-slot-idx]') as HTMLElement | null;
    if (!slotEl) return null;
    const parsed = Number(slotEl.dataset.slotIdx);
    return Number.isInteger(parsed) ? parsed : null;
  }

  function handleSlotPointerDown(e: PointerEvent, idx: number): void {
    if (e.button !== 0 || !slots[idx]) return;
    e.preventDefault();
    pointerOriginIdx = idx;
    activePointerId = e.pointerId;
    pointerStartX = e.clientX;
    pointerStartY = e.clientY;
    dragX = e.clientX;
    dragY = e.clientY;
    isDragging = false;
    inspectedIdx = idx;
  }

  function handleWindowPointerMove(e: PointerEvent): void {
    if (pointerOriginIdx === null || e.pointerId !== activePointerId) return;
    if ((e.buttons & 1) === 0) {
      resetDragState();
      return;
    }
    dragX = e.clientX;
    dragY = e.clientY;
    if (!isDragging) {
      if (Math.hypot(e.clientX - pointerStartX, e.clientY - pointerStartY) < 5) return;
      isDragging = true;
      dragFromIdx = pointerOriginIdx;
      pickedIdx = null;
    }
    dragOverIdx = findSlotIndexAt(e.clientX, e.clientY);
  }

  function finishPointerDrag(e: PointerEvent, cancelled = false): void {
    if (pointerOriginIdx === null || e.pointerId !== activePointerId) return;
    if (isDragging && dragFromIdx !== null && !cancelled) {
      const targetIdx = findSlotIndexAt(e.clientX, e.clientY);
      if (targetIdx !== null && targetIdx !== dragFromIdx) {
        onSwapSlots(dragFromIdx, targetIdx);
        bioSynth.playUiTick(620);
        inspectedIdx = targetIdx;
      }
      suppressNextClick = true;
      if (suppressClickTimer) clearTimeout(suppressClickTimer);
      suppressClickTimer = setTimeout(() => {
        suppressNextClick = false;
        suppressClickTimer = null;
      }, 0);
    }
    resetDragState();
  }

  function handleSlotClick(idx: number): void {
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }
    inspectedIdx = idx;
    if (pickedIdx === null) {
      if (slots[idx]) {
        pickedIdx = idx;
        bioSynth.playUiTick(540);
      } else if (idx < HOTBAR_SIZE) {
        onSelectHotbarIndex(idx);
      }
    } else if (pickedIdx === idx) {
      pickedIdx = null;
      if (idx < HOTBAR_SIZE) onSelectHotbarIndex(idx);
    } else {
      onSwapSlots(pickedIdx, idx);
      bioSynth.playUiTick(660);
      pickedIdx = null;
    }
  }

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

<svelte:window
  onpointermove={handleWindowPointerMove}
  onpointerup={(e) => finishPointerDrag(e, false)}
  onpointercancel={(e) => finishPointerDrag(e, true)}
  onblur={resetDragState}
/>

<div class="overlay" role="dialog" aria-modal="true" aria-label={activeTab === 'atlas' ? 'Xenobiology Field Atlas' : 'Field Inventory'}>
  <div class="modal-shell">
    <div class="page-tabs" role="tablist">
      <button
        class="page-tab"
        class:active={activeTab === 'atlas'}
        role="tab"
        aria-selected={activeTab === 'atlas'}
        onclick={() => {
          pickedIdx = null;
          onSwitchTab('atlas');
        }}
      >
        <span>Field Atlas</span>
        <span class="tab-key mono">Tab</span>
      </button>
      <button
        class="page-tab"
        class:active={activeTab === 'inventory'}
        role="tab"
        aria-selected={activeTab === 'inventory'}
        onclick={() => onSwitchTab('inventory')}
      >
        <span>Inventory</span>
        <span class="tab-key mono">B</span>
      </button>
    </div>

    <div class="panel">
      {#if activeTab === 'atlas'}
        <header class="header">
          <div>
            <div class="eyebrow mono">WORLD SEED #{worldSeed} // XENOBIOLOGY ARCHIVE</div>
            <h2>Field Atlas <span class="count mono">{allEntries.length} Catalogued</span></h2>
          </div>
          <button class="close-btn" onclick={onClose}>Resume [Esc]</button>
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
      {:else}
        <header class="header">
          <div>
            <div class="eyebrow mono">WORLD SEED #{worldSeed} // FIELD PACK & LOADOUT</div>
            <h2>Inventory <span class="count mono">30 Pack · 10 Hotbar</span></h2>
          </div>
          <button class="close-btn" onclick={onClose}>Resume [B]</button>
        </header>

        <div class="inv-body">
          <div class="inv-section">
            <div class="inv-sec-head">
              <span class="section-label mono">PACK (30 SLOTS)</span>
              <span class="inv-tip mono">Drag or click slots to reorder & equip</span>
            </div>
            <div class="inv-grid">
              {#each bagIndices as idx}
                {@const slot = slots[idx]}
                {@const def = slot ? ITEMS[slot.itemId] : null}
                <div
                  role="button"
                  tabindex="0"
                  data-slot-idx={idx}
                  class="inv-slot"
                  class:filled={Boolean(slot)}
                  class:picked={pickedIdx === idx}
                  class:dragging-src={isDragging && dragFromIdx === idx}
                  class:drag-over={isDragging && dragOverIdx === idx && dragFromIdx !== idx}
                  style={def ? `--i-accent: ${def.accent}` : ''}
                  onpointerdown={(e) => handleSlotPointerDown(e, idx)}
                  onmouseenter={() => (inspectedIdx = idx)}
                  onfocus={() => (inspectedIdx = idx)}
                  onclick={() => handleSlotClick(idx)}
                  onkeydown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSlotClick(idx);
                    }
                  }}
                  title={def ? `${def.name}: ${def.description}` : 'Empty pack slot'}
                >
                  {#if slot && def}
                    <span class="inv-icon" style="color: {def.accent}">{def.icon}</span>
                    <span class="inv-short">{def.shortName}</span>
                    {#if slot.count > 1}
                      <span class="inv-count mono">{slot.count}</span>
                    {/if}
                  {/if}
                </div>
              {/each}
            </div>
          </div>

          <div class="inv-section hotbar-sec">
            <div class="inv-sec-head">
              <span class="section-label mono">HOTBAR (10 SLOTS · KEYS 1–9, 0)</span>
              <span class="inv-tip mono">Phone stays bound to [F]</span>
            </div>
            <div class="inv-grid hotbar-grid">
              {#each hotbarIndices as idx}
                {@const slot = slots[idx]}
                {@const def = slot ? ITEMS[slot.itemId] : null}
                <div
                  role="button"
                  tabindex="0"
                  data-slot-idx={idx}
                  class="inv-slot hotbar-slot"
                  class:filled={Boolean(slot)}
                  class:equipped={!phoneActive && selectedHotbarIndex === idx}
                  class:picked={pickedIdx === idx}
                  class:dragging-src={isDragging && dragFromIdx === idx}
                  class:drag-over={isDragging && dragOverIdx === idx && dragFromIdx !== idx}
                  style={def ? `--i-accent: ${def.accent}` : ''}
                  onpointerdown={(e) => handleSlotPointerDown(e, idx)}
                  onmouseenter={() => (inspectedIdx = idx)}
                  onfocus={() => (inspectedIdx = idx)}
                  onclick={() => handleSlotClick(idx)}
                  onkeydown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSlotClick(idx);
                    }
                  }}
                  title={def ? `${def.name}: ${def.description}` : `Empty hotbar slot ${hotbarKeyLabel(idx)}`}
                >
                  <span class="inv-key mono">{hotbarKeyLabel(idx)}</span>
                  {#if slot && def}
                    <span class="inv-icon" style="color: {def.accent}">{def.icon}</span>
                    <span class="inv-short">{def.shortName}</span>
                    {#if slot.count > 1}
                      <span class="inv-count mono">{slot.count}</span>
                    {/if}
                  {/if}
                </div>
              {/each}
            </div>
          </div>

          <div class="inv-inspector">
            {#if inspectedSlot}
              {@const def = ITEMS[inspectedSlot.itemId]}
              <div class="insp-icon" style="color: {def.accent}; border-color: {def.accent}">
                {def.icon}
              </div>
              <div class="insp-text">
                <div class="insp-title">
                  <span>{def.name}</span>
                  <span class="insp-tag mono">{def.category}{inspectedSlot.count > 1 ? ` ×${inspectedSlot.count}` : ''}</span>
                </div>
                <div class="insp-desc">{def.description}</div>
              </div>
            {:else}
              <div class="insp-empty mono">
                Hover or click an item to inspect · Drag between any pack or hotbar slot to organize
              </div>
            {/if}
          </div>
        </div>
      {/if}
    </div>
  </div>

  {#if draggedSlot}
    {@const gDef = ITEMS[draggedSlot.itemId]}
    <div
      class="drag-ghost"
      style="left: {dragX}px; top: {dragY}px; border-color: {gDef.accent};"
    >
      <span class="inv-icon" style="color: {gDef.accent}">{gDef.icon}</span>
      <span class="inv-short">{gDef.shortName}</span>
      {#if draggedSlot.count > 1}
        <span class="inv-count mono">{draggedSlot.count}</span>
      {/if}
    </div>
  {/if}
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

  .modal-shell {
    width: min(980px, 100%);
    max-height: min(760px, 94vh);
    display: flex;
    flex-direction: column;
  }

  .page-tabs {
    display: flex;
    gap: 6px;
    padding-left: 14px;
    margin-bottom: -1px;
    z-index: 2;
  }

  .page-tab {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 9px 18px;
    background: rgba(10, 18, 30, 0.72);
    border: 1px solid var(--border-subtle);
    border-bottom: none;
    border-radius: 12px 12px 0 0;
    color: var(--text-muted);
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
    transition: background 0.12s ease, color 0.12s ease, border-color 0.12s ease;
  }

  .page-tab:hover {
    color: var(--text-main);
    background: rgba(18, 30, 48, 0.88);
  }

  .page-tab.active {
    background: var(--bg-panel);
    color: var(--text-main);
    border-color: rgba(56, 232, 214, 0.45);
    box-shadow: 0 -4px 18px rgba(0, 0, 0, 0.25);
  }

  .tab-key {
    font-size: 10px;
    padding: 1px 6px;
    border-radius: 5px;
    background: rgba(255, 255, 255, 0.08);
    color: var(--accent);
  }

  .panel {
    width: 100%;
    height: min(690px, 86vh);
    background: var(--bg-panel);
    border: 1px solid var(--border-subtle);
    border-radius: 16px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-shadow: 0 24px 70px rgba(0, 0, 0, 0.55);
  }

  .inv-body {
    flex: 1;
    min-height: 0;
    padding: 18px 24px 20px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 16px;
    overflow-y: auto;
  }

  .inv-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .inv-sec-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .inv-tip {
    font-size: 11px;
    color: var(--text-muted);
  }

  .inv-grid {
    display: grid;
    grid-template-columns: repeat(10, minmax(0, 1fr));
    gap: 8px;
  }

  .hotbar-sec {
    padding-top: 12px;
    border-top: 1px solid var(--border-subtle);
  }

  .inv-slot {
    position: relative;
    aspect-ratio: 1 / 1;
    touch-action: none;
    background: rgba(255, 255, 255, 0.035);
    border: 1px solid var(--border-subtle);
    border-radius: 10px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    padding: 6px 4px;
    cursor: pointer;
    user-select: none;
    transition: border-color 0.1s ease, background 0.1s ease, transform 0.1s ease;
  }

  .inv-slot.filled {
    background: rgba(16, 28, 44, 0.72);
    border-color: rgba(148, 185, 220, 0.28);
  }

  .inv-slot:hover {
    border-color: var(--i-accent, var(--accent));
    background: rgba(24, 42, 66, 0.82);
  }

  .inv-slot.hotbar-slot.equipped {
    border-color: var(--i-accent, var(--accent));
    box-shadow: inset 0 0 0 1px var(--i-accent, var(--accent));
  }

  .inv-slot.picked {
    border-color: #fbbf24;
    background: rgba(251, 191, 36, 0.16);
    transform: scale(1.04);
  }

  .inv-slot.dragging-src {
    opacity: 0.35;
    transform: scale(0.95);
  }

  .inv-slot.drag-over {
    border-color: var(--accent);
    background: rgba(56, 232, 214, 0.22);
    transform: scale(1.05);
  }

  .drag-ghost {
    position: fixed;
    width: 68px;
    height: 68px;
    transform: translate(-50%, -50%) scale(1.06);
    pointer-events: none;
    z-index: 80;
    background: rgba(14, 24, 40, 0.94);
    border: 1px solid var(--accent);
    border-radius: 11px;
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.65);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
  }

  .inv-key {
    position: absolute;
    top: 4px;
    left: 6px;
    font-size: 10px;
    color: var(--text-muted);
  }

  .inv-icon {
    font-size: 22px;
    line-height: 1;
  }

  .inv-short {
    font-size: 10px;
    font-weight: 700;
    color: var(--text-main);
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .inv-count {
    position: absolute;
    right: 5px;
    bottom: 4px;
    font-size: 11px;
    font-weight: 700;
    color: #fff;
    background: rgba(6, 12, 22, 0.85);
    padding: 0 4px;
    border-radius: 4px;
  }

  .inv-inspector {
    display: flex;
    align-items: center;
    gap: 14px;
    min-height: 66px;
    padding: 12px 16px;
    background: rgba(255, 255, 255, 0.035);
    border: 1px solid var(--border-subtle);
    border-radius: 12px;
  }

  .insp-icon {
    width: 42px;
    height: 42px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: rgba(8, 16, 28, 0.85);
    display: grid;
    place-items: center;
    font-size: 22px;
    flex-shrink: 0;
  }

  .insp-text {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .insp-title {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 14px;
    font-weight: 700;
  }

  .insp-tag {
    font-size: 10px;
    text-transform: uppercase;
    padding: 2px 7px;
    border-radius: 999px;
    background: rgba(56, 232, 214, 0.14);
    color: var(--accent);
  }

  .insp-desc {
    font-size: 12px;
    color: var(--text-muted);
  }

  .insp-empty {
    font-size: 12px;
    color: var(--text-muted);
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
