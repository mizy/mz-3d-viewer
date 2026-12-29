/** Explicit cross-domain API. Keep implementation imports local. */
export { configureCadAssets, type CadAssetOptions } from "./cad/cadAssets";
export { CAD_QUALITY_PRESETS, type CadQuality, readCadSurface } from "./cad/step";
export { ACCEPTED_EXTENSIONS, detectFormat, primaryFiles } from "./files/formats";
export { readStl } from "./mesh/stl";
export { runWorkerTask, type WorkerTask } from "./files/workerTask";
export { readVtp } from "./results/vtp";
export { createGridWorker, IncompletePrismBody } from "./cad/step";
