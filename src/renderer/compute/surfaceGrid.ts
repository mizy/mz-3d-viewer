import type { PackedGrid, SurfaceGrid } from "../../data";

declare const GPUBufferUsage: Readonly<Record<"STORAGE" | "COPY_SRC" | "COPY_DST" | "MAP_READ", number>>;
declare const GPUMapMode: { readonly READ: number };
const pipelines = new WeakMap<GPUDevice, { shader: string; ready: Promise<GPUComputePipeline> }>();
function pipeline(device: GPUDevice, shader: string) {
  const current = pipelines.get(device);
  if (current?.shader === shader) return current.ready;
  const ready = device.createComputePipelineAsync({
    layout: "auto",
    compute: { module: device.createShaderModule({ code: shader }), entryPoint: "grid_mesh", constants: { TILE_SIZE: 64 } }
  });
  pipelines.set(device, { shader, ready });
  return ready;
}

/** @entry Borrow the renderer device. The caller owns the returned CPU arrays. */
export async function evaluateGrid(device: GPUDevice, batch: PackedGrid, signal?: AbortSignal): Promise<SurfaceGrid> {
  const { packet, offsets, shader } = batch;
  const [version, controls, aux, tiles] = packet;
  const vertices = offsets[offsets.length - 1];
  const positionBytes = vertices * 12;
  const indexBytes = packet[packet.length - 1] * 4;
  if (version !== 1 || !vertices || !tiles || !indexBytes || packet.length !== 5 + controls + aux + tiles * 9) {
    throw new Error("Invalid Prism grid packet");
  }
  const limit = device.limits.maxStorageBufferBindingSize;
  if (Math.max(positionBytes, indexBytes, controls * 4, aux * 4, tiles * 32) > limit ||
      positionBytes + indexBytes > device.limits.maxBufferSize) throw new RangeError("Split this surface batch");
  const kernel = await pipeline(device, shader);
  signal?.throwIfAborted();
  const owned: GPUBuffer[] = [];
  function allocate(size: number, usage: GPUBufferUsageFlags) {
    const buffer = device.createBuffer({ size, usage });
    owned.push(buffer);
    return buffer;
  }
  function upload(start: number, count: number) {
    const buffer = allocate(count * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    device.queue.writeBuffer(buffer, 0, packet.subarray(start, start + count));
    return buffer;
  }
  let scopeOpen = true;
  device.pushErrorScope("validation");
  try {
    const output = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC;
    const positions = allocate(positionBytes, output);
    const indices = allocate(indexBytes, output);
    const read = allocate(positionBytes + indexBytes, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST);
    const base = 4 + controls + aux;
    const bindings = [upload(4, controls), upload(base, tiles * 8), positions, upload(4 + controls, aux),
      upload(base + tiles * 8, tiles), indices];
    const group = device.createBindGroup({ layout: kernel.getBindGroupLayout(0),
      entries: bindings.map((buffer, binding) => ({ binding, resource: { buffer } })) });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(kernel);
    pass.setBindGroup(0, group);
    const width = Math.min(tiles, device.limits.maxComputeWorkgroupsPerDimension);
    pass.dispatchWorkgroups(width, Math.ceil(tiles / width));
    pass.end();
    encoder.copyBufferToBuffer(positions, 0, read, 0, positionBytes);
    encoder.copyBufferToBuffer(indices, 0, read, positionBytes, indexBytes);
    device.queue.submit([encoder.finish()]);
    // Close the borrowed device's scope before yielding to another renderer or operation.
    const validation = device.popErrorScope();
    scopeOpen = false;
    const [error] = await Promise.all([validation, read.mapAsync(GPUMapMode.READ)]);
    if (error) throw new Error(error.message);
    signal?.throwIfAborted();
    const data = read.getMappedRange().slice(0);
    const xyz = new Float32Array(data, 0, vertices * 3);
    for (let i = 0; i < xyz.length; i++) {
      if (!Number.isFinite(xyz[i])) throw new RangeError("Grid exceeds f32 range");
    }
    return { type: "sampled", positions: xyz, indices: new Uint32Array(data, positionBytes), offsets };
  } finally {
    if (scopeOpen) await device.popErrorScope();
    for (const buffer of owned) buffer.destroy();
  }
}
