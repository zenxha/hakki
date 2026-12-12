<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { bioSynth } from './audio/bioSynth';
  import { initWebGpu } from './engine/gpu';
  import { WorldRenderer } from './engine/renderer';
  import { EcosystemSim, type TargetHit } from './game/ecosystem';
  import {
    type CatalogEntry,
    loadCatalog,
    recordObservedBehavior,
    recordSpeciesDiscovery,
    updateEntryMeta,
  } from './game/storage';
  import FieldGuide from './lib/FieldGuide.svelte';
  import HUD, { type ToastMessage } from './lib/HUD.svelte';
  import { type BiomeId, findSpawnPoint, sampleTerrain, WATER_LEVEL } from './procgen/biomes';

  let canvasEl: HTMLCanvasElement;
  let renderer = $state<WorldRenderer | null>(null);
  let sim = $state<EcosystemSim | null>(null);
  let gpuError = $state<string | null>(null);

  // World & UI state
  let worldSeed = $state(4217);
  let started = $state(false);
  let guideOpen = $state(false);
  let pointerLocked = $state(false);
  let muted = $state(false);
  let timeOfDay = $state(0.24); // Starts in crisp morning/daylight

  let currentBiome = $state<BiomeId>('meadow');
  let playerCoords = $state({ x: 0, z: 0 });
  let isCrouching = $state(false);
  let isSprinting = $state(false);

  let catalog = $state<Record<string, CatalogEntry>>(loadCatalog());
  let currentTarget = $state<TargetHit | null>(null);
  let scanProgress = $state(0);
  let toasts = $state<ToastMessage[]>([]);

  // Player physics / camera state (non-reactive hot loop state)
  const playerPos = { x: 0, y: 8, z: 0 };
  let velY = 0;
  let grounded = true;
  let yaw = 0.35;
  let pitch = -0.08;
  let eyeHeight = 2.1;

  const keys = new Set<string>();
  let mouseDownScan = false;
  let draggingLook = false;
  let dragLastX = 0;
  let dragLastY = 0;
  let lastScanTargetUid = -1;
  let lastPingStep = 0;
  let toastSeq = 1;
  let rafId = 0;

  const discoveredCount = $derived(
    sim ? sim.speciesCatalog.filter((s) => Boolean(catalog[s.id])).length : 0,
  );
  const totalSpecies = $derived(sim ? sim.speciesCatalog.length : 12);
  const targetEntry = $derived(
    currentTarget ? catalog[currentTarget.creature.genome.id] ?? null : null,
  );

  function pushToast(title: string, detail: string): void {
    const id = toastSeq++;
    toasts = [...toasts.slice(-2), { id, title, detail }];
    setTimeout(() => {
      toasts = toasts.filter((t) => t.id !== id);
    }, 3400);
  }

  function parseInitialUrl(): { seed: number; x: number | null; z: number | null } {
    const params = new URLSearchParams(window.location.search);
    const rawSeed = Number(params.get('seed'));
    const seed = Number.isFinite(rawSeed) && rawSeed > 0 ? Math.floor(rawSeed) : 4217;
    const rawX = params.get('x');
    const rawZ = params.get('z');
    const x = rawX !== null && Number.isFinite(Number(rawX)) ? Number(rawX) : null;
    const z = rawZ !== null && Number.isFinite(Number(rawZ)) ? Number(rawZ) : null;
    return { seed, x, z };
  }

  function placePlayer(seed: number, x: number | null, z: number | null): void {
    if (x !== null && z !== null) {
      const s = sampleTerrain(x, z, seed);
      playerPos.x = x;
      playerPos.z = z;
      playerPos.y = Math.max(WATER_LEVEL + 1.5, s.height) + eyeHeight;
    } else {
      const spawn = findSpawnPoint(seed);
      playerPos.x = spawn.x;
      playerPos.y = spawn.y + eyeHeight;
      playerPos.z = spawn.z;
    }
    velY = 0;
    grounded = true;
  }

  function applyWorldSeed(newSeed: number): void {
    worldSeed = newSeed;
    const spawn = findSpawnPoint(newSeed);
    placePlayer(newSeed, spawn.x, spawn.z);
    const nextSim = new EcosystemSim(newSeed, { x: playerPos.x, z: playerPos.z });
    sim = nextSim;
    renderer?.setWorldSeed(newSeed, nextSim);

    const url = new URL(window.location.href);
    url.searchParams.set('seed', String(newSeed));
    url.searchParams.delete('x');
    url.searchParams.delete('z');
    window.history.replaceState({}, '', url);

    pushToast(`Entered World #${newSeed}`, 'New procedural biomes and species generated');
  }

  onMount(async () => {
    const initial = parseInitialUrl();
    worldSeed = initial.seed;
    placePlayer(initial.seed, initial.x, initial.z);

    try {
      const gpu = await initWebGpu();
      const ecosystem = new EcosystemSim(initial.seed, { x: playerPos.x, z: playerPos.z });
      const worldRenderer = new WorldRenderer(gpu, canvasEl, initial.seed, ecosystem);
      sim = ecosystem;
      renderer = worldRenderer;

      const onResize = () => {
        worldRenderer.resize(window.innerWidth, window.innerHeight);
      };
      window.addEventListener('resize', onResize);

      let lastTime = performance.now();
      let hudUpdateAccum = 0;

      const tick = (now: number) => {
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;
        const elapsed = now / 1000;

        // Gentle automatic sky drift (very slow, 1 full day every ~8 minutes)
        timeOfDay = (timeOfDay + dt * 0.002) % 1;

        // Movement
        const canControl = started && !guideOpen;
        const sprint = canControl && (keys.has('ShiftLeft') || keys.has('ShiftRight')) && !isCrouching;
        isSprinting = sprint;

        const targetEye = isCrouching ? 1.25 : 2.1;
        eyeHeight += (targetEye - eyeHeight) * Math.min(1, dt * 10);

        let moveForward = 0;
        let moveRight = 0;
        if (canControl) {
          if (keys.has('KeyW') || keys.has('ArrowUp')) moveForward += 1;
          if (keys.has('KeyS') || keys.has('ArrowDown')) moveForward -= 1;
          if (keys.has('KeyD') || keys.has('ArrowRight')) moveRight += 1;
          if (keys.has('KeyA') || keys.has('ArrowLeft')) moveRight -= 1;
        }

        const moveLen = Math.hypot(moveForward, moveRight);
        const speed = isCrouching ? 4.4 : sprint ? 14.5 : 8.4;
        let playerSpeed = 0;

        if (moveLen > 0) {
          const nf = moveForward / moveLen;
          const nr = moveRight / moveLen;
          const fx = Math.sin(yaw);
          const fz = Math.cos(yaw);
          const rx = -Math.cos(yaw);
          const rz = Math.sin(yaw);

          playerPos.x += (fx * nf + rx * nr) * speed * dt;
          playerPos.z += (fz * nf + rz * nr) * speed * dt;
          playerSpeed = speed;
        }

        const terrain = sampleTerrain(playerPos.x, playerPos.z, worldSeed);
        const floorY = Math.max(WATER_LEVEL - 0.5, terrain.height) + eyeHeight;

        if (canControl && keys.has('Space') && grounded) {
          velY = 8.4;
          grounded = false;
        }

        velY -= 22.0 * dt;
        playerPos.y += velY * dt;
        if (playerPos.y <= floorY) {
          playerPos.y = floorY;
          velY = 0;
          grounded = true;
        }

        // Update ecosystem
        ecosystem.update(dt, elapsed, { x: playerPos.x, y: playerPos.y - eyeHeight, z: playerPos.z }, playerSpeed, isCrouching);

        // Scanner raycast
        const cp = Math.cos(pitch);
        const sp = Math.sin(pitch);
        const sy = Math.sin(yaw);
        const cy = Math.cos(yaw);
        const camForward: [number, number, number] = [sy * cp, sp, cy * cp];
        const hit = canControl
          ? ecosystem.findTargetInSight([playerPos.x, playerPos.y, playerPos.z], camForward, 42)
          : null;

        currentTarget = hit;

        if (hit) {
          const c = hit.creature;
          c.scanHighlight = 1.0;

          // Auto-log newly witnessed behavior if species already catalogued
          if (catalog[c.genome.id]) {
            const obs = recordObservedBehavior(catalog, c.genome.id, c.behavior);
            if (obs.added) {
              catalog = obs.catalog;
              pushToast(
                `Behavior Observed: ${c.behavior}`,
                `${catalog[c.genome.id].customName || c.genome.commonName}`,
              );
            }
          }

          const scanningInput = keys.has('KeyE') || (pointerLocked && mouseDownScan);
          if (scanningInput) {
            if (c.uid !== lastScanTargetUid) {
              lastScanTargetUid = c.uid;
              scanProgress = 0;
              lastPingStep = 0;
            }
            scanProgress = Math.min(1, scanProgress + dt * 0.92);
            const step = Math.floor(scanProgress * 6);
            if (step > lastPingStep && scanProgress < 1) {
              lastPingStep = step;
              bioSynth.playScanPing(scanProgress);
            }
            if (scanProgress >= 1) {
              const res = recordSpeciesDiscovery(catalog, c.genome, c.x, c.z, c.behavior);
              catalog = res.catalog;
              if (res.isNewSpecies) {
                bioSynth.playDiscoveryChime();
                setTimeout(() => bioSynth.playCreatureCry(c.genome.vocal, 0.2), 260);
                pushToast(
                  `New Species Catalogued: ${c.genome.commonName}`,
                  `${c.genome.binomial} · ${c.behavior}`,
                );
              } else {
                bioSynth.playCreatureCry(c.genome.vocal, 0.18);
                pushToast(
                  `Rescanned ${catalog[c.genome.id].customName || c.genome.commonName}`,
                  res.newBehavior ? `Logged behavior: ${res.newBehavior}` : `Sighting #${catalog[c.genome.id].sightings}`,
                );
              }
              c.callPulse = 1.0;
              scanProgress = 0;
              lastScanTargetUid = -1;
              mouseDownScan = false;
            }
          } else {
            scanProgress = Math.max(0, scanProgress - dt * 2.2);
          }
        } else {
          scanProgress = Math.max(0, scanProgress - dt * 2.8);
          lastScanTargetUid = -1;
        }

        // Throttle reactive HUD coordinates/biome updates (~8Hz)
        hudUpdateAccum += dt;
        if (hudUpdateAccum > 0.12) {
          hudUpdateAccum = 0;
          currentBiome = terrain.biome;
          playerCoords = { x: playerPos.x, z: playerPos.z };
        }

        // Render frame
        const fogTint =
          terrain.biome === 'tidal'
            ? ([0.44, 0.7, 0.76] as [number, number, number])
            : terrain.biome === 'meadow'
              ? ([0.46, 0.66, 0.62] as [number, number, number])
              : terrain.biome === 'canyon'
                ? ([0.76, 0.62, 0.5] as [number, number, number])
                : ([0.42, 0.46, 0.62] as [number, number, number]);

        worldRenderer.render(
          [playerPos.x, playerPos.y, playerPos.z],
          yaw,
          pitch,
          elapsed,
          dt,
          timeOfDay,
          fogTint,
          ecosystem,
        );

        rafId = requestAnimationFrame(tick);
      };

      rafId = requestAnimationFrame(tick);
    } catch (err) {
      gpuError = err instanceof Error ? err.message : String(err);
    }
  });

  onDestroy(() => {
    cancelAnimationFrame(rafId);
    renderer?.destroy();
  });

  function enterWorld(): void {
    bioSynth.unlock();
    started = true;
    guideOpen = false;
    canvasEl?.requestPointerLock?.();
  }

  function toggleGuide(): void {
    if (!started) return;
    guideOpen = !guideOpen;
    if (guideOpen && document.pointerLockElement) {
      document.exitPointerLock();
    }
  }

  function toggleMute(): void {
    muted = !muted;
    bioSynth.setMuted(muted);
  }

  async function shareCurrentCoords(): Promise<void> {
    const url = new URL(window.location.href);
    url.searchParams.set('seed', String(worldSeed));
    url.searchParams.set('x', String(Math.round(playerPos.x)));
    url.searchParams.set('z', String(Math.round(playerPos.z)));
    try {
      await navigator.clipboard.writeText(url.toString());
      pushToast('Coordinate Link Copied', `Seed #${worldSeed} @ X:${Math.round(playerPos.x)}, Z:${Math.round(playerPos.z)}`);
    } catch {
      pushToast('Share URL Updated', url.search);
    }
    window.history.replaceState({}, '', url);
  }

  function handleRandomSeed(): void {
    const nextSeed = Math.floor(1000 + Math.random() * 90000);
    applyWorldSeed(nextSeed);
  }

  function handleKeyDown(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
      if (e.key === 'Escape') {
        (e.target as HTMLElement).blur();
      }
      return;
    }

    if (e.code === 'Tab' || e.code === 'KeyF') {
      e.preventDefault();
      toggleGuide();
      return;
    }

    if (e.code === 'Escape' && guideOpen) {
      guideOpen = false;
      return;
    }

    if (e.code === 'KeyM') {
      toggleMute();
      return;
    }

    if (e.code === 'KeyC' && started && !guideOpen && !e.repeat) {
      isCrouching = !isCrouching;
    }

    keys.add(e.code);
  }

  function handleKeyUp(e: KeyboardEvent): void {
    keys.delete(e.code);
  }

  function handlePointerLockChange(): void {
    pointerLocked = document.pointerLockElement === canvasEl;
    if (!pointerLocked) {
      mouseDownScan = false;
    }
  }

  function handleMouseMove(e: MouseEvent): void {
    if (!started || guideOpen) return;
    if (pointerLocked) {
      yaw -= e.movementX * 0.0022;
      pitch = Math.max(-1.35, Math.min(1.35, pitch - e.movementY * 0.0022));
    } else if (draggingLook) {
      const dx = e.clientX - dragLastX;
      const dy = e.clientY - dragLastY;
      dragLastX = e.clientX;
      dragLastY = e.clientY;
      yaw -= dx * 0.004;
      pitch = Math.max(-1.35, Math.min(1.35, pitch - dy * 0.004));
    }
  }

  function handleCanvasMouseDown(e: MouseEvent): void {
    if (!started || guideOpen) return;
    bioSynth.unlock();
    if (e.button === 0) {
      if (pointerLocked) {
        mouseDownScan = true;
      } else {
        draggingLook = true;
        dragLastX = e.clientX;
        dragLastY = e.clientY;
        canvasEl?.requestPointerLock?.();
      }
    }
  }

  function handleMouseUp(): void {
    mouseDownScan = false;
    draggingLook = false;
  }

  function handleUpdateEntry(speciesId: string, customName: string, notes: string): void {
    catalog = updateEntryMeta(catalog, speciesId, customName, notes);
  }
