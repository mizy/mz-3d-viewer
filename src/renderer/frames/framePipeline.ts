import type { BudgetRoute } from "./frameBudget";
import type * as THREE from "three/webgpu";
import type { SurfaceDataset } from "../../data";
import type { DisplayStyle, MeshOutline, ModelAppearance } from "../geometry/appearance";
import { planFrame, planOutput, type FrameEffects, type FrameOutput, type FramePlan, type TransparencyMode } from "./framePlan";

export type RenderModel = {
  data: SurfaceDataset;
  loading: boolean;
  stats: { triangles: number };
  box: THREE.Box3;
  parts: readonly { mesh: THREE.Mesh }[];
  root: THREE.Object3D;
  explode: number;
  format: string;
  appearance: ModelAppearance;
};

export type FrameInput = FrameEffects & Readonly<{
  scene: THREE.Scene;
  camera: THREE.Camera;
  models: readonly RenderModel[];
  style: DisplayStyle;
  pixelRatio: number;
  route: BudgetRoute;
  navigation: boolean;
}>;

export type GeometryInput = Readonly<{
  plan: FramePlan;
  camera: THREE.Camera;
  models: readonly RenderModel[];
  targets: Map<THREE.Object3D, MeshOutline>;
}>;

export type OutputInput = Readonly<{
  scene: THREE.Scene;
  camera: THREE.Camera;
  targets: ReadonlyMap<THREE.Object3D, MeshOutline>;
  path: FrameOutput;
  plan: FramePlan;
}>;

type FramePasses = {
  geometry: {
    readonly clipped: boolean;
    begin(input: GeometryInput): void;
    end(submitted: boolean): void;
  };
  output: {
    readonly canWeight: boolean;
    compatible(scene: THREE.Scene, camera: THREE.Camera): boolean;
    draw(input: OutputInput): void;
  };
};

/** @entry One synchronous submission per view. Only the geometry pass may extend the borrowed outline map. */
export function createFramePipeline({ geometry, output }: FramePasses) {
  const targets = new Map<THREE.Object3D, MeshOutline>();
  return function submit(input: FrameInput, transparency: TransparencyMode): { plan: FramePlan; transparency: TransparencyMode } {
    const { models, scene, camera, style, navigation, route, pixelRatio } = input;
    let visibleTriangles = 0;
    let scientific = false;
    let submitted = false;
    try {
      for (const model of models) {
        if (!model.root.visible) continue;
        visibleTriangles += model.stats.triangles;
        if (model.format === "vtp" && model.appearance.preset === "original") scientific = true;
        for (const [mesh, marks] of model.appearance.outlines) {
          if (mesh.visible) targets.set(mesh, marks);
        }
      }
      const plan = planFrame({ sources: input.sources, volume: input.volume, reconstruction: input.reconstruction, outputRatio: input.outputRatio,
        style, navigation, route, pixelRatio, modelCount: models.length, visibleTriangles,
        scientific, clipped: geometry.clipped, outlined: targets.size > 0, transparency, canWeight: output.canWeight });
      geometry.begin({ plan, models, camera, targets });
      const path = planOutput(plan, targets.size > 0, () => output.compatible(scene, camera));
      // A batch may reveal an outline or weighted material only after binding.
      const resolved: FramePlan = path === "direct" || !plan.pixelEligible ? plan : {
        ...plan, pixelEligible: false, reconstruction: "native", scale: 1,
        budget: { ...plan.budget, pixelRatio: input.outputRatio ?? pixelRatio }
      };
      output.draw({ scene, camera, targets, path, plan: resolved });
      submitted = true;
      return { plan: resolved, transparency: path === "weighted" ? "weighted" : "sorted" };
    } finally {
      try { geometry.end(submitted); }
      finally { targets.clear(); }
    }
  };
}
