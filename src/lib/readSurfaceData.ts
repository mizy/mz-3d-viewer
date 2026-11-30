import { readStl } from "../loaders/mesh/stl";
import { detectFormat } from "../loaders/files/formats";
import type { SurfaceDataset } from "../data/catalog/dataset";
import { readCadSurface, type CadQuality } from "../loaders/cad/step";
import { readVtp } from "../loaders/results/vtp";

/** @entry Decode STL, CAD or pressure PolyData directly to CPU arrays using local workers. */
export async function readSurfaceData(file: File, options: { signal?: AbortSignal; quality?: CadQuality } = {}): Promise<SurfaceDataset> {
  const format = detectFormat(file.name);
  const signal = options.signal ?? new AbortController().signal;
  if (format === "stl") return readStl(file, signal);
  if (format === "vtp") return (await readVtp(file, signal)).data;
  if (format !== "step" && format !== "iges" && format !== "brep") throw new Error("此数据入口支持 STL、STEP、IGES、BREP 和 VTP");
  return (await readCadSurface({ file, format, quality: options.quality ?? "standard", signal, forViewer: false, report: () => {} })).data;
}
