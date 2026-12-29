import * as THREE from "three/webgpu";
import { ReconstructionPass } from "./reconstruction";
import type { FramePlan } from "./framePlan";
import type { OutputInput } from "./framePipeline";
import { createInspectionOutline } from "./inspectionOutline";
import { shouldUseWeightedTransparency, supportsWeightedTransparency } from "./weightedTransparency";

/** Owns scene-bound post-processing resources. Direct frames use the original render target. */
export class OutputPass {
  readonly canWeight: boolean;
  readonly compatible = shouldUseWeightedTransparency;
  private readonly reconstruction: ReconstructionPass;
  method: FramePlan["reconstruction"] = "native";
  private ray = false;
  private scene?: THREE.Scene;
  private outline?: ReturnType<typeof createInspectionOutline>;
  private weighted?: ReturnType<typeof createInspectionOutline>;

  constructor(private readonly gpu: THREE.WebGPURenderer) {
    this.reconstruction = new ReconstructionPass(gpu);
    this.canWeight = supportsWeightedTransparency(gpu);
  }

  draw({ scene, camera, targets, path, plan }: OutputInput): void {
    if (plan.empty || this.scene !== scene) this.dispose();
    this.scene = scene;
    if (plan.transparency === "sorted" && this.weighted) {
      this.weighted?.dispose();
      this.weighted = undefined;
    }
    const toneMapping = this.gpu.toneMapping;
    try {
      if (plan.scientific) this.gpu.toneMapping = THREE.NoToneMapping;
      if (path === "direct") this.method = this.reconstruction.draw({ scene, camera, plan });
      else {
        this.reconstruction.dispose();
        this.method = "native";
        if (this.ray !== (plan.volume === "ray-marching")) {
          this.outline?.dispose();
          this.outline = undefined;
          this.ray = !this.ray;
        }
        const pipeline = this[path] ??= createInspectionOutline({ renderer: this.gpu, scene, camera,
          weighted: path === "weighted", ray: this.ray });
        pipeline.draw(camera, targets);
      }
    } finally {
      this.gpu.toneMapping = toneMapping;
    }
  }

  dispose(): void {
    this.reconstruction.dispose();
    this.outline?.dispose();
    this.weighted?.dispose();
    this.outline = this.weighted = this.scene = undefined;
  }
}
