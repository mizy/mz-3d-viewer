import { PageQueue } from "../geometry/pageQueue";
import type { PageRegistry } from "../geometry/pageRegistry";
import { GeometrySources } from "../geometry/geometrySources";
import { ScenePages } from "../geometry/scenePages";
import { pageErrorLimit, type FrameLoad } from "./frameBudget";
import type { FramePlan } from "./framePlan";
import { splitOversized, type BufferPages } from "../geometry/bufferPages";
import { CullingTrial, renderStrategy } from "./renderStrategy";
import { takeCadBatches } from "../geometry/cadBatches";
import { prepareDrawIndices } from "../geometry/motionMeshlets";
import type { CadBatchBuffers } from "../../data";
import type { GeometryInput, RenderModel } from "./framePipeline";
import * as THREE from "three/webgpu";
import { CadSurfaceBatches } from "../geometry/cadSurfaceBatches";
import type { PackedCadEdges } from "../geometry/buildEdges";
import { CadEdgeBatch } from "../geometry/cadEdgeBatch";

/** Owns model-derived resources. Temporary bindings are valid only between begin and end. */
export class GeometryPass {
  private geometryEligible = false;
  private preparing = false;
  private readonly queue = new PageQueue();
  private readonly residency: PageRegistry;
  private readonly prepareVolume: (camera: THREE.Camera) => void;
  readonly sources: GeometrySources;
  private readonly large = new Map<RenderModel, ScenePages>();
  private readonly overflow = new Map<RenderModel, BufferPages[]>();
  private readonly edgeBatches = new Map<RenderModel, CadEdgeBatch>();
  private readonly direct = new Map<RenderModel, ReturnType<typeof prepareDrawIndices>>();
  private readonly motion = new Map<RenderModel, NonNullable<ReturnType<typeof prepareDrawIndices>>>();
  private readonly ranges = new Map<RenderModel, NonNullable<ReturnType<typeof prepareDrawIndices>>>();
  private readonly trials = new WeakMap<RenderModel, Map<number, CullingTrial>>();
  private sample?: { trial: CullingTrial; cull: boolean; start: number; queue: GPUQueue };
  private readonly projection = new THREE.Matrix4();
  private readonly projected = new THREE.Box3();
  private readonly batches = new Map<RenderModel, CadSurfaceBatches>();

  constructor(private readonly gpu: THREE.WebGPURenderer, private readonly container: THREE.Object3D,
    private readonly invalidate: () => void, inputs: Omit<ConstructorParameters<typeof GeometrySources>[0], "container"> &
      { prepareVolume(camera: THREE.Camera): void }) {
    this.residency = inputs.registry;
    this.prepareVolume = inputs.prepareVolume;
    this.sources = new GeometrySources({ ...inputs, container });
  }

  get clipped(): boolean {
    return this.container instanceof THREE.ClippingGroup && this.container.clippingPlanes.length > 0;
  }

  private useCulling(model: RenderModel, navigation: boolean): boolean {
    if (!navigation) return true;
    const queue = (this.gpu.backend as THREE.Backend & { device?: GPUDevice }).device?.queue;
    if (!queue) return true;
    const { min, max } = this.projected;
    const level = Math.min(12, Math.max(0, Math.floor(Math.log2(Math.max(max.x - min.x, max.y - min.y, 1)))));
    let views = this.trials.get(model);
    if (!views) this.trials.set(model, views = new Map());
    let trial = views.get(level);
    if (!trial) views.set(level, trial = new CullingTrial());
    const start = performance.now();
    const cull = trial.next(start);
    if (cull === undefined) return trial.enabled;
    this.sample = { trial, cull, start, queue };
    return cull;
  }

  private finishSample(submitted: boolean) {
    if (!this.sample) return;
    const { trial, cull, start, queue } = this.sample;
    this.sample = undefined;
    if (!submitted) { trial.record(cull, 0); return; }
    void queue.onSubmittedWorkDone().then(
      () => trial.record(cull, performance.now() - start),
      () => trial.record(cull, 0)
    );
  }

