/** Explicit cross-domain API. Keep implementation imports local. */
export { consumeLaunchQueue } from "./files/launchQueue";
export type { ProgressReporter } from "./files/progress";
export { createFileBundle } from "./mesh/companions";
export { describeError, loadGltf } from "./mesh/gltf";
export { loadObj } from "./mesh/obj";
export { loadThreeMf } from "./mesh/three-mf";
export type { LoadProgress, ModelFormat, ParsedModel } from "./mesh/types";
