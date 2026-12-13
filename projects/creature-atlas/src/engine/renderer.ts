import { mat4 } from 'wgpu-matrix';
import type { CombatManager, WeaponId } from '../game/combat';
import type { EcosystemSim } from '../game/ecosystem';
import type { CatalogEntry } from '../game/storage';
import {
  addTerrainCrater,
  type BiomeId,
  clearTerrainCraters,
  getTerrainCraters,
  isPointInCraterBlast,
  sampleTerrain,
  type TerrainCrater,
  WATER_LEVEL,
} from '../procgen/biomes';
import type { CreatureGenome } from '../procgen/genome';
import type { ProceduralMesh } from '../procgen/meshBuilder';
import {
  generateRegionalMicroSpecies,
  MICRO_SPECIES_BYTES,
  MICRO_SPECIES_COUNT,
  packMicroSpeciesBuffer,
} from '../procgen/microFauna';
import {
  ALL_FLORA_KINDS,
  type ChunkFloraBuckets,
  clearChunkColliderCache,
  createFloraMeshes,
  evictChunkColliderCache,
  floraRecord,
  type FloraKind,
  type FloraMeshAsset,
  generateChunkFlora,
  getDestroyedCrystals,
  markCrystalDestroyed,
  registerChunkFloraColliders,
  removeCrystalFromBuckets,
  resetDestroyedCrystals,
} from './floraMesh';
import { createIndexBuffer, createVertexBuffer, type GpuContext } from './gpu';
import creatureWgsl from './shaders/creature.wgsl?raw';
import floraWgsl from './shaders/flora.wgsl?raw';
import fxWgsl from './shaders/fx.wgsl?raw';
import gibWgsl from './shaders/gib.wgsl?raw';
import microfaunaComputeWgsl from './shaders/microfaunaCompute.wgsl?raw';
import microfaunaRenderWgsl from './shaders/microfaunaRender.wgsl?raw';
import skyWgsl from './shaders/sky.wgsl?raw';
import sporesComputeWgsl from './shaders/sporesCompute.wgsl?raw';
import sporesRenderWgsl from './shaders/sporesRender.wgsl?raw';
import terrainWgsl from './shaders/terrain.wgsl?raw';
import viewmodelWgsl from './shaders/viewmodel.wgsl?raw';
import waterWgsl from './shaders/water.wgsl?raw';
import {
  buildTerrainChunk,
  buildWaterPlane,
  buildWaterVertices,
  CHUNK_SIZE,
  type TerrainChunkData,
  type TerrainChunkGpu,
  uploadTerrainChunk,
  WATER_HALF_SPAN,
  WATER_SUBDIVS,
} from './terrainMesh';
import { createWeaponMeshes, type WeaponGpuMesh } from './weaponMeshes';
import type { WorldWorkerRequest, WorldWorkerResponse } from './worldWorker';

const SPORE_COUNT = 2048;
const MICROFAUNA_COUNT = 44;
const MICRO_HEIGHT_GRID_N = 32;
const MICRO_HEIGHT_GRID_SPAN = 132;
const MICRO_REGION_SIZE = 240;
const MAX_INSTANCES_PER_SPECIES = 48;
const CREATURE_INSTANCE_FLOATS = 48;
const CREATURE_INSTANCE_BYTES = CREATURE_INSTANCE_FLOATS * 4;
const FRAME_UNIFORM_FLOATS = 64;
const FRAME_UNIFORM_BYTES = FRAME_UNIFORM_FLOATS * 4;
const SHADOW_MAP_SIZE = 2048;
const SHADOW_HALF_EXTENT = 95;
const MAX_FX_INSTANCES = 256;
const MAX_GIBS = 256;

function createShadowBindGroupLayout(device: GPUDevice): GPUBindGroupLayout {
  return device.createBindGroupLayout({
    entries: [
      {
        binding: 0,
        visibility: GPUShaderStage.FRAGMENT,
        texture: { sampleType: 'depth' },
      },
      {
        binding: 1,
        visibility: GPUShaderStage.FRAGMENT,
        sampler: { type: 'comparison' },
      },
    ],
  });
}

function createDummyShadowResources(
  device: GPUDevice,
  shadowLayout: GPUBindGroupLayout,
): { texture: GPUTexture; bindGroup: GPUBindGroup } {
  const texture = device.createTexture({
    size: [1, 1],
    format: 'depth32float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });
  const sampler = device.createSampler({
    compare: 'less',
    magFilter: 'linear',
    minFilter: 'linear',
  });
  // Clear once to 1.0 so unshadowed previews always read valid depth
  const enc = device.createCommandEncoder();
  const pass = enc.beginRenderPass({
    colorAttachments: [],
    depthStencilAttachment: {
      view: texture.createView(),
      depthClearValue: 1.0,
      depthLoadOp: 'clear',
      depthStoreOp: 'store',
    },
  });
  pass.end();
  device.queue.submit([enc.finish()]);

  const bindGroup = device.createBindGroup({
    layout: shadowLayout,
    entries: [
      { binding: 0, resource: texture.createView() },
      { binding: 1, resource: sampler },
    ],
  });
  return { texture, bindGroup };
}

function createCreatureRenderPipeline(
  device: GPUDevice,
  format: GPUTextureFormat,
  layout: GPUPipelineLayout,
): GPURenderPipeline {
  const creatureModule = device.createShaderModule({ label: 'creature.wgsl', code: creatureWgsl });
  return device.createRenderPipeline({
    layout,
    vertex: {
      module: creatureModule,
      entryPoint: 'vs_main',
      buffers: [
        {
          arrayStride: 48,
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x3' },
            { shaderLocation: 1, offset: 12, format: 'float32x3' },
            { shaderLocation: 2, offset: 24, format: 'float32x2' },
            { shaderLocation: 3, offset: 32, format: 'float32x4' },
          ],
        },
      ],
    },
    fragment: { module: creatureModule, entryPoint: 'fs_main', targets: [{ format }] },
    primitive: { topology: 'triangle-list', cullMode: 'back' },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
  });
}

function packPreviewInstance(
  g: CreatureGenome,
  phase: number,
  speed: number,
  callPulse: number,
  mesh?: ProceduralMesh,
): Float32Array<ArrayBuffer> {
  const inst = new Float32Array(CREATURE_INSTANCE_FLOATS);
  inst[0] = 1;
  inst[5] = 1;
  inst[10] = 1;
  inst[15] = 1;
  inst.set([g.colorA[0], g.colorA[1], g.colorA[2], g.patternType], 16);
  inst.set([g.colorB[0], g.colorB[1], g.colorB[2], g.patternScale], 20);
  inst.set([g.glowColor[0], g.glowColor[1], g.glowColor[2], 0], 24);
  const gaitNum =
    g.locomotion === 'slither'
      ? 0
      : g.locomotion === 'stride'
        ? 1
        : g.locomotion === 'hover'
          ? 2
          : g.locomotion === 'hop'
            ? 3
            : 4;
  inst.set([phase, speed, gaitNum, callPulse], 28);
  inst.set([0, 0, 0, g.iridescence], 32);
  const limbPose = g.bodyPlan === 'jelly' ? -1 : g.locomotion === 'hover' ? 1 : 0;
  const bodyKind = g.bodyPlan === 'jelly' ? 1 : g.bodyPlan === 'anomaly' ? 2 : 0;
  inst.set([0, 0, limbPose, 1], 36);
  inst.set([mesh?.neckPivotY ?? 0, mesh?.neckPivotZ ?? 0, mesh?.neckStartT ?? 2.0, bodyKind], 40);
  inst.set([0, 0, 0, 0], 44);
  return inst;
}

function buildGibMesh(): { vertices: Float32Array; indices: Uint16Array; indexCount: number } {
  // Faceted irregular chunk polyhedron
  const rawPts: Array<[number, number, number]> = [
    [0, 0.72, 0.08],
    [0.68, 0.14, 0.42],
    [0.52, -0.18, -0.62],
    [-0.64, 0.08, -0.52],
    [-0.58, 0.22, 0.56],
    [0.08, -0.68, -0.06],
  ];
  const faces = [
    [0, 4, 1],
    [0, 1, 2],
    [0, 2, 3],
    [0, 3, 4],
    [5, 1, 4],
    [5, 2, 1],
    [5, 3, 2],
    [5, 4, 3],
  ];
  const verts: number[] = [];
  const idxs: number[] = [];
  let vi = 0;
  for (const [a, b, c] of faces) {
    const p0 = rawPts[a];
    const p1 = rawPts[b];
    const p2 = rawPts[c];
    const ux = p1[0] - p0[0];
    const uy = p1[1] - p0[1];
    const uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0];
    const vy = p2[1] - p0[1];
    const vz = p2[2] - p0[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    verts.push(p0[0], p0[1], p0[2], nx, ny, nz);
    verts.push(p1[0], p1[1], p1[2], nx, ny, nz);
    verts.push(p2[0], p2[1], p2[2], nx, ny, nz);
    idxs.push(vi, vi + 1, vi + 2);
    vi += 3;
  }
  return {
    vertices: new Float32Array(verts),
    indices: new Uint16Array(idxs),
    indexCount: idxs.length,
  };
}

function buildUnitSphere(rings = 8, segs = 12): { vertices: Float32Array; indices: Uint16Array; indexCount: number } {
  const verts: number[] = [];
  const idxs: number[] = [];
  for (let r = 0; r <= rings; r++) {
    const phi = (r / rings) * Math.PI;
    const sp = Math.sin(phi);
    const cp = Math.cos(phi);
    for (let s = 0; s <= segs; s++) {
      const th = (s / segs) * Math.PI * 2;
      const nx = sp * Math.cos(th);
      const ny = cp;
      const nz = sp * Math.sin(th);
      verts.push(nx, ny, nz, nx, ny, nz);
    }
  }
  const stride = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * stride + s;
      const b = a + stride;
      idxs.push(a, a + 1, b + 1, a, b + 1, b);
    }
  }
  return {
    vertices: new Float32Array(verts),
    indices: new Uint16Array(idxs),
    indexCount: idxs.length,
  };
}

interface SpeciesGpuBuffers {
  vertexBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  indexCount: number;
  instanceBuffer: GPUBuffer;
  bindGroup: GPUBindGroup;
}

export class WorldRenderer {
  readonly gpu: GpuContext;
  readonly canvas: HTMLCanvasElement;
  readonly context: GPUCanvasContext;

  private depthTexture!: GPUTexture;
  private width = 1;
  private height = 1;

  private frameUniformBuffer: GPUBuffer;
  private frameBindGroup: GPUBindGroup;
  private frameLayout: GPUBindGroupLayout;
  private storageReadLayout: GPUBindGroupLayout;
  private shadowBindGroupLayout: GPUBindGroupLayout;
  private shadowDepthTex: GPUTexture;
  private shadowSampler: GPUSampler;
  private shadowBindGroup: GPUBindGroup;
  private dummyShadowTex: GPUTexture;
  private dummyShadowBindGroup: GPUBindGroup;

  private skyPipeline: GPURenderPipeline;
  private terrainPipeline: GPURenderPipeline;
  private waterPipeline: GPURenderPipeline;
  private floraPipeline: GPURenderPipeline;
  readonly creaturePipeline: GPURenderPipeline;
  private shadowTerrainPipeline: GPURenderPipeline;
  private shadowFloraPipeline: GPURenderPipeline;
  private shadowCreaturePipeline: GPURenderPipeline;
  private fxPipeline: GPURenderPipeline;
  private gibPipeline: GPURenderPipeline;
  private viewmodelPipeline: GPURenderPipeline;
  private sporesComputePipeline: GPUComputePipeline;
  private sporesRenderPipeline: GPURenderPipeline;
  private microfaunaComputePipeline: GPUComputePipeline;
  private microfaunaRenderPipeline: GPURenderPipeline;

  private viewmodelUniformBuffer: GPUBuffer;
  private viewmodelBindGroup: GPUBindGroup;
  private worldLanternUniformBuffer: GPUBuffer;
  private worldLanternBindGroup: GPUBindGroup;
  private weaponMeshes: Partial<Record<WeaponId, WeaponGpuMesh>>;

  private phoneSampler: GPUSampler;
  private phoneAtlasTex: GPUTexture;
  private phoneCreatureTex: GPUTexture;
  private phoneCreatureDepthTex: GPUTexture;
  private phoneCreatureFrameBuffer: GPUBuffer;
  private phoneCreatureFrameBindGroup: GPUBindGroup;
  private phoneCreatureInstanceBuffer: GPUBuffer;
  private phoneCreatureInstanceBindGroup: GPUBindGroup;
  private phoneCreaturePosScratch = new Float32Array(CREATURE_INSTANCE_FLOATS);

  private fxVertexBuffer: GPUBuffer;
  private fxIndexBuffer: GPUBuffer;
  private fxIndexCount: number;
  private fxInstanceBuffer: GPUBuffer;
  private fxBindGroup: GPUBindGroup;
  private fxScratch = new Float32Array(MAX_FX_INSTANCES * 12);

  private gibVertexBuffer: GPUBuffer;
  private gibIndexBuffer: GPUBuffer;
  private gibIndexCount: number;
  private gibInstanceBuffer: GPUBuffer;
  private gibBindGroup: GPUBindGroup;
  private gibScratch = new Float32Array(MAX_GIBS * 16);

  private sporesBuffer: GPUBuffer;
  private sporesSimUniformBuffer: GPUBuffer;
  private sporesComputeBindGroup: GPUBindGroup;
  private sporesRenderBindGroup: GPUBindGroup;

  private microfaunaBuffer: GPUBuffer;
  private microfaunaSpeciesBuffer: GPUBuffer;
  private microfaunaHeightBuffer: GPUBuffer;
  private microfaunaSimUniformBuffer: GPUBuffer;
  private microfaunaComputeBindGroup: GPUBindGroup;
  private microfaunaRenderBindGroup: GPUBindGroup;
  private microfaunaHeightScratch = new Float32Array(4 + MICRO_HEIGHT_GRID_N * MICRO_HEIGHT_GRID_N);
  private lastMicroRegionKey = '';
  private lastMicroHeightX = Number.NaN;
  private lastMicroHeightZ = Number.NaN;

  private floraMeshes: Record<FloraKind, FloraMeshAsset>;
  private floraChunkCache = new Map<string, ChunkFloraBuckets>();
  private floraDirty = false;
  private waterPending = false;
  private floraInstanceBuffers: Record<FloraKind, GPUBuffer | null> = floraRecord(() => null);
  private floraBindGroups: Record<FloraKind, GPUBindGroup | null> = floraRecord(() => null);
  private floraCounts: Record<FloraKind, number> = floraRecord(() => 0);

  private waterMesh: { vertexBuffer: GPUBuffer; indexBuffer: GPUBuffer; indexCount: number };
  private waterCenterKey = '';

  private chunks = new Map<string, TerrainChunkGpu>();
  private lastChunkKey = '';
  private renderDistance = 1; // Chunk radius 1..4 (3x3 up to 9x9 circular)
  private renderDistanceDirty = false;
  private worldSeed: number;
  private smoothedFogTint: [number, number, number] | null = null;

