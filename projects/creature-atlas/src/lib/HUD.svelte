<script lang="ts">
  import { WEAPONS, type WeaponId } from '../game/combat';
  import type { CreatureEntity } from '../game/ecosystem';
  import { ITEMS, type InventorySlot } from '../game/inventory';
  import {
    getTimePhaseLabel,
    MAP_ZOOM_METERS,
    PHONE_HOME_APPS,
    type PhoneAppId,
  } from '../game/phoneScreen';
  import type { CatalogEntry } from '../game/storage';
  import { BIOMES, type BiomeId } from '../procgen/biomes';

  export interface ToastMessage {
    id: number;
    title: string;
    detail: string;
  }

  interface Props {
    biomeId: BiomeId;
    coords: { x: number; z: number };
    worldSeed: number;
    timeOfDay: number;
    discoveredCount: number;
    target: { creature: CreatureEntity; distance: number } | null;
    targetEntry: CatalogEntry | null;
    scanProgress: number;
    miningProgress: number;
    miningTargetDist: number | null;
    nukeState: 'idle' | 'targeting' | 'inbound';
    nukeTierLabel: string;
    nukeCraterRadius: number;
    nukeTargetDist: number | null;
    nukeFlash: number;
    impactFrameMode: 'none' | 'invert' | 'bw' | 'ember';
    hotbarSlots: ReadonlyArray<InventorySlot | null>;
    selectedHotbarIndex: number;
    phoneActive: boolean;
    activeWeapon: WeaponId;
    weaponCooldownFrac: number;
    guitarNote: string;
    reelIndex: number;
    phoneApp: PhoneAppId;
    phoneHomeIndex: number;
    mapZoomIdx: number;
    clockEditing: boolean;
    lanternPlacedDist: number | null;
    isZooming: boolean;
    isCrouching: boolean;
    isSprinting: boolean;
    isSwinging: boolean;
    inWater: boolean;
    submerged: boolean;
    damageFlash: number;
    muted: boolean;
    audioVolume: number;
    renderDistance: number;
    pointerLocked: boolean;
    escapeOpen: boolean;
    toasts: ToastMessage[];
    onSelectHotbarIndex: (idx: number) => void;
    onTogglePhone: () => void;
    onOpenGuide: () => void;
    onOpenInventory: () => void;
    onResume: () => void;
    onOpenMenu: () => void;
    onToggleMute: () => void;
    onSetVolume: (vol: number) => void;
    onSetRenderDistance: (chunks: number) => void;
    onShareCoords: () => void;
    onRandomSeed: () => void;
    onApplySeed: (seed: number) => void;
  }

  let {
    biomeId,
    coords,
    worldSeed,
    timeOfDay,
    discoveredCount,
    target,
    targetEntry,
    scanProgress,
    miningProgress,
    miningTargetDist,
    nukeState,
    nukeTierLabel,
    nukeCraterRadius,
    nukeTargetDist,
    nukeFlash,
    impactFrameMode,
    hotbarSlots,
    selectedHotbarIndex,
    phoneActive,
    activeWeapon,
    weaponCooldownFrac,
    guitarNote,
    reelIndex,
    phoneApp,
    phoneHomeIndex,
    mapZoomIdx,
    clockEditing,
    lanternPlacedDist,
    isZooming,
    isCrouching,
    isSprinting,
    isSwinging,
    inWater,
    submerged,
    damageFlash,
    muted,
    audioVolume,
    renderDistance,
    pointerLocked,
    escapeOpen,
    toasts,
    onSelectHotbarIndex,
    onTogglePhone,
    onOpenGuide,
    onOpenInventory,
    onResume,
    onOpenMenu,
    onToggleMute,
    onSetVolume,
    onSetRenderDistance,
    onShareCoords,
    onRandomSeed,
    onApplySeed,
  }: Props = $props();

  let seedInput = $state('');
  let coordsCopied = $state(false);

  $effect(() => {
    seedInput = String(worldSeed);
  });

  const currentWeaponDef = $derived(WEAPONS.find((w) => w.id === activeWeapon) ?? WEAPONS[0]);
  const ringProgress = $derived(Math.max(scanProgress, miningProgress));
  const timePhase = $derived(getTimePhaseLabel(timeOfDay));
  const selectedHomeApp = $derived(PHONE_HOME_APPS[phoneHomeIndex] ?? PHONE_HOME_APPS[0]);
  const zoomMeters = $derived(MAP_ZOOM_METERS[mapZoomIdx % MAP_ZOOM_METERS.length]);

  const renderDistanceMeters = $derived(Math.round((renderDistance + 0.5) * 96));

  function hotbarKeyLabel(idx: number): string {
    return idx === 9 ? '0' : String(idx + 1);
  }

  function submitCustomSeed(e: Event): void {
    e.preventDefault();
    const parsed = Math.floor(Number(seedInput));
    if (Number.isFinite(parsed) && parsed > 0) {
      onApplySeed(parsed);
    }
  }

  function handleCopyCoords(): void {
    onShareCoords();
    coordsCopied = true;
    setTimeout(() => {
      coordsCopied = false;
    }, 1800);
  }
