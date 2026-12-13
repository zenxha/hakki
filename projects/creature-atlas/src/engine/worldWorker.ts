import { setTerrainCraters, type TerrainCrater } from '../procgen/biomes';
import {
  ALL_FLORA_KINDS,
  type ChunkFloraBuckets,
  generateChunkFlora,
  setDestroyedCrystals,
} from './floraMesh';
import { buildTerrainChunkData, buildWaterVertices } from './terrainMesh';

export type WorldWorkerRequest =
  | {
      type: 'chunk';
      generation: number;
      editVersion: number;
      worldSeed: number;
      cx: number;
      cz: number;
    }
  | {
      type: 'flora';
      generation: number;
      editVersion: number;
      worldSeed: number;
      cx: number;
      cz: number;
    }
  | {
      type: 'water';
      generation: number;
      editVersion: number;
      worldSeed: number;
      key: string;
      offsetX: number;
      offsetZ: number;
      halfSpan: number;
      subdivs: number;
    }
  | {
      type: 'syncWorldEdits';
      craters: TerrainCrater[];
      destroyedCrystals: string[];
    };

export type WorldWorkerResponse =
  | {
      type: 'chunk';
      generation: number;
      editVersion: number;
      key: string;
      cx: number;
      cz: number;
      vertices: Float32Array<ArrayBuffer>;
      indices: Uint32Array<ArrayBuffer>;
    }
  | {
      type: 'flora';
      generation: number;
      editVersion: number;
      key: string;
      cx: number;
      cz: number;
      buckets: ChunkFloraBuckets;
    }
  | {
      type: 'water';
      generation: number;
      editVersion: number;
      key: string;
      vertices: Float32Array<ArrayBuffer>;
    };

const workerSelf = self as unknown as {
  onmessage: ((ev: MessageEvent<WorldWorkerRequest>) => void) | null;
  postMessage: (message: WorldWorkerResponse, transfer: Transferable[]) => void;
};

workerSelf.onmessage = (ev: MessageEvent<WorldWorkerRequest>) => {
  const req = ev.data;
  if (req.type === 'syncWorldEdits') {
    setTerrainCraters(req.craters);
    setDestroyedCrystals(req.destroyedCrystals);
    return;
  }

  if (req.type === 'chunk') {
    const data = buildTerrainChunkData(req.cx, req.cz, req.worldSeed);
    workerSelf.postMessage(
      {
        type: 'chunk',
        generation: req.generation,
        editVersion: req.editVersion,
        key: data.key,
        cx: data.cx,
        cz: data.cz,
        vertices: data.vertices,
        indices: data.indices,
      },
      [data.vertices.buffer, data.indices.buffer],
    );
    return;
  }

  if (req.type === 'flora') {
    const buckets = generateChunkFlora(req.cx, req.cz, req.worldSeed);
    const transfers: Transferable[] = [];
    for (const kind of ALL_FLORA_KINDS) {
      transfers.push(buckets[kind].buffer);
    }
    workerSelf.postMessage(
      {
        type: 'flora',
        generation: req.generation,
        editVersion: req.editVersion,
        key: `${req.cx},${req.cz}`,
        cx: req.cx,
        cz: req.cz,
        buckets,
      },
      transfers,
    );
    return;
  }

  if (req.type === 'water') {
    const vertices = buildWaterVertices(req.worldSeed, req.offsetX, req.offsetZ, req.halfSpan, req.subdivs);
    workerSelf.postMessage(
      {
        type: 'water',
        generation: req.generation,
        editVersion: req.editVersion,
        key: req.key,
        vertices,
      },
      [vertices.buffer],
    );
  }
};