  private worldWorker: Worker | null = null;
  private workerGeneration = 0;
  private workerEditVersion = 0;
  private inFlightChunks = new Map<string, number>();
  private inFlightFlora = new Map<string, number>();
  private inFlightWaterKey = '';
  private chunkMinEditVersion = new Map<string, number>();
  private floraMinEditVersion = new Map<string, number>();
  private priorityRemeshChunks = new Map<string, { kx: number; kz: number }>();
  private completedChunks: Array<TerrainChunkData & { editVersion: number }> = [];
  private completedFlora: Array<{ key: string; cx: number; cz: number; editVersion: number; buckets: ChunkFloraBuckets }> = [];
  private completedWater: { key: string; editVersion: number; vertices: Float32Array<ArrayBuffer> } | null = null;

  private speciesGpu = new Map<string, SpeciesGpuBuffers>();
  private speciesScratch = new Float32Array(MAX_INSTANCES_PER_SPECIES * CREATURE_INSTANCE_FLOATS);

  constructor(gpu: GpuContext, canvas: HTMLCanvasElement, worldSeed: number, sim: EcosystemSim) {
    this.gpu = gpu;
    this.canvas = canvas;
    this.worldSeed = worldSeed;
    this.initWorldWorker();

    const ctx = canvas.getContext('webgpu');
    if (!ctx) throw new Error('Failed to acquire WebGPU canvas context.');
    this.context = ctx;
    this.context.configure({
      device: gpu.device,
      format: gpu.format,
      alphaMode: 'premultiplied',
    });

    const { device, format } = gpu;

    this.frameLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE,
          buffer: { type: 'uniform' },
        },
      ],
    });

    this.storageReadLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: 'read-only-storage' },
        },
      ],
    });

    const sporesComputeLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
      ],
    });

    const sporesRenderLayout = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } }],
    });

    this.shadowBindGroupLayout = createShadowBindGroupLayout(device);
    this.shadowDepthTex = device.createTexture({
      size: [SHADOW_MAP_SIZE, SHADOW_MAP_SIZE],
      format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.shadowSampler = device.createSampler({
      compare: 'less',
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
    this.shadowBindGroup = device.createBindGroup({
      layout: this.shadowBindGroupLayout,
      entries: [
        { binding: 0, resource: this.shadowDepthTex.createView() },
        { binding: 1, resource: this.shadowSampler },
      ],
    });
    const dummyShadow = createDummyShadowResources(device, this.shadowBindGroupLayout);
    this.dummyShadowTex = dummyShadow.texture;
    this.dummyShadowBindGroup = dummyShadow.bindGroup;

    this.frameUniformBuffer = device.createBuffer({
      size: FRAME_UNIFORM_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.frameBindGroup = device.createBindGroup({
      layout: this.frameLayout,
      entries: [{ binding: 0, resource: { buffer: this.frameUniformBuffer } }],
    });

    const frameOnlyLayout = device.createPipelineLayout({ bindGroupLayouts: [this.frameLayout] });
    const framePlusShadowLayout = device.createPipelineLayout({
      bindGroupLayouts: [this.frameLayout, this.shadowBindGroupLayout],
    });
    const framePlusStorageLayout = device.createPipelineLayout({
      bindGroupLayouts: [this.frameLayout, this.storageReadLayout],
    });
    const framePlusStorageShadowLayout = device.createPipelineLayout({
      bindGroupLayouts: [this.frameLayout, this.storageReadLayout, this.shadowBindGroupLayout],
    });

    const shadowDepthState: GPUDepthStencilState = {
      format: 'depth32float',
      depthWriteEnabled: true,
      depthCompare: 'less',
      depthBias: 2,
      depthBiasSlopeScale: 1.8,
    };

    // Sky pipeline
    const skyModule = device.createShaderModule({ label: 'sky.wgsl', code: skyWgsl });
    this.skyPipeline = device.createRenderPipeline({
      layout: frameOnlyLayout,
      vertex: { module: skyModule, entryPoint: 'vs_main' },
      fragment: { module: skyModule, entryPoint: 'fs_main', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' },
    });

    // Terrain pipeline & shadow caster
    const terrainModule = device.createShaderModule({ label: 'terrain.wgsl', code: terrainWgsl });
    const terrainVertexBuffers: GPUVertexBufferLayout[] = [
      {
        arrayStride: 40,
        attributes: [
          { shaderLocation: 0, offset: 0, format: 'float32x3' },
          { shaderLocation: 1, offset: 12, format: 'float32x3' },
          { shaderLocation: 2, offset: 24, format: 'float32x4' },
        ],
      },
    ];
    this.terrainPipeline = device.createRenderPipeline({
      layout: framePlusShadowLayout,
      vertex: {
        module: terrainModule,
        entryPoint: 'vs_main',
        buffers: terrainVertexBuffers,
      },
      fragment: { module: terrainModule, entryPoint: 'fs_main', targets: [{ format }] },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    });
    this.shadowTerrainPipeline = device.createRenderPipeline({
      layout: frameOnlyLayout,
      vertex: {
        module: terrainModule,
        entryPoint: 'vs_shadow',
        buffers: terrainVertexBuffers,
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: shadowDepthState,
    });

    // Water pipeline
    const waterModule = device.createShaderModule({ label: 'water.wgsl', code: waterWgsl });
    this.waterPipeline = device.createRenderPipeline({
      layout: frameOnlyLayout,
      vertex: {
        module: waterModule,
        entryPoint: 'vs_main',
        buffers: [
          {
            arrayStride: 16,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32' },
            ],
          },
        ],
      },
      fragment: {
        module: waterModule,
        entryPoint: 'fs_main',
        targets: [
          {
            format,
            blend: {
              color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less' },
    });

    // Flora pipeline & shadow caster
    const floraModule = device.createShaderModule({ label: 'flora.wgsl', code: floraWgsl });
    const floraVertexBuffers: GPUVertexBufferLayout[] = [
      {
        arrayStride: 28,
        attributes: [
          { shaderLocation: 0, offset: 0, format: 'float32x3' },
          { shaderLocation: 1, offset: 12, format: 'float32x3' },
          { shaderLocation: 2, offset: 24, format: 'float32' },
        ],
      },
    ];
    this.floraPipeline = device.createRenderPipeline({
      layout: framePlusStorageShadowLayout,
      vertex: {
        module: floraModule,
        entryPoint: 'vs_main',
        buffers: floraVertexBuffers,
      },
      fragment: { module: floraModule, entryPoint: 'fs_main', targets: [{ format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    });
    this.shadowFloraPipeline = device.createRenderPipeline({
      layout: framePlusStorageLayout,
      vertex: {
        module: floraModule,
        entryPoint: 'vs_shadow',
        buffers: floraVertexBuffers,
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: shadowDepthState,
    });

    // Creature pipeline & shadow caster
    this.creaturePipeline = createCreatureRenderPipeline(device, format, framePlusStorageShadowLayout);
    const creatureShadowModule = device.createShaderModule({ label: 'creature.wgsl (shadow)', code: creatureWgsl });
    this.shadowCreaturePipeline = device.createRenderPipeline({
      layout: framePlusStorageLayout,
      vertex: {
        module: creatureShadowModule,
        entryPoint: 'vs_shadow',
        buffers: [
          {
            arrayStride: 48,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32x3' },
              { shaderLocation: 2, offset: 24, format: 'float32x2' },
              { shaderLocation: 3, offset: 32, format: 'float32x4' },
            ],
          },
        ],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: shadowDepthState,
    });

    // FX & Projectiles pipeline
    const fxModule = device.createShaderModule({ label: 'fx.wgsl', code: fxWgsl });
    this.fxPipeline = device.createRenderPipeline({
      layout: framePlusStorageLayout,
      vertex: {
        module: fxModule,
        entryPoint: 'vs_main',
        buffers: [
          {
            arrayStride: 24,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32x3' },
            ],
          },
        ],
      },
      fragment: {
        module: fxModule,
        entryPoint: 'fs_main',
        targets: [
          {
            format,
            blend: {
              color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less' },
    });

    const sphere = buildUnitSphere(8, 12);
    this.fxVertexBuffer = createVertexBuffer(device, sphere.vertices);
    this.fxIndexBuffer = createIndexBuffer(device, sphere.indices);
    this.fxIndexCount = sphere.indexCount;
    this.fxInstanceBuffer = device.createBuffer({
      size: MAX_FX_INSTANCES * 48,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.fxBindGroup = device.createBindGroup({
      layout: this.storageReadLayout,
      entries: [{ binding: 0, resource: { buffer: this.fxInstanceBuffer } }],
    });

    // Solid creature gibs pipeline
    const gibModule = device.createShaderModule({ label: 'gib.wgsl', code: gibWgsl });
    this.gibPipeline = device.createRenderPipeline({
      layout: framePlusStorageLayout,
      vertex: {
        module: gibModule,
        entryPoint: 'vs_main',
        buffers: [
          {
            arrayStride: 24,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32x3' },
            ],
          },
        ],
      },
      fragment: { module: gibModule, entryPoint: 'fs_main', targets: [{ format }] },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    });

    const gibMesh = buildGibMesh();
    this.gibVertexBuffer = createVertexBuffer(device, gibMesh.vertices);
    this.gibIndexBuffer = createIndexBuffer(device, gibMesh.indices);
    this.gibIndexCount = gibMesh.indexCount;
    this.gibInstanceBuffer = device.createBuffer({
      size: MAX_GIBS * 64,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.gibBindGroup = device.createBindGroup({
      layout: this.storageReadLayout,
      entries: [{ binding: 0, resource: { buffer: this.gibInstanceBuffer } }],
    });

    // Compute & Render Spores pipelines
    const sporesComputeModule = device.createShaderModule({ label: 'sporesCompute.wgsl', code: sporesComputeWgsl });
    this.sporesComputePipeline = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, sporesComputeLayout] }),
      compute: { module: sporesComputeModule, entryPoint: 'cs_main' },
    });

    const sporesRenderModule = device.createShaderModule({ label: 'sporesRender.wgsl', code: sporesRenderWgsl });
    this.sporesRenderPipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, sporesRenderLayout] }),
      vertex: { module: sporesRenderModule, entryPoint: 'vs_main' },
      fragment: {
        module: sporesRenderModule,
        entryPoint: 'fs_main',
        targets: [
          {
            format,
            blend: {
              color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less' },
    });

    // Initialize spore particle buffer
    const initialSpores = new Float32Array(SPORE_COUNT * 8);
    for (let i = 0; i < SPORE_COUNT; i++) {
      const b = i * 8;
      initialSpores[b] = (Math.random() - 0.5) * 140;
      initialSpores[b + 1] = Math.random() * 24;
      initialSpores[b + 2] = (Math.random() - 0.5) * 140;
      initialSpores[b + 3] = Math.random() * Math.PI * 2;
      initialSpores[b + 4] = (Math.random() - 0.5) * 0.4;
      initialSpores[b + 5] = 0.05 + Math.random() * 0.25;
      initialSpores[b + 6] = (Math.random() - 0.5) * 0.4;
      initialSpores[b + 7] = 0.25 + Math.random() * 0.5;
    }
    this.sporesBuffer = device.createBuffer({
      size: initialSpores.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      mappedAtCreation: true,
    });
    new Float32Array(this.sporesBuffer.getMappedRange()).set(initialSpores);
    this.sporesBuffer.unmap();

    this.sporesSimUniformBuffer = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    this.sporesComputeBindGroup = device.createBindGroup({
      layout: sporesComputeLayout,
      entries: [
        { binding: 0, resource: { buffer: this.sporesBuffer } },
        { binding: 1, resource: { buffer: this.sporesSimUniformBuffer } },
      ],
    });

    this.sporesRenderBindGroup = device.createBindGroup({
      layout: sporesRenderLayout,
      entries: [{ binding: 0, resource: { buffer: this.sporesBuffer } }],
    });

    // GPU-instanced procedural regional micro-fauna (aerial, terrestrial land, and aquatic)
    const microComputeLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
      ],
    });
    const microRenderLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      ],
    });

    const microComputeModule = device.createShaderModule({
      label: 'microfaunaCompute.wgsl',
      code: microfaunaComputeWgsl,
    });
    this.microfaunaComputePipeline = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, microComputeLayout] }),
      compute: { module: microComputeModule, entryPoint: 'cs_main' },
    });
    const microRenderModule = device.createShaderModule({
      label: 'microfaunaRender.wgsl',
      code: microfaunaRenderWgsl,
    });
    this.microfaunaRenderPipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.frameLayout, microRenderLayout] }),
      vertex: { module: microRenderModule, entryPoint: 'vs_main' },
      fragment: { module: microRenderModule, entryPoint: 'fs_main', targets: [{ format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    });

    const initialMicro = new Float32Array(MICROFAUNA_COUNT * 12);
    for (let i = 0; i < MICROFAUNA_COUNT; i++) {
      const b = i * 12;
      // Very sparse aerial + aquatic ambient life (no land micro-fauna; rare glowing-only nocturnal ones):
      // 22 diurnal aerial (0..2), 8 rare nocturnal glowing aerial (3), 9 diurnal aquatic (4), 5 nocturnal/deep aquatic (5)
      const spIdx =
        i < 22
          ? i % 3
          : i < 30
            ? 3
            : i < 39
              ? 4
              : 5;
      initialMicro[b + 0] = (Math.random() - 0.5) * 104;
      initialMicro[b + 1] = spIdx >= 4 ? -1.0 - Math.random() * 5.0 : 1.8 + Math.random() * 6.5;
      initialMicro[b + 2] = (Math.random() - 0.5) * 104;
      initialMicro[b + 3] = Math.random() * Math.PI * 2;
      initialMicro[b + 4] = (Math.random() - 0.5) * 1.4;
      initialMicro[b + 5] = 0;
      initialMicro[b + 6] = (Math.random() - 0.5) * 1.4;
      initialMicro[b + 7] = 0.78 + Math.random() * 0.46; // sizeJitter
      initialMicro[b + 8] = spIdx;
      initialMicro[b + 9] = 1.0; // habitatVis (refined immediately by compute heightfield)
      initialMicro[b + 10] = 0.0; // hopFrac
      initialMicro[b + 11] = Math.random(); // rngSeed
    }
    this.microfaunaBuffer = device.createBuffer({
      size: initialMicro.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      mappedAtCreation: true,
    });
    new Float32Array(this.microfaunaBuffer.getMappedRange()).set(initialMicro);
    this.microfaunaBuffer.unmap();

    const defaultMicroSpecies = packMicroSpeciesBuffer(
      generateRegionalMicroSpecies(worldSeed, 0, 0, 'meadow'),
    );
    this.microfaunaSpeciesBuffer = device.createBuffer({
      size: MICRO_SPECIES_COUNT * MICRO_SPECIES_BYTES,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      mappedAtCreation: true,
    });
    new Float32Array(this.microfaunaSpeciesBuffer.getMappedRange()).set(defaultMicroSpecies);
    this.microfaunaSpeciesBuffer.unmap();

    this.microfaunaHeightBuffer = device.createBuffer({
      size: this.microfaunaHeightScratch.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });

    this.microfaunaSimUniformBuffer = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.microfaunaComputeBindGroup = device.createBindGroup({
      layout: microComputeLayout,
      entries: [
        { binding: 0, resource: { buffer: this.microfaunaBuffer } },
        { binding: 1, resource: { buffer: this.microfaunaSimUniformBuffer } },
        { binding: 2, resource: { buffer: this.microfaunaSpeciesBuffer } },
        { binding: 3, resource: { buffer: this.microfaunaHeightBuffer } },
      ],
    });
    this.microfaunaRenderBindGroup = device.createBindGroup({
      layout: microRenderLayout,
      entries: [
        { binding: 0, resource: { buffer: this.microfaunaBuffer } },
        { binding: 1, resource: { buffer: this.microfaunaSpeciesBuffer } },
      ],
    });

    this.floraMeshes = createFloraMeshes(device);
    this.waterMesh = buildWaterPlane(device, worldSeed, WATER_HALF_SPAN, WATER_SUBDIVS);

    // Held weapon viewmodel pipeline + offscreen smartphone Reels compositing targets
    this.phoneSampler = device.createSampler({
      magFilter: 'linear',
      minFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
    });
    this.phoneAtlasTex = device.createTexture({
      size: [576, 512],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.phoneCreatureTex = device.createTexture({
      size: [256, 256],
      format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.phoneCreatureDepthTex = device.createTexture({
      size: [256, 256],
      format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.phoneCreatureFrameBuffer = device.createBuffer({
      size: FRAME_UNIFORM_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.phoneCreatureFrameBindGroup = device.createBindGroup({
      layout: this.frameLayout,
      entries: [{ binding: 0, resource: { buffer: this.phoneCreatureFrameBuffer } }],
    });
    this.phoneCreatureInstanceBuffer = device.createBuffer({
      size: CREATURE_INSTANCE_BYTES,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.phoneCreatureInstanceBindGroup = device.createBindGroup({
      layout: this.storageReadLayout,
      entries: [{ binding: 0, resource: { buffer: this.phoneCreatureInstanceBuffer } }],
    });

    const vmLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform' },
        },
        {
          binding: 1,
          visibility: GPUShaderStage.FRAGMENT,
          sampler: { type: 'filtering' },
        },
        {
          binding: 2,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: 'float' },
        },
        {
          binding: 3,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: 'float' },
        },
      ],
    });
    const vmModule = device.createShaderModule({ label: 'viewmodel.wgsl', code: viewmodelWgsl });
    this.viewmodelPipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [vmLayout] }),
      vertex: {
        module: vmModule,
        entryPoint: 'vs_main',
        buffers: [
          {
            arrayStride: 40,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32x3' },
              { shaderLocation: 2, offset: 24, format: 'float32x3' },
              { shaderLocation: 3, offset: 36, format: 'float32' },
            ],
          },
        ],
      },
      fragment: { module: vmModule, entryPoint: 'fs_main', targets: [{ format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    });
    this.viewmodelUniformBuffer = device.createBuffer({
      size: 128,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.viewmodelBindGroup = device.createBindGroup({
      layout: vmLayout,
      entries: [
        { binding: 0, resource: { buffer: this.viewmodelUniformBuffer } },
        { binding: 1, resource: this.phoneSampler },
        { binding: 2, resource: this.phoneAtlasTex.createView() },
        { binding: 3, resource: this.phoneCreatureTex.createView() },
      ],
    });
    this.worldLanternUniformBuffer = device.createBuffer({
      size: 128,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.worldLanternBindGroup = device.createBindGroup({
      layout: vmLayout,
      entries: [
        { binding: 0, resource: { buffer: this.worldLanternUniformBuffer } },
        { binding: 1, resource: this.phoneSampler },
        { binding: 2, resource: this.phoneAtlasTex.createView() },
        { binding: 3, resource: this.phoneCreatureTex.createView() },
      ],
    });
    this.weaponMeshes = createWeaponMeshes(device);

    this.uploadSpeciesMeshes(sim);
    this.resize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
  }

  private ensureSpeciesGpu(genome: CreatureGenome, sim: EcosystemSim): SpeciesGpuBuffers {
    const existing = this.speciesGpu.get(genome.id);
    if (existing) return existing;

    const { device } = this.gpu;
    const mesh = sim.getMesh(genome);
    const instanceBuffer = device.createBuffer({
      size: MAX_INSTANCES_PER_SPECIES * CREATURE_INSTANCE_BYTES,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const bindGroup = device.createBindGroup({
      layout: this.storageReadLayout,
      entries: [{ binding: 0, resource: { buffer: instanceBuffer } }],
    });
    const entry: SpeciesGpuBuffers = {
      vertexBuffer: createVertexBuffer(device, mesh.vertices),
      indexBuffer: createIndexBuffer(device, mesh.indices),
      indexCount: mesh.indexCount,
      instanceBuffer,
      bindGroup,
    };
    this.speciesGpu.set(genome.id, entry);
    return entry;
  }

  uploadSpeciesMeshes(sim: EcosystemSim): void {
    for (const entry of this.speciesGpu.values()) {
      entry.vertexBuffer.destroy();
      entry.indexBuffer.destroy();
      entry.instanceBuffer.destroy();
    }
    this.speciesGpu.clear();

    for (const c of sim.creatures) {
      this.ensureSpeciesGpu(c.genome, sim);
    }
  }

  private initWorldWorker(): void {
    try {
      if (typeof Worker === 'undefined') return;
      const worker = new Worker(new URL('./worldWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (ev: MessageEvent<WorldWorkerResponse>) => {
        const msg = ev.data;
        if (msg.generation !== this.workerGeneration) return;
        if (msg.type === 'chunk') {
          if (this.inFlightChunks.get(msg.key) === msg.editVersion) {
            this.inFlightChunks.delete(msg.key);
          }
          const minVer = this.chunkMinEditVersion.get(msg.key) ?? 0;
          if (msg.editVersion < minVer) return;
          this.completedChunks.push({
            key: msg.key,
            cx: msg.cx,
            cz: msg.cz,
            editVersion: msg.editVersion,
            vertices: msg.vertices,
            indices: msg.indices,
          });
        } else if (msg.type === 'flora') {
          if (this.inFlightFlora.get(msg.key) === msg.editVersion) {
            this.inFlightFlora.delete(msg.key);
          }
          const minVer = this.floraMinEditVersion.get(msg.key) ?? 0;
          if (msg.editVersion < minVer) return;
          this.completedFlora.push({
            key: msg.key,
            cx: msg.cx,
            cz: msg.cz,
            editVersion: msg.editVersion,
            buckets: msg.buckets,
          });
        } else if (msg.type === 'water') {
          if (this.inFlightWaterKey === msg.key) this.inFlightWaterKey = '';
          this.completedWater = { key: msg.key, editVersion: msg.editVersion, vertices: msg.vertices };
        }
      };
      worker.onerror = () => {
        // Fall back seamlessly to staggered synchronous streaming if worker fails
        this.worldWorker?.terminate();
        this.worldWorker = null;
        this.inFlightChunks.clear();
        this.inFlightFlora.clear();
        this.inFlightWaterKey = '';
      };
      this.worldWorker = worker;
      this.syncWorkerWorldEdits();
    } catch {
      this.worldWorker = null;
    }
  }

  private postWorkerJob(req: WorldWorkerRequest): void {
    this.worldWorker?.postMessage(req);
  }

  private syncWorkerWorldEdits(): void {
    this.postWorkerJob({
      type: 'syncWorldEdits',
      craters: getTerrainCraters().map((c) => ({ ...c })),
      destroyedCrystals: getDestroyedCrystals(),
    });
  }

  getFloraChunkCache(): ReadonlyMap<string, ChunkFloraBuckets> {
    return this.floraChunkCache;
  }

  /** Adjusts streaming chunk radius (1..4), water plane span, far clip plane, and atmospheric fog density. */
  setRenderDistance(radius: number): void {
    const clamped = Math.max(1, Math.min(4, Math.round(radius)));
    if (clamped === this.renderDistance) return;
    this.renderDistance = clamped;
    this.renderDistanceDirty = true;
    this.waterPending = true;
    this.floraDirty = true;
  }

  getRenderDistance(): number {
    return this.renderDistance;
  }

  private getWaterHalfSpan(): number {
    return Math.max(WATER_HALF_SPAN, (this.renderDistance + 0.85) * CHUNK_SIZE);
  }

  /** Shatters and removes a single crystal spire immediately (< 0.1ms) and syncs to worker. */
  destroyCrystal(cx: number, cz: number, crystalId: string): void {
    markCrystalDestroyed(crystalId);
    this.workerEditVersion++;
    const k = `${cx},${cz}`;
    this.floraMinEditVersion.set(k, this.workerEditVersion);
    if (this.inFlightFlora.has(k)) {
      this.inFlightFlora.delete(k);
    }
    this.syncWorkerWorldEdits();
    const buckets = this.floraChunkCache.get(k);
    if (buckets && removeCrystalFromBuckets(buckets, crystalId)) {
      registerChunkFloraColliders(cx, cz, this.worldSeed, buckets);
      this.floraDirty = true;
    }
  }

  /** Carves a nuclear crater, clears foliage inside blast radius, and re-meshes affected chunks off-thread. */
  applyTerrainCrater(crater: TerrainCrater): void {
    const evicted = addTerrainCrater(crater);
    this.workerEditVersion++;
    clearChunkColliderCache();
    this.syncWorkerWorldEdits();

    // Immediately strip all flora instances inside the blast zone and re-project rim foliage heights
    const rimOuterR = crater.radius * 1.48;
    const rimOuterR2 = rimOuterR * rimOuterR;
    for (const [k, buckets] of this.floraChunkCache) {
      const [kxStr, kzStr] = k.split(',');
      const kx = Number(kxStr);
      const kz = Number(kzStr);
      let touched = false;
      for (const kind of ALL_FLORA_KINDS) {
        const src = buckets[kind];
        if (src.length === 0) continue;
        const kept: number[] = [];
        let modified = false;
        for (let i = 0; i < src.length; i += 12) {
          const fx = src[i];
          const fz = src[i + 2];
          if (isPointInCraterBlast(fx, fz, 1.18)) {
            modified = true;
            continue;
          }
          let fy = src[i + 1];
          const dx = fx - crater.x;
          const dz = fz - crater.z;
          if (dx * dx + dz * dz <= rimOuterR2) {
            const newH = sampleTerrain(fx, fz, this.worldSeed).height;
            if (Math.abs(newH - fy) > 0.05 && fy >= WATER_LEVEL - 0.6) {
              fy = newH;
              modified = true;
            }
          }
          kept.push(fx, fy, fz);
          for (let j = 3; j < 12; j++) kept.push(src[i + j]);
        }
        if (modified) {
          buckets[kind] = new Float32Array(kept);
          touched = true;
        }
      }
      // Re-register colliders for ALL cached chunks so untouched chunks don't hitch on main thread
      registerChunkFloraColliders(kx, kz, this.worldSeed, buckets);
      if (touched) {
        this.floraDirty = true;
      }
    }

    const queueAffectedChunks = (c: TerrainCrater) => {
      const reach = c.radius * 1.55 + 4;
      const minCx = Math.floor((c.x - reach) / CHUNK_SIZE);
      const maxCx = Math.floor((c.x + reach) / CHUNK_SIZE);
      const minCz = Math.floor((c.z - reach) / CHUNK_SIZE);
      const maxCz = Math.floor((c.z + reach) / CHUNK_SIZE);

      for (let kz = minCz; kz <= maxCz; kz++) {
        for (let kx = minCx; kx <= maxCx; kx++) {
          const k = `${kx},${kz}`;
          this.chunkMinEditVersion.set(k, this.workerEditVersion);
          this.floraMinEditVersion.set(k, this.workerEditVersion);
          if (this.inFlightFlora.has(k)) {
            this.inFlightFlora.delete(k);
          }
          const loaded = this.chunks.has(k);
          const inFlight = this.inFlightChunks.has(k);
          if (!loaded && !inFlight) continue;
          if (this.worldWorker) {
            this.inFlightChunks.delete(k);
            this.priorityRemeshChunks.set(k, { kx, kz });
          } else if (loaded) {
            const old = this.chunks.get(k);
            old?.vertexBuffer.destroy();
            old?.indexBuffer.destroy();
            this.chunks.set(k, buildTerrainChunk(this.gpu.device, kx, kz, this.worldSeed));
          }
        }
      }
    };

    queueAffectedChunks(crater);
    if (evicted) {
      queueAffectedChunks(evicted);
    }

    // Also refresh water vertices if the crater floor reaches near or below sea level
    if (crater.y - crater.depth < WATER_LEVEL + 2.5 || (evicted && evicted.y - evicted.depth < WATER_LEVEL + 2.5)) {
      this.waterPending = true;
    }
  }

  setWorldSeed(worldSeed: number, sim: EcosystemSim): void {
    this.worldSeed = worldSeed;
    clearTerrainCraters();
    resetDestroyedCrystals();
    clearChunkColliderCache();
    this.workerGeneration++;
    this.workerEditVersion++;
    this.inFlightChunks.clear();
    this.inFlightFlora.clear();
    this.inFlightWaterKey = '';
    this.chunkMinEditVersion.clear();
    this.floraMinEditVersion.clear();
    this.priorityRemeshChunks.clear();
    this.completedChunks.length = 0;
    this.completedFlora.length = 0;
    this.completedWater = null;
    this.syncWorkerWorldEdits();
    for (const chunk of this.chunks.values()) {
      chunk.vertexBuffer.destroy();
      chunk.indexBuffer.destroy();
    }
    this.chunks.clear();
    this.floraChunkCache.clear();
    this.floraDirty = false;
    this.waterPending = false;
    this.lastChunkKey = '';
    this.waterCenterKey = '';
    this.smoothedFogTint = null;
    this.lastMicroRegionKey = '';
    this.lastMicroHeightX = Number.NaN;
    this.lastMicroHeightZ = Number.NaN;
    this.uploadSpeciesMeshes(sim);
  }

  private ensureMicroFaunaContext(px: number, pz: number, biome: BiomeId): void {
    // 1. Procedurally regenerate local micro-species when crossing region or biome boundaries
    const rx = Math.floor(px / MICRO_REGION_SIZE);
    const rz = Math.floor(pz / MICRO_REGION_SIZE);
    const regionKey = `${rx},${rz},${biome}`;
    if (regionKey !== this.lastMicroRegionKey) {
      this.lastMicroRegionKey = regionKey;
      const packed = packMicroSpeciesBuffer(generateRegionalMicroSpecies(this.worldSeed, rx, rz, biome));
      this.gpu.device.queue.writeBuffer(this.microfaunaSpeciesBuffer, 0, packed);
    }

    // 2. Refresh 32x32 local terrain heightfield lazily when camera moves > 14m (~3ms vs 12.7ms every 5m)
    const moved =
      Number.isNaN(this.lastMicroHeightX) ||
      Math.hypot(px - this.lastMicroHeightX, pz - this.lastMicroHeightZ) > 14.0;
    if (!moved) return;
    this.lastMicroHeightX = px;
    this.lastMicroHeightZ = pz;

    const n = MICRO_HEIGHT_GRID_N;
    const half = MICRO_HEIGHT_GRID_SPAN * 0.5;
    const minX = px - half;
    const minZ = pz - half;
    const cellSize = MICRO_HEIGHT_GRID_SPAN / (n - 1);
    const buf = this.microfaunaHeightScratch;
    buf[0] = minX;
    buf[1] = minZ;
    buf[2] = 1 / cellSize;
    buf[3] = n;
    let outIdx = 4;
    for (let iz = 0; iz < n; iz++) {
      const wz = minZ + iz * cellSize;
      for (let ix = 0; ix < n; ix++) {
        buf[outIdx++] = sampleTerrain(minX + ix * cellSize, wz, this.worldSeed).height;
      }
    }
    this.gpu.device.queue.writeBuffer(this.microfaunaHeightBuffer, 0, buf);
  }

  resize(clientWidth: number, clientHeight: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(clientWidth * dpr));
    const h = Math.max(1, Math.floor(clientHeight * dpr));
    if (w === this.width && h === this.height && this.depthTexture) return;

    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;

    this.depthTexture?.destroy();
    this.depthTexture = this.gpu.device.createTexture({
      size: [w, h],
      format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
  }

  private uploadMergedFlora(cx: number, cz: number, allowSyncBuild = false): void {
    const floraR = Math.min(this.renderDistance, 2);
    const merged = floraRecord<number[]>(() => []);
    for (let dz = -floraR; dz <= floraR; dz++) {
      for (let dx = -floraR; dx <= floraR; dx++) {
        if (floraR >= 2 && dx * dx + dz * dz > floraR * floraR + 1.25) continue;
        const kx = cx + dx;
        const kz = cz + dz;
        const k = `${kx},${kz}`;
        let buckets = this.floraChunkCache.get(k);
        if (!buckets) {
          if (!allowSyncBuild) continue;
          buckets = generateChunkFlora(kx, kz, this.worldSeed);
          this.floraChunkCache.set(k, buckets);
          registerChunkFloraColliders(kx, kz, this.worldSeed, buckets);
        }
        for (const kind of ALL_FLORA_KINDS) {
          const src = buckets[kind];
          const dst = merged[kind];
          for (let i = 0; i < src.length; i++) {
            dst.push(src[i]);
          }
        }
      }
    }

    for (const kind of ALL_FLORA_KINDS) {
      this.floraInstanceBuffers[kind]?.destroy();
      const arr = new Float32Array(merged[kind]);
      this.floraCounts[kind] = arr.length / 12;
      if (arr.length > 0) {
        const buf = this.gpu.device.createBuffer({
          size: arr.byteLength,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
          mappedAtCreation: true,
        });
        new Float32Array(buf.getMappedRange()).set(arr);
        buf.unmap();
        this.floraInstanceBuffers[kind] = buf;
        this.floraBindGroups[kind] = this.gpu.device.createBindGroup({
          layout: this.storageReadLayout,
          entries: [{ binding: 0, resource: { buffer: buf } }],
        });
      } else {
        this.floraInstanceBuffers[kind] = null;
        this.floraBindGroups[kind] = null;
      }
    }
  }

  private ensureChunksAround(px: number, pz: number): void {
    const cx = Math.floor(px / CHUNK_SIZE);
    const cz = Math.floor(pz / CHUNK_SIZE);
    const R = this.renderDistance;
    const floraR = Math.min(R, 2);
    const key = `${cx},${cz}`;
    const waterKey = `${cx},${cz}:${R}:${this.workerEditVersion}`;
    const chunkMoved = key !== this.lastChunkKey || this.renderDistanceDirty;
    const isInitialLoad = this.chunks.size === 0;

    const neededChunks = new Set<string>();
    const neededFlora = new Set<string>();
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        if (R >= 2 && dx * dx + dz * dz > R * R + 1.25) continue;
        neededChunks.add(`${cx + dx},${cz + dz}`);
      }
    }
    for (let dz = -floraR; dz <= floraR; dz++) {
      for (let dx = -floraR; dx <= floraR; dx++) {
        if (floraR >= 2 && dx * dx + dz * dz > floraR * floraR + 1.25) continue;
        neededFlora.add(`${cx + dx},${cz + dz}`);
      }
    }

    if (chunkMoved) {
      this.lastChunkKey = key;
      this.renderDistanceDirty = false;
      for (const [k, chunk] of this.chunks) {
        if (!neededChunks.has(k)) {
          chunk.vertexBuffer.destroy();
          chunk.indexBuffer.destroy();
          this.chunks.delete(k);
        }
      }
      for (const k of this.floraChunkCache.keys()) {
        if (!neededFlora.has(k)) {
          this.floraChunkCache.delete(k);
          const [kxStr, kzStr] = k.split(',');
          evictChunkColliderCache(Number(kxStr), Number(kzStr), this.worldSeed);
        }
      }
      for (const k of this.priorityRemeshChunks.keys()) {
        if (!neededChunks.has(k)) {
          this.priorityRemeshChunks.delete(k);
        }
      }
      this.floraDirty = true;
      if (this.waterCenterKey !== waterKey) {
        this.waterPending = true;
      }
    }

    // Drain completed off-thread Web Worker buffers (< 0.5ms GPU uploads on main thread)
    if (this.completedChunks.length > 0) {
      for (let i = 0; i < this.completedChunks.length; i++) {
        const data = this.completedChunks[i];
        if (neededChunks.has(data.key)) {
          const old = this.chunks.get(data.key);
          if (old) {
            old.vertexBuffer.destroy();
            old.indexBuffer.destroy();
          }
          this.chunks.set(data.key, uploadTerrainChunk(this.gpu.device, data));
        }
      }
      this.completedChunks.length = 0;
    }

    if (this.completedFlora.length > 0) {
      for (let i = 0; i < this.completedFlora.length; i++) {
        const item = this.completedFlora[i];
        if (neededFlora.has(item.key)) {
          this.floraChunkCache.set(item.key, item.buckets);
          registerChunkFloraColliders(item.cx, item.cz, this.worldSeed, item.buckets);
          this.floraDirty = true;
        }
      }
      this.completedFlora.length = 0;
    }

    if (this.completedWater) {
      if (this.completedWater.key === waterKey) {
        this.gpu.device.queue.writeBuffer(this.waterMesh.vertexBuffer, 0, this.completedWater.vertices);
        this.waterCenterKey = waterKey;
        this.waterPending = false;
      }
      this.completedWater = null;
    }

    const missingChunks: Array<{ kx: number; kz: number; k: string; d2: number; inner: boolean }> = [];
    const missingFlora: Array<{ kx: number; kz: number; k: string; d2: number }> = [];
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        if (R >= 2 && dx * dx + dz * dz > R * R + 1.25) continue;
        const kx = cx + dx;
        const kz = cz + dz;
        const k = `${kx},${kz}`;
        const mx = (kx + 0.5) * CHUNK_SIZE - px;
        const mz = (kz + 0.5) * CHUNK_SIZE - pz;
        const d2 = mx * mx + mz * mz;
        if (!this.chunks.has(k) && !this.inFlightChunks.has(k)) {
          missingChunks.push({ kx, kz, k, d2, inner: Math.abs(dx) <= 1 && Math.abs(dz) <= 1 });
        }
        if (neededFlora.has(k) && !this.floraChunkCache.has(k) && !this.inFlightFlora.has(k)) {
          missingFlora.push({ kx, kz, k, d2 });
        }
      }
    }

    const waterHalfSpan = this.getWaterHalfSpan();

    // Initial load: populate inner 3x3 synchronously so frame 1 is complete; outer rings stream via bounded worker queue
    if (isInitialLoad) {
      for (const m of missingChunks) {
        if (m.inner) {
          this.chunks.set(m.k, buildTerrainChunk(this.gpu.device, m.kx, m.kz, this.worldSeed));
        }
      }
      // Build inner 3x3 flora synchronously; stream outer flora ring off-thread if renderDistance >= 2
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const kx = cx + dx;
          const kz = cz + dz;
          const k = `${kx},${kz}`;
          if (!this.floraChunkCache.has(k)) {
            const b = generateChunkFlora(kx, kz, this.worldSeed);
            this.floraChunkCache.set(k, b);
            registerChunkFloraColliders(kx, kz, this.worldSeed, b);
          }
        }
      }
      this.uploadMergedFlora(cx, cz, false);
      this.floraDirty = false;
      this.waterCenterKey = waterKey;
      this.waterPending = false;
      const offsetX = (cx + 0.5) * CHUNK_SIZE;
      const offsetZ = (cz + 0.5) * CHUNK_SIZE;
      const v = buildWaterVertices(this.worldSeed, offsetX, offsetZ, waterHalfSpan, WATER_SUBDIVS);
      this.gpu.device.queue.writeBuffer(this.waterMesh.vertexBuffer, 0, v);
      return;
    }

    // Async Web Worker path: bounded priority dispatch so craters and nearby chunks never stall behind distant work
    if (this.worldWorker) {
      const MAX_IN_FLIGHT = 2;
      const getInFlightCount = () =>
        this.inFlightChunks.size + this.inFlightFlora.size + (this.inFlightWaterKey ? 1 : 0);

      // 1. Highest priority: crater / world-edit re-meshes
      if (this.priorityRemeshChunks.size > 0 && getInFlightCount() < MAX_IN_FLIGHT) {
        const priList = Array.from(this.priorityRemeshChunks.entries()).map(([pk, coord]) => {
          const mx = (coord.kx + 0.5) * CHUNK_SIZE - px;
          const mz = (coord.kz + 0.5) * CHUNK_SIZE - pz;
          return { pk, kx: coord.kx, kz: coord.kz, d2: mx * mx + mz * mz };
        });
        priList.sort((a, b) => a.d2 - b.d2);
        for (let i = 0; i < priList.length && getInFlightCount() < MAX_IN_FLIGHT; i++) {
          const p = priList[i];
          this.priorityRemeshChunks.delete(p.pk);
          if (!neededChunks.has(p.pk)) continue;
          this.inFlightChunks.set(p.pk, this.workerEditVersion);
          this.postWorkerJob({
            type: 'chunk',
            generation: this.workerGeneration,
            editVersion: this.workerEditVersion,
            worldSeed: this.worldSeed,
            cx: p.kx,
            cz: p.kz,
          });
        }
      }

      // 2. Water depth mesh update
      if (this.waterPending && this.inFlightWaterKey !== waterKey && getInFlightCount() < MAX_IN_FLIGHT) {
        this.inFlightWaterKey = waterKey;
        this.postWorkerJob({
          type: 'water',
          generation: this.workerGeneration,
          editVersion: this.workerEditVersion,
          worldSeed: this.worldSeed,
          key: waterKey,
          offsetX: (cx + 0.5) * CHUNK_SIZE,
          offsetZ: (cz + 0.5) * CHUNK_SIZE,
          halfSpan: waterHalfSpan,
          subdivs: WATER_SUBDIVS,
        });
      }

      // 3. Nearest missing terrain chunks
      if (missingChunks.length > 0 && getInFlightCount() < MAX_IN_FLIGHT) {
        missingChunks.sort((a, b) => a.d2 - b.d2);
        for (let i = 0; i < missingChunks.length && getInFlightCount() < MAX_IN_FLIGHT; i++) {
          const m = missingChunks[i];
          this.inFlightChunks.set(m.k, this.workerEditVersion);
          this.postWorkerJob({
            type: 'chunk',
            generation: this.workerGeneration,
            editVersion: this.workerEditVersion,
            worldSeed: this.worldSeed,
            cx: m.kx,
            cz: m.kz,
          });
        }
      }

      // 4. Nearest missing flora chunks
      if (missingFlora.length > 0 && getInFlightCount() < MAX_IN_FLIGHT) {
        missingFlora.sort((a, b) => a.d2 - b.d2);
        for (let i = 0; i < missingFlora.length && getInFlightCount() < MAX_IN_FLIGHT; i++) {
          const mf = missingFlora[i];
          this.inFlightFlora.set(mf.k, this.workerEditVersion);
          this.postWorkerJob({
            type: 'flora',
            generation: this.workerGeneration,
            editVersion: this.workerEditVersion,
            worldSeed: this.worldSeed,
            cx: mf.kx,
            cz: mf.kz,
          });
        }
      }

      if (this.floraDirty) {
        this.uploadMergedFlora(cx, cz, false);
        this.floraDirty = false;
      }
      return;
    }

    // Fallback (no Web Worker): stagger synchronous work strictly to ONE unit per frame
    if (missingChunks.length > 0) {
      missingChunks.sort((a, b) => a.d2 - b.d2);
      const m = missingChunks[0];
      this.chunks.set(m.k, buildTerrainChunk(this.gpu.device, m.kx, m.kz, this.worldSeed));
      return;
    }

    if (this.waterPending) {
      this.waterPending = false;
      this.waterCenterKey = waterKey;
      const offsetX = (cx + 0.5) * CHUNK_SIZE;
      const offsetZ = (cz + 0.5) * CHUNK_SIZE;
      const v = buildWaterVertices(this.worldSeed, offsetX, offsetZ, waterHalfSpan, WATER_SUBDIVS);
      this.gpu.device.queue.writeBuffer(this.waterMesh.vertexBuffer, 0, v);
      return;
    }

    if (missingFlora.length > 0) {
      missingFlora.sort((a, b) => a.d2 - b.d2);
      const mf = missingFlora[0];
      const buckets = generateChunkFlora(mf.kx, mf.kz, this.worldSeed);
      this.floraChunkCache.set(mf.k, buckets);
      registerChunkFloraColliders(mf.kx, mf.kz, this.worldSeed, buckets);
      this.floraDirty = true;
      if (missingFlora.length === 1) {
        this.uploadMergedFlora(cx, cz, false);
        this.floraDirty = false;
      }
      return;
    }

    if (this.floraDirty) {
      this.uploadMergedFlora(cx, cz, false);
      this.floraDirty = false;
    }
  }

  render(
    camPos: [number, number, number],
    yaw: number,
    pitch: number,
    time: number,
    dt: number,
    timeOfDay: number,
    fogTint: [number, number, number],
    sim: EcosystemSim,
    fovDeg = 68,
    combat?: CombatManager,
    activeWeapon: WeaponId = 'magnifier',
    moveBob = 0,
    catalog: Record<string, CatalogEntry> = {},
    escapeBlend = 0,
    biomeId: BiomeId = 'meadow',
  ): void {
    this.ensureChunksAround(camPos[0], camPos[2]);
    this.ensureMicroFaunaContext(camPos[0], camPos[2], biomeId);

    const aspect = this.width / this.height;
    const farClip = Math.max(420, (this.renderDistance + 2.5) * CHUNK_SIZE * 1.45);
    const proj = mat4.perspective((fovDeg * Math.PI) / 180, aspect, 0.14, farClip);

    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const sy = Math.sin(yaw);
    const cy = Math.cos(yaw);
    const forward: [number, number, number] = [sy * cp, sp, cy * cp];
    const target: [number, number, number] = [
      camPos[0] + forward[0],
      camPos[1] + forward[1],
      camPos[2] + forward[2],
    ];
    const view = mat4.lookAt(camPos, target, [0, 1, 0]);
    const viewProj = mat4.multiply(proj, view);
    const invViewProj = mat4.inverse(viewProj);

    // Sun orbit from timeOfDay in [0, 1] (0.25 = noon, 0.5 = sunset, 0.75 = midnight)
    const sunAngle = (timeOfDay - 0.05) * Math.PI * 2;
    const sunX = Math.cos(sunAngle) * 0.75;
    const sunY = Math.sin(sunAngle);
    const sunZ = 0.45;
    const sunLen = Math.hypot(sunX, sunY, sunZ) || 1;
    const dayScale = Math.max(0.032, Math.min(1, (sunY / sunLen + 0.14) * 1.4));

    // Active lantern light source: placed world lantern (persists across weapons!) or held lantern in hand
    let lanternX = 0;
    let lanternY = 0;
    let lanternZ = 0;
    let lanternIntensity = 0;
    const placedLantern = combat?.placedLantern ?? null;
    if (placedLantern) {
      lanternX = placedLantern.x;
      lanternY = placedLantern.y + 0.18;
      lanternZ = placedLantern.z;
      lanternIntensity = 2.65;
    } else if (activeWeapon === 'lantern') {
      lanternX = camPos[0] + forward[0] * 0.6 - cy * 0.28;
      lanternY = camPos[1] + forward[1] * 0.6 - 0.12;
      lanternZ = camPos[2] + forward[2] * 0.6 + sy * 0.28;
      lanternIntensity = 2.40;
    }

    const sunNormX = sunX / sunLen;
    const sunNormY = sunY / sunLen;
    const sunNormZ = sunZ / sunLen;

    // Texel-snapped orthographic directional shadow frustum centered around player
    const sDirY = Math.max(0.18, sunNormY);
    const sDirLen = Math.hypot(sunNormX, sDirY, sunNormZ) || 1;
    const sxLight = sunNormX / sDirLen;
    const syLight = sDirY / sDirLen;
    const szLight = sunNormZ / sDirLen;
    const shadowDist = 155;
    const rawLightView = mat4.lookAt(
      [camPos[0] + sxLight * shadowDist, camPos[1] + syLight * shadowDist, camPos[2] + szLight * shadowDist],
      [camPos[0], camPos[1], camPos[2]],
      Math.abs(syLight) > 0.96 ? [0, 0, 1] : [0, 1, 0],
    );
    const texelWorld = (SHADOW_HALF_EXTENT * 2) / SHADOW_MAP_SIZE;
    const lightView = mat4.clone(rawLightView);
    lightView[12] = Math.round(rawLightView[12] / texelWorld) * texelWorld;
    lightView[13] = Math.round(rawLightView[13] / texelWorld) * texelWorld;
    const lightProj = mat4.ortho(
      -SHADOW_HALF_EXTENT,
      SHADOW_HALF_EXTENT,
      -SHADOW_HALF_EXTENT,
      SHADOW_HALF_EXTENT,
      1.0,
      360.0,
    );
    const lightViewProj = mat4.multiply(lightProj, lightView);

    // Exponentially damp biome sky/fog tint over time so rapid crossings or cliff leaps transition smoothly
    if (!this.smoothedFogTint) {
      this.smoothedFogTint = [fogTint[0], fogTint[1], fogTint[2]];
    } else {
      const fogLerp = 1.0 - Math.exp(-Math.min(0.1, Math.max(0.001, dt)) * 1.15);
      this.smoothedFogTint[0] += (fogTint[0] - this.smoothedFogTint[0]) * fogLerp;
      this.smoothedFogTint[1] += (fogTint[1] - this.smoothedFogTint[1]) * fogLerp;
      this.smoothedFogTint[2] += (fogTint[2] - this.smoothedFogTint[2]) * fogLerp;
    }

    // High-yield orbital strike sky darkening: eclipses sun into smoky ember-twilight before & after detonation
    const nukeDarken = Math.max(0, Math.min(1, combat?.nukeSkyDarken ?? 0));
    const eclipsedSunY = sunNormY * (1.0 - nukeDarken * 0.92) - nukeDarken * 0.14;
    const eclipsedLen = Math.hypot(sunNormX, eclipsedSunY, sunNormZ) || 1;
    const effSunX = sunNormX / eclipsedLen;
    const effSunY = eclipsedSunY / eclipsedLen;
    const effSunZ = sunNormZ / eclipsedLen;

    const ashFogR = 0.16;
    const ashFogG = 0.085;
    const ashFogB = 0.07;
    const fogR = this.smoothedFogTint[0] * dayScale * (1.0 - nukeDarken * 0.86) + ashFogR * nukeDarken;
    const fogG = this.smoothedFogTint[1] * dayScale * (1.0 - nukeDarken * 0.88) + ashFogG * nukeDarken;
    const fogB = this.smoothedFogTint[2] * dayScale * (1.0 - nukeDarken * 0.90) + ashFogB * nukeDarken;
    const baseFogDens = 0.0068 / (0.45 + 0.55 * this.renderDistance);
    const fogDens = baseFogDens + nukeDarken * 0.0052;

    const frameData = new Float32Array(FRAME_UNIFORM_FLOATS);
    frameData.set(viewProj, 0);
    frameData.set(invViewProj, 16);
    frameData.set(lightViewProj, 32);
    frameData.set([camPos[0], camPos[1], camPos[2], time], 48);
    frameData.set([effSunX, effSunY, effSunZ, timeOfDay], 52);
    frameData.set([fogR, fogG, fogB, fogDens], 56);
    frameData.set([lanternX, lanternY, lanternZ, lanternIntensity], 60);
    this.gpu.device.queue.writeBuffer(this.frameUniformBuffer, 0, frameData);

    this.gpu.device.queue.writeBuffer(
      this.sporesSimUniformBuffer,
      0,
      new Float32Array([Math.min(dt, 0.05), time, 68, 0]),
    );
    this.gpu.device.queue.writeBuffer(
      this.microfaunaSimUniformBuffer,
      0,
      new Float32Array([Math.min(dt, 0.05), time, 52, MICRO_SPECIES_COUNT]),
    );

    // Group creatures by species for instanced drawing
    const grouped = new Map<string, typeof sim.creatures>();
    for (const c of sim.creatures) {
      if (c.dead) continue;
      let arr = grouped.get(c.genome.id);
      if (!arr) {
        arr = [];
        grouped.set(c.genome.id, arr);
      }
      if (arr.length < MAX_INSTANCES_PER_SPECIES) arr.push(c);
    }

    // Prune unused species GPU caches if exploring across many regions
    if (this.speciesGpu.size > 44) {
      for (const [id, gpuEntry] of this.speciesGpu) {
        if (!grouped.has(id)) {
          gpuEntry.vertexBuffer.destroy();
          gpuEntry.indexBuffer.destroy();
          gpuEntry.instanceBuffer.destroy();
          this.speciesGpu.delete(id);
        }
      }
    }

    for (const [, list] of grouped) {
      if (list.length === 0) continue;
      const gpuEntry = this.ensureSpeciesGpu(list[0].genome, sim);
      const meshInfo = sim.getMesh(list[0].genome);
      const bodyKind = list[0].genome.bodyPlan === 'jelly' ? 1 : list[0].genome.bodyPlan === 'anomaly' ? 2 : 0;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        const g = c.genome;
        const base = i * CREATURE_INSTANCE_FLOATS;
        const cy = Math.cos(c.yaw);
        const sy = Math.sin(c.yaw);
        const cp = Math.cos(c.pitch);
        const sp = Math.sin(c.pitch);
        const cr = Math.cos(c.roll);
        const sr = Math.sin(c.roll);

        // Column 0: Ry * Rx * Rz * (1, 0, 0) * juvenileScale
        const sc = c.juvenileScale;
        const c0x = cr;
        const c0y = sr * cp;
        const c0z = sr * sp;
        this.speciesScratch[base + 0] = (cy * c0x + sy * c0z) * sc;
        this.speciesScratch[base + 1] = c0y * sc;
        this.speciesScratch[base + 2] = (-sy * c0x + cy * c0z) * sc;
        this.speciesScratch[base + 3] = 0;

        // Column 1: Ry * Rx * Rz * (0, 1, 0) * juvenileScale
        const c1x = -sr;
        const c1y = cr * cp;
        const c1z = cr * sp;
        this.speciesScratch[base + 4] = (cy * c1x + sy * c1z) * sc;
        this.speciesScratch[base + 5] = c1y * sc;
        this.speciesScratch[base + 6] = (-sy * c1x + cy * c1z) * sc;
        this.speciesScratch[base + 7] = 0;

        // Column 2: Ry * Rx * Rz * (0, 0, 1) * juvenileScale
        const c2y = -sp;
        const c2z = cp;
        this.speciesScratch[base + 8] = sy * c2z * sc;
        this.speciesScratch[base + 9] = c2y * sc;
        this.speciesScratch[base + 10] = cy * c2z * sc;
        this.speciesScratch[base + 11] = 0;

        this.speciesScratch[base + 12] = c.x;
        this.speciesScratch[base + 13] = c.y;
        this.speciesScratch[base + 14] = c.z;
        this.speciesScratch[base + 15] = 1;

        this.speciesScratch[base + 16] = g.colorA[0];
        this.speciesScratch[base + 17] = g.colorA[1];
        this.speciesScratch[base + 18] = g.colorA[2];
        this.speciesScratch[base + 19] = g.patternType;

        this.speciesScratch[base + 20] = g.colorB[0];
        this.speciesScratch[base + 21] = g.colorB[1];
        this.speciesScratch[base + 22] = g.colorB[2];
        this.speciesScratch[base + 23] = g.patternScale;

        this.speciesScratch[base + 24] = g.glowColor[0];
        this.speciesScratch[base + 25] = g.glowColor[1];
        this.speciesScratch[base + 26] = g.glowColor[2];
        this.speciesScratch[base + 27] = c.scanHighlight;

        const gaitNum =
          g.locomotion === 'slither'
            ? 0
            : g.locomotion === 'stride'
              ? 1
              : g.locomotion === 'hover'
                ? 2
                : g.locomotion === 'hop'
                  ? 3
                  : 4;
        this.speciesScratch[base + 28] = c.phase;
        this.speciesScratch[base + 29] = c.speed;
        this.speciesScratch[base + 30] = gaitNum;
        this.speciesScratch[base + 31] = c.callPulse;

        const injury = 1 - c.hp / Math.max(1, c.maxHp);
        const enraged = c.behavior === 'enraged' ? 1 : 0;
        this.speciesScratch[base + 32] = c.hitFlash;
        this.speciesScratch[base + 33] = injury;
        this.speciesScratch[base + 34] = enraged;
        this.speciesScratch[base + 35] = c.genome.iridescence;

        this.speciesScratch[base + 36] = c.headYaw;
        this.speciesScratch[base + 37] = c.headPitch;
        this.speciesScratch[base + 38] = c.limbPose;
        this.speciesScratch[base + 39] = c.injuredSide;

        this.speciesScratch[base + 40] = meshInfo.neckPivotY;
        this.speciesScratch[base + 41] = meshInfo.neckPivotZ;
        this.speciesScratch[base + 42] = meshInfo.neckStartT;
        this.speciesScratch[base + 43] = bodyKind;

        this.speciesScratch[base + 44] = c.turnBend;
        this.speciesScratch[base + 45] = c.isJuvenile ? 1 : 0;
        this.speciesScratch[base + 46] = c.sleepAmt;
        this.speciesScratch[base + 47] = 0;
      }
      this.gpu.device.queue.writeBuffer(
        gpuEntry.instanceBuffer,
        0,
        this.speciesScratch.buffer,
        0,
        list.length * CREATURE_INSTANCE_BYTES,
      );
    }

    // Pack combat projectiles and FX
    let fxCount = 0;
    if (combat) {
      for (const p of combat.projectiles) {
        if (fxCount >= MAX_FX_INSTANCES) break;
        const b = fxCount * 12;
        this.fxScratch[b + 0] = p.x;
        this.fxScratch[b + 1] = p.y;
        this.fxScratch[b + 2] = p.z;
        this.fxScratch[b + 3] = p.kind === 'rocket' ? 0.34 : 0.14;
        if (p.kind === 'rocket') {
          this.fxScratch[b + 4] = 1.0;
          this.fxScratch[b + 5] = 0.42;
          this.fxScratch[b + 6] = 0.18;
        } else {
          this.fxScratch[b + 4] = 1.0;
          this.fxScratch[b + 5] = 0.85;
          this.fxScratch[b + 6] = 0.32;
        }
        this.fxScratch[b + 7] = 0.96;
        this.fxScratch[b + 8] = 0;
        this.fxScratch[b + 9] = 0;
        this.fxScratch[b + 10] = 0;
        this.fxScratch[b + 11] = 0;
        fxCount++;
      }
      for (const f of combat.fx) {
        if (fxCount >= MAX_FX_INSTANCES) break;
        const b = fxCount * 12;
        const alpha = f.alpha * Math.max(0, f.life / f.maxLife);
        this.fxScratch[b + 0] = f.x;
        this.fxScratch[b + 1] = f.y;
        this.fxScratch[b + 2] = f.z;
        this.fxScratch[b + 3] = f.scale;
        this.fxScratch[b + 4] = f.r;
        this.fxScratch[b + 5] = f.g;
        this.fxScratch[b + 6] = f.b;
        this.fxScratch[b + 7] = alpha;
        this.fxScratch[b + 8] = f.yaw;
        this.fxScratch[b + 9] = f.pitch;
        this.fxScratch[b + 10] = f.shapeKind;
        this.fxScratch[b + 11] = 0;
        fxCount++;
      }
      if (combat.grappleHook?.active && fxCount + 2 <= MAX_FX_INSTANCES) {
        const anchor = combat.grappleHook.tip;
        const cpCam = Math.cos(pitch);
        const spCam = Math.sin(pitch);
        const syCam = Math.sin(yaw);
        const cyCam = Math.cos(yaw);
        // Tether starts cleanly near the held grapple launcher barrel
        const startX = camPos[0] + syCam * cpCam * 0.55 - cyCam * 0.28;
        const startY = camPos[1] + spCam * 0.55 - 0.22;
        const startZ = camPos[2] + cyCam * cpCam * 0.55 + syCam * 0.28;
        const dxR = anchor[0] - startX;
        const dyR = anchor[1] - startY;
        const dzR = anchor[2] - startZ;
        const ropeLen = Math.hypot(dxR, dyR, dzR) || 0.01;
        const ropeYaw = Math.atan2(dxR, dzR);
        const ropePitch = Math.asin(Math.max(-1, Math.min(1, dyR / ropeLen)));

        const bc = fxCount * 12;
        this.fxScratch[bc + 0] = (startX + anchor[0]) * 0.5;
        this.fxScratch[bc + 1] = (startY + anchor[1]) * 0.5;
        this.fxScratch[bc + 2] = (startZ + anchor[2]) * 0.5;
        this.fxScratch[bc + 3] = 0.036;
        this.fxScratch[bc + 4] = 0.18;
        this.fxScratch[bc + 5] = 0.96;
        this.fxScratch[bc + 6] = 0.86;
        this.fxScratch[bc + 7] = 0.96;
        this.fxScratch[bc + 8] = ropeYaw;
        this.fxScratch[bc + 9] = ropePitch;
        this.fxScratch[bc + 10] = 2.0;
        this.fxScratch[bc + 11] = ropeLen * 0.5;
        fxCount++;

        const ba = fxCount * 12;
        this.fxScratch[ba + 0] = anchor[0];
        this.fxScratch[ba + 1] = anchor[1];
        this.fxScratch[ba + 2] = anchor[2];
        this.fxScratch[ba + 3] = 0.22;
        this.fxScratch[ba + 4] = 0.24;
        this.fxScratch[ba + 5] = 1.0;
        this.fxScratch[ba + 6] = 0.9;
        this.fxScratch[ba + 7] = 0.98;
        this.fxScratch[ba + 8] = 0;
        this.fxScratch[ba + 9] = 0;
        this.fxScratch[ba + 10] = 0;
        this.fxScratch[ba + 11] = 0;
        fxCount++;
      }

      // Orbital Nuke Strike Target Marker (pulsing vertical laser beacon + tier-scaled ground perimeter ring & orb)
      if (combat.nukeTarget && fxCount + 4 <= MAX_FX_INSTANCES) {
        const nt = combat.nukeTarget;
        const tierDef = combat.getCurrentNukeTier();
        const pulse = 0.72 + 0.28 * Math.sin(time * 9.0);
        // Tall vertical orbital laser beam (thicker for higher tiers)
        const bBeam = fxCount * 12;
        this.fxScratch[bBeam + 0] = nt.x;
        this.fxScratch[bBeam + 1] = nt.y + 46.0;
        this.fxScratch[bBeam + 2] = nt.z;
        this.fxScratch[bBeam + 3] = (0.16 + tierDef.tier * 0.07) * pulse;
        this.fxScratch[bBeam + 4] = 1.0;
        this.fxScratch[bBeam + 5] = 0.22;
        this.fxScratch[bBeam + 6] = 0.12;
        this.fxScratch[bBeam + 7] = 0.82 * pulse;
        this.fxScratch[bBeam + 8] = 0;
        this.fxScratch[bBeam + 9] = Math.PI * 0.5;
        this.fxScratch[bBeam + 10] = 2.0;
        this.fxScratch[bBeam + 11] = 46.0;
        fxCount++;

        // Inner pulsing target ring
        const bRing = fxCount * 12;
        this.fxScratch[bRing + 0] = nt.x;
        this.fxScratch[bRing + 1] = nt.y + 0.35;
        this.fxScratch[bRing + 2] = nt.z;
        this.fxScratch[bRing + 3] = 2.0 + tierDef.tier * 0.5 + 0.55 * Math.sin(time * 6.5);
        this.fxScratch[bRing + 4] = 1.0;
        this.fxScratch[bRing + 5] = 0.32;
        this.fxScratch[bRing + 6] = 0.10;
        this.fxScratch[bRing + 7] = 0.92;
        this.fxScratch[bRing + 8] = 0;
        this.fxScratch[bRing + 9] = Math.PI * 0.5;
        this.fxScratch[bRing + 10] = 1.0;
        this.fxScratch[bRing + 11] = 0;
        fxCount++;

        // Outer crater-radius preview perimeter ring so player sees exact yield width!
        const bOuter = fxCount * 12;
        this.fxScratch[bOuter + 0] = nt.x;
        this.fxScratch[bOuter + 1] = nt.y + 0.6;
        this.fxScratch[bOuter + 2] = nt.z;
        this.fxScratch[bOuter + 3] = tierDef.craterRadius;
        this.fxScratch[bOuter + 4] = 1.0;
        this.fxScratch[bOuter + 5] = tierDef.tier >= 3 ? 0.18 : 0.44;
        this.fxScratch[bOuter + 6] = 0.08;
        this.fxScratch[bOuter + 7] = 0.46 + 0.18 * pulse;
        this.fxScratch[bOuter + 8] = 0;
        this.fxScratch[bOuter + 9] = Math.PI * 0.5;
        this.fxScratch[bOuter + 10] = 1.0;
        this.fxScratch[bOuter + 11] = 0;
        fxCount++;

        // Bright center ground beacon orb
        const bOrb = fxCount * 12;
        this.fxScratch[bOrb + 0] = nt.x;
        this.fxScratch[bOrb + 1] = nt.y + 0.55;
        this.fxScratch[bOrb + 2] = nt.z;
        this.fxScratch[bOrb + 3] = (0.48 + tierDef.tier * 0.12) * pulse;
        this.fxScratch[bOrb + 4] = 1.0;
        this.fxScratch[bOrb + 5] = 0.72;
        this.fxScratch[bOrb + 6] = 0.24;
        this.fxScratch[bOrb + 7] = 0.98;
        this.fxScratch[bOrb + 8] = 0;
        this.fxScratch[bOrb + 9] = 0;
        this.fxScratch[bOrb + 10] = 0;
        this.fxScratch[bOrb + 11] = 0;
        fxCount++;
      }

      // Falling Orbital Nuke Warhead descending from high sky (scaled by yield tier)
      if (combat.nukeDrop && fxCount + 2 <= MAX_FX_INSTANCES) {
        const nd = combat.nukeDrop;
        const wScale = 0.75 + nd.tierIdx * 0.35;
        // Warhead fuselage cylinder
        const bBody = fxCount * 12;
        this.fxScratch[bBody + 0] = nd.x;
        this.fxScratch[bBody + 1] = nd.y + 1.6 * wScale;
        this.fxScratch[bBody + 2] = nd.z;
        this.fxScratch[bBody + 3] = 0.72 * wScale;
        this.fxScratch[bBody + 4] = 0.26;
        this.fxScratch[bBody + 5] = 0.28;
        this.fxScratch[bBody + 6] = 0.34;
        this.fxScratch[bBody + 7] = 0.99;
        this.fxScratch[bBody + 8] = 0;
        this.fxScratch[bBody + 9] = Math.PI * 0.5;
        this.fxScratch[bBody + 10] = 2.0;
        this.fxScratch[bBody + 11] = 2.6 * wScale;
        fxCount++;

        // Blazing plasma nose cone
        const bNose = fxCount * 12;
        this.fxScratch[bNose + 0] = nd.x;
        this.fxScratch[bNose + 1] = nd.y - 0.6 * wScale;
        this.fxScratch[bNose + 2] = nd.z;
        this.fxScratch[bNose + 3] = 1.25 * wScale;
        this.fxScratch[bNose + 4] = 1.0;
        this.fxScratch[bNose + 5] = 0.52;
        this.fxScratch[bNose + 6] = 0.14;
        this.fxScratch[bNose + 7] = 0.98;
        this.fxScratch[bNose + 8] = 0;
        this.fxScratch[bNose + 9] = 0;
        this.fxScratch[bNose + 10] = 0;
        this.fxScratch[bNose + 11] = 0;
        fxCount++;
      }

      // Soft glowing beacon halo around placed world lantern
      if (placedLantern && fxCount < MAX_FX_INSTANCES) {
        const bl = fxCount * 12;
        const pulse = 0.82 + Math.sin(time * 6.5) * 0.06;
        this.fxScratch[bl + 0] = placedLantern.x;
        this.fxScratch[bl + 1] = placedLantern.y + 0.04;
        this.fxScratch[bl + 2] = placedLantern.z;
        this.fxScratch[bl + 3] = pulse;
        this.fxScratch[bl + 4] = 1.0;
        this.fxScratch[bl + 5] = 0.76;
        this.fxScratch[bl + 6] = 0.32;
        this.fxScratch[bl + 7] = 0.34;
        this.fxScratch[bl + 8] = 0;
        this.fxScratch[bl + 9] = 0;
        this.fxScratch[bl + 10] = 0;
        this.fxScratch[bl + 11] = 0;
        fxCount++;
      }

      if (fxCount > 0) {
        this.gpu.device.queue.writeBuffer(this.fxInstanceBuffer, 0, this.fxScratch.buffer, 0, fxCount * 48);
      }
    }

    // Pack creature gib chunks
    const gibCount = Math.min(MAX_GIBS, sim.gibs.length);
    for (let i = 0; i < gibCount; i++) {
      const gb = sim.gibs[i];
      const b = i * 16;
      const fade = Math.min(1, gb.life / 1.2);
      this.gibScratch[b + 0] = gb.x;
      this.gibScratch[b + 1] = gb.y;
      this.gibScratch[b + 2] = gb.z;
      this.gibScratch[b + 3] = gb.scale;
      this.gibScratch[b + 4] = gb.yaw;
      this.gibScratch[b + 5] = gb.pitch;
      this.gibScratch[b + 6] = gb.roll;
      this.gibScratch[b + 7] = fade;
      this.gibScratch[b + 8] = gb.colorA[0];
      this.gibScratch[b + 9] = gb.colorA[1];
      this.gibScratch[b + 10] = gb.colorA[2];
      this.gibScratch[b + 11] = gb.stretchX;
      this.gibScratch[b + 12] = gb.colorB[0];
      this.gibScratch[b + 13] = gb.colorB[1];
      this.gibScratch[b + 14] = gb.colorB[2];
      this.gibScratch[b + 15] = gb.stretchZ;
    }
    if (gibCount > 0) {
      this.gpu.device.queue.writeBuffer(this.gibInstanceBuffer, 0, this.gibScratch.buffer, 0, gibCount * 64);
    }

    const encoder = this.gpu.device.createCommandEncoder();

    // 1. Compute pass for ambient spores & micro-fauna swarms
    const cPass = encoder.beginComputePass();
    cPass.setPipeline(this.sporesComputePipeline);
    cPass.setBindGroup(0, this.frameBindGroup);
    cPass.setBindGroup(1, this.sporesComputeBindGroup);
    cPass.dispatchWorkgroups(Math.ceil(SPORE_COUNT / 64));

    cPass.setPipeline(this.microfaunaComputePipeline);
    cPass.setBindGroup(0, this.frameBindGroup);
    cPass.setBindGroup(1, this.microfaunaComputeBindGroup);
    cPass.dispatchWorkgroups(Math.ceil(MICROFAUNA_COUNT / 64));
    cPass.end();

    // 1b. Directional sun shadow depth pass (2048x2048)
    const sPass = encoder.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: {
        view: this.shadowDepthTex.createView(),
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });
    if (sunNormY > -0.06) {
      // Terrain shadow casters (hills, cliffs, cave overhangs)
      sPass.setPipeline(this.shadowTerrainPipeline);
      sPass.setBindGroup(0, this.frameBindGroup);
      for (const chunk of this.chunks.values()) {
        sPass.setVertexBuffer(0, chunk.vertexBuffer);
        sPass.setIndexBuffer(chunk.indexBuffer, 'uint32');
        sPass.drawIndexed(chunk.indexCount);
      }

      // Flora shadow casters (trees, canopies, giant mushrooms; skip small ground-cover foliage >= 20)
      sPass.setPipeline(this.shadowFloraPipeline);
      sPass.setBindGroup(0, this.frameBindGroup);
      for (const kind of ALL_FLORA_KINDS) {
        if (kind >= 20) continue;
        const count = this.floraCounts[kind];
        const bg = this.floraBindGroups[kind];
        if (!bg || count === 0) continue;
        const asset = this.floraMeshes[kind];
        sPass.setBindGroup(1, bg);
        sPass.setVertexBuffer(0, asset.vertexBuffer);
        sPass.setIndexBuffer(asset.indexBuffer, 'uint16');
        sPass.drawIndexed(asset.indexCount, count);
      }

      // Creature shadow casters
      sPass.setPipeline(this.shadowCreaturePipeline);
      sPass.setBindGroup(0, this.frameBindGroup);
      for (const [speciesId, list] of grouped) {
        const gpuEntry = this.speciesGpu.get(speciesId);
        if (!gpuEntry || list.length === 0) continue;
        sPass.setBindGroup(1, gpuEntry.bindGroup);
        sPass.setVertexBuffer(0, gpuEntry.vertexBuffer);
        sPass.setIndexBuffer(gpuEntry.indexBuffer, 'uint16');
        sPass.drawIndexed(gpuEntry.indexCount, list.length);
      }
    }
    sPass.end();

    // 2. Main render pass
    const viewTex = this.context.getCurrentTexture().createView();
    const rPass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: viewTex,
          clearValue: { r: 0.03, g: 0.05, b: 0.09, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
      depthStencilAttachment: {
        view: this.depthTexture.createView(),
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });

    // Sky
    rPass.setPipeline(this.skyPipeline);
    rPass.setBindGroup(0, this.frameBindGroup);
    rPass.draw(3);

    // Terrain chunks
    rPass.setPipeline(this.terrainPipeline);
    rPass.setBindGroup(0, this.frameBindGroup);
    rPass.setBindGroup(1, this.shadowBindGroup);
    for (const chunk of this.chunks.values()) {
      rPass.setVertexBuffer(0, chunk.vertexBuffer);
      rPass.setIndexBuffer(chunk.indexBuffer, 'uint32');
      rPass.drawIndexed(chunk.indexCount);
    }

    // Flora
    rPass.setPipeline(this.floraPipeline);
    rPass.setBindGroup(0, this.frameBindGroup);
    rPass.setBindGroup(2, this.shadowBindGroup);
    for (const kind of ALL_FLORA_KINDS) {
      const count = this.floraCounts[kind];
      const bg = this.floraBindGroups[kind];
      if (!bg || count === 0) continue;
      const asset = this.floraMeshes[kind];
      rPass.setBindGroup(1, bg);
      rPass.setVertexBuffer(0, asset.vertexBuffer);
      rPass.setIndexBuffer(asset.indexBuffer, 'uint16');
      rPass.drawIndexed(asset.indexCount, count);
    }

    // Creatures
    rPass.setPipeline(this.creaturePipeline);
    rPass.setBindGroup(0, this.frameBindGroup);
    rPass.setBindGroup(2, this.shadowBindGroup);
    for (const [speciesId, list] of grouped) {
      const gpuEntry = this.speciesGpu.get(speciesId);
      if (!gpuEntry || list.length === 0) continue;
      rPass.setBindGroup(1, gpuEntry.bindGroup);
      rPass.setVertexBuffer(0, gpuEntry.vertexBuffer);
      rPass.setIndexBuffer(gpuEntry.indexBuffer, 'uint16');
      rPass.drawIndexed(gpuEntry.indexCount, list.length);
    }

    // Solid creature gib chunks
    if (gibCount > 0) {
      rPass.setPipeline(this.gibPipeline);
      rPass.setBindGroup(0, this.frameBindGroup);
      rPass.setBindGroup(1, this.gibBindGroup);
      rPass.setVertexBuffer(0, this.gibVertexBuffer);
      rPass.setIndexBuffer(this.gibIndexBuffer, 'uint16');
      rPass.drawIndexed(this.gibIndexCount, gibCount);
    }

    // Solid placed 3D Lantern in the world (with warm ember glow)
    const lanternMesh = placedLantern ? this.weaponMeshes['lantern'] : undefined;
    if (placedLantern && lanternMesh) {
      let lModel = mat4.translation([placedLantern.x, placedLantern.y, placedLantern.z]);
      lModel = mat4.multiply(lModel, mat4.scaling([2.15, 2.15, 2.15]));
      const lMvp = mat4.multiply(viewProj, lModel);
      const lData = new Float32Array(32);
      lData.set(lMvp, 0);
      lData.set([0.4, 0.8, 0.3, placedLantern.y < 0 ? 1 : 0], 16);
      lData.set([1.0, 0.78, 0.36, 0.35 + Math.sin(time * 9.5) * 0.08], 20);
      this.gpu.device.queue.writeBuffer(this.worldLanternUniformBuffer, 0, lData);

      rPass.setPipeline(this.viewmodelPipeline);
      rPass.setBindGroup(0, this.worldLanternBindGroup);
      rPass.setVertexBuffer(0, lanternMesh.vertexBuffer);
      rPass.setIndexBuffer(lanternMesh.indexBuffer, 'uint16');
      rPass.drawIndexed(lanternMesh.indexCount);
    }

    // GPU-instanced procedural micro-fauna (aerial, terrestrial land, and aquatic)
    rPass.setPipeline(this.microfaunaRenderPipeline);
    rPass.setBindGroup(0, this.frameBindGroup);
    rPass.setBindGroup(1, this.microfaunaRenderBindGroup);
    rPass.draw(24, MICROFAUNA_COUNT);

    // Water plane
    rPass.setPipeline(this.waterPipeline);
    rPass.setBindGroup(0, this.frameBindGroup);
    rPass.setVertexBuffer(0, this.waterMesh.vertexBuffer);
    rPass.setIndexBuffer(this.waterMesh.indexBuffer, 'uint16');
    rPass.drawIndexed(this.waterMesh.indexCount);

    // Projectiles & combat FX
    if (fxCount > 0) {
      rPass.setPipeline(this.fxPipeline);
      rPass.setBindGroup(0, this.frameBindGroup);
      rPass.setBindGroup(1, this.fxBindGroup);
      rPass.setVertexBuffer(0, this.fxVertexBuffer);
      rPass.setIndexBuffer(this.fxIndexBuffer, 'uint16');
      rPass.drawIndexed(this.fxIndexCount, fxCount);
    }

    // Floating spores
    rPass.setPipeline(this.sporesRenderPipeline);
    rPass.setBindGroup(0, this.frameBindGroup);
    rPass.setBindGroup(1, this.sporesRenderBindGroup);
    rPass.draw(6, SPORE_COUNT);

    rPass.end();

    // 3. Offscreen Brainrot Reels feed update + featured 3D creature texture when Phone is equipped
    let phoneViewport: [number, number, number, number] = [0.04, 0.14, 0.82, 0.68];
    let phoneShakeX = 0;
    let phoneShakeY = 0;
    let phoneScrollOut = combat?.reelScroll ?? 1;
    const drawPhoneOs = combat && (escapeBlend > 0.35 || (activeWeapon === 'phone' && combat.phoneApp !== 'reels'));
    if (drawPhoneOs && combat) {
      phoneViewport = [-2, -2, 0.05, 0.05];
      phoneScrollOut = 1.0;
      const force = combat.phoneScreenForce;
      let dirty = false;
      if (escapeBlend > 0.35) {
        dirty = combat.phoneScreen.drawEscapeBackdrop(time, biomeId, force);
      } else if (combat.phoneApp === 'home') {
        dirty = combat.phoneScreen.drawHomeScreen(time, combat.phoneHomeIndex, biomeId, Object.keys(catalog).length, force);
      } else if (combat.phoneApp === 'map') {
        dirty = combat.phoneScreen.drawMapApp(time, camPos[0], camPos[1], camPos[2], yaw, sim.worldSeed, biomeId, combat.mapZoomIdx, sim.creatures, force);
      } else if (combat.phoneApp === 'clock') {
        dirty = combat.phoneScreen.drawClockApp(time, timeOfDay, combat.clockEditing, force);
      }
      if (dirty) {
        this.gpu.device.queue.copyExternalImageToTexture(
          { source: combat.phoneScreen.canvas },
          { texture: this.phoneAtlasTex },
          [576, 512],
        );
      }
    } else if (activeWeapon === 'phone' && combat && combat.phoneApp === 'reels') {
      const reel = combat.reelFeed.getOrCreateReel(combat.reelIndex, catalog, sim.worldSeed);
      phoneViewport = [reel.viewport.x, reel.viewport.y, reel.viewport.w, reel.viewport.h];
      const liked = combat.likedReels.has(combat.reelIndex);
      if (combat.reelFeed.drawAtlas(reel, time, liked, combat.likeBurst)) {
        this.gpu.device.queue.copyExternalImageToTexture(
          { source: combat.reelFeed.canvas },
          { texture: this.phoneAtlasTex },
          [576, 512],
        );
      }

      const gpuEntry = this.ensureSpeciesGpu(reel.genome, sim);
      const mesh = sim.getMesh(reel.genome);
      const pose = combat.reelFeed.getCreaturePose(reel, time);
      const safeRadius = Number.isFinite(mesh.radius) && mesh.radius > 0.05 ? mesh.radius : 1.2;
      const targetY = Number.isFinite(mesh.centerY) ? mesh.centerY : 0.4;
      const camD = Math.max(2.1, safeRadius * 2.15);
      const pView = mat4.lookAt([0, targetY + safeRadius * 0.28, camD], [0, targetY, 0], [0, 1, 0]);
      const pProj = mat4.perspective((42 * Math.PI) / 180, 1, 0.1, 80);
      const pVp = mat4.multiply(pProj, pView);

      const pfData = new Float32Array(FRAME_UNIFORM_FLOATS);
      pfData.set(pVp, 0);
      pfData.set(mat4.inverse(pVp), 16);
      pfData.set(mat4.identity(), 32);
      pfData.set([0, targetY + safeRadius * 0.28, camD, time], 48);
      pfData.set([0.45, 0.82, 0.38, 0.0], 52);
      pfData.set([0, 0, 0, 0], 56);
      pfData.set([0, 0, 0, 0], 60);
      this.gpu.device.queue.writeBuffer(this.phoneCreatureFrameBuffer, 0, pfData);

      let pm = mat4.rotationY(pose.yaw);
      pm = mat4.multiply(pm, mat4.rotationX(pose.pitch));
      pm = mat4.multiply(pm, mat4.rotationZ(pose.roll));
      pm = mat4.multiply(pm, mat4.scaling([pose.scaleX, pose.scaleY, pose.scaleZ]));
      const inst = this.phoneCreaturePosScratch;
      inst.fill(0);
      inst.set(pm, 0);
      const pg = reel.genome;
      const gaitNum = pg.locomotion === 'slither' ? 0 : pg.locomotion === 'stride' ? 1 : pg.locomotion === 'hover' ? 2 : pg.locomotion === 'hop' ? 3 : 4;
      const pLimbPose = pg.bodyPlan === 'jelly' ? -1 : pg.locomotion === 'hover' ? 1 : 0;
      const pBodyKind = pg.bodyPlan === 'jelly' ? 1 : pg.bodyPlan === 'anomaly' ? 2 : 0;
      inst.set([pg.colorA[0], pg.colorA[1], pg.colorA[2], pg.patternType], 16);
      inst.set([pg.colorB[0], pg.colorB[1], pg.colorB[2], pg.patternScale], 20);
      inst.set([pg.glowColor[0], pg.glowColor[1], pg.glowColor[2], 0], 24);
      inst.set([time * pose.gaitSpeed, pose.gaitSpeed, gaitNum, pose.enraged], 28);
      inst.set([0, 0, pose.enraged, pose.iridescence], 32);
      inst.set([0, 0, pLimbPose, 1], 36);
      inst.set([0, 0, 2.0, pBodyKind], 40);
      inst.set([0, 0, 0, 0], 44);
      this.gpu.device.queue.writeBuffer(this.phoneCreatureInstanceBuffer, 0, inst);

      if (reel.format === 'caught-3am' || reel.format === 'fact-cap' || reel.format === 'sigma-edit') {
        const beatShake = Math.pow(0.5 + 0.5 * Math.sin(time * 7.5 + reel.seed), 4);
        phoneShakeX = Math.sin(time * 43) * 0.015 * beatShake;
        phoneShakeY = Math.cos(time * 37) * 0.015 * beatShake;
      }

      const pPass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: this.phoneCreatureTex.createView(),
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
        depthStencilAttachment: {
          view: this.phoneCreatureDepthTex.createView(),
          depthClearValue: 1.0,
          depthLoadOp: 'clear',
          depthStoreOp: 'discard',
        },
      });
      pPass.setPipeline(this.creaturePipeline);
      pPass.setBindGroup(0, this.phoneCreatureFrameBindGroup);
      pPass.setBindGroup(1, this.phoneCreatureInstanceBindGroup);
      pPass.setBindGroup(2, this.dummyShadowBindGroup);
      pPass.setVertexBuffer(0, gpuEntry.vertexBuffer);
      pPass.setIndexBuffer(gpuEntry.indexBuffer, 'uint16');
      pPass.drawIndexed(gpuEntry.indexCount, 1);
      pPass.end();
    }
    if (combat) combat.phoneScreenForce = false;

    // 4. Held weapon viewmodel pass (clean depth so weapons never clip terrain)
    const drawEscapePhone = escapeBlend > 0.005;
    const hidePlacedLanternVm = !drawEscapePhone && activeWeapon === 'lantern' && Boolean(placedLantern);
    const weaponMesh = hidePlacedLanternVm
      ? undefined
      : drawEscapePhone
        ? this.weaponMeshes['phone']
        : this.weaponMeshes[activeWeapon];
    if (weaponMesh) {
      const vmProj = mat4.perspective((56 * Math.PI) / 180, aspect, 0.04, 8);
      const swing = combat?.swingAnim ?? 0;
      const recoil = combat?.recoilAnim ?? 0;
      const swayX = Math.sin(time * 2.2) * 0.007 + Math.sin(time * 8.5) * moveBob * 0.015;
      const swayY = Math.cos(time * 4.4) * 0.005 + Math.abs(Math.cos(time * 8.5)) * moveBob * 0.014;

      let tx = 0.32 + swayX;
      let ty = -0.25 + swayY;
      let tz = -0.5;
      let rx = 0;
      let ry = 0;
      let rz = 0;

      if (activeWeapon === 'sword') {
        tx = 0.34 + swayX - swing * 0.32;
        ty = -0.36 + swayY - swing * 0.08;
        tz = -0.64 - swing * 0.14;
        rx = -0.38 - swing * 1.15;
        ry = 0.25 + swing * 1.45;
        rz = 0.15 + swing * 0.85;
      } else if (activeWeapon === 'shotgun') {
        tx = 0.28 + swayX;
        ty = -0.22 + swayY + recoil * 0.04;
        tz = -0.44 + recoil * 0.14;
        rx = recoil * 0.28;
        ry = 0.06;
      } else if (activeWeapon === 'bazooka') {
        tx = 0.31 + swayX;
        ty = -0.21 + swayY + recoil * 0.05;
        tz = -0.34 + recoil * 0.18;
        rx = recoil * 0.24;
        ry = 0.05;
      } else if (activeWeapon === 'grapple') {
        const latchedPull = combat?.grappleHook?.phase === 'latched' ? 0.04 : 0;
        tx = 0.28 + swayX;
        ty = -0.22 + swayY + recoil * 0.03;
        tz = -0.44 + recoil * 0.12 - latchedPull;
        rx = recoil * 0.18;
        ry = 0.04;
      } else if (activeWeapon === 'pickaxe') {
        tx = 0.33 + swayX - swing * 0.14;
        ty = -0.26 + swayY - swing * 0.16;
        tz = -0.56 - swing * 0.10;
        rx = -0.18 - swing * 1.25;
        ry = 0.14 + swing * 0.28;
        rz = 0.10 + swing * 0.18;
      } else if (activeWeapon === 'nuke') {
        const press = combat?.buttonPressAnim ?? 0;
        tx = 0.24 + swayX;
        ty = -0.22 + swayY - press * 0.035;
        tz = -0.42 + press * 0.03;
        rx = -0.45 - press * 0.22;
        ry = -0.22;
        rz = 0.06;
      } else if (activeWeapon === 'guitar') {
        const strum = combat?.strumAnim ?? 0;
        const neckTilt = Math.max(-0.22, Math.min(0.28, pitch * 0.25));
        tx = 0.20 + swayX;
        ty = -0.17 + swayY + Math.sin(strum * Math.PI * 3) * strum * 0.025;
        tz = -0.35;
        rx = 0.14 + neckTilt + strum * 0.12;
        ry = 0.52 - strum * 0.08;
        rz = -0.32 - Math.sin(strum * Math.PI * 2) * strum * 0.14;
      } else if (activeWeapon === 'phone') {
        const scrollBump = Math.sin((combat?.reelScroll ?? 1) * Math.PI);
        tx = 0.165 + swayX * 0.45;
        ty = -0.035 + swayY * 0.45 - scrollBump * 0.014;
        tz = -0.40;
        rx = -0.08 + scrollBump * 0.05;
        ry = -0.18;
        rz = 0.04;
      } else if (activeWeapon === 'lantern') {
        const pendulum = Math.sin(time * 2.8) * 0.045 + Math.sin(time * 6.5) * moveBob * 0.08;
        tx = 0.28 + swayX * 1.1;
        ty = -0.14 + swayY * 1.1 - recoil * 0.04;
        tz = -0.46;
        rx = -0.06 + recoil * 0.22;
        ry = 0.24;
        rz = pendulum;
      }

      if (drawEscapePhone) {
        const e = escapeBlend * escapeBlend * (3 - 2 * escapeBlend);
        const startX = activeWeapon === 'phone' ? tx : 0.04;
        const startY = activeWeapon === 'phone' ? ty : -0.34;
        const startZ = activeWeapon === 'phone' ? tz : -0.44;
        const startRx = activeWeapon === 'phone' ? rx : 0.22;
        const startRy = activeWeapon === 'phone' ? ry : 0.0;
        const startRz = activeWeapon === 'phone' ? rz : 0.0;
        tx = startX + (0 - startX) * e;
        ty = startY + (0 - startY) * e;
        tz = startZ + (-0.36 - startZ) * e;
        rx = startRx * (1 - e);
        ry = startRy * (1 - e);
        rz = startRz * (1 - e);
      }

      let vmModel = mat4.translation([tx, ty, tz]);
      vmModel = mat4.multiply(vmModel, mat4.rotationY(ry));
      vmModel = mat4.multiply(vmModel, mat4.rotationX(rx));
      vmModel = mat4.multiply(vmModel, mat4.rotationZ(rz));
      const mvp = mat4.multiply(vmProj, vmModel);

      const vmData = new Float32Array(32);
      vmData.set(mvp, 0);
      vmData.set([0.4, 0.8, 0.3, camPos[1] < 0 ? 1 : 0], 16);
      vmData.set([1.0, 0.72, 0.3, recoil * 0.8], 20);
      vmData.set([phoneScrollOut, phoneShakeX, phoneShakeY, time], 24);
      vmData.set(phoneViewport, 28);
      this.gpu.device.queue.writeBuffer(this.viewmodelUniformBuffer, 0, vmData);

      const vmPass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: viewTex,
            loadOp: 'load',
            storeOp: 'store',
          },
        ],
        depthStencilAttachment: {
          view: this.depthTexture.createView(),
          depthClearValue: 1.0,
          depthLoadOp: 'clear',
          depthStoreOp: 'discard',
        },
      });
      vmPass.setPipeline(this.viewmodelPipeline);
      vmPass.setBindGroup(0, this.viewmodelBindGroup);
      vmPass.setVertexBuffer(0, weaponMesh.vertexBuffer);
      vmPass.setIndexBuffer(weaponMesh.indexBuffer, 'uint16');
      vmPass.drawIndexed(weaponMesh.indexCount);
      vmPass.end();
    }

    this.gpu.device.queue.submit([encoder.finish()]);
  }

  /** Creates an isolated 3D turntable renderer sharing this WebGPU device & creature shader. */
  createSpecimenPreview(canvas: HTMLCanvasElement): SpecimenPreviewRenderer {
    return new SpecimenPreviewRenderer(
      this.gpu,
      canvas,
      this.frameLayout,
      this.storageReadLayout,
      this.dummyShadowBindGroup,
      this.creaturePipeline,
    );
  }

  destroy(): void {
    this.worldWorker?.terminate();
    this.worldWorker = null;
    this.depthTexture?.destroy();
    this.shadowDepthTex.destroy();
    this.dummyShadowTex.destroy();
    this.phoneAtlasTex.destroy();
    this.phoneCreatureTex.destroy();
    this.phoneCreatureDepthTex.destroy();
    this.phoneCreatureFrameBuffer.destroy();
    this.phoneCreatureInstanceBuffer.destroy();
    this.frameUniformBuffer.destroy();
    this.viewmodelUniformBuffer.destroy();
    this.worldLanternUniformBuffer.destroy();
    for (const w of Object.values(this.weaponMeshes)) {
      w?.vertexBuffer.destroy();
      w?.indexBuffer.destroy();
    }
    this.fxVertexBuffer.destroy();
    this.fxIndexBuffer.destroy();
    this.fxInstanceBuffer.destroy();
    this.gibVertexBuffer.destroy();
    this.gibIndexBuffer.destroy();
    this.gibInstanceBuffer.destroy();
    this.sporesBuffer.destroy();
    this.sporesSimUniformBuffer.destroy();
    this.microfaunaBuffer.destroy();
    this.microfaunaSpeciesBuffer.destroy();
    this.microfaunaHeightBuffer.destroy();
    this.microfaunaSimUniformBuffer.destroy();
    this.waterMesh.vertexBuffer.destroy();
    this.waterMesh.indexBuffer.destroy();
    for (const kind of ALL_FLORA_KINDS) {
      this.floraMeshes[kind].vertexBuffer.destroy();
      this.floraMeshes[kind].indexBuffer.destroy();
      this.floraInstanceBuffers[kind]?.destroy();
    }
    for (const chunk of this.chunks.values()) {
      chunk.vertexBuffer.destroy();
      chunk.indexBuffer.destroy();
    }
    for (const sp of this.speciesGpu.values()) {
      sp.vertexBuffer.destroy();
      sp.indexBuffer.destroy();
      sp.instanceBuffer.destroy();
    }
  }
}

