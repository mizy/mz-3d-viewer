/** CPU-only package entry for decoding surfaces and sampling pressure without initializing a renderer. */
export { configureCadAssets } from "../loaders/cad/cadAssets";
export { readSurfaceData } from "./readSurfaceData";
export { probePressure } from "../postprocessing/fields/pressure";
export type { SurfaceDataset } from "../data/catalog/dataset";
export type { AssemblyEntry, SurfacePart, PressureField } from "../data/arrays/surface";
