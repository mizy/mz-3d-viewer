import { surfaceCounts, type SurfaceDataset, type CadFaceSpan } from "../data";
import type { ParsedModel } from "../loaders";
import { createAppearance, collectParts, type ExplodePart, type ModelAppearance, type EdgeHit } from "../renderer";
import type { SceneSelection } from "../interaction";
import * as THREE from "three/webgpu";

export type ModelStats = {
  vertices: number;
  triangles: number;
  bytes: number;
  /** Assembled bounding box in mm when source units are known, otherwise file coordinates. */
  size: THREE.Vector3;
};

export type ModelHandle = {
  data: SurfaceDataset;
  loading: boolean;
  id: string;
  name: string;
  format: string;
  sourceUnit: ParsedModel["sourceUnit"];
  root: THREE.Object3D;
  bytes: number;
  box: THREE.Box3;
  stats: ModelStats;
  edges: THREE.Group | null;
  /** @deprecated CAD boundaries do not use a crease-angle threshold. */
  edgeAngleUsed: number | null;
  hasCadEdges: boolean;
  edgeBuild: { abort: AbortController; promise: Promise<void> } | null;
  parts: ExplodePart[];
  appearance: ModelAppearance;
  selectedPart: number | null;
  selectedParts: ReadonlySet<number>;
  selectedFace: CadFaceSpan | null;
  selectedEdge: EdgeHit | null;
  explode: number;
  /** Null until this model first uses the explode control. */
  explodeTarget: number | null;
  explodeTransition: { from: number; started: number } | null;
};

type ModelInput = {
  id: string;
  fileName: string;
  loading: boolean;
  parsed: ParsedModel;
  data: SurfaceDataset;
  selected: ReturnType<SceneSelection<EdgeHit>["register"]>;
  surfaceColor: Parameters<typeof createAppearance>[1];
};

export function createModelHandle(input: ModelInput): ModelHandle {
  const { id, fileName, loading, parsed, data, selected, surfaceColor } = input;
  const sourceAppearance = ["step", "iges", "brep", "vtp"].includes(parsed.format);
  return {
    data,
    loading,
    id,
    name: fileName,
    format: parsed.format,
    sourceUnit: parsed.sourceUnit,
    root: parsed.root,
    bytes: 0,
    box: new THREE.Box3(),
    stats: { vertices: 0, triangles: 0, bytes: 0, size: new THREE.Vector3() },
    edges: null,
    edgeAngleUsed: null, hasCadEdges: false,
    edgeBuild: null,
    parts: [],
    appearance: createAppearance(parsed.root, surfaceColor, sourceAppearance ? "original" : "gray"),
    get selectedPart() { return selected.current?.partIndex ?? null; },
    get selectedParts() { return selected.parts; },
    get selectedFace() { return selected.current?.face ?? null; },
    get selectedEdge() { return selected.current?.edge ?? null; },
    explode: 0,
    explodeTarget: null,
    explodeTransition: null
  };
}

export function refreshModelGeometry(handle: ModelHandle): void {
  recomputeBounds(handle);
  handle.parts = collectParts(handle.root, handle.box);
}

/** Initial assembled bounds and physical statistics, independent of explode offsets. */
function recomputeBounds(handle: ModelHandle): void {
  const box = new THREE.Box3().setFromObject(handle.root);
  if (box.isEmpty()) {
    handle.box = new THREE.Box3();
    return;
  }
  handle.box = box;
  let vertices = 0;
  let triangles = 0;
  if (["step", "iges", "brep", "vtp"].includes(handle.format)) {
    ({ vertices, triangles } = surfaceCounts(handle.data));
  } else {
    handle.root.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh !== true) {
        return;
      }
      const position = mesh.geometry.getAttribute("position");
      const index = mesh.geometry.getIndex();
      vertices += position.count;
      triangles += index === null ? Math.floor(position.count / 3) : Math.floor(index.count / 3);
    });
  }
  handle.stats.vertices = vertices;
  handle.stats.triangles = triangles;
  handle.stats.size = box.getSize(new THREE.Vector3());
}