export class SpecimenPreviewRenderer {
  private gpu: GpuContext;
  private context: GPUCanvasContext;
  private pipeline: GPURenderPipeline;
  private depthTexture: GPUTexture;
  private frameUniformBuffer: GPUBuffer;
  private frameBindGroup: GPUBindGroup;
  private instanceBuffer: GPUBuffer;
  private instanceBindGroup: GPUBindGroup;
  private shadowBindGroup: GPUBindGroup;

  private vertexBuffer: GPUBuffer | null = null;
  private indexBuffer: GPUBuffer | null = null;
  private indexCount = 0;
  private radius = 1.5;
  private genome: CreatureGenome | null = null;

  constructor(
    gpu: GpuContext,
    canvas: HTMLCanvasElement,
    frameLayout: GPUBindGroupLayout,
    storageReadLayout: GPUBindGroupLayout,
    shadowBindGroup: GPUBindGroup,
    pipeline: GPURenderPipeline,
  ) {
    this.gpu = gpu;
    this.pipeline = pipeline;
    this.shadowBindGroup = shadowBindGroup;
    const ctx = canvas.getContext('webgpu');
    if (!ctx) throw new Error('Could not initialize specimen preview canvas.');
    this.context = ctx;
    this.context.configure({
      device: gpu.device,
      format: gpu.format,
      alphaMode: 'premultiplied',
    });

    this.depthTexture = gpu.device.createTexture({
      size: [Math.max(1, canvas.width), Math.max(1, canvas.height)],
      format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });

    this.frameUniformBuffer = gpu.device.createBuffer({
      size: FRAME_UNIFORM_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.frameBindGroup = gpu.device.createBindGroup({
      layout: frameLayout,
      entries: [{ binding: 0, resource: { buffer: this.frameUniformBuffer } }],
    });

    this.instanceBuffer = gpu.device.createBuffer({
      size: CREATURE_INSTANCE_BYTES,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.instanceBindGroup = gpu.device.createBindGroup({
      layout: storageReadLayout,
      entries: [{ binding: 0, resource: { buffer: this.instanceBuffer } }],
    });
  }

  setSpecimen(genome: CreatureGenome, mesh: ProceduralMesh): void {
    this.genome = genome;
    this.radius = mesh.radius;
    this.vertexBuffer?.destroy();
    this.indexBuffer?.destroy();
    this.vertexBuffer = createVertexBuffer(this.gpu.device, mesh.vertices);
    this.indexBuffer = createIndexBuffer(this.gpu.device, mesh.indices);
    this.indexCount = mesh.indexCount;
  }

  render(orbitYaw: number, orbitPitch: number, time: number, callPulse: number): void {
    if (!this.genome || !this.vertexBuffer || !this.indexBuffer) return;

    const canvas = this.context.canvas as HTMLCanvasElement;
    const aspect = canvas.width / Math.max(1, canvas.height);
    const dist = Math.max(2.6, this.radius * 2.55);
    const camX = Math.sin(orbitYaw) * Math.cos(orbitPitch) * dist;
    const camY = Math.sin(orbitPitch) * dist + 0.25;
    const camZ = Math.cos(orbitYaw) * Math.cos(orbitPitch) * dist;

    const proj = mat4.perspective((42 * Math.PI) / 180, aspect, 0.1, 40);
    const view = mat4.lookAt([camX, camY, camZ], [0, 0.1, 0], [0, 1, 0]);
    const viewProj = mat4.multiply(proj, view);
    const invViewProj = mat4.inverse(viewProj);

    const frameData = new Float32Array(FRAME_UNIFORM_FLOATS);
    frameData.set(viewProj, 0);
    frameData.set(invViewProj, 16);
    frameData.set(mat4.identity(), 32);
    frameData.set([camX, camY, camZ, time], 48);
    frameData.set([0.55, 0.72, 0.42, 0.25], 52);
    frameData.set([0.05, 0.08, 0.12, 0.0], 56); // fogDensity = 0
    frameData.set([0, 0, 0, 0], 60);
    this.gpu.device.queue.writeBuffer(this.frameUniformBuffer, 0, frameData);

    const g = this.genome;
    const inst = packPreviewInstance(g, time * 3.2, 2.5, callPulse);
    this.gpu.device.queue.writeBuffer(this.instanceBuffer, 0, inst);

    const encoder = this.gpu.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          clearValue: { r: 0.04, g: 0.07, b: 0.11, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
      depthStencilAttachment: {
        view: this.depthTexture.createView(),
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.frameBindGroup);
    pass.setBindGroup(1, this.instanceBindGroup);
    pass.setBindGroup(2, this.shadowBindGroup);
    pass.setVertexBuffer(0, this.vertexBuffer);
    pass.setIndexBuffer(this.indexBuffer, 'uint16');
    pass.drawIndexed(this.indexCount, 1);
    pass.end();
    this.gpu.device.queue.submit([encoder.finish()]);
  }

  destroy(): void {
    this.depthTexture.destroy();
    this.frameUniformBuffer.destroy();
    this.instanceBuffer.destroy();
    this.vertexBuffer?.destroy();
    this.indexBuffer?.destroy();
  }
}

interface StudioCellGpu {
  genome: CreatureGenome;
  radius: number;
  centerY: number;
  vertexBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  indexCount: number;
  frameUniformBuffer: GPUBuffer;
  frameBindGroup: GPUBindGroup;
  instanceBuffer: GPUBuffer;
  instanceBindGroup: GPUBindGroup;
}

/** Multi-viewport WebGPU turntable grid for side-by-side procedural creature inspection. */
export class CreatureStudioRenderer {
  private gpu: GpuContext;
  private canvas: HTMLCanvasElement;
  private context: GPUCanvasContext;
  private frameLayout: GPUBindGroupLayout;
  private storageReadLayout: GPUBindGroupLayout;
  private dummyShadowTex: GPUTexture;
  private dummyShadowBindGroup: GPUBindGroup;
  private pipeline: GPURenderPipeline;
  private depthTexture!: GPUTexture;
  private width = 1;
  private height = 1;
  private cells: StudioCellGpu[] = [];

  constructor(gpu: GpuContext, canvas: HTMLCanvasElement) {
    this.gpu = gpu;
    this.canvas = canvas;
    const ctx = canvas.getContext('webgpu');
    if (!ctx) throw new Error('Could not initialize studio WebGPU context.');
    this.context = ctx;
    this.context.configure({
      device: gpu.device,
      format: gpu.format,
      alphaMode: 'premultiplied',
    });

    const { device, format } = gpu;
    this.frameLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform' },
        },
      ],
    });
    this.storageReadLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: 'read-only-storage' },
        },
      ],
    });
    const shadowLayout = createShadowBindGroupLayout(device);
    const dummyShadow = createDummyShadowResources(device, shadowLayout);
    this.dummyShadowTex = dummyShadow.texture;
    this.dummyShadowBindGroup = dummyShadow.bindGroup;
    const layout = device.createPipelineLayout({
      bindGroupLayouts: [this.frameLayout, this.storageReadLayout, shadowLayout],
    });
    this.pipeline = createCreatureRenderPipeline(device, format, layout);
    this.resize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
  }

  resize(clientWidth: number, clientHeight: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(clientWidth * dpr));
    const h = Math.max(1, Math.floor(clientHeight * dpr));
    if (w === this.width && h === this.height && this.depthTexture) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.depthTexture?.destroy();
    this.depthTexture = this.gpu.device.createTexture({
      size: [w, h],
      format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
  }

  setSpecimens(items: Array<{ genome: CreatureGenome; mesh: ProceduralMesh }>): void {
    for (const c of this.cells) {
      c.vertexBuffer.destroy();
      c.indexBuffer.destroy();
      c.frameUniformBuffer.destroy();
      c.instanceBuffer.destroy();
    }
    const { device } = this.gpu;
    this.cells = items.map(({ genome, mesh }) => {
      const frameUniformBuffer = device.createBuffer({
        size: FRAME_UNIFORM_BYTES,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      const instanceBuffer = device.createBuffer({
        size: CREATURE_INSTANCE_BYTES,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      return {
        genome,
        radius: mesh.radius,
        centerY: mesh.centerY,
        vertexBuffer: createVertexBuffer(device, mesh.vertices),
        indexBuffer: createIndexBuffer(device, mesh.indices),
        indexCount: mesh.indexCount,
        frameUniformBuffer,
        frameBindGroup: device.createBindGroup({
          layout: this.frameLayout,
          entries: [{ binding: 0, resource: { buffer: frameUniformBuffer } }],
        }),
        instanceBuffer,
        instanceBindGroup: device.createBindGroup({
          layout: this.storageReadLayout,
          entries: [{ binding: 0, resource: { buffer: instanceBuffer } }],
        }),
      };
    });
  }

  renderGrid(cols: number, rows: number, orbitYaw: number, orbitPitch: number, time: number, animSpeed: number): void {
    if (this.cells.length === 0) return;
    const cellW = Math.floor(this.width / cols);
    const cellH = Math.floor(this.height / rows);
    if (cellW < 2 || cellH < 2) return;
    const aspect = cellW / cellH;

    for (let idx = 0; idx < this.cells.length && idx < cols * rows; idx++) {
      const cell = this.cells[idx];
      const yaw = orbitYaw + (idx % 2 === 0 ? 0.35 : -0.35);
      const dist = Math.max(2.5, cell.radius * 3.15);
      const camX = Math.sin(yaw) * Math.cos(orbitPitch) * dist;
      const camY = cell.centerY + Math.sin(orbitPitch) * dist + 0.12;
      const camZ = Math.cos(yaw) * Math.cos(orbitPitch) * dist;

      const proj = mat4.perspective((40 * Math.PI) / 180, aspect, 0.1, 55);
      const view = mat4.lookAt([camX, camY, camZ], [0, cell.centerY, 0], [0, 1, 0]);
      const viewProj = mat4.multiply(proj, view);
      const invViewProj = mat4.inverse(viewProj);

      const frameData = new Float32Array(FRAME_UNIFORM_FLOATS);
      frameData.set(viewProj, 0);
      frameData.set(invViewProj, 16);
      frameData.set(mat4.identity(), 32);
      frameData.set([camX, camY, camZ, time], 48);
      frameData.set([0.55, 0.72, 0.42, 0.25], 52);
      frameData.set([0.05, 0.08, 0.12, 0.0], 56);
      frameData.set([0, 0, 0, 0], 60);
      this.gpu.device.queue.writeBuffer(cell.frameUniformBuffer, 0, frameData);

      const inst = packPreviewInstance(cell.genome, time * (1.8 + animSpeed * 1.1) + idx * 0.7, animSpeed, 0);
      this.gpu.device.queue.writeBuffer(cell.instanceBuffer, 0, inst);
    }

    const encoder = this.gpu.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          clearValue: { r: 0.05, g: 0.08, b: 0.12, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
      depthStencilAttachment: {
        view: this.depthTexture.createView(),
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });
    pass.setPipeline(this.pipeline);

    for (let idx = 0; idx < this.cells.length && idx < cols * rows; idx++) {
      const cell = this.cells[idx];
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = col * cellW;
      const y = row * cellH;
      pass.setViewport(x, y, cellW, cellH, 0, 1);
      pass.setScissorRect(x, y, cellW, cellH);
      pass.setBindGroup(0, cell.frameBindGroup);
      pass.setBindGroup(1, cell.instanceBindGroup);
      pass.setBindGroup(2, this.dummyShadowBindGroup);
      pass.setVertexBuffer(0, cell.vertexBuffer);
      pass.setIndexBuffer(cell.indexBuffer, 'uint16');
      pass.drawIndexed(cell.indexCount, 1);
    }

    pass.end();
    this.gpu.device.queue.submit([encoder.finish()]);
  }

  destroy(): void {
    for (const c of this.cells) {
      c.vertexBuffer.destroy();
      c.indexBuffer.destroy();
      c.frameUniformBuffer.destroy();
      c.instanceBuffer.destroy();
    }
    this.depthTexture?.destroy();
    this.dummyShadowTex.destroy();
  }
}
