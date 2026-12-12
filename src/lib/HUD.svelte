<script lang="ts">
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
    totalSpecies: number;
    target: { creature: CreatureEntity; distance: number } | null;
    targetEntry: CatalogEntry | null;
    scanProgress: number;
    isCrouching: boolean;
    isSprinting: boolean;
    muted: boolean;
    pointerLocked: boolean;
    toasts: ToastMessage[];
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
    totalSpecies,
    target,
    targetEntry,
    scanProgress,
    isCrouching,
    isSprinting,
    muted,
    pointerLocked,
    toasts,
    onOpenGuide,
    onToggleMute,
    onShareCoords,
    onRandomSeed,
    onSetTimeOfDay,
  }: Props = $props();

  const biome = $derived(BIOMES[biomeId]);
  const timeLabel = $derived.by(() => {
    const t = ((timeOfDay % 1) + 1) % 1;
    if (t < 0.14 || t > 0.88) return 'Dawn';
    if (t < 0.44) return 'Day';
    if (t < 0.58) return 'Dusk';
    return 'Night';
  });
</script>

<div class="hud">
  <div class="top-row">
    <div class="glass status-card">
      <div class="biome-row">
        <span class="dot" style="background: {biome.accentColor}"></span>
        <strong>{biome.name}</strong>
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
        Field Atlas <span class="mono badge">{discoveredCount}/{totalSpecies}</span> <span class="key mono">Tab</span>
      </button>
      <button class="glass action-btn" onclick={onShareCoords}>Copy Coords</button>
      <button class="glass action-btn" onclick={onRandomSeed}>New Seed</button>
      <button class="glass action-btn" onclick={onToggleMute} title="Toggle audio (M)">
        {muted ? 'Audio Off' : 'Audio On'}
      </button>
    </div>
  </div>

  <!-- Center Scanner Reticle -->
  <div class="reticle-wrap">
    <div class="reticle" class:targeted={Boolean(target)} class:scanning={scanProgress > 0.01}>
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
      <div class="glass target-tag">
        <div class="target-title">
          <span>{known ? targetEntry?.customName || g.commonName : '??? Uncatalogued Specimen'}</span>
          <span class="mono dist">{target.distance.toFixed(1)}m</span>
        </div>
        <div class="target-meta mono">
          <span class="beh-pill">{target.creature.behavior}</span>
          <span>{g.temperament}</span>
          {#if known && targetEntry}
            <span>· {targetEntry.observedBehaviors.length}/{g.observableBehaviors.length} behaviors</span>
          {:else}
            <span class="prompt">Hold [E] or Click to Scan</span>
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
      {#if isCrouching}
        <span class="stance stealth">CROUCHING (STEALTH)</span>
      {:else if isSprinting}
        <span class="stance sprint">SPRINTING</span>
      {/if}
      {#if !pointerLocked}
        <span class="click-hint">Click world to look around · WASD move · Space jump · C crouch · E/Click scan · Tab Atlas</span>
      {/if}
    </div>
  </div>
</div>

<style>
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
    width: 44px;
    height: 44px;
    transition: transform 0.14s ease;
  }

  .reticle.targeted {
    transform: scale(1.22);
  }

  .ring {
    width: 100%;
    height: 100%;
    transform: rotate(-90deg);
  }

  .ring-bg {
    fill: none;
    stroke: rgba(235, 245, 255, 0.28);
    stroke-width: 1.5;
  }

  .reticle.targeted .ring-bg {
    stroke: rgba(56, 232, 214, 0.72);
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
    background: rgba(255, 255, 255, 0.85);
    transform: translate(-50%, -50%);
  }

  .target-tag {
    padding: 8px 13px;
    min-width: 240px;
    text-align: center;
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
    font-size: 11px;
    color: var(--text-muted);
    margin-top: 4px;
    display: flex;
    justify-content: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .beh-pill {
    color: #9ff8ca;
    text-transform: capitalize;
  }

  .prompt {
    color: var(--accent);
  }

  .bottom-row {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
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
</style>
