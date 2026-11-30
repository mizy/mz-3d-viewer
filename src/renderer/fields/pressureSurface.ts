import { Group } from "three/webgpu";
import type { PressureSurface } from "../../postprocessing/presentation/pressureDisplay";
import type { ParsedModel } from "../../loaders/mesh/types";
import { createPressureMesh } from "./pressureMesh";
import { disposeObject } from "../frames/dispose";

/** Bind the worker-prepared field presentation; original values stay in the dataset. */
export function renderPressureSurface({ data, display }: PressureSurface, signal: AbortSignal): ParsedModel {
  signal.throwIfAborted();
  const root = new Group();
  try {
    for (const [index, part] of data.parts.entries()) root.add(createPressureMesh(part, display[index]));
    return { format: data.format, sourceUnit: data.sourceUnit, warnings: data.warnings, root, data };
  } catch (error) {
    disposeObject(root);
    throw error;
  }
}
