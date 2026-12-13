<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { bioSynth } from './audio/bioSynth';
  import { getActiveTreeColliders, raycastCrystals, resolveTreeCollisions } from './engine/floraMesh';
  import { initWebGpu } from './engine/gpu';
  import { WorldRenderer } from './engine/renderer';
  import { CombatManager, NUKE_TIERS, WEAPONS, type WeaponId } from './game/combat';
  import {
    addItemToInventory,
    canAddItemToInventory,
    HOTBAR_SIZE,
    type InventorySlot,
    isToolWeapon,
    loadInventory,
    moveOrSwapSlots,
    saveInventory,
  } from './game/inventory';
  import type { PhoneAppId } from './game/phoneScreen';
  import { EcosystemSim, type TargetHit } from './game/ecosystem';
  import { stepPlayerTerrainCollision } from './game/playerCollision';
  import {
    type CatalogEntry,
    loadCatalog,
    recordSpeciesDiscovery,
    updateEntryMeta,
  } from './game/storage';
  import FieldGuide, { type GuideTab } from './lib/FieldGuide.svelte';
  import HUD, { type ToastMessage } from './lib/HUD.svelte';
  import {
    BIOMES,
    type BiomeId,
    findSpawnPoint,
    sampleBlendedFogTint,
    sampleTerrain,
    WATER_LEVEL,
  } from './procgen/biomes';

  let canvasEl: HTMLCanvasElement;
  let renderer = $state<WorldRenderer | null>(null);
  let sim = $state<EcosystemSim | null>(null);
  let gpuError = $state<string | null>(null);

  const combat = new CombatManager();

  // World & UI state
  let worldSeed = $state(4217);
  let started = $state(false);
  let guideOpen = $state(false);
  let guideTab = $state<GuideTab>('atlas');
  let escapeOpen = $state(false);
  let pointerLocked = $state(false);
  let muted = $state(false);
  let audioVolume = $state(bioSynth.getVolume());
  let renderDistance = $state<number>((() => {
    try {
      const saved = Number(localStorage.getItem('hakki_render_distance'));
      if (Number.isInteger(saved) && saved >= 1 && saved <= 4) return saved;
    } catch {
      // Ignore storage access errors
    }
    return 1;
  })());
  let timeOfDay = $state(0.24);

  let currentBiome = $state<BiomeId>('meadow');
  let playerCoords = $state({ x: 0, z: 0 });
  let isCrouching = $state(false);
  let isSprinting = $state(false);
  let isSwinging = $state(false);
  let inWater = $state(false);
  let submerged = $state(false);
  let damageFlash = $state(0);

  // 40-slot inventory (0..9 = 10 square hotbar slots, 10..39 = 30 bag slots) + Phone pseudo-item [F]
  let inventorySlots = $state<Array<InventorySlot | null>>(loadInventory());
  let selectedHotbarIndex = $state(0);
  let phoneActive = $state(false);
  const hotbarSlots = $derived(inventorySlots.slice(0, HOTBAR_SIZE));
  const activeWeapon = $derived.by<WeaponId>(() => {
    if (phoneActive) return 'phone';
    const slot = inventorySlots[selectedHotbarIndex];
    if (!slot) return 'none';
    return isToolWeapon(slot.itemId) ? slot.itemId : 'none';
  });

  let weaponCooldownFrac = $state(0);
  let isZooming = $state(false);
  let guitarNote = $state('');
  let reelIndex = $state(1);
  let phoneApp = $state<PhoneAppId>('home');
  let phoneHomeIndex = $state(0);
  let mapZoomIdx = $state(0);
  let clockEditing = $state(false);
  let lanternPlacedDist = $state<number | null>(null);

  let miningProgress = $state(0);
  let miningTargetDist = $state<number | null>(null);
  let nukeState = $state<'idle' | 'targeting' | 'inbound'>('idle');
  let nukeTierLabel = $state(combat.getCurrentNukeTier().label);
  let nukeCraterRadius = $state(combat.getCurrentNukeTier().craterRadius);
  let nukeTargetDist = $state<number | null>(null);
  let nukeFlash = $state(0);
  let impactFrameMode = $state<'none' | 'invert' | 'bw' | 'ember'>('none');

  let catalog = $state<Record<string, CatalogEntry>>(loadCatalog());
  let currentTarget = $state<TargetHit | null>(null);
  let scanProgress = $state(0);
  let toasts = $state<ToastMessage[]>([]);

  // Player physics / camera state
  const playerPos = { x: 0, y: 8, z: 0 };
  let velX = 0;
  let velY = 0;
  let velZ = 0;
  let grounded = true;
  let yaw = 0.35;
  let pitch = -0.08;
  let eyeHeight = 2.1;
  let fovDeg = 68;
  let screenShake = 0;
  let wasInWater = false;

  const keys = new Set<string>();
  let mouseDownPrimary = false;
  let mouseDownSecondary = false;
  let draggingLook = false;
  let dragLastX = 0;
  let dragLastY = 0;
  let lastScanTargetUid = -1;
  let lastPingStep = 0;
  let lastMiningCrystalId = '';
  let miningSwingAccum = 0;
  let toastSeq = 1;
  let rafId = 0;
  let latestTime = 0;
  let escapeBlend = 0;
  let wasPointerLocked = false;
  let suppressAutoEscapeOnce = false;
  let pointerUnlockedAt = 0;
  let resumeGuardUntil = 0;
  let escapeOpenedAt = 0;
  let autoEscapeTimer: ReturnType<typeof setTimeout> | null = null;

  function syncPhoneUi(): void {
    phoneApp = combat.phoneApp;
    phoneHomeIndex = combat.phoneHomeIndex;
    mapZoomIdx = combat.mapZoomIdx;
    clockEditing = combat.clockEditing;
  }

  const discoveredCount = $derived(Object.keys(catalog).length);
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
    velX = 0;
    velY = 0;
    velZ = 0;
    grounded = true;
  }

  function applyWorldSeed(newSeed: number): void {
    worldSeed = newSeed;
    const spawn = findSpawnPoint(newSeed);
    placePlayer(newSeed, spawn.x, spawn.z);
    const nextSim = new EcosystemSim(newSeed, { x: playerPos.x, z: playerPos.z }, timeOfDay);
    sim = nextSim;
    combat.projectiles = [];
    combat.fx = [];
    combat.grappleHook = null;
    combat.placedLantern = null;
    combat.nukeTarget = null;
    combat.nukeDrop = null;
    combat.nukeFlash = 0;
    combat.nukeSkyDarken = 0;
    combat.impactFrameTimer = 0;
    lanternPlacedDist = null;
    miningProgress = 0;
    miningTargetDist = null;
    lastMiningCrystalId = '';
    nukeState = 'idle';
    nukeTargetDist = null;
    nukeFlash = 0;
    impactFrameMode = 'none';
    isSwinging = false;
    guitarNote = '';
    combat.reelFeed.clear();
    combat.phoneScreen.invalidateMap();
    combat.clockEditing = false;
    combat.phoneScreenForce = true;
    combat.reelIndex = 1;
    reelIndex = 1;
    syncPhoneUi();
    currentTarget = null;
    scanProgress = 0;
    lastScanTargetUid = -1;
    lastPingStep = 0;
    wasInWater = false;
    renderer?.setWorldSeed(newSeed, nextSim);

    const url = new URL(window.location.href);
    url.searchParams.set('seed', String(newSeed));
    url.searchParams.delete('x');
    url.searchParams.delete('z');
    window.history.replaceState({}, '', url);
  }

  onMount(async () => {
    const initial = parseInitialUrl();
    worldSeed = initial.seed;
    placePlayer(initial.seed, initial.x, initial.z);

    try {
      const gpu = await initWebGpu();
      const ecosystem = new EcosystemSim(initial.seed, { x: playerPos.x, z: playerPos.z }, timeOfDay);
      const worldRenderer = new WorldRenderer(gpu, canvasEl, initial.seed, ecosystem);
      worldRenderer.setRenderDistance(renderDistance);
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
        latestTime = elapsed;

        const canControl = started && !guideOpen && !escapeOpen;
        if (canControl && activeWeapon === 'phone' && combat.phoneApp === 'clock' && combat.clockEditing) {
          if (mouseDownPrimary) {
            timeOfDay = (timeOfDay - dt * 0.28 + 1) % 1;
            combat.phoneScreenForce = true;
          } else if (mouseDownSecondary) {
            timeOfDay = (timeOfDay + dt * 0.28) % 1;
            combat.phoneScreenForce = true;
          }
        } else if (!escapeOpen && !guideOpen) {
          timeOfDay = (timeOfDay + dt * 0.002) % 1;
        }
        escapeBlend += ((escapeOpen ? 1 : 0) - escapeBlend) * Math.min(1, dt * 13);
        damageFlash = Math.max(0, damageFlash - dt * 2.2);
        screenShake = Math.max(0, screenShake - dt * 2.8);
        const zoomActive = canControl && activeWeapon === 'magnifier' && (mouseDownSecondary || keys.has('KeyV'));
        isZooming = zoomActive;
        const targetFov = zoomActive ? 32 : 68;
        fovDeg += (targetFov - fovDeg) * Math.min(1, dt * 12);

        const sprint = canControl && (keys.has('ShiftLeft') || keys.has('ShiftRight')) && !isCrouching;
        isSprinting = sprint;

        // Check water state with depth hysteresis so shoreline crossings don't snap
        const terrainBefore = sampleTerrain(playerPos.x, playerPos.z, worldSeed);
        const feetY = playerPos.y - eyeHeight;
        const waterDepth = WATER_LEVEL - terrainBefore.height;
        const currentlyInWater = wasInWater
          ? (waterDepth > 0.72 || feetY < WATER_LEVEL - 0.35) && feetY < WATER_LEVEL - 0.15
          : (waterDepth > 0.92 || feetY < WATER_LEVEL - 0.75) && feetY < WATER_LEVEL - 0.55;
        const currentlySubmerged = playerPos.y < WATER_LEVEL;
        inWater = currentlyInWater;
        submerged = currentlySubmerged;

        if (currentlyInWater !== wasInWater) {
          bioSynth.playWaterSplash(currentlyInWater);
          if (wasInWater && !currentlyInWater && canControl && keys.has('Space') && velY > 0.4) {
            velY = Math.max(velY, 6.4);
          }
          wasInWater = currentlyInWater;
        }

        const targetEye = isCrouching && !currentlyInWater ? 1.25 : 2.1;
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
        let playerSpeed = 0;

        const hook = combat.grappleHook;
        let detachedThisFrame = false;
        if (hook?.active && hook.phase !== 'retracting') {
          if (mouseDownPrimary) {
            hook.holdTime += dt;
            if (hook.holdTime > 0.22) hook.heldPastTap = true;
          } else if (hook.heldPastTap) {
            releaseGrapple();
          }

          if (combat.grappleHook && combat.grappleHook.phase === 'latched' && canControl && keys.has('Space')) {
            releaseGrapple();
            detachedThisFrame = true;
          }
        }
        const swingingNow = combat.grappleHook?.phase === 'latched';
        isSwinging = swingingNow;

        if (currentlyInWater && !swingingNow) {
          // Unified momentum entry + 3D swim propulsion + realistic fluid drag
          const swimSpeed = sprint ? 10.2 : 6.6;
          if (moveLen > 0) {
            const nf = moveForward / moveLen;
            const nr = moveRight / moveLen;
            const cp = Math.cos(pitch);
            const sp = Math.sin(pitch);
            const fx = Math.sin(yaw) * (currentlySubmerged ? cp : 1);
            const fy = currentlySubmerged ? sp : 0;
            const fz = Math.cos(yaw) * (currentlySubmerged ? cp : 1);
            const rx = -Math.cos(yaw);
            const rz = Math.sin(yaw);

            velX += (fx * nf + rx * nr) * swimSpeed * 3.8 * dt;
            velY += fy * nf * swimSpeed * 3.6 * dt;
            velZ += (fz * nf + rz * nr) * swimSpeed * 3.8 * dt;
            playerSpeed = Math.max(swimSpeed, Math.hypot(velX, velZ));
          } else {
            playerSpeed = Math.hypot(velX, velZ);
          }

          if (canControl && keys.has('Space')) {
            velY += 15.5 * dt;
          } else if (canControl && (keys.has('KeyC') || keys.has('ControlLeft'))) {
            velY -= 14.5 * dt;
          } else if (velY > -5.5) {
            // Soft buoyancy toward surface tread depth without abrupt upward pop on fast dives
            const targetSurfaceEye = WATER_LEVEL + 0.42;
            const floatPull = (targetSurfaceEye - playerPos.y) * 2.8;
            const entryFade = Math.min(1, Math.max(0.15, (velY + 5.5) / 5.5));
            velY += Math.max(-2.2, Math.min(4.2, floatPull)) * entryFade * dt;
          }

          const horizDrag = Math.exp(-(moveLen > 0 ? 1.55 : 2.1) * dt);
          const vertDrag = Math.exp(-2.15 * dt);
          velX *= horizDrag;
          velY *= vertDrag;
          velZ *= horizDrag;
        } else {
          // Unified velocity movement (supports sprinting, rocket-jumps, and airborne grappling swing)
          const landSpeed = isCrouching ? 4.4 : sprint ? 14.5 : 8.4;
          if (moveLen > 0) {
            const nf = moveForward / moveLen;
            const nr = moveRight / moveLen;
            const dirX = Math.sin(yaw) * nf - Math.cos(yaw) * nr;
            const dirZ = Math.cos(yaw) * nf + Math.sin(yaw) * nr;
            const wishVx = dirX * landSpeed;
            const wishVz = dirZ * landSpeed;

            if (grounded && !swingingNow) {
              const blend = Math.min(1, dt * 14.0);
              velX += (wishVx - velX) * blend;
              velZ += (wishVz - velZ) * blend;
            } else if (swingingNow) {
              // Directional swing pumping while tethered
              const pump = 26.0 * dt;
              velX += dirX * pump;
              velZ += dirZ * pump;
            } else {
              const along = velX * dirX + velZ * dirZ;
              if (along < landSpeed) {
                const add = Math.min(landSpeed - along, landSpeed * 4.0 * dt);
                velX += dirX * add;
                velZ += dirZ * add;
              }
            }
            playerSpeed = Math.max(landSpeed, Math.hypot(velX, velZ));
          } else if (grounded && !swingingNow) {
            const groundStop = Math.exp(-12.0 * dt);
            velX *= groundStop;
            velZ *= groundStop;
          } else {
            playerSpeed = Math.hypot(velX, velZ);
          }

          if (canControl && keys.has('Space') && grounded && !swingingNow && !detachedThisFrame) {
            velY = 8.4;
            grounded = false;
          }

          // Light air drag preserves rocket-jump & grapple-swing momentum
          if (!grounded) {
            const airDrag = Math.exp((swingingNow ? -0.18 : -0.75) * dt);
            velX *= airDrag;
            velZ *= airDrag;
          }
          velY -= 22.0 * dt;
        }

        // Substepped 3D terrain & cave capsule movement + collision
        const playerVel = { vx: velX, vy: velY, vz: velZ };
        let nextGrounded = stepPlayerTerrainCollision(
          playerPos,
          playerVel,
          dt,
          eyeHeight,
          grounded,
          currentlyInWater,
          worldSeed,
        );
        velX = playerVel.vx;
        velY = playerVel.vy;
        velZ = playerVel.vz;

        // Smooth ease-in pendulum tension + reel-in constraint once projectile hook latches
        const activeHook = combat.grappleHook;
        if (activeHook?.phase === 'latched') {
          const easeT = activeHook.latchEase;
          const tensionBlend = 0.22 + 0.78 * (easeT * easeT * (3 - 2 * easeT));
          const rx = playerPos.x - activeHook.anchor[0];
          const ry = playerPos.y - activeHook.anchor[1];
          const rz = playerPos.z - activeHook.anchor[2];
          const dist = Math.hypot(rx, ry, rz) || 0.01;
          const ux = rx / dist;
          const uy = ry / dist;
          const uz = rz / dist;

          // Reel cable shorter with Right-click or Shift
          const reelingUp = canControl && (mouseDownSecondary || keys.has('ShiftLeft') || keys.has('ShiftRight'));
          if (reelingUp) {
            activeHook.length = Math.max(2.4, activeHook.length - 17.5 * dt);
            velX -= ux * 24.0 * tensionBlend * dt;
            velY -= uy * 24.0 * tensionBlend * dt;
            velZ -= uz * 24.0 * tensionBlend * dt;
          }

          const ropeTaut = dist > activeHook.length;
          if (ropeTaut) {
            const excess = (dist - activeHook.length) * tensionBlend;
            playerPos.x -= ux * excess;
            playerPos.y -= uy * excess;
            playerPos.z -= uz * excess;
            const radialVel = velX * ux + velY * uy + velZ * uz;
            if (radialVel > 0) {
              const damp = radialVel * tensionBlend;
              velX -= ux * damp;
              velY -= uy * damp;
              velZ -= uz * damp;
            }
            if (uy < -0.15) nextGrounded = false;
          }
          // Re-verify terrain clearance after pendulum constraint pull
          const postHookVel = { vx: velX, vy: velY, vz: velZ };
          nextGrounded = stepPlayerTerrainCollision(playerPos, postHookVel, 0, eyeHeight, nextGrounded, currentlyInWater, worldSeed);
          if ((ropeTaut || reelingUp) && uy < -0.15) nextGrounded = false;
          velX = postHookVel.vx;
          velY = postHookVel.vy;
          velZ = postHookVel.vz;
        }

        // Tree trunk solid collisions
        const treeColliders = getActiveTreeColliders(playerPos.x, playerPos.z, worldSeed);
        const treeRes = resolveTreeCollisions(
          treeColliders,
          playerPos.x,
          playerPos.y - eyeHeight + 0.35,
          playerPos.y + 0.25,
          playerPos.z,
          0.48,
        );
        playerPos.x = treeRes.x;
        playerPos.z = treeRes.z;

        const terrain = sampleTerrain(playerPos.x, playerPos.z, worldSeed);
        grounded = currentlyInWater ? false : nextGrounded;

        const activeSim = sim ?? ecosystem;

        // Update ecosystem & enraged attacks (timeOfDay drives sleeping & nocturnal activity)
        // Brief dramatic detonation hitstop: slows world motion during stark impact frames for massive weight
        const worldDt = combat.impactFrameTimer > 0 ? dt * 0.08 : dt;
        activeSim.update(
          worldDt,
          elapsed,
          { x: playerPos.x, y: playerPos.y - eyeHeight, z: playerPos.z },
          playerSpeed,
          isCrouching,
          (hitEv) => {
            velX += hitEv.pushX;
            velY += hitEv.pushY;
            velZ += hitEv.pushZ;
            grounded = false;
            damageFlash = 1.0;
            screenShake = 0.65;
            bioSynth.playHitImpact(true);
          },
          timeOfDay,
        );

        // Soft body-collision clearance so camera cannot clip inside creatures
        for (const c of activeSim.creatures) {
          if (c.dead) continue;
          const dx = playerPos.x - c.x;
          const dy = playerPos.y - c.y;
          const dz = playerPos.z - c.z;
          const minSep = Math.max(c.genome.widthRatio, c.genome.heightRatio) * c.genome.size * 0.72 + 0.55;
          const dist3 = Math.hypot(dx, dy, dz);
          if (dist3 < minSep && dist3 > 0.001) {
            const push = (minSep - dist3) * 0.65;
            playerPos.x += (dx / dist3) * push;
            playerPos.z += (dz / dist3) * push;
          }
        }

        // Update combat projectiles, rocket-jump impulse & FX
        combat.update(
          dt,
          activeSim,
          elapsed,
          { x: playerPos.x, y: playerPos.y - eyeHeight * 0.5, z: playerPos.z },
          (ix, iy, iz) => {
            velX += ix;
            velY = Math.max(velY + iy * 0.35, iy);
            velZ += iz;
            grounded = false;
          },
          (amt) => {
            screenShake = Math.min(2.2, screenShake + amt);
          },
          (crater) => {
            worldRenderer.applyTerrainCrater(crater);
            combat.phoneScreen.invalidateMap();
          },
        );
        nukeFlash = combat.nukeFlash;
        if (combat.impactFrameTimer > 0 && combat.impactFrameTotal > 0) {
          const prog = 1.0 - combat.impactFrameTimer / combat.impactFrameTotal;
          impactFrameMode = prog < 0.34 ? 'invert' : prog < 0.72 ? 'bw' : 'ember';
        } else {
          impactFrameMode = 'none';
        }
        nukeState = combat.nukeDrop ? 'inbound' : combat.nukeTarget ? 'targeting' : 'idle';
        if (combat.nukeDrop) {
          const activeTier = NUKE_TIERS[combat.nukeDrop.tierIdx] ?? combat.getCurrentNukeTier();
          nukeTierLabel = activeTier.label;
          nukeCraterRadius = activeTier.craterRadius;
        } else {
          const curTier = combat.getCurrentNukeTier();
          nukeTierLabel = curTier.label;
          nukeCraterRadius = curTier.craterRadius;
        }
        nukeTargetDist = combat.nukeTarget
          ? Math.hypot(
              combat.nukeTarget.x - playerPos.x,
              combat.nukeTarget.y - playerPos.y,
              combat.nukeTarget.z - playerPos.z,
            )
          : null;
        const curWeaponDef = WEAPONS.find((w) => w.id === activeWeapon);
        weaponCooldownFrac =
          curWeaponDef && activeWeapon !== 'none' && curWeaponDef.cooldown > 0
            ? Math.min(1, combat.cooldownTimer / curWeaponDef.cooldown)
            : 0;

        // Camera forward ray & scanner (only active when holding Identify tool)
        const cp = Math.cos(pitch);
        const sp = Math.sin(pitch);
        const sy = Math.sin(yaw);
        const cy = Math.cos(yaw);
        const camForward: [number, number, number] = [sy * cp, sp, cy * cp];
        bioSynth.updateListener(
          playerPos.x,
          playerPos.y,
          playerPos.z,
          camForward[0],
          camForward[1],
          camForward[2],
          0,
          1,
          0,
        );
        const scanRange = zoomActive ? 46 : 34;
        const hit =
          canControl && activeWeapon === 'magnifier'
            ? activeSim.findTargetInSight([playerPos.x, playerPos.y, playerPos.z], camForward, scanRange)
            : null;

        currentTarget = hit;

        if (hit) {
          const c = hit.creature;
          const blocked = c.genome.unindexable || Boolean(catalog[c.genome.id]);
          c.scanHighlight = c.genome.unindexable ? 0.08 + Math.random() * 0.14 : blocked ? 0.5 : 1.0;

          const scanningInput =
            !blocked && (keys.has('KeyE') || (pointerLocked && mouseDownPrimary));
          if (scanningInput) {
            if (c.uid !== lastScanTargetUid) {
              lastScanTargetUid = c.uid;
              scanProgress = 0;
              lastPingStep = 0;
            }
            const scanRate = zoomActive ? 1.65 : 1.25;
            scanProgress = Math.min(1, scanProgress + dt * scanRate);
            const step = Math.floor(scanProgress * 6);
            if (step > lastPingStep && scanProgress < 1) {
              lastPingStep = step;
              bioSynth.playScanPing(scanProgress);
            }
            if (scanProgress >= 1) {
              const res = recordSpeciesDiscovery(catalog, c.genome, c.x, c.z);
              catalog = res.catalog;
              if (res.isNewSpecies) {
                bioSynth.playDiscoveryChime();
                setTimeout(() => bioSynth.playCreatureCry(c.genome.vocal, 0.2), 260);
                pushToast(
                  `New Species Catalogued: ${c.genome.commonName}`,
                  `${c.genome.binomial}`,
                );
              }
              c.callPulse = 1.0;
              scanProgress = 0;
              lastScanTargetUid = -1;
              mouseDownPrimary = false;
            }
          } else {
            scanProgress = Math.max(0, scanProgress - dt * 2.2);
          }
        } else {
          scanProgress = Math.max(0, scanProgress - dt * 2.8);
          lastScanTargetUid = -1;
        }

        // Hold-M1 Crystal Pickaxe mining loop
        if (canControl && activeWeapon === 'pickaxe') {
          const cHit = raycastCrystals(
            [playerPos.x, playerPos.y, playerPos.z],
            camForward,
            6.2,
            worldSeed,
            worldRenderer.getFloraChunkCache(),
          );
          miningTargetDist = cHit ? cHit.dist : null;
          if (cHit && mouseDownPrimary) {
            if (cHit.id !== lastMiningCrystalId) {
              lastMiningCrystalId = cHit.id;
              miningProgress = 0;
              miningSwingAccum = 0.24;
            }
            miningSwingAccum += dt;
            if (miningSwingAccum >= 0.26) {
              miningSwingAccum = 0;
              combat.swingAnim = 1.0;
              bioSynth.playCrystalHit([cHit.x, cHit.y + 1.0, cHit.z]);
              combat.spawnBioSplatter(cHit.x, cHit.y + 1.0, cHit.z, cHit.color, 5);
              screenShake = Math.min(1, screenShake + 0.045);
            }
            const mineDuration = 0.85 + Math.min(0.65, cHit.scaleY * 0.22);
            miningProgress = Math.min(1, miningProgress + dt / mineDuration);
            if (miningProgress >= 1) {
              const yieldCount = cHit.scaleY >= 1.55 ? 3 : cHit.scaleY >= 1.05 ? 2 : 1;
              if (canAddItemToInventory(inventorySlots, 'crystal_shard', yieldCount) <= 0) {
                pushToast('Inventory Full', 'Make space in Inventory [B]');
                miningProgress = 0;
                lastMiningCrystalId = '';
              } else {
                worldRenderer.destroyCrystal(cHit.cx, cHit.cz, cHit.id);
                activeSim.spawnCrystalShards(cHit.x, cHit.y, cHit.z, cHit.color, cHit.scaleXZ, 14);
                bioSynth.playCrystalShatter([cHit.x, cHit.y + 1.0, cHit.z]);
                screenShake = Math.min(1, screenShake + 0.16);
                const addedRes = addItemToInventory(inventorySlots, 'crystal_shard', yieldCount);
                inventorySlots = addedRes.slots;
                saveInventory(inventorySlots);
                pushToast(`Mined Crystal Shard ×${addedRes.added}`, 'Stored in Pack [B]');
                miningProgress = 0;
                miningTargetDist = null;
                lastMiningCrystalId = '';
              }
            }
          } else {
            miningProgress = Math.max(0, miningProgress - dt * 2.5);
            if (miningProgress <= 0) lastMiningCrystalId = '';
          }
        } else {
          miningProgress = Math.max(0, miningProgress - dt * 3.5);
          miningTargetDist = null;
          lastMiningCrystalId = '';
        }

        // Periodic HUD sync
        hudUpdateAccum += dt;
        if (hudUpdateAccum > 0.1) {
          hudUpdateAccum = 0;
          currentBiome = terrain.biome;
          playerCoords = { x: playerPos.x, z: playerPos.z };
          if (combat.placedLantern) {
            lanternPlacedDist = Math.hypot(
              combat.placedLantern.x - playerPos.x,
              combat.placedLantern.y - playerPos.y,
              combat.placedLantern.z - playerPos.z,
            );
          } else {
            lanternPlacedDist = null;
          }
        }

        const fogTint = sampleBlendedFogTint(terrain);

        const shakeX = screenShake > 0 ? (Math.random() - 0.5) * screenShake * 0.045 : 0;
        const shakeY = screenShake > 0 ? (Math.random() - 0.5) * screenShake * 0.045 : 0;

        const moveBob = playerSpeed > 0 ? Math.min(1, playerSpeed / 10) : 0;
        worldRenderer.render(
          [playerPos.x, playerPos.y, playerPos.z],
          yaw + shakeX,
          Math.max(-1.4, Math.min(1.4, pitch + shakeY)),
          elapsed,
          dt,
          timeOfDay,
          fogTint,
          activeSim,
          fovDeg,
          combat,
          activeWeapon,
          moveBob,
          catalog,
          escapeBlend,
          terrain.biome,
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

  function releaseGrapple(): void {
    const hk = combat.grappleHook;
    if (!hk?.active || hk.phase === 'retracting') return;
    hk.phase = 'retracting';
    isSwinging = false;
    bioSynth.playGrappleRelease();
  }

  function shootGrapple(): void {
    if (combat.cooldownTimer > 0) return;
    if (combat.grappleHook?.active && combat.grappleHook.phase !== 'retracting') {
      releaseGrapple();
      return;
    }
    combat.cooldownTimer = 0.08;
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const sy = Math.sin(yaw);
    const cy = Math.cos(yaw);
    const dir: [number, number, number] = [sy * cp, sp, cy * cp];
    const startX = playerPos.x + sy * cp * 0.55 - cy * 0.28;
    const startY = playerPos.y + sp * 0.55 - 0.18;
    const startZ = playerPos.z + cy * cp * 0.55 + sy * 0.28;
    const hookSpeed = 135;

    combat.grappleHook = {
      phase: 'flying',
      active: true,
      tip: [startX, startY, startZ],
      vel: [dir[0] * hookSpeed, dir[1] * hookSpeed, dir[2] * hookSpeed],
      anchor: [startX, startY, startZ],
      length: 0,
      traveled: 0,
      maxRange: 74,
      latchEase: 0,
      targetKind: 'terrain',
      holdTime: 0,
      heldPastTap: false,
    };
    combat.recoilAnim = 0.42;
    bioSynth.playGrappleFire(false);
  }

  function triggerActiveWeapon(): void {
    const activeSim = sim;
    if (!activeSim || !started || guideOpen || escapeOpen || activeWeapon === 'magnifier' || activeWeapon === 'none') return;
    if (activeWeapon === 'pickaxe') {
      // Single click swings pickaxe; holding M1 mines crystals continuously in the frame loop
      if (combat.swingAnim < 0.25) {
        combat.swingAnim = 0.9;
        bioSynth.playSwordSwing();
      }
      return;
    }
    if (activeWeapon === 'nuke') {
      if (combat.cooldownTimer > 0) return;
      if (combat.nukeDrop) {
        bioSynth.playNukeBeep(true);
        return;
      }
      if (combat.nukeTarget) {
        combat.confirmNukeStrike();
        pushToast('Orbital Strike Confirmed', 'Warhead descending — clear the target zone!');
        return;
      }
      const cpN = Math.cos(pitch);
      const spN = Math.sin(pitch);
      const syN = Math.sin(yaw);
      const cyN = Math.cos(yaw);
      const hit = combat.markNukeTarget([playerPos.x, playerPos.y, playerPos.z], [syN * cpN, spN, cyN * cpN], worldSeed);
      if (hit) {
        pushToast('Strike Target Locked', 'M1 again to confirm drop · M2 to cancel');
      }
      return;
    }
    if (activeWeapon === 'grapple') {
      shootGrapple();
      return;
    }
    if (activeWeapon === 'phone') {
      if (combat.phoneApp === 'home') {
        const launched = combat.confirmHomeApp();
        if (launched === 'atlas') {
          toggleGuide();
        }
        syncPhoneUi();
      } else if (combat.phoneApp === 'map') {
        combat.cycleMapZoom();
        syncPhoneUi();
      } else if (combat.phoneApp === 'clock') {
        if (combat.clockEditing) {
          timeOfDay = (timeOfDay - 0.035 + 1) % 1;
          combat.phoneScreenForce = true;
          bioSynth.playUiTick(520);
        }
      } else {
        reelIndex = combat.nextReel(catalog, worldSeed);
      }
      return;
    }
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const sy = Math.sin(yaw);
    const cy = Math.cos(yaw);
    const dir: [number, number, number] = [sy * cp, sp, cy * cp];
    if (activeWeapon === 'lantern') {
      if (combat.cooldownTimer > 0) return;
      if (combat.placedLantern) {
        combat.recallLantern();
        lanternPlacedDist = null;
      } else {
        combat.placeLantern([playerPos.x, playerPos.y, playerPos.z], dir, worldSeed);
        if (combat.placedLantern) {
          lanternPlacedDist = Math.hypot(
            combat.placedLantern.x - playerPos.x,
            combat.placedLantern.y - playerPos.y,
            combat.placedLantern.z - playerPos.z,
          );
        }
      }
      return;
    }
    if (activeWeapon === 'guitar') {
      if (combat.cooldownTimer > 0) return;
      const power = keys.has('ShiftLeft') || keys.has('ShiftRight');
      guitarNote = combat.playGuitarStrum(
        [playerPos.x, playerPos.y, playerPos.z],
        dir,
        pitch,
        power,
        activeSim,
        latestTime,
      );
      return;
    }
    const fb = combat.fireWeapon(
      activeWeapon,
      [playerPos.x, playerPos.y, playerPos.z],
      dir,
      yaw,
      pitch,
      activeSim,
      latestTime,
    );
    if (fb) {
      pitch = Math.min(1.38, pitch + fb.recoilPitch);
      screenShake = Math.min(1, screenShake + fb.shake);
      velX += fb.lungeX;
      velZ += fb.lungeZ;
    }
  }

  function enterWorld(): void {
    bioSynth.unlock();
    started = true;
    guideOpen = false;
    escapeOpen = false;
    Promise.resolve(canvasEl?.requestPointerLock?.()).catch(() => {});
  }

  function openEscapeMenu(): void {
    if (!started) return;
    if (autoEscapeTimer) {
      clearTimeout(autoEscapeTimer);
      autoEscapeTimer = null;
    }
    escapeOpen = true;
    escapeOpenedAt = performance.now();
    guideOpen = false;
    combat.phoneScreenForce = true;
    if (document.pointerLockElement) {
      suppressAutoEscapeOnce = true;
      document.exitPointerLock();
    }
    bioSynth.playUiConfirm(true);
  }

  function resumeWorld(): void {
    if (!started) return;
    if (autoEscapeTimer) {
      clearTimeout(autoEscapeTimer);
      autoEscapeTimer = null;
    }
    escapeOpen = false;
    resumeGuardUntil = performance.now() + 900;
    bioSynth.unlock();
    bioSynth.playUiConfirm(false);
    Promise.resolve(canvasEl?.requestPointerLock?.()).catch(() => {});
  }

  function closeGuide(): void {
    if (!guideOpen) return;
    if (autoEscapeTimer) {
      clearTimeout(autoEscapeTimer);
      autoEscapeTimer = null;
    }
    guideOpen = false;
    resumeGuardUntil = performance.now() + 900;
    Promise.resolve(canvasEl?.requestPointerLock?.()).catch(() => {});
  }

  function selectHotbarIndex(idx: number): void {
    const clamped = ((idx % HOTBAR_SIZE) + HOTBAR_SIZE) % HOTBAR_SIZE;
    const prevWeapon = activeWeapon;
    selectedHotbarIndex = clamped;
    phoneActive = false;
    if (prevWeapon === 'nuke' && activeWeapon !== 'nuke') {
      combat.nukeTarget = null;
    }
    combat.clockEditing = false;
    combat.phoneScreenForce = true;
    syncPhoneUi();
  }

  function togglePhone(): void {
    if (!started || guideOpen || escapeOpen) return;
    const prevWeapon = activeWeapon;
    phoneActive = !phoneActive;
    if (prevWeapon === 'nuke' && activeWeapon !== 'nuke') {
      combat.nukeTarget = null;
    }
    combat.clockEditing = false;
    combat.phoneScreenForce = true;
    bioSynth.playUiTick(phoneActive ? 740 : 480);
    syncPhoneUi();
  }

  function handleSwapSlots(fromIdx: number, toIdx: number): void {
    inventorySlots = moveOrSwapSlots(inventorySlots, fromIdx, toIdx);
    saveInventory(inventorySlots);
    if (activeWeapon !== 'nuke') {
      combat.nukeTarget = null;
    }
  }

  function toggleGuideTab(tab: GuideTab): void {
    if (!started) return;
    if (guideOpen) {
      if (guideTab === tab) {
        closeGuide();
      } else {
        guideTab = tab;
        bioSynth.playUiTick(660);
      }
      return;
    }
    if (autoEscapeTimer) {
      clearTimeout(autoEscapeTimer);
      autoEscapeTimer = null;
    }
    guideTab = tab;
    guideOpen = true;
    escapeOpen = false;
    if (document.pointerLockElement) {
      suppressAutoEscapeOnce = true;
      document.exitPointerLock();
    }
  }

  function toggleGuide(): void {
    toggleGuideTab('atlas');
  }

  function toggleMute(): void {
    muted = !muted;
    bioSynth.setMuted(muted);
  }

  function handleSetVolume(vol: number): void {
    audioVolume = vol;
    if (muted && vol > 0) {
      muted = false;
      bioSynth.setMuted(false);
    }
    bioSynth.setVolume(vol);
  }

  function handleSetRenderDistance(chunks: number): void {
    const clamped = Math.max(1, Math.min(4, Math.round(chunks)));
    renderDistance = clamped;
    renderer?.setRenderDistance(clamped);
    try {
      localStorage.setItem('hakki_render_distance', String(clamped));
    } catch {
      // Ignore storage errors
    }
  }

  async function shareCurrentCoords(): Promise<void> {
    const url = new URL(window.location.href);
    url.searchParams.set('seed', String(worldSeed));
    url.searchParams.set('x', String(Math.round(playerPos.x)));
    url.searchParams.set('z', String(Math.round(playerPos.z)));
    try {
      await navigator.clipboard.writeText(url.toString());
    } catch {
      // Clipboard blocked
    }
    window.history.replaceState({}, '', url);
  }

  function handleRandomSeed(): void {
    const nextSeed = Math.floor(1000 + Math.random() * 90000);
    applyWorldSeed(nextSeed);
  }

  function handleKeyDown(e: KeyboardEvent): void {
    if (e.code === 'Escape') {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        (e.target as HTMLElement).blur();
      }
      if (guideOpen) {
        closeGuide();
        return;
      }
      if (started) {
        if (escapeOpen) {
          if (performance.now() - escapeOpenedAt > 180) {
            resumeWorld();
          }
        } else if (performance.now() - pointerUnlockedAt > 250) {
          openEscapeMenu();
        }
        return;
      }
    }

    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
      return;
    }

    const hasModifier = e.ctrlKey || e.metaKey || e.altKey;

    if (e.code === 'Tab' && !hasModifier) {
      if (!guideOpen) {
        if (!e.repeat) {
          e.preventDefault();
          toggleGuideTab('atlas');
        }
        return;
      }
      // Allow standard Tab keyboard navigation inside the open modal
      return;
    }

    if (e.code === 'KeyB' && !e.repeat && !hasModifier) {
      e.preventDefault();
      toggleGuideTab('inventory');
      return;
    }

    if (e.code === 'KeyF' && !e.repeat && !hasModifier) {
      e.preventDefault();
      togglePhone();
      return;
    }

    if (e.code === 'KeyM' && !e.repeat && !hasModifier) {
      toggleMute();
      return;
    }

    if (started && !guideOpen && !escapeOpen) {
      if (!e.repeat && !hasModifier) {
        if (e.code === 'Digit1') selectHotbarIndex(0);
        else if (e.code === 'Digit2') selectHotbarIndex(1);
        else if (e.code === 'Digit3') selectHotbarIndex(2);
        else if (e.code === 'Digit4') selectHotbarIndex(3);
        else if (e.code === 'Digit5') selectHotbarIndex(4);
        else if (e.code === 'Digit6') selectHotbarIndex(5);
        else if (e.code === 'Digit7') selectHotbarIndex(6);
        else if (e.code === 'Digit8') selectHotbarIndex(7);
        else if (e.code === 'Digit9') selectHotbarIndex(8);
        else if (e.code === 'Digit0') selectHotbarIndex(9);
        else if (e.code === 'KeyR' && combat.placedLantern) {
          combat.recallLantern();
          lanternPlacedDist = null;
        } else if (e.code === 'KeyE' && activeWeapon === 'nuke') {
          const tierDef = combat.cycleNukeTier();
          if (!combat.nukeDrop) {
            nukeTierLabel = tierDef.label;
            nukeCraterRadius = tierDef.craterRadius;
          }
          pushToast(`Warhead Yield: ${tierDef.label}`, `${tierDef.craterRadius}m crater · ${tierDef.blastRadius}m blast radius`);
        } else if (e.code === 'KeyE' && activeWeapon === 'phone' && combat.phoneApp === 'clock') {
          combat.clockEditing = !combat.clockEditing;
          combat.phoneScreenForce = true;
          bioSynth.playUiTick(combat.clockEditing ? 820 : 540);
          syncPhoneUi();
        } else if (e.code === 'KeyQ' && activeWeapon === 'phone' && combat.phoneApp !== 'home') {
          combat.goPhoneHome();
          syncPhoneUi();
        } else if (e.code === 'KeyC' && !inWater) {
          isCrouching = !isCrouching;
        }
      }
    }

    keys.add(e.code);
  }

  function handleKeyUp(e: KeyboardEvent): void {
    keys.delete(e.code);
  }

  function handleWheel(e: WheelEvent): void {
    if (!started || guideOpen || escapeOpen || phoneActive || e.deltaY === 0) return;
    const dir = e.deltaY > 0 ? 1 : -1;
    selectHotbarIndex(selectedHotbarIndex + dir);
  }

  function handleWindowBlur(): void {
    if (autoEscapeTimer) {
      clearTimeout(autoEscapeTimer);
      autoEscapeTimer = null;
    }
    keys.clear();
    mouseDownPrimary = false;
    mouseDownSecondary = false;
    draggingLook = false;
    if (pointerLocked) {
      suppressAutoEscapeOnce = true;
    }
  }

  function handlePointerLockChange(): void {
    const nowLocked = document.pointerLockElement === canvasEl;
    pointerLocked = nowLocked;
    if (!nowLocked) {
      mouseDownPrimary = false;
      mouseDownSecondary = false;
      if (wasPointerLocked) {
        pointerUnlockedAt = performance.now();
        const allowAutoEscape =
          !suppressAutoEscapeOnce &&
          started &&
          !guideOpen &&
          !escapeOpen &&
          performance.now() > resumeGuardUntil &&
          document.hasFocus() &&
          !document.hidden;
        if (allowAutoEscape) {
          if (autoEscapeTimer) clearTimeout(autoEscapeTimer);
          autoEscapeTimer = setTimeout(() => {
            autoEscapeTimer = null;
            if (
              started &&
              !guideOpen &&
              !escapeOpen &&
              !pointerLocked &&
              performance.now() > resumeGuardUntil &&
              document.hasFocus() &&
              !document.hidden
            ) {
              escapeOpen = true;
              escapeOpenedAt = performance.now();
              combat.phoneScreenForce = true;
            }
          }, 25);
        }
      }
      suppressAutoEscapeOnce = false;
    } else {
      suppressAutoEscapeOnce = false;
      if (autoEscapeTimer) {
        clearTimeout(autoEscapeTimer);
        autoEscapeTimer = null;
      }
    }
    wasPointerLocked = nowLocked;
  }

  function handleMouseMove(e: MouseEvent): void {
    if (!started || guideOpen || escapeOpen) return;
    const sensScale = isZooming ? 0.5 : 1.0;
    if (pointerLocked) {
      yaw -= e.movementX * 0.0022 * sensScale;
      pitch = Math.max(-1.38, Math.min(1.38, pitch - e.movementY * 0.0022 * sensScale));
    } else if (draggingLook) {
      const dx = e.clientX - dragLastX;
      const dy = e.clientY - dragLastY;
      dragLastX = e.clientX;
      dragLastY = e.clientY;
      yaw -= dx * 0.004 * sensScale;
      pitch = Math.max(-1.38, Math.min(1.38, pitch - dy * 0.004 * sensScale));
    }
  }

  function handleCanvasMouseDown(e: MouseEvent): void {
    if (!started || guideOpen || escapeOpen) return;
    bioSynth.unlock();
    if (e.button === 0) {
      mouseDownPrimary = true;
      if (pointerLocked) {
        triggerActiveWeapon();
      } else {
        draggingLook = true;
        dragLastX = e.clientX;
        dragLastY = e.clientY;
        if (activeWeapon === 'phone') {
          triggerActiveWeapon();
        }
        if (!guideOpen && !escapeOpen) {
          Promise.resolve(canvasEl?.requestPointerLock?.()).catch(() => {});
        }
      }
    } else if (e.button === 2) {
      mouseDownSecondary = true;
      if (activeWeapon === 'guitar' && sim) {
        const cp = Math.cos(pitch);
        const sp = Math.sin(pitch);
        const sy = Math.sin(yaw);
        const cy = Math.cos(yaw);
        const dir: [number, number, number] = [sy * cp, sp, cy * cp];
        const power = keys.has('ShiftLeft') || keys.has('ShiftRight');
        guitarNote = combat.playGuitarRiff(
          [playerPos.x, playerPos.y, playerPos.z],
          dir,
          pitch,
          power,
          sim,
          latestTime,
        );
      } else if (activeWeapon === 'nuke') {
        if (combat.cancelNukeTarget()) {
          pushToast('Strike Cancelled', 'Target marker cleared');
        }
      } else if (activeWeapon === 'lantern' && combat.placedLantern) {
        combat.recallLantern();
        lanternPlacedDist = null;
      } else if (activeWeapon === 'phone') {
        if (combat.phoneApp === 'home') {
          combat.cycleHomeApp();
          syncPhoneUi();
        } else if (combat.phoneApp === 'map') {
          combat.goPhoneHome();
          syncPhoneUi();
        } else if (combat.phoneApp === 'clock') {
          if (combat.clockEditing) {
            timeOfDay = (timeOfDay + 0.035) % 1;
            combat.phoneScreenForce = true;
            bioSynth.playUiTick(660);
          } else {
            combat.goPhoneHome();
            syncPhoneUi();
          }
        } else {
          combat.toggleLikeReel();
        }
      }
    }
  }

  function handleMouseUp(e: MouseEvent): void {
    if (e.button === 0) {
      mouseDownPrimary = false;
      draggingLook = false;
    } else if (e.button === 2) {
      mouseDownSecondary = false;
    }
  }

  function handleUpdateEntry(speciesId: string, customName: string, notes: string): void {
    catalog = updateEntryMeta(catalog, speciesId, customName, notes);
  }
</script>

<svelte:window
  onkeydown={handleKeyDown}
  onkeyup={handleKeyUp}
  onblur={handleWindowBlur}
  onmousemove={handleMouseMove}
  onmouseup={handleMouseUp}
  onwheel={handleWheel}
/>

<svelte:document onpointerlockchange={handlePointerLockChange} />

<canvas
  bind:this={canvasEl}
  class="world-canvas"
  onmousedown={handleCanvasMouseDown}
  oncontextmenu={(e) => e.preventDefault()}
></canvas>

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
        Explore an infinite, shader-generated 3D world on land and underwater. Observe and scan procedural
        fauna with your Bio-Magnifier, or defend yourself when creatures turn territorial.
      </p>
      <div class="controls-grid mono">
        <div><strong>WASD</strong> Move / Swim</div>
        <div><strong>Shift</strong> Sprint / Swim Fast</div>
        <div><strong>Space / C</strong> Jump / Ascend & Dive</div>
        <div><strong>1–8 / Scroll</strong> Hotbar Tools (8: Lantern)</div>
        <div><strong>Hold E / Click</strong> Scan, Fire, Grapple, Place Lantern, or Phone</div>
        <div><strong>Esc</strong> Phone Menu (Seed, Audio, Studio)</div>
        <div><strong>Tab / F</strong> Open Field Atlas</div>
        <div><strong>M</strong> Mute Audio</div>
      </div>
      <div class="welcome-actions">
        <button class="enter-btn" onclick={enterWorld}>Enter World</button>
        <a class="studio-btn" href="?viewer=1">Creature Studio</a>
      </div>
    </div>
  </div>
{:else}
  <HUD
    biomeId={currentBiome}
    coords={playerCoords}
    {worldSeed}
    {timeOfDay}
    {discoveredCount}
    target={currentTarget}
    {targetEntry}
    {scanProgress}
    {miningProgress}
    {miningTargetDist}
    {nukeState}
    {nukeTierLabel}
    {nukeCraterRadius}
    {nukeTargetDist}
    {nukeFlash}
    {impactFrameMode}
    {hotbarSlots}
    {selectedHotbarIndex}
    {phoneActive}
    {activeWeapon}
    {weaponCooldownFrac}
    {guitarNote}
    {reelIndex}
    {phoneApp}
    {phoneHomeIndex}
    {mapZoomIdx}
    {clockEditing}
    {lanternPlacedDist}
    {isZooming}
    {isCrouching}
    {isSprinting}
    {isSwinging}
    {inWater}
    {submerged}
    {damageFlash}
    {muted}
    {audioVolume}
    {renderDistance}
    {pointerLocked}
    {escapeOpen}
    {toasts}
    onSelectHotbarIndex={selectHotbarIndex}
    onTogglePhone={togglePhone}
    onOpenGuide={() => toggleGuideTab('atlas')}
    onOpenInventory={() => toggleGuideTab('inventory')}
    onResume={resumeWorld}
    onOpenMenu={openEscapeMenu}
    onToggleMute={toggleMute}
    onSetVolume={handleSetVolume}
    onSetRenderDistance={handleSetRenderDistance}
    onShareCoords={shareCurrentCoords}
    onRandomSeed={handleRandomSeed}
    onApplySeed={(seed) => applyWorldSeed(seed)}
  />
{/if}

{#if guideOpen && sim && renderer}
  <FieldGuide
    {sim}
    {catalog}
    {worldSeed}
    {renderer}
    activeTab={guideTab}
    slots={inventorySlots}
    {selectedHotbarIndex}
    {phoneActive}
    onSwitchTab={(tab) => (guideTab = tab)}
    onSwapSlots={handleSwapSlots}
    onSelectHotbarIndex={selectHotbarIndex}
    onClose={closeGuide}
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

  .welcome-actions {
    display: flex;
    gap: 10px;
  }

  .enter-btn {
    flex: 1;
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

  .studio-btn {
    padding: 13px 16px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: rgba(255, 255, 255, 0.05);
    color: var(--text-main);
    font-weight: 600;
    font-size: 14px;
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .studio-btn:hover {
    border-color: var(--accent);
  }
</style>
