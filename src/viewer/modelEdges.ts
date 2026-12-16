import * as THREE from "three/webgpu";
import {
  createEdges, disposeObject, EdgeHighlight, sameEdge, SELECTED_EDGE_COLOR,
  type EdgeHit, type DisplayStyle, type SurfaceHighlight, type ViewportRenderer
} from "../renderer";
import type { ModelHandle } from "./modelHandle";

export type EdgeProgress = (done: number, total: number) => void;
export type HoverTarget = SurfaceHighlight & Readonly<{ modelId: string; edge: EdgeHit | null }>;
export const DEFAULT_EDGE_WIDTH = 1;

type EdgeHost = {
  models: readonly ModelHandle[];
  viewport: Pick<ViewportRenderer, "attachEdgeBatch">;
  style: () => DisplayStyle;
  hovered: () => HoverTarget | null;
  updateAppearance: (handle: ModelHandle) => void;
  invalidate: () => void;
  invalidatePick: () => void;
};

/** Owns edge builds and highlight overlays. Stage removes each model before disposal. */
export class ModelEdges {
  private readonly modelEdges = new THREE.Group();
  private readonly selectedEdges = new Map<string, EdgeHighlight>();
  private readonly hoveredEdge: EdgeHighlight;
  private edgeWidth = DEFAULT_EDGE_WIDTH;

  constructor(private readonly clippingGroup: THREE.ClippingGroup, private readonly host: EdgeHost) {
    this.hoveredEdge = new EdgeHighlight(clippingGroup, 0xffb733, 2.5);
    clippingGroup.add(this.modelEdges);
  }

  get width(): number { return this.edgeWidth; }

  overlayState(modelId: string): { selectedVisible: boolean; hoveredVisible: boolean } {
    return {
      selectedVisible: this.selectedEdges.get(modelId)?.isVisible ?? false,
      hoveredVisible: this.hoveredEdge.isVisible
    };
  }

  remove(handle: ModelHandle): void {
    this.selectedEdges.get(handle.id)?.dispose();
    this.selectedEdges.delete(handle.id);
    handle.edgeBuild?.abort.abort();
    if (handle.edges) {
      this.modelEdges.remove(handle.edges);
      disposeObject(handle.edges);
    }
  }

  dispose(): void {
    this.hoveredEdge.dispose();
    this.clippingGroup.remove(this.modelEdges);
  }

  syncHoveredEdge(): void {
    const hovered = this.host.hovered();
    const edge = hovered?.edge ?? null;
    const selected = hovered === null ? null : this.host.models.find(model => model.id === hovered.modelId)?.selectedEdge ?? null;
    this.hoveredEdge.set(sameEdge(edge, selected) ? null : edge, this.host.style() === "edges", this.edgeWidth);
  }

  syncSelectedEdge(handle: ModelHandle): void {
    const edge = handle.selectedEdge;
    let overlay = this.selectedEdges.get(handle.id);
    if (edge !== null && overlay === undefined) {
      overlay = new EdgeHighlight(this.clippingGroup, SELECTED_EDGE_COLOR, 4);
      this.selectedEdges.set(handle.id, overlay);
    }
    overlay?.set(edge, this.host.style() === "edges" &&
      handle.root.visible && edge?.line.visible === true, this.edgeWidth);
  }

  syncEdgeVisibility(handle: ModelHandle): void {
    if (!handle.edges) return;
    const visibleMatrices = new Set(handle.appearance.surfaces.filter(({ mesh }) => {
      for (let node: THREE.Object3D | null = mesh; node && node !== handle.root; node = node.parent) {
        if (!node.visible) return false;
      }
      return mesh.visible && !handle.appearance.ghosted.has(mesh);
    }).map(({ mesh }) => mesh.matrixWorld));
    for (const line of handle.edges.children) line.visible = visibleMatrices.has(line.matrix);
    this.syncSelectedEdge(handle);
  }

  /** @entry Change the line width on every existing edge set without rebuilding geometry. */
  setEdgeWidth(width: number): void {
    const next = THREE.MathUtils.clamp(width, 1, 4);
    if (next === this.edgeWidth) return;
    this.edgeWidth = next;
    this.syncHoveredEdge();
    for (const handle of this.host.models) {
      for (const line of handle.edges?.children ?? []) {
        const material = (line as THREE.Mesh).material;
        if (material instanceof THREE.Line2NodeMaterial) material.linewidth = next;
      }
      this.syncSelectedEdge(handle);
    }
    this.host.invalidate();
  }

  async ensureEdges(handle: ModelHandle, onProgress?: EdgeProgress): Promise<void> {
    if (handle.loading || !handle.hasCadEdges || handle.edges !== null) return;
    if (handle.edgeBuild && !handle.edgeBuild.abort.signal.aborted) return handle.edgeBuild.promise;
    const abort = new AbortController();
    const promise = createEdges(handle.root, {
      width: this.edgeWidth, signal: abort.signal, onProgress
    }).then(({ group, packed }) => {
      if (abort.signal.aborted || !this.host.models.includes(handle)) { disposeObject(group); return; }
      if (!group.children.length) {
        handle.hasCadEdges = false;
        return;
      }
      group.name = `${handle.name}-edges`;
      group.visible = handle.root.visible && this.host.style() === "edges";
      handle.edges = group;
      this.modelEdges.add(group);
      if (packed) this.host.viewport.attachEdgeBatch(handle, group, packed);
      this.syncEdgeVisibility(handle);
      this.host.invalidatePick();
      if (handle.appearance.ghosted.size) {
        handle.appearance.applied = null;
        this.host.updateAppearance(handle);
      }
      this.host.invalidate();
    }).catch((error: unknown) => {
      if (!abort.signal.aborted) throw error;
    }).finally(() => {
      if (handle.edgeBuild?.abort === abort) handle.edgeBuild = null;
    });
    handle.edgeBuild = { abort, promise };
    return promise;
  }

  prepareGhostTopology(handle: ModelHandle): void {
    void this.ensureEdges(handle).catch(() => {
      // A failed optional topology check keeps the source material's sidedness.
    });
  }
}
