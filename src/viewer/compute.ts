import type { GridSurface, PackedGrid, SurfaceGrid } from "../data";
import { createGridWorker, runWorkerTask } from "../loaders/cpu";
import { evaluateGrid } from "../renderer";

/** @entry Untrimmed grids only. Omit device for Rust f64. Inputs are borrowed and never detached. */
export async function sampleSurfaceGrids(surfaces: readonly GridSurface[], options: {
  device?: GPUDevice;
  signal?: AbortSignal;
} = {}): Promise<SurfaceGrid> {
  const { device, signal } = options;
  const request = { op: "sample", surfaces, gpu: Boolean(device) };
  type Message = PackedGrid | SurfaceGrid | { type: "error"; error: string };
  const result = await runWorkerTask<typeof request, Message, PackedGrid | SurfaceGrid>({
    create: createGridWorker,
    signal, request,
    onMessage(message, settle, fail) {
      if (message.type === "error") fail(new Error(message.error));
      else settle(message);
    }
  });
  if (result.type === "sampled") return result;
  if (!device) throw new Error("Missing WebGPU device");
  return evaluateGrid(device, result, signal);
}
