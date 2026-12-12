<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { initWebGpu } from '../engine/gpu';
  import { CreatureStudioRenderer } from '../engine/renderer';
  import { type BiomeId } from '../procgen/biomes';
  import { type CreatureGenome, generateSpeciesFromSeed } from '../procgen/genome';
  import { buildCreatureMesh } from '../procgen/meshBuilder';

  const BIOMES_LIST: BiomeId[] = ['meadow', 'forest', 'tidal', 'canyon', 'basalt'];

  let canvasEl: HTMLCanvasElement;
  let studio: CreatureStudioRenderer | null = null;
  let errorMsg = $state<string | null>(null);
  let baseSeed = $state(1001);
  let modeFilter = $state<'all' | 'land' | 'aquatic' | 'rare'>('all');
  let animSpeed = $state(2.8);
  let autoOrbit = $state(true);
  let orbitYaw = $state(0.58);
  let orbitPitch = $state(0.18);
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let rafId = 0;

  let specimens = $state<CreatureGenome[]>([]);

  function generateBatch(seed: number, filter: 'all' | 'land' | 'aquatic' | 'rare'): void {
    const list: CreatureGenome[] = [];
    for (let i = 0; i < 8; i++) {
      const s = (Math.imul(seed + i * 7919, 2654435761) ^ (i * 97531)) >>> 0;
      const biome = BIOMES_LIST[(seed + i) % BIOMES_LIST.length];
      const aquatic = filter === 'aquatic' ? true : filter === 'land' || filter === 'rare' ? false : i % 4 === 3;
      const forceAnomaly = filter === 'rare';
      list.push(generateSpeciesFromSeed(s, biome, aquatic, false, forceAnomaly));
    }
    specimens = list;
    studio?.setSpecimens(list.map((g) => ({ genome: g, mesh: buildCreatureMesh(g) })));
  }

  function randomize(): void {
    baseSeed = Math.floor(1 + Math.random() * 999999);
    generateBatch(baseSeed, modeFilter);
  }

  function cycleFilter(next: 'all' | 'land' | 'aquatic' | 'rare'): void {
    modeFilter = next;
    generateBatch(baseSeed, next);
  }

  onMount(async () => {
    try {
      const gpu = await initWebGpu();
      studio = new CreatureStudioRenderer(gpu, canvasEl);
      const params = new URLSearchParams(window.location.search);
      const rawSeed = Number(params.get('seed'));
      if (Number.isFinite(rawSeed) && rawSeed > 0) baseSeed = Math.floor(rawSeed);
      generateBatch(baseSeed, modeFilter);

      const onResize = () => {
        studio?.resize(window.innerWidth, window.innerHeight);
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.code === 'Space') {
          e.preventDefault();
          randomize();
        }
      };
      window.addEventListener('resize', onResize);
      window.addEventListener('keydown', onKey);

      const loop = (now: number) => {
        const t = now / 1000;
        if (autoOrbit && !dragging) {
          orbitYaw += 0.008;
        }
        studio?.renderGrid(4, 2, orbitYaw, orbitPitch, t, animSpeed);
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);

      return () => {
        window.removeEventListener('resize', onResize);
        window.removeEventListener('keydown', onKey);
      };
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  });

  onDestroy(() => {
    cancelAnimationFrame(rafId);
    studio?.destroy();
  });
</script>