</script>

<svelte:window
  onkeydown={handleKeyDown}
  onkeyup={handleKeyUp}
  onmousemove={handleMouseMove}
  onmouseup={handleMouseUp}
/>

<svelte:document onpointerlockchange={handlePointerLockChange} />

<canvas bind:this={canvasEl} class="world-canvas" onmousedown={handleCanvasMouseDown}></canvas>

{#if gpuError}
  <div class="center-modal">
    <div class="welcome-card">
      <div class="eyebrow mono">WEBGPU UNAVAILABLE</div>
      <h1>Graphics Initialization Failed</h1>
      <p>{gpuError}</p>
    </div>
  </div>
{:else if !started}
  <div class="center-modal">
    <div class="welcome-card">
      <div class="eyebrow mono">ZERO-ASSET WEBGPU XENOBIOLOGY SANDBOX // SEED #{worldSeed}</div>
      <h1>Hakki Field Atlas</h1>
      <p>
        Explore an infinite, shader-generated 3D world teeming with procedural creatures. Observe their
        biome adaptations, scan them to build your 3D Field Atlas, and hear their synthesized retro bio-cries.
      </p>
      <div class="controls-grid mono">
        <div><strong>WASD</strong> Move</div>
        <div><strong>Shift</strong> Sprint</div>
        <div><strong>C</strong> Crouch / Stealth</div>
        <div><strong>Hold E / Click</strong> Scan Creature</div>
        <div><strong>Tab / F</strong> Open Field Atlas</div>
        <div><strong>M</strong> Mute Audio</div>
      </div>
      <button class="enter-btn" onclick={enterWorld}>Enter World</button>
    </div>
  </div>
{:else}
  <HUD
    biomeId={currentBiome}
    coords={playerCoords}
    {worldSeed}
    {timeOfDay}
    {discoveredCount}
    {totalSpecies}
    target={currentTarget}
    {targetEntry}
    {scanProgress}
    {isCrouching}
    {isSprinting}
    {muted}
    {pointerLocked}
    {toasts}
    onOpenGuide={toggleGuide}
    onToggleMute={toggleMute}
    onShareCoords={shareCurrentCoords}
    onRandomSeed={handleRandomSeed}
    onSetTimeOfDay={(v) => (timeOfDay = v)}
  />
{/if}

{#if guideOpen && sim && renderer}
  <FieldGuide
    speciesCatalog={sim.speciesCatalog}
    speciesMeshes={sim.speciesMeshes}
    {catalog}
    {worldSeed}
    {renderer}
    onClose={() => (guideOpen = false)}
    onUpdateEntry={handleUpdateEntry}
  />
{/if}

<style>
  .world-canvas {
    display: block;
    width: 100%;
    height: 100%;
  }

  .center-modal {
    position: fixed;
    inset: 0;
    display: grid;
    place-items: center;
    padding: 24px;
    background: rgba(5, 9, 16, 0.56);
    backdrop-filter: blur(6px);
    z-index: 25;
  }

  .welcome-card {
    width: min(560px, 100%);
    background: var(--bg-panel);
    border: 1px solid var(--border-subtle);
    border-radius: 18px;
    padding: 28px;
    box-shadow: 0 28px 80px rgba(0, 0, 0, 0.6);
  }

  .eyebrow {
    font-size: 11px;
    color: var(--accent);
    letter-spacing: 0.08em;
  }

  h1 {
    margin: 8px 0 12px;
    font-size: 32px;
    letter-spacing: -0.02em;
  }

  p {
    margin: 0 0 18px;
    color: var(--text-muted);
    line-height: 1.55;
    font-size: 14px;
  }

  .controls-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px 14px;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid var(--border-subtle);
    border-radius: 12px;
    padding: 12px 14px;
    font-size: 12px;
    color: var(--text-muted);
    margin-bottom: 20px;
  }

  .controls-grid strong {
    color: var(--text-main);
  }

  .enter-btn {
    width: 100%;
    padding: 13px 18px;
    border-radius: 10px;
    border: 1px solid var(--accent);
    background: linear-gradient(135deg, rgba(56, 232, 214, 0.25), rgba(56, 150, 232, 0.2));
    color: #e8fffc;
    font-weight: 700;
    font-size: 15px;
    cursor: pointer;
  }

  .enter-btn:hover {
    background: linear-gradient(135deg, rgba(56, 232, 214, 0.36), rgba(56, 150, 232, 0.3));
  }
</style>
