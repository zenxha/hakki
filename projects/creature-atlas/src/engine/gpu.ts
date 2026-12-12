export interface GpuContext {
  adapter: GPUAdapter;
  device: GPUDevice;
  format: GPUTextureFormat;
}

export async function initWebGpu(): Promise<GpuContext> {
  if (!('gpu' in navigator) || !navigator.gpu) {
    throw new Error(
      'WebGPU is not available in this browser. Try a recent version of Chrome, Edge, Safari, or Firefox with WebGPU enabled.',
    );
  }

  const adapter = await navigator.gpu.requestAdapter({
    powerPreference: 'high-performance',
  });
  if (!adapter) {
    throw new Error('Could not acquire a WebGPU graphics adapter on this device.');
  }

  const device = await adapter.requestDevice();
  const format = navigator.gpu.getPreferredCanvasFormat();
  return { adapter, device, format };
}

export function createVertexBuffer(device: GPUDevice, data: Float32Array): GPUBuffer {
  const byteLength = Math.max(4, Math.ceil(data.byteLength / 4) * 4);
  const buffer = device.createBuffer({
    size: byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  new Float32Array(buffer.getMappedRange()).set(data);
  buffer.unmap();
  return buffer;
}

export function createIndexBuffer(device: GPUDevice, data: Uint16Array | Uint32Array): GPUBuffer {
  // WebGPU requires buffer size multiple of 4 bytes
  const byteLength = Math.max(4, Math.ceil(data.byteLength / 4) * 4);
  const buffer = device.createBuffer({
    size: byteLength,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  if (data instanceof Uint32Array) {
    new Uint32Array(buffer.getMappedRange()).set(data);
  } else {
    new Uint16Array(buffer.getMappedRange()).set(data);
  }
  buffer.unmap();
  return buffer;
}