</script>

{#if submerged}
  <div class="submerged-vignette"></div>
{/if}

{#if isZooming}
  <div class="magnifier-lens"></div>
{/if}

{#if damageFlash > 0.01}
  <div class="damage-vignette" style="opacity: {damageFlash * 0.7}"></div>
{/if}

{#if impactFrameMode !== 'none'}
  <div class="impact-frame {impactFrameMode}"></div>
{/if}

{#if nukeFlash > 0.01 && impactFrameMode === 'none'}
  <div class="nuke-flash" style="opacity: {Math.min(0.95, nukeFlash)}"></div>
{/if}

<div class="hud">
  <div class="top-row">
    <div class="top-spacer"></div>
    <div class="top-actions">
      <button class="glass action-btn primary" onclick={onOpenGuide}>
        Field Atlas <span class="mono badge">{discoveredCount}</span> <span class="key mono">Tab</span>
      </button>
      <button class="glass action-btn" onclick={onOpenInventory} title="Open Inventory (B)">
        Inventory <span class="key mono">B</span>
      </button>
      <button class="glass action-btn" onclick={onOpenMenu} title="Open Phone Menu (Esc)">
        Menu <span class="key mono">Esc</span>
      </button>
    </div>
  </div>

  <!-- Center Scanner / Weapon Reticle -->
  {#if !escapeOpen}
    <div class="reticle-wrap">
      <div
        class="reticle"
        class:targeted={(Boolean(target) && activeWeapon === 'magnifier') || (activeWeapon === 'pickaxe' && miningTargetDist !== null)}
        class:scanning={ringProgress > 0.01}
        class:weapon-mode={activeWeapon !== 'magnifier'}
        style="--w-accent: {currentWeaponDef.accent}"
      >
        <svg viewBox="0 0 64 64" class="ring">
          <circle cx="32" cy="32" r="24" class="ring-bg" />
          {#if ringProgress > 0}
            <circle
              cx="32"
              cy="32"
              r="24"
              class="ring-fill"
              stroke-dasharray={150.8}
              stroke-dashoffset={150.8 * (1 - ringProgress)}
            />
          {/if}
        </svg>
        <div class="dot-center"></div>
      </div>

      {#if activeWeapon === 'pickaxe' && miningTargetDist !== null}
        <div class="glass target-tag">
          <div class="target-title">
            <span>Crystal Spire</span>
            <span class="mono dist">{miningTargetDist.toFixed(1)}m</span>
          </div>
          <div class="target-meta mono">
            <span class="prompt">{miningProgress > 0.01 ? `Mining ${Math.round(miningProgress * 100)}%` : 'Hold M1 to Mine'}</span>
          </div>
        </div>
      {/if}

      {#if target && activeWeapon === 'magnifier'}
        {@const g = target.creature.genome}
        {@const known = Boolean(targetEntry)}
        <div class="glass target-tag" class:enraged={target.creature.behavior === 'enraged'}>
          <div class="target-title">
            <span>{g.unindexable ? '??? Signal Interference' : known ? targetEntry?.customName || g.commonName : '??? Uncatalogued Specimen'}</span>
            <span class="mono dist">{target.distance.toFixed(1)}m</span>
          </div>
          {#if known && !g.unindexable}
            <div class="target-meta mono">
              <span class="beh-pill" class:angry={target.creature.behavior === 'enraged'}>{target.creature.behavior}</span>
              <span>{g.temperament}</span>
              <span>· {g.habitat}</span>
              {#if target.creature.isJuvenile}
                <span class="beh-pill">· juvenile</span>
              {/if}
              {#if g.activityCycle === 'nocturnal'}
                <span class="beh-pill">· nocturnal</span>
              {/if}
              {#if g.isGargantuan}
                <span class="beh-pill">· gargantuan</span>
              {/if}
            </div>
          {:else}
            <div class="target-meta mono">
              {#if g.unindexable}
                <span class="prompt">UNINDEXABLE</span>
              {:else}
                <span class="prompt">[E] / M1 Identify</span>
              {/if}
            </div>
          {/if}
        </div>
      {/if}
    </div>
  {/if}

  <div class="bottom-row">
    <div class="toasts">
      {#each toasts as toast (toast.id)}
        <div class="glass toast">
          <div class="toast-title">{toast.title}</div>
          <div class="toast-detail mono">{toast.detail}</div>
        </div>
      {/each}
    </div>

    {#if !escapeOpen}
      <div class="controls-bar mono">
        {#if isSwinging}
          <span class="stance sprint">GRAPPLED · M2 / Shift Reel · Space Detach</span>
        {:else if activeWeapon === 'nuke'}
          {#if nukeState === 'targeting'}
            <span class="stance danger">{nukeTierLabel} ({nukeCraterRadius}m) · LOCKED{nukeTargetDist !== null ? ` ${nukeTargetDist.toFixed(0)}m` : ''} · M1 CONFIRM · M2 CANCEL · E Yield</span>
          {:else if nukeState === 'inbound'}
            <span class="stance danger">{nukeTierLabel} INBOUND — CLEAR BLAST ZONE</span>
          {:else}
            <span class="stance sprint">NUKE [{nukeTierLabel} · {nukeCraterRadius}m crater] · M1 Mark Target · E Cycle Yield</span>
          {/if}
        {:else if activeWeapon === 'pickaxe'}
          <span class="stance swim">PICKAXE · Hold M1 on Crystal Spires to Mine</span>
        {:else if activeWeapon === 'guitar'}
          <span class="stance sprint">GUITAR · Aim Pitch = Fret · M1 Strum · M2 Riff · Shift Power{guitarNote ? ` · [${guitarNote}]` : ''}</span>
        {:else if activeWeapon === 'lantern'}
          {#if lanternPlacedDist !== null}
            <span class="stance sprint">LANTERN PLACED ({lanternPlacedDist.toFixed(0)}m) · M1 / M2 / R Recall</span>
          {:else}
            <span class="stance sprint">LANTERN · M1 Place Down · Lights Caves & Night</span>
          {/if}
        {:else if activeWeapon === 'phone'}
          {#if phoneApp === 'home'}
            <span class="stance sprint">PHONE HOME · M1 Open ({selectedHomeApp.label}) · M2 Cycle · F Put Away</span>
          {:else if phoneApp === 'map'}
            <span class="stance swim">MAP RADAR · M1 Zoom ({zoomMeters}m) · M2 / Q Home · F Put Away</span>
          {:else if phoneApp === 'clock'}
            <span class="stance {clockEditing ? 'sprint' : 'stealth'}">
              {clockEditing ? `CLOCK (EDITING ${timePhase.toUpperCase()}) · M1 ◄ · M2 ► · E Done` : `CLOCK (${timePhase.toUpperCase()}) · E Edit Time · M2 / Q Home · F Put Away`}
            </span>
          {:else}
            <span class="stance sprint">REELS · M1 Next Reel · M2 Like ♥ · Q Home · F Put Away · #{reelIndex}</span>
          {/if}
        {:else if submerged}
          <span class="stance swim">SUBMERGED · SPACE Ascend · C Dive</span>
        {:else if inWater}
          <span class="stance swim">SWIMMING</span>
        {:else if isCrouching}
          <span class="stance stealth">CROUCHING (STEALTH)</span>
        {:else if isSprinting}
          <span class="stance sprint">SPRINTING</span>
        {/if}
        {#if lanternPlacedDist !== null && activeWeapon !== 'lantern'}
          <span class="stance stealth">LANTERN LIT ({lanternPlacedDist.toFixed(0)}m) · R Recall</span>
        {/if}
        {#if !pointerLocked}
          <span class="click-hint">Click world to engage · 1-0 Hotbar · F Phone · B Bag · Tab Atlas · Esc Menu</span>
        {/if}
      </div>

      <!-- 10-Slot Square Hotbar + Adjacent Off-Color Phone Pseudo-Item -->
      <div class="hotbar-dock">
        <div class="hotbar">
          {#each hotbarSlots as slot, idx}
            {@const active = !phoneActive && selectedHotbarIndex === idx}
            {@const def = slot ? ITEMS[slot.itemId] : null}
            <button
              class="glass slot"
              class:active
              class:empty={!slot}
              style="--w-accent: {def ? def.accent : '#64748b'}"
              onclick={() => onSelectHotbarIndex(idx)}
              aria-label={def ? `${def.name}, hotbar slot ${hotbarKeyLabel(idx)}` : `Empty hotbar slot ${hotbarKeyLabel(idx)}`}
              aria-pressed={active}
              title={def ? `${def.name} [${hotbarKeyLabel(idx)}]` : `Empty slot [${hotbarKeyLabel(idx)}]`}
            >
              <span class="slot-num mono">{hotbarKeyLabel(idx)}</span>
              {#if slot && def}
                <span class="slot-icon" style="color: {def.accent}">{def.icon}</span>
                <div class="slot-name">{def.shortName}</div>
                {#if slot.count > 1}
                  <span class="slot-count mono">{slot.count}</span>
                {/if}
              {/if}
              {#if active && weaponCooldownFrac > 0}
                <div class="cd-bar" style="width: {weaponCooldownFrac * 100}%"></div>
              {/if}
            </button>
          {/each}
        </div>

        <div class="phone-divider"></div>

        <button
          class="slot phone-pseudo-slot"
          class:active={phoneActive}
          style="--w-accent: #38bdf8"
          onclick={onTogglePhone}
          aria-label="Toggle Phone (F)"
          aria-pressed={phoneActive}
          title="Toggle Phone [F] (returns to last item when put away)"
        >
          <span class="slot-num mono phone-key">F</span>
          <span class="slot-icon phone-icon" aria-hidden="true">▯</span>
          <div class="slot-name">Phone</div>
        </button>
      </div>
    {/if}
  </div>
</div>

<!-- Centered Escape Menu fitted seamlessly inside the WebGPU 3D Phone OLED Screen -->
{#if escapeOpen}
  <div
    class="escape-backdrop"
    role="presentation"
    onmousedown={(e) => {
      if (e.target === e.currentTarget) onResume();
    }}
  >
    <div class="phone-screen-overlay" role="dialog" aria-label="Phone System Menu">
      <div class="phone-header">
        <div class="os-title">HAKKI OS</div>
      </div>

      <div class="phone-body">
        <button class="phone-btn primary" onclick={onResume}>
          <span>Resume</span>
          <span class="mono tiny-k">Esc</span>
        </button>

        <div class="phone-section">
          <div class="sec-label mono">AUDIO</div>
          <div class="audio-row">
            <button class="phone-btn compact" onclick={onToggleMute}>
              {muted ? 'Muted' : 'Audio On'}
            </button>
            <input
              class="vol-slider"
              type="range"
              min="0"
              max="1"
              step="0.02"
              value={muted ? 0 : audioVolume}
              oninput={(e) => onSetVolume(Number((e.currentTarget as HTMLInputElement).value))}
              aria-label="Master Volume"
            />
          </div>
        </div>

        <div class="phone-section">
          <div class="sec-label mono">RENDER DISTANCE · {renderDistanceMeters}m</div>
          <div class="audio-row">
            <span class="rd-badge mono">{renderDistance * 2 + 1}×{renderDistance * 2 + 1}</span>
            <input
              class="vol-slider"
              type="range"
              min="1"
              max="4"
              step="1"
              value={renderDistance}
              oninput={(e) => onSetRenderDistance(Number((e.currentTarget as HTMLInputElement).value))}
              aria-label="Render Distance"
            />
          </div>
        </div>

        <div class="phone-section">
          <div class="sec-label mono">SEED #{worldSeed}</div>
          <form class="seed-row" onsubmit={submitCustomSeed}>
            <input
              class="seed-input mono"
              type="number"
              min="1"
              bind:value={seedInput}
              aria-label="World seed"
            />
            <button class="phone-btn compact" type="submit">Go</button>
            <button class="phone-btn compact" type="button" onclick={onRandomSeed}>New</button>
          </form>
          <button class="phone-btn subtle" onclick={handleCopyCoords}>
            <span>{coordsCopied ? 'Copied URL!' : 'Copy Coords & Seed'}</span>
          </button>
        </div>

        <div class="phone-links">
          <a class="phone-btn" href="?viewer=1">
            <span>Creature Studio</span>
            <span class="mono tiny-k">↗</span>
          </a>
          <a class="phone-btn danger" href="../">
            <span>Return to Hakki</span>
            <span class="mono tiny-k">⌂</span>
          </a>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .submerged-vignette {
    position: fixed;
    inset: 0;
    pointer-events: none;
    background: radial-gradient(circle at center, transparent 48%, rgba(8, 72, 92, 0.55) 100%);
    z-index: 6;
  }

  .magnifier-lens {
    position: fixed;
    inset: 0;
    pointer-events: none;
    background: radial-gradient(circle at center, transparent 34%, rgba(6, 16, 28, 0.72) 55%, rgba(4, 10, 18, 0.9) 100%);
    z-index: 7;
  }

  .damage-vignette {
    position: fixed;
    inset: 0;
    pointer-events: none;
    background: radial-gradient(circle at center, transparent 45%, rgba(240, 42, 42, 0.75) 100%);
    z-index: 8;
  }

  .impact-frame {
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 12;
  }

  .impact-frame.invert {
    backdrop-filter: contrast(1100%) grayscale(100%) invert(1);
    -webkit-backdrop-filter: contrast(1100%) grayscale(100%) invert(1);
    background: radial-gradient(circle at center, rgba(255, 255, 255, 0.12) 0%, rgba(0, 0, 0, 0.35) 100%);
  }

  .impact-frame.bw {
    backdrop-filter: contrast(1200%) grayscale(100%) brightness(1.15);
    -webkit-backdrop-filter: contrast(1200%) grayscale(100%) brightness(1.15);
    background: repeating-conic-gradient(
      from 0deg at 50% 50%,
      rgba(255, 255, 255, 0.22) 0deg 3deg,
      transparent 3deg 11deg
    );
  }

  .impact-frame.ember {
    backdrop-filter: contrast(380%) saturate(260%);
    -webkit-backdrop-filter: contrast(380%) saturate(260%);
    background: radial-gradient(circle at center, rgba(255, 245, 200, 0.72) 0%, rgba(255, 110, 20, 0.45) 65%, rgba(12, 4, 2, 0.55) 100%);
  }

  .nuke-flash {
    position: fixed;
    inset: 0;
    pointer-events: none;
    background: radial-gradient(circle at center, rgba(255, 252, 240, 1) 0%, rgba(255, 185, 92, 0.92) 55%, rgba(249, 115, 22, 0.75) 100%);
    z-index: 9;
  }

  @media (prefers-reduced-motion: reduce) {
    .impact-frame.invert,
    .impact-frame.bw,
    .impact-frame.ember {
      backdrop-filter: none;
      -webkit-backdrop-filter: none;
      background: rgba(255, 180, 90, 0.22);
    }

    .nuke-flash {
      opacity: 0.25 !important;
    }
  }

  .hud {
    position: fixed;
    inset: 0;
    pointer-events: none;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 16px 20px;
    z-index: 10;
  }

  .glass {
    background: var(--bg-glass);
    backdrop-filter: blur(8px);
    border: 1px solid var(--border-subtle);
    border-radius: 12px;
  }

  .top-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
  }

  .top-spacer {
    width: 1px;
    height: 1px;
  }

  .top-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    pointer-events: auto;
  }

  .action-btn {
    padding: 9px 13px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 7px;
    text-decoration: none;
    color: inherit;
  }

  .action-btn:hover {
    border-color: var(--accent);
  }

  .action-btn.primary {
    border-color: rgba(56, 232, 214, 0.45);
    background: rgba(14, 34, 44, 0.8);
  }

  .badge {
    background: rgba(56, 232, 214, 0.2);
    color: var(--accent);
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 11px;
  }

  .key {
    font-size: 10px;
    color: var(--text-muted);
    border: 1px solid var(--border-subtle);
    padding: 1px 5px;
    border-radius: 4px;
  }

  .reticle-wrap {
    position: fixed;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
  }

  .reticle {
    position: relative;
    width: 40px;
    height: 40px;
    transition: transform 0.12s ease;
  }

  .reticle.targeted {
    transform: scale(1.2);
  }

  .reticle.weapon-mode .ring-bg {
    stroke-dasharray: 6 4;
  }

  .ring {
    width: 100%;
    height: 100%;
    transform: rotate(-90deg);
  }

  .ring-bg {
    fill: none;
    stroke: rgba(235, 245, 255, 0.3);
    stroke-width: 1.5;
  }

  .reticle.targeted .ring-bg {
    stroke: var(--w-accent, #38e8d6);
  }

  .ring-fill {
    fill: none;
    stroke: #38e8d6;
    stroke-width: 3.2;
    stroke-linecap: round;
  }

  .dot-center {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.9);
    transform: translate(-50%, -50%);
  }

  .target-tag {
    padding: 8px 13px;
    min-width: 240px;
    text-align: center;
  }

  .target-tag.enraged {
    border-color: rgba(251, 113, 133, 0.75);
    background: rgba(45, 10, 18, 0.8);
  }

  .target-title {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    font-size: 13px;
    font-weight: 600;
  }

  .dist {
    color: var(--accent);
    font-size: 12px;
  }

  .target-meta {
    margin-top: 5px;
    font-size: 11px;
    color: var(--text-muted);
    display: flex;
    justify-content: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .beh-pill {
    color: #9ff8ca;
    text-transform: capitalize;
  }

  .beh-pill.angry {
    color: #fda4af;
    font-weight: 700;
  }

  .prompt {
    color: var(--accent);
  }

  .bottom-row {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
  }

  .toasts {
    display: flex;
    flex-direction: column;
    gap: 6px;
    align-items: center;
  }

  .toast {
    padding: 8px 14px;
    border-color: rgba(56, 232, 214, 0.5);
    text-align: center;
  }

  .toast-title {
    font-size: 13px;
    font-weight: 700;
    color: #c8fff7;
  }

  .toast-detail {
    font-size: 11px;
    color: var(--text-muted);
  }

  .controls-bar {
    display: flex;
    gap: 10px;
    align-items: center;
    font-size: 11px;
    color: rgba(235, 244, 255, 0.78);
    text-shadow: 0 1px 4px rgba(0, 0, 0, 0.8);
  }

  .stance {
    padding: 3px 8px;
    border-radius: 6px;
    font-weight: 700;
  }

  .stance.stealth {
    background: rgba(56, 232, 214, 0.22);
    color: #9ffdf2;
  }

  .stance.sprint {
    background: rgba(245, 158, 86, 0.25);
    color: #ffd3ad;
  }

  .stance.swim {
    background: rgba(56, 189, 248, 0.28);
    color: #bae6fd;
  }

  .stance.danger {
    background: rgba(239, 68, 68, 0.34);
    color: #fecaca;
    border: 1px solid rgba(248, 113, 113, 0.55);
  }

  .hotbar-dock {
    display: flex;
    align-items: center;
    gap: 10px;
    pointer-events: auto;
  }

  .hotbar {
    display: flex;
    gap: 6px;
    pointer-events: auto;
  }

  .slot {
    position: relative;
    width: clamp(38px, 7.2vw, 58px);
    height: clamp(38px, 7.2vw, 58px);
    padding: 5px 4px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    text-align: center;
    cursor: pointer;
    overflow: hidden;
    border-radius: 10px;
    transition: transform 0.1s ease, border-color 0.1s ease, background 0.1s ease;
  }

  .slot.empty {
    opacity: 0.62;
  }

  .slot:hover {
    border-color: var(--w-accent);
    opacity: 1;
  }

  .slot.active {
    border-color: var(--w-accent);
    background: rgba(16, 28, 44, 0.9);
    transform: translateY(-3px);
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.48), inset 0 0 0 1px var(--w-accent);
    opacity: 1;
  }

  .slot-num {
    position: absolute;
    top: 3px;
    left: 5px;
    font-size: 9px;
    color: var(--text-muted);
    line-height: 1;
  }

  .slot-icon {
    font-size: 19px;
    line-height: 1;
    margin-top: 2px;
  }

  .slot-name {
    font-size: 9px;
    font-weight: 700;
    color: var(--text-main);
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .slot-count {
    position: absolute;
    right: 4px;
    bottom: 3px;
    font-size: 10px;
    font-weight: 700;
    color: #fff;
    background: rgba(6, 12, 22, 0.86);
    padding: 0 3px;
    border-radius: 4px;
    line-height: 1.2;
  }

  .phone-divider {
    width: 1px;
    height: 36px;
    background: rgba(148, 185, 220, 0.24);
  }

  .phone-pseudo-slot {
    background: rgba(24, 30, 56, 0.84);
    backdrop-filter: blur(8px);
    border: 1px solid rgba(116, 158, 228, 0.36);
  }

  .phone-pseudo-slot.active {
    background: rgba(22, 46, 78, 0.94);
    border-color: #38bdf8;
    box-shadow: 0 6px 22px rgba(56, 189, 248, 0.28), inset 0 0 0 1px #38bdf8;
  }

  .phone-key {
    color: #7dd3fc;
    font-weight: 700;
  }

  .phone-icon {
    color: #7dd3fc;
    font-size: 18px;
  }

  .cd-bar {
    position: absolute;
    left: 0;
    bottom: 0;
    height: 3px;
    background: var(--w-accent);
  }

  /* Escape Menu centered directly on the 3D Phone OLED screen */
  .escape-backdrop {
    position: fixed;
    inset: 0;
    z-index: 20;
    display: grid;
    place-items: center;
    background: rgba(3, 8, 16, 0.26);
    pointer-events: auto;
  }

  .phone-screen-overlay {
    --phone-h: min(71vh, calc(86vw * 134 / 71));
    height: var(--phone-h);
    width: calc(var(--phone-h) * 71 / 134);
    padding: clamp(24px, 4.4vh, 40px) clamp(12px, 2vh, 22px) clamp(14px, 2.2vh, 22px);
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    color: #f8fafc;
    font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    box-sizing: border-box;
    overflow-y: auto;
  }

  .phone-header {
    text-align: center;
    padding-bottom: 10px;
    border-bottom: 1px solid rgba(148, 185, 220, 0.22);
  }

  .rd-badge {
    font-size: 11px;
    font-weight: 700;
    color: #38e8d6;
    background: rgba(56, 232, 214, 0.12);
    border: 1px solid rgba(56, 232, 214, 0.3);
    border-radius: 7px;
    padding: 4px 8px;
    white-space: nowrap;
  }

  .os-title {
    font-size: 16px;
    font-weight: 800;
    letter-spacing: 0.08em;
    color: #38e8d6;
  }

  .phone-body {
    display: flex;
    flex-direction: column;
    gap: 11px;
    margin-top: 10px;
    flex: 1;
    justify-content: center;
  }

  .phone-section {
    background: rgba(12, 22, 36, 0.78);
    border: 1px solid rgba(148, 185, 220, 0.2);
    border-radius: 12px;
    padding: 10px 11px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .sec-label {
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.06em;
    color: #bae6fd;
  }

  .audio-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .vol-slider {
    flex: 1;
    min-width: 0;
    accent-color: #38e8d6;
    cursor: pointer;
  }

  .seed-row {
    display: flex;
    gap: 6px;
  }

  .seed-input {
    flex: 1;
    min-width: 0;
    background: rgba(6, 12, 22, 0.88);
    border: 1px solid rgba(148, 185, 220, 0.32);
    border-radius: 8px;
    padding: 8px 9px;
    color: #f8fafc;
    font-size: 14px;
    font-weight: 700;
  }

  .phone-links {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .phone-btn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 11px 13px;
    border-radius: 11px;
    background: rgba(16, 29, 46, 0.88);
    border: 1px solid rgba(148, 185, 220, 0.26);
    color: #f8fafc;
    font-size: 15px;
    font-weight: 700;
    text-decoration: none;
    cursor: pointer;
    transition: border-color 0.12s ease, background 0.12s ease;
  }

  .phone-btn:hover {
    border-color: #38e8d6;
    background: rgba(20, 42, 62, 0.94);
  }

  .phone-btn.primary {
    background: rgba(20, 82, 86, 0.9);
    border-color: rgba(56, 232, 214, 0.72);
    color: #e6fffb;
  }

  .phone-btn.compact {
    padding: 8px 11px;
    font-size: 13px;
    font-weight: 700;
    justify-content: center;
  }

  .phone-btn.subtle {
    padding: 8px 10px;
    font-size: 13px;
    font-weight: 700;
    justify-content: center;
    background: rgba(10, 18, 30, 0.76);
  }

  .phone-btn.danger:hover {
    border-color: #fb7185;
  }

  .tiny-k {
    font-size: 12px;
    font-weight: 700;
    color: #94a3b8;
  }
</style>
