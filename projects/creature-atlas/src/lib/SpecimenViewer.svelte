<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import type { SpecimenPreviewRenderer, WorldRenderer } from '../engine/renderer';
  import type { CreatureGenome } from '../procgen/genome';
  import type { ProceduralMesh } from '../procgen/meshBuilder';

  interface Props {
    genome: CreatureGenome;
    mesh: ProceduralMesh;
    renderer: WorldRenderer;
    cryPulseAt: number;
  }

  let { genome, mesh, renderer, cryPulseAt }: Props = $props();

  let canvasEl: HTMLCanvasElement;
  let preview: SpecimenPreviewRenderer | null = null;
  let rafId = 0;
  let yaw = 0.7;
  let pitch = 0.28;
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let callPulse = 0;
  let lastCrySeen = 0;

  onMount(() => {
    preview = renderer.createSpecimenPreview(canvasEl);
    preview.setSpecimen(genome, mesh);

    let lastTime = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (!dragging) {
        yaw += dt * 0.55;
      }
      if (cryPulseAt !== lastCrySeen) {
        lastCrySeen = cryPulseAt;
        callPulse = 1.0;
      }
      callPulse = Math.max(0, callPulse - dt * 1.4);

      preview?.render(yaw, pitch, now / 1000, callPulse);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  });

  $effect(() => {
    if (preview) {
      preview.setSpecimen(genome, mesh);
    }
  });

  onDestroy(() => {
    cancelAnimationFrame(rafId);
    preview?.destroy();
    preview = null;
  });

  function onPointerDown(e: PointerEvent): void {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvasEl.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: PointerEvent): void {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    yaw -= dx * 0.012;
    pitch = Math.max(-0.5, Math.min(1.1, pitch + dy * 0.01));
  }

  function onPointerUp(e: PointerEvent): void {
    dragging = false;
    if (canvasEl.hasPointerCapture(e.pointerId)) {
      canvasEl.releasePointerCapture(e.pointerId);
    }
  }
</script>

<div class="viewer-shell">
  <canvas
    bind:this={canvasEl}
    width="380"
    height="230"
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
  ></canvas>
  <span class="hint mono">Drag to inspect 3D specimen</span>
</div>

<style>
  .viewer-shell {
    position: relative;
    border-radius: 12px;
    overflow: hidden;
    border: 1px solid var(--border-subtle);
    background: #0a111c;
  }

  canvas {
    display: block;
    width: 100%;
    height: 220px;
    cursor: grab;
  }

  canvas:active {
    cursor: grabbing;
  }

  .hint {
    position: absolute;
    bottom: 8px;
    right: 10px;
    font-size: 11px;
    color: rgba(210, 228, 255, 0.55);
    pointer-events: none;
  }
</style>
