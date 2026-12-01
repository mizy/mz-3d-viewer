import { LineSegments2 } from "three/addons/lines/webgpu/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { createInspectionOutline } from "./inspectionOutline";
import * as THREE from "three/webgpu";
import type { CadBatchBuffers } from "../../data/arrays/surface";
import type { DisplayStyle, MeshOutline, ModelAppearance } from "../geometry/appearance";
import { CadSurfaceBatches } from "../geometry/cadSurfaceBatches";
import type { PackedCadEdges } from "../geometry/buildEdges";

type RenderModel = { root: THREE.Object3D; explode: number; format: string; appearance: ModelAppearance };
type FrameInput = { scene: THREE.Scene; camera: THREE.Camera; models: readonly RenderModel[];
  style: DisplayStyle; pixelRatio: number; reduced: boolean };

/** Draw adapter. Its inputs are the current view and model presentation, independent of the input device or tool. */
export class ViewportRenderer {
  private readonly targets = new Map<THREE.Object3D, MeshOutline>();
  private outline?: ReturnType<typeof createInspectionOutline>;
  private readonly edgeBatches = new Map<RenderModel, { parts: THREE.Group; members: LineSegments2[]; line: LineSegments2 }>();
  readonly batches = new Map<RenderModel, CadSurfaceBatches>();
  constructor(private readonly gpu: THREE.WebGPURenderer, private readonly container: THREE.Object3D) {}

  attach(model: RenderModel, meshes: readonly THREE.Mesh[], buffers: readonly CadBatchBuffers[]): void {
    const existing = this.batches.get(model);
    if (existing) { existing.append(meshes, buffers); return; }
    const batch = new CadSurfaceBatches(model.root, meshes, buffers);
    this.batches.set(model, batch);
    this.container.add(batch.group);
  }

  attachEdgeBatch(model: RenderModel, parts: THREE.Group, { positions, members }: PackedCadEdges): void {
    const first = members[0];
    if (!first) return;
    const line = new LineSegments2(new LineSegmentsGeometry().setPositions(positions), first.material);
    line.renderOrder = first.renderOrder;
    line.matrixWorldAutoUpdate = line.matrixAutoUpdate = false;
    line.matrixWorld = model.root.matrixWorld;
    line.visible = false;
    this.container.add(line);
    this.edgeBatches.set(model, { parts, members, line });
  }

  remove(model: RenderModel): void {
    const edges = this.edgeBatches.get(model);
    if (edges) {
      edges.line.removeFromParent();
      edges.line.geometry.dispose();
      this.edgeBatches.delete(model);
    }
    this.batches.get(model)?.dispose();
    this.batches.delete(model);
  }

  dispose(): void {
    this.outline?.dispose();
    this.outline = undefined;
  }

  /** @entry Draw and return this frame's work, excluding offscreen pick passes. */
  draw({ scene, camera, models, style, pixelRatio, reduced }: FrameInput) {
    if (this.gpu.getPixelRatio() !== pixelRatio) this.gpu.setPixelRatio(pixelRatio);
    const info = this.gpu.info.render;
    const frameBefore = this.gpu.info.frame;
    const { drawCalls, triangles } = info;
    const toneMapping = this.gpu.toneMapping;
    try {
      // Render the legend and scientific colors in the same display color space.
      if (models.some(model => model.format === "vtp" && model.root.visible && model.appearance.preset === "original")) {
        this.gpu.toneMapping = THREE.NoToneMapping;
      }
      if (!models.length && this.outline) this.dispose();
      for (const model of models) {
        if (!model.root.visible) continue;
        for (const [mesh, marks] of model.appearance.outlines) {
          if (mesh.visible) this.targets.set(mesh, marks);
        }
      }
      if (style === "edges" || style === "solid") {
        for (const [model, batch] of this.batches) {
          const material = model.appearance.override?.solid;
          if (model.explode === 0) batch.begin(material ?? null, this.targets);
        }
      }
      if (style === "edges") {
        for (const [model, { parts, members, line }] of this.edgeBatches) {
          if (!parts.visible || !model.root.visible || model.explode !== 0) continue;
          if (!members.every(part => part.visible && part.matrixWorld.equals(line.matrixWorld))) continue;
          for (const part of members) part.visible = false;
          line.visible = true;
        }
      }
      if (this.targets.size) {
        this.outline ??= createInspectionOutline(this.gpu, scene, camera);
        this.outline.draw(camera, this.targets);
      } else {
        this.gpu.render(scene, camera);
      }
    } finally {
      for (const { members, line } of this.edgeBatches.values()) {
        if (!line.visible) continue;
        line.visible = false;
        for (const part of members) part.visible = true;
      }
      this.targets.clear();
      this.gpu.toneMapping = toneMapping;
      for (const batch of this.batches.values()) batch.end();
    }
    // Starting a demand frame can reset Three's per-frame statistics inside render().
    const reset = this.gpu.info.autoReset && this.gpu.info.frame !== frameBefore;
    return { width: this.gpu.domElement.width, height: this.gpu.domElement.height, reduced,
      drawCalls: info.drawCalls - (reset ? 0 : drawCalls), triangles: info.triangles - (reset ? 0 : triangles) };
  }
}