  private canSimplify(model: RenderModel): boolean {
    return model.parts.length === 1 && ["step", "iges", "stl", "gltf"].includes(model.format);
  }

  private project(model: RenderModel, camera: THREE.Camera): THREE.Box3 {
    camera.updateWorldMatrix(true, false);
    this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    return this.projected.copy(model.box).applyMatrix4(this.projection);
  }

  private drawSolid(model: RenderModel, camera: THREE.Camera, reduced: boolean, navigation: boolean) {
    this.geometryEligible ||= model.stats.triangles >= 100_000 && this.canSimplify(model);
    if (reduced) this.route(model, camera, navigation);
    if (model.format !== "gltf" || model.loading || model.parts.length !== 1 || model.stats.triangles < 100_000) return;
    if (!this.direct.has(model) && !reduced) this.direct.set(model, prepareDrawIndices(model.parts[0].mesh, "direct"));
    this.direct.get(model)?.begin(this.gpu, camera);
  }

  private route(model: RenderModel, camera: THREE.Camera, navigation: boolean) {
    const batch = this.batches.get(model);
    let partial = false;
    if (!model.loading && model.stats.triangles >= 100_000) {
      const { min, max } = this.project(model, camera);
      partial = min.x < -1.1 || min.y < -1.1 || max.x > 1.1 || max.y > 1.1;
    }
    const route = renderStrategy({
      batches: !!batch, reduced: !model.loading, triangles: model.stats.triangles, partial,
      canSimplify: this.canSimplify(model)
    });
    if (batch) {
      if (batch.gpuCulling || (route === "batch-cull" && this.useCulling(model, navigation))) batch.cull(this.gpu, camera);
      return;
    }
    if (route !== "lod" && route !== "cull") return;
    const cache = route === "lod" ? this.motion : this.ranges;
    let work = cache.get(model);
    if (!work) {
      work = prepareDrawIndices(model.parts[0].mesh, route);
      if (work) cache.set(model, work);
    }
    this.preparing ||= !!work?.pending;
    if (route === "cull" && work?.triangles && !this.useCulling(model, navigation)) return;
    work?.begin(this.gpu, camera);
  }

  attachCadBatches(model: RenderModel, added?: readonly THREE.Mesh[]): void {
    const buffers = takeCadBatches(model.root);
    if (buffers.length) this.attach(model, added ?? model.parts.map(({ mesh }) => mesh), buffers);
  }

  private attach(model: RenderModel, meshes: readonly THREE.Mesh[], buffers: readonly CadBatchBuffers[]): void {
    const existing = this.batches.get(model);
    if (existing) { existing.append(meshes, buffers); return; }
    const batch = new CadSurfaceBatches(model.root, meshes, buffers, this.residency);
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
    this.large.get(model)?.dispose();
    this.large.delete(model);
    for (const entry of this.overflow.get(model) ?? []) entry.dispose();
    this.overflow.delete(model);
    this.trials.delete(model);
    this.direct.get(model)?.dispose();
    this.direct.delete(model);
    this.motion.get(model)?.dispose();
    this.motion.delete(model);
    this.ranges.get(model)?.dispose();
    this.ranges.delete(model);
    this.edgeBatches.get(model)?.dispose();
    this.edgeBatches.delete(model);
    this.batches.get(model)?.dispose();
    this.batches.delete(model);
  }

  dispose(): void {
    this.sources.dispose();
    for (const cache of [this.large, this.overflow, this.direct, this.motion, this.ranges, this.batches, this.edgeBatches]) {
      for (const model of cache.keys()) this.remove(model);
    }
  }

  private preparePages({ models, plan }: GeometryInput) {
    const total = plan.visibleTriangles;
    if (total < 3_000_000 || plan.mesh === "source") return;
    for (const model of models) {
      if (!model.root.visible || model.loading || model.explode || this.overflow.get(model)?.length) continue;
      const large = this.large.get(model);
      const target = Math.ceil(plan.budget.triangles * model.stats.triangles / total);
      if (large?.allocation === target) continue;
      large?.dispose();
      this.large.set(model, new ScenePages(model, target, { cache: this.residency, queue: this.queue, covered: this.batches.get(model) }));
    }
  }

