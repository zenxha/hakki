<script lang="ts">
  import { WEAPONS, type WeaponId } from '../game/combat';
  import type { CreatureEntity } from '../game/ecosystem';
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
    activeWeapon: WeaponId;
    weaponCooldownFrac: number;
    guitarNote: string;
    reelIndex: number;
    isZooming: boolean;
    isCrouching: boolean;
    isSprinting: boolean;
    isSwinging: boolean;
    inWater: boolean;
    submerged: boolean;
    damageFlash: number;
    muted: boolean;
    pointerLocked: boolean;
    toasts: ToastMessage[];
    onSelectWeapon: (id: WeaponId) => void;
    onOpenGuide: () => void;
    onToggleMute: () => void;
    onShareCoords: () => void;
    onRandomSeed: () => void;
    onSetTimeOfDay: (value: number) => void;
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
    activeWeapon,
    weaponCooldownFrac,
    guitarNote,
    reelIndex,
    isZooming,
    isCrouching,
    isSprinting,
    isSwinging,
    inWater,
    submerged,
    damageFlash,
    muted,
    pointerLocked,
    toasts,
    onSelectWeapon,
    onOpenGuide,
    onToggleMute,
    onShareCoords,
    onRandomSeed,
    onSetTimeOfDay,
  }: Props = $props();

  const biome = $derived(BIOMES[biomeId]);
  const currentWeaponDef = $derived(WEAPONS.find((w) => w.id === activeWeapon) ?? WEAPONS[0]);
  const timeLabel = $derived.by(() => {
    const t = ((timeOfDay % 1) + 1) % 1;
    if (t < 0.14 || t > 0.88) return 'Dawn';
    if (t < 0.44) return 'Day';
    if (t < 0.58) return 'Dusk';
    return 'Night';
  });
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

