import type { CadBatchBuffers } from "../../data";
import { createInspectionOutline } from "./inspectionOutline";
import * as THREE from "three/webgpu";
import type { DisplayStyle, MeshOutline, ModelAppearance } from "../geometry/appearance";
import { CadSurfaceBatches } from "../geometry/cadSurfaceBatches";
import type { PackedCadEdges } from "../geometry/buildEdges";
import { CadEdgeBatch } from "../geometry/cadEdgeBatch";
import { shouldUseWeightedTransparency, supportsWeightedTransparency, type TransparencyMode } from "./weightedTransparency";

type RenderModel = { root: THREE.Object3D; explode: number; format: string; appearance: ModelAppearance };
type FrameInput = { scene: THREE.Scene; camera: THREE.Camera; models: readonly RenderModel[];
  style: DisplayStyle; pixelRatio: number; reduced: boolean };

/** Draw adapter. Its inputs are the current view and model presentation, independent of the input device or tool. */
export class ViewportRenderer {
  private readonly targets = new Map<THREE.Object3D, MeshOutline>();
  private outline?: ReturnType<typeof createInspectionOutline>;
  private weighted?: ReturnType<typeof createInspectionOutline>;
  transparencyMode: TransparencyMode = "weighted";
  activeTransparency: TransparencyMode = "sorted";
  private readonly canWeight: boolean;
  private readonly edgeBatches = new Map<RenderModel, CadEdgeBatch>();
  readonly batches = new Map<RenderModel, CadSurfaceBatches>();
  constructor(private readonly gpu: THREE.WebGPURenderer, private readonly container: THREE.Object3D) {
    this.canWeight = supportsWeightedTransparency(gpu);
  }

  attach(model: RenderModel, meshes: readonly THREE.Mesh[], buffers: readonly CadBatchBuffers[]): void {
    const existing = this.batches.get(model);
    if (existing) { existing.append(meshes, buffers); return; }
    const batch = new CadSurfaceBatches(model.root, meshes, buffers);
    this.batches.set(model, batch);
    this.container.add(batch.group);
  }

  attachEdgeBatch(model: RenderModel, parts: THREE.Group, packed: PackedCadEdges): void {
    if (!packed.members.length) return;
    const batch = new CadEdgeBatch(model.root, parts, packed);
    this.container.add(batch.line);
    this.edgeBatches.set(model, batch);
  }

  remove(model: RenderModel): void {
    this.edgeBatches.get(model)?.dispose();
    this.edgeBatches.delete(model);
    this.batches.get(model)?.dispose();
    this.batches.delete(model);
  }

  dispose(): void {
    this.outline?.dispose();
    this.outline = undefined;
    this.releaseWeighted();
  }

  private releaseWeighted(): void {
    this.weighted?.dispose();
    this.weighted = undefined;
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
      if (!models.length && (this.outline || this.weighted)) this.dispose();
      for (const model of models) {
        if (!model.root.visible) continue;
        for (const [mesh, marks] of model.appearance.outlines) {
          if (mesh.visible) this.targets.set(mesh, marks);
        }
      }
      if (style === "edges" || style === "solid") {
        for (const [model, batch] of this.batches) {
          const material = model.appearance.override?.solid;
          if (model.explode === 0) batch.begin(material ?? null, this.targets,
            model.appearance.outlines.size > 1 ? this.targets : undefined);
          if (batch.gpuCulling && !this.targets.size) batch.cull(this.gpu, camera);
        }
      }
      if (style === "edges") {
        for (const [model, batch] of this.edgeBatches) if (model.explode === 0) batch.begin();
      }
      const useWeighted = this.canWeight && this.transparencyMode === "weighted" && shouldUseWeightedTransparency(scene, camera);
      this.activeTransparency = useWeighted ? "weighted" : "sorted";
      if (useWeighted) {
        this.weighted ??= createInspectionOutline(this.gpu, scene, camera, true);
        this.weighted.draw(camera, this.targets);
      } else if (this.targets.size) {
        this.outline ??= createInspectionOutline(this.gpu, scene, camera);
        this.outline.draw(camera, this.targets);
      } else {
        this.gpu.render(scene, camera);
      }
      if (this.transparencyMode === "sorted") this.releaseWeighted();
    } finally {
      for (const batch of this.edgeBatches.values()) batch.end();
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