  private drawScene({ models, camera, plan }: GeometryInput) {
    const { visibleTriangles: total, compareCulling: compare } = plan;
    const reduced = plan.mesh === "motion";
    for (const model of models) {
      if (!model.root.visible || model.loading || model.explode) continue;
      const large = this.large.get(model);
      if (total >= 3_000_000 && large?.available) {
        this.geometryEligible = true;
        let errorPx = plan.budget.pageErrorPx;
        if (reduced) {
          const { min, max } = this.project(model, camera);
          errorPx = pageErrorLimit(errorPx, Math.max(max.x - min.x, max.y - min.y), plan.budget.route === "tight");
        }
        large.begin(reduced, this.gpu, camera, errorPx);
        this.preparing ||= reduced && large.pending > 0;
      } else if (!this.batches.has(model)) this.drawSolid(model, camera, reduced, compare);
    }
  }

  private prepareLimits(models: readonly RenderModel[]) {
    const limit = (this.gpu.backend as THREE.Backend & { device: GPUDevice }).device.limits.maxBufferSize;
    for (const model of models) {
      if (model.loading || !model.root.visible) continue;
      if (!this.overflow.has(model)) {
        const pages: BufferPages[] = [];
        for (const part of model.parts) {
          const entry = splitOversized(part.mesh, limit);
          if (entry) pages.push(entry);
        }
        this.overflow.set(model, pages);
      }
    }
  }

  private prepareBatches({ plan, camera, targets }: GeometryInput): void {
    for (const [model, batch] of this.batches) {
      if (model.explode !== 0) continue;
      batch.begin(model.appearance.override?.solid ?? null, targets,
        model.appearance.outlines.size > 1 ? targets : undefined, plan.batches === "solid");
      batch.admit();
      this.geometryEligible ||= batch.group.visible && plan.batchCulling !== "off" && model.stats.triangles >= 100_000;
      if (batch.group.visible && plan.batchCulling !== "off" && (plan.batchCulling === "auto" || batch.gpuCulling)) {
        this.route(model, camera, plan.compareCulling);
      }
    }
  }

  /** @entry Bind the planned CAD, motion and page draws without submitting the scene. */
  begin(frame: GeometryInput): void {
    const { plan, models } = frame;
    this.geometryEligible = this.preparing = false;
    this.residency.begin(plan.budget);
    this.prepareLimits(models);
    this.preparePages(frame);
    this.residency.select(frame.camera);
    if (plan.volume) this.prepareVolume(frame.camera);
    this.sources.begin(frame.camera);
    if (plan.batches !== "off") this.prepareBatches(frame);
    if (plan.mesh !== "source") this.drawScene(frame);
    if (plan.batches === "edges") {
      for (const [model, batch] of this.edgeBatches) if (model.explode === 0) batch.begin();
    }
    for (const pages of this.overflow.values()) for (const entry of pages) entry.begin();
  }

  load(plan: FramePlan): FrameLoad {
    return {
      pixelEligible: plan.pixelEligible, visibleTriangles: plan.visibleTriangles, geometryEligible: this.geometryEligible,
      trackedPages: this.residency.trackedPages, visiblePages: this.residency.visiblePages,
      residentBytes: this.residency.bytes, uploadedBytes: this.residency.uploaded,
      deferred: this.residency.deferred, preparing: this.preparing
    };
  }

  end(submitted: boolean): void {
    for (const pages of this.overflow.values()) for (const entry of pages) entry.end();
    for (const large of this.large.values()) large.end();
    for (const draw of this.direct.values()) draw?.end();
    for (const lod of this.motion.values()) lod.end();
    for (const ranges of this.ranges.values()) ranges.end();
    for (const batch of this.edgeBatches.values()) batch.end();
    for (const batch of this.batches.values()) batch.end();
    this.finishSample(submitted);
    this.residency.trim();
    this.sources.end(submitted);
    if (submitted && this.residency.deferred) this.invalidate();
  }
}