<div class="hud">
  <div class="top-row">
    <div class="glass status-card">
      <div class="biome-row">
        <span class="dot" style="background: {biome.accentColor}"></span>
        <strong>{submerged ? 'Submerged Reef' : biome.name}</strong>
        <span class="mono seed">#{worldSeed}</span>
      </div>
      <div class="mono coords">
        X: {Math.round(coords.x)} · Z: {Math.round(coords.z)} · {timeLabel}
      </div>
      <div class="time-row">
        <span class="mono tiny">SKY</span>
        <input
          type="range"
          min="0"
          max="1"
          step="0.01"
          value={timeOfDay}
          oninput={(e) => onSetTimeOfDay(Number((e.currentTarget as HTMLInputElement).value))}
          aria-label="Time of day"
        />
      </div>
    </div>

    <div class="top-actions">
      <button class="glass action-btn primary" onclick={onOpenGuide}>
        Field Atlas <span class="mono badge">{discoveredCount}</span> <span class="key mono">Tab</span>
      </button>
      <button class="glass action-btn" onclick={onShareCoords}>Copy Coords</button>
      <button class="glass action-btn" onclick={onRandomSeed}>New Seed</button>
      <a class="glass action-btn" href="?viewer=1" title="Open Creature Randomizer Studio">Studio</a>
      <button class="glass action-btn" onclick={onToggleMute} title="Toggle audio (M)">
        {muted ? 'Audio Off' : 'Audio On'}
      </button>
    </div>
  </div>

  <!-- Center Scanner / Weapon Reticle -->
  <div class="reticle-wrap">
    <div
      class="reticle"
      class:targeted={Boolean(target)}
      class:scanning={scanProgress > 0.01}
      class:weapon-mode={activeWeapon !== 'magnifier'}
      style="--w-accent: {currentWeaponDef.accent}"
    >
      <svg viewBox="0 0 64 64" class="ring">
        <circle cx="32" cy="32" r="24" class="ring-bg" />
        {#if scanProgress > 0}
          <circle
            cx="32"
            cy="32"
            r="24"
            class="ring-fill"
            stroke-dasharray={150.8}
            stroke-dashoffset={150.8 * (1 - scanProgress)}
          />
        {/if}
      </svg>
      <div class="dot-center"></div>
    </div>

    {#if target}
      {@const g = target.creature.genome}
      {@const known = Boolean(targetEntry)}
      {@const hpPct = Math.max(0, Math.min(100, (target.creature.hp / target.creature.maxHp) * 100))}
      <div class="glass target-tag" class:enraged={target.creature.behavior === 'enraged'}>
        <div class="target-title">
          <span>{g.unindexable ? '??? Signal Interference' : known ? targetEntry?.customName || g.commonName : '??? Uncatalogued Specimen'}</span>
          <span class="mono dist">{target.distance.toFixed(1)}m</span>
        </div>
        <div class="hp-bar">
          <div class="hp-fill" style="width: {hpPct}%"></div>
        </div>
        <div class="target-meta mono">
          <span class="beh-pill" class:angry={target.creature.behavior === 'enraged'}>{target.creature.behavior}</span>
          <span>{g.temperament}</span>
          <span>· {g.habitat}</span>
          {#if g.isGargantuan}
            <span class="beh-pill">· gargantuan</span>
          {/if}
          {#if g.unindexable}
            <span class="prompt">· UNINDEXABLE</span>
          {:else if !known}
            <span class="prompt">· [E] Identify</span>
          {/if}
        </div>
      </div>
    {/if}
  </div>

  <div class="bottom-row">
    <div class="toasts">
      {#each toasts as toast (toast.id)}
        <div class="glass toast">
          <div class="toast-title">{toast.title}</div>
          <div class="toast-detail mono">{toast.detail}</div>
        </div>
      {/each}
    </div>

    <div class="controls-bar mono">
      {#if isSwinging}
        <span class="stance sprint">GRAPPLED · M2 / Shift Reel · Space Detach</span>
      {:else if activeWeapon === 'guitar'}
        <span class="stance sprint">GUITAR · Aim Pitch = Fret · M1 Strum · M2 Riff · Shift Power{guitarNote ? ` · [${guitarNote}]` : ''}</span>
      {:else if activeWeapon === 'phone'}
        <span class="stance sprint">REELS · M1 Next Reel · M2 Like ♥ · Reel #{reelIndex}</span>
      {:else if submerged}
        <span class="stance swim">SUBMERGED · SPACE Ascend · C Dive</span>
      {:else if inWater}
        <span class="stance swim">SWIMMING</span>
      {:else if isCrouching}
        <span class="stance stealth">CROUCHING (STEALTH)</span>
      {:else if isSprinting}
        <span class="stance sprint">SPRINTING</span>
      {/if}
      {#if !pointerLocked}
        <span class="click-hint">Click world to engage · 1-7 tools · E scan · Tab Atlas</span>
      {/if}
    </div>

    <!-- 7-Slot Hotbar -->
    <div class="hotbar">
      {#each WEAPONS as weapon}
        {@const active = activeWeapon === weapon.id}
        <button
          class="glass slot"
          class:active
          style="--w-accent: {weapon.accent}"
          onclick={() => onSelectWeapon(weapon.id)}
        >
          <span class="slot-num mono">{weapon.slot}</span>
          <div class="slot-name">{weapon.name}</div>
          {#if active && weaponCooldownFrac > 0}
            <div class="cd-bar" style="width: {weaponCooldownFrac * 100}%"></div>
          {/if}
        </button>
      {/each}
    </div>
  </div>
</div>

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
    flex-wrap: wrap;
  }

  .status-card {
    padding: 10px 14px;
    pointer-events: auto;
    min-width: 215px;
  }

  .biome-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
  }

  .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
  }

  .seed {
    margin-left: auto;
    font-size: 11px;
    color: var(--text-muted);
  }

  .coords {
    font-size: 11px;
    color: var(--text-muted);
    margin-top: 4px;
  }

  .time-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 6px;
  }

  .time-row input {
    width: 130px;
    accent-color: var(--accent);
    cursor: pointer;
  }

  .tiny {
    font-size: 10px;
    color: var(--text-muted);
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

  .hp-bar {
    height: 4px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.12);
    margin: 6px 0 4px;
    overflow: hidden;
  }

  .hp-fill {
    height: 100%;
    background: linear-gradient(90deg, #38e8d6, #6ef28b);
    transition: width 0.12s ease;
  }

  .target-tag.enraged .hp-fill {
    background: linear-gradient(90deg, #fb7185, #f59e56);
  }

  .target-meta {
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

  .hotbar {
    display: flex;
    gap: 8px;
    pointer-events: auto;
  }

  .slot {
    position: relative;
    min-width: 108px;
    padding: 9px 14px;
    text-align: left;
    cursor: pointer;
    overflow: hidden;
    transition: transform 0.1s ease, border-color 0.1s ease;
  }

  .slot:hover {
    border-color: var(--w-accent);
  }

  .slot.active {
    border-color: var(--w-accent);
    background: rgba(16, 28, 44, 0.88);
    transform: translateY(-2px);
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
  }

  .slot-num {
    position: absolute;
    top: 6px;
    right: 8px;
    font-size: 10px;
    color: var(--text-muted);
  }

  .slot-name {
    font-size: 13px;
    font-weight: 700;
    color: var(--text-main);
  }

  .cd-bar {
    position: absolute;
    left: 0;
    bottom: 0;
    height: 3px;
    background: var(--w-accent);
  }
</style>
