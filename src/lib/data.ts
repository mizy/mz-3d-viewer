/** CPU-only package entry for decoding surfaces and sampling pressure without initializing a renderer. */
export { configureCadAssets } from "../loaders/cpu";
export { readSurfaceData } from "./readSurfaceData";
export { probePressure } from "../postprocessing";
export type { SurfaceDataset } from "../data";
export type { AssemblyEntry, SurfacePart, PrismSnapshot as GeometryCluster, PressureField } from "../data";
