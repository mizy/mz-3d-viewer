import * as THREE from "three/webgpu";
import type { Bounds, VolumeField, VolumeMethod, VolumeResult } from "../../data";
import { createGaussian } from "./gaussian";
import { createRayMarching } from "./rayMarching";
import { FieldUniforms } from "./shading";

export type VortexOptions = Readonly<{
  method?: VolumeMethod;
  center?: readonly [number, number, number];
  /** Side length in world units. */
  size?: number;
}>;

export type VolumeApi = Pick<VolumeLayer, "showVortex" | "setMethod" | "setVisible" | "setDensity" |
  "setTime" | "setPlaying" | "clear" | "method" | "visible" | "time" | "playing" | "density">;

type VolumePages = {
  track(key: object, bounds: Bounds, object: THREE.Object3D): void;
  untrack(key: object): void;
  inView(key: object): boolean;
  admit(key: object, bytes: number, release: () => void): boolean;
  forget(key: object): void;
};

function checkMethod(method: VolumeMethod) {
  if (method !== "gaussian" && method !== "ray-marching") throw new RangeError("Unknown volume method");
}

/** @entry One optional synthetic field per viewport. The owner terminates generation on clear/dispose. */
export class VolumeLayer {
  private readonly inputs = new FieldUniforms();
  private readonly root = new THREE.Group();
  private readonly box = new THREE.Box3();
  private field?: VolumeField;
  private splats?: ReturnType<typeof createGaussian>;
  private march?: ReturnType<typeof createRayMarching>;
  private pending?: { promise: Promise<void>; cancel: () => void };
  private current: VolumeMethod = "gaussian";
  private seconds = 0;
  private last?: number;
  private running = false;
  private disposed = false;

  constructor(private readonly gpu: THREE.WebGPURenderer, private readonly invalidate: () => void,
    private readonly boundsChanged: () => void, private readonly pages: VolumePages) {}

  get method() { return this.current; }
  get visible() { return !!this.field && this.root.visible; }
  get bounds() { return this.visible ? this.box : null; }
  get time() { return this.seconds; }
  get playing() { return this.running; }
  get density() { return this.inputs.density.value; }

  async showVortex({ method = this.current, size = 2, center = [0, 0, 0] }: VortexOptions = {}): Promise<void> {
    if (this.disposed) throw new Error("Viewport disposed");
    checkMethod(method);
    if (!(size > 0 && Number.isFinite(size)) || center.length !== 3 || !center.every(Number.isFinite)) {
      throw new RangeError("Invalid vortex bounds");
    }
    this.current = method;
    this.root.visible = true;
    this.root.position.fromArray(center);
    this.root.scale.setScalar(size / 2);
    this.box.setFromCenterAndSize(this.root.position, new THREE.Vector3(size, size, size));
    if (this.field) { this.boundsChanged(); return; }
    if (this.pending) return this.pending.promise;
    const worker = new Worker(new URL("./vortex.worker.ts", import.meta.url), { type: "module" });
    let resolve!: () => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<void>((ok, fail) => { resolve = ok; reject = fail; });
    const finish = (result?: VolumeResult) => {
      if (this.pending?.promise !== promise) return;
      worker.terminate();
      this.pending = undefined;
      if (!result) reject(new DOMException("Volume removed", "AbortError"));
      else if (!result.ok) reject(new Error(result.error));
      else {
        this.field = result.field;
        this.pages.track(this, [-1, -1, -1, 1, 1, 1], this.root);
        this.boundsChanged();
        resolve();
      }
    };
    this.pending = { promise, cancel: () => finish() };
    worker.onmessage = ({ data }: MessageEvent<VolumeResult>) => finish(data);
    worker.onerror = e => finish({ ok: false, error: e.message });
    worker.onmessageerror = () => finish({ ok: false, error: "Invalid vortex reply" });
    return promise;
  }

  setMethod(method: VolumeMethod) {
    checkMethod(method);
    this.current = method;
    if (this.visible) this.invalidate();
  }

  setDensity(value: number) {
    if (!Number.isFinite(value) || value < 0) throw new RangeError("Invalid density");
    this.inputs.density.value = value;
    if (this.visible) this.invalidate();
  }

  setTime(seconds: number) {
    if (!Number.isFinite(seconds)) throw new RangeError("Invalid volume time");
    this.seconds = seconds;
    this.root.rotation.z = (seconds % 20) * Math.PI / 10;
    if (this.visible) this.invalidate();
  }

  setPlaying(value: boolean) {
    this.running = value;
    this.last = undefined;
    if (this.visible) this.invalidate();
  }

  setVisible(value: boolean) {
    this.root.visible = value;
    this.last = undefined;
    this.boundsChanged();
  }

  tick(now: number) {
    if (!this.visible || !this.running) return;
    this.setTime(this.seconds + Math.min(100, now - (this.last ?? now)) / 1000);
    this.last = now;
  }

  /** Independent world-space kernels use the same shader and sorting as the vortex. */
  createPage(kernels: Float32Array, bounds: Bounds, clipping: THREE.ClippingGroup) {
    const inputs = new FieldUniforms();
    const draw = createGaussian(kernels, inputs, this.gpu, bounds);
    draw.mesh.renderOrder = -1;
    return { ...draw, prepare(camera: THREE.Camera) {
      inputs.update(draw.mesh, camera, clipping.clippingPlanes);
      draw.prepare();
    } };
  }

  attach(scene: THREE.Scene) {
    if (!this.visible) return;
    if (this.root.parent !== scene) scene.add(this.root);
    return this.current;
  }

  private release(method: VolumeMethod) {
    const gaussian = method === "gaussian";
    const resource = gaussian ? this.splats : this.march;
    resource?.mesh.removeFromParent();
    resource?.dispose();
    if (gaussian) this.splats = undefined;
    else this.march = undefined;
  }

  prepare(camera: THREE.Camera, planes: THREE.Plane[]) {
    if (!this.visible || !this.field) return;
    const method = this.current;
    const gaussian = method === "gaussian";
    const key = gaussian ? this.field.kernels : this.field.voxels;
    const bytes = key.byteLength + (gaussian ? 2 * 4096 * 4 : 0);
    if (!this.pages.inView(this) || !this.pages.admit(key, bytes, () => this.release(method))) {
      this.root.clear();
      return;
    }
    this.inputs.update(this.root, camera, planes);
    if (gaussian) {
      this.splats ??= createGaussian(this.field.kernels, this.inputs, this.gpu);
      this.splats.prepare();
    } else this.march ??= createRayMarching(this.field, this.inputs);
    const mesh = gaussian ? this.splats?.mesh : this.march?.mesh;
    if (mesh && mesh.parent !== this.root) {
      mesh.renderOrder = -1;
      this.root.clear().add(mesh);
    }
  }

  clear() {
    this.pending?.cancel();
    if (this.field) {
      this.pages.untrack(this);
      this.pages.forget(this.field.voxels);
      this.pages.forget(this.field.kernels);
    }
    this.root.removeFromParent().clear();
    this.release("gaussian");
    this.release("ray-marching");
    this.field = undefined;
    this.running = false;
    this.last = undefined;
    this.setTime(0);
    if (!this.disposed) this.boundsChanged();
  }

  dispose() {
    this.disposed = true;
    this.clear();
  }
}