<div class="studio-wrap">
  <canvas
    bind:this={canvasEl}
    class="studio-canvas"
    onmousedown={(e) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    }}
    onmousemove={(e) => {
      if (!dragging) return;
      orbitYaw -= (e.clientX - lastX) * 0.01;
      orbitPitch = Math.max(-0.85, Math.min(0.85, orbitPitch + (e.clientY - lastY) * 0.008));
      lastX = e.clientX;
      lastY = e.clientY;
    }}
    onmouseup={() => (dragging = false)}
    onmouseleave={() => (dragging = false)}
  ></canvas>

  <header class="studio-bar">
    <div class="brand">
      <strong>CREATURE RANDOMIZER STUDIO</strong>
      <span>Seed #{baseSeed} · Drag to orbit · Space to randomize</span>
    </div>
    <div class="controls">
      <button class:active={modeFilter === 'all'} onclick={() => cycleFilter('all')}>All</button>
      <button class:active={modeFilter === 'land'} onclick={() => cycleFilter('land')}>Land</button>
      <button class:active={modeFilter === 'aquatic'} onclick={() => cycleFilter('aquatic')}>Aquatic</button>
      <button class:active={modeFilter === 'rare'} onclick={() => cycleFilter('rare')}>Rare</button>
      <label class="slider">
        Gait {animSpeed.toFixed(1)}
        <input type="range" min="0" max="6" step="0.2" bind:value={animSpeed} />
      </label>
      <button class:active={autoOrbit} onclick={() => (autoOrbit = !autoOrbit)}>
        {autoOrbit ? 'Orbit On' : 'Orbit Paused'}
      </button>
      <button class="primary" onclick={randomize}>Randomize 8</button>
      <a class="back-btn" href="./">World View</a>
    </div>
  </header>

  <div class="grid-labels">
    {#each specimens as g}
      <div class="cell-label">
        <div class="cell-title">
          <strong>{g.commonName}</strong>
          <span>{g.bodyPlan === 'anomaly' ? `??? · ${g.temperament}` : `${g.bodyPlan} · ${g.coatType}`}</span>
        </div>
        <div class="cell-meta">
          <span>
            {g.bodyPlan === 'jelly'
              ? `${g.limbPairs * 2} tentacles`
              : `${g.limbPairs * 2} legs (${g.jointStyle})`}
          </span>
          {#if g.hasArms}<span>arms</span>{/if}
          <span>{g.eyeCount === 0 ? 'eyeless' : `${g.eyeCount} ${g.eyeStyle} eyes`}</span>
          {#if g.mouthType !== 'none'}<span>{g.mouthType}</span>{/if}
          {#if g.pinnaType !== 'none'}<span>{g.pinnaType} pinnae</span>{/if}
          {#if g.finWingSize > 0}<span>wings</span>{/if}
          {#if g.hornCount > 0}<span>{g.hornCount} horn{g.hornCount > 1 ? 's' : ''}</span>{/if}
        </div>
      </div>
    {/each}
  </div>

  {#if errorMsg}
    <div class="studio-error">{errorMsg}</div>
  {/if}
</div>

<style>
  .studio-wrap {
    position: fixed;
    inset: 0;
    background: #0b131d;
    color: #e6f0f8;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    overflow: hidden;
  }

  .studio-canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
    cursor: grab;
  }

  .studio-bar {
    position: relative;
    z-index: 5;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 8px 14px;
    background: rgba(10, 18, 28, 0.78);
    border-bottom: 1px solid rgba(120, 190, 220, 0.2);
    font-size: 12px;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .brand span {
    opacity: 0.7;
    font-size: 11px;
  }

  .controls {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  button,
  .back-btn {
    background: rgba(25, 42, 60, 0.85);
    color: #dbeaf5;
    border: 1px solid rgba(130, 190, 220, 0.28);
    padding: 5px 10px;
    border-radius: 6px;
    cursor: pointer;
    font: inherit;
    font-size: 11px;
    text-decoration: none;
  }

  button.active {
    border-color: #4be4c8;
    color: #4be4c8;
  }

  button.primary {
    background: #176c64;
    border-color: #4be4c8;
    color: #ffffff;
    font-weight: 700;
  }

  .slider {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    opacity: 0.9;
  }

  .slider input {
    width: 72px;
  }

  .grid-labels {
    position: absolute;
    inset: 0;
    pointer-events: none;
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    grid-template-rows: repeat(2, 1fr);
  }

  .cell-label {
    border: 1px solid rgba(120, 185, 220, 0.12);
    padding: 46px 10px 8px;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 2px;
  }

  .cell-title {
    display: flex;
    justify-content: space-between;
    font-size: 12px;
    text-shadow: 0 1px 4px #000;
  }

  .cell-title span {
    opacity: 0.75;
    font-size: 10px;
  }

  .cell-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    font-size: 10px;
    opacity: 0.85;
  }

  .cell-meta span {
    background: rgba(8, 16, 25, 0.65);
    border: 1px solid rgba(120, 190, 220, 0.18);
    border-radius: 4px;
    padding: 1px 5px;
  }

  .studio-error {
    position: absolute;
    top: 52px;
    left: 16px;
    background: #5c1922;
    padding: 8px 12px;
    border-radius: 6px;
  }
</style>
