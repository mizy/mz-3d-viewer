import * as THREE from "three/webgpu";
import { mrt, output, pass, velocity } from "three/tsl";
import { fsr1 } from "three/addons/tsl/display/FSR1Node.js";
import { taau } from "three/addons/tsl/display/TAAUNode.js";
import type { FramePlan } from "./framePlan";

type Method = FramePlan["reconstruction"];
type View = { scene: THREE.Scene; camera: THREE.Camera; plan: FramePlan };

function temporalSafe(scene: THREE.Scene, camera: THREE.Camera): boolean {
  if (!(camera instanceof THREE.PerspectiveCamera || camera instanceof THREE.OrthographicCamera) || camera.view?.enabled) return false;
  let safe = true;
  scene.traverseVisible(object => {
    const source = (object as THREE.Mesh).material;
    if (!safe || !source || !object.layers.test(camera.layers)) return;
    for (const m of Array.isArray(source) ? source : [source]) {
      if (m.transparent || !m.depthWrite || (m as THREE.MeshPhysicalMaterial).transmission > 0) safe = false;
    }
  });
  return safe;
}

function build(gpu: THREE.WebGPURenderer, view: View, method: Method) {
  const { scene, camera, plan } = view;
  const temporal = method === "taau";
  // TAAU owns the jitter of this copy only. Measurements and the pick pass use the original.
  const lens = temporal ? camera.clone() : camera;
  const ray = plan.volume === "ray-marching";
  const source = pass(scene, lens, temporal || ray ? { samples: 0 } : {});
  if (temporal) source.setMRT(mrt({ output, velocity }));
  const beauty = source.getTextureNode();
  const history = temporal ? taau(beauty, source.getTextureNode("depth"), source.getTextureNode("velocity"), lens) : null;
  const effect = history ?? (method === "fsr1" ? fsr1(beauty, 0.2) : null);
  const pipeline = new THREE.RenderPipeline(gpu, effect ?? beauty);
  const size = new THREE.Vector2();
  const scale = plan.scale;
  source.setResolutionScale(scale);
  return {
    method, ray, scale, camera,
    render() {
      if (temporal) lens.copy(camera, false);
      gpu.getDrawingBufferSize(size);
      source.setSize(size.width, size.height);
      const target = gpu.getRenderTarget();
      const color = gpu.outputColorSpace;
      const tone = gpu.toneMapping;
      const xr = gpu.xr.enabled;
      try {
        pipeline.render();
      } catch (error) {
        history?.clearViewOffset();
        gpu.setRenderTarget(target);
        gpu.outputColorSpace = color;
        gpu.toneMapping = tone;
        gpu.xr.enabled = xr;
        throw error;
      }
    },
    dispose() {
      pipeline.dispose();
      effect?.dispose();
      source.dispose();
    }
  };
}

/** @entry Keep the canvas native. A ray pass needs a single-sample readable depth even at full resolution. */
export class ReconstructionPass {
  private active?: ReturnType<typeof build>;
  constructor(private readonly gpu: THREE.WebGPURenderer) {}

  draw(view: View): Method {
    const { scene, camera, plan } = view;
    const ray = plan.volume === "ray-marching";
    const method = plan.reconstruction === "taau" && !temporalSafe(scene, camera) ? "fsr1" : plan.reconstruction;
    if (method === "native" && !ray) {
      if (this.active) this.dispose();
      this.gpu.render(scene, camera);
      return method;
    }
    const cache = this.active;
    if (cache && (cache.camera !== camera || cache.method !== method || cache.ray !== ray || cache.scale !== plan.scale)) {
      this.dispose();
    }
    this.active ??= build(this.gpu, view, method);
    this.active.render();
    return method;
  }

  dispose() {
    this.active?.dispose();
    this.active = undefined;
  }
}
