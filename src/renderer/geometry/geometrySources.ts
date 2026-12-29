import * as THREE from "three/webgpu";
import { validateChunk, type Bounds, type GeometryApi, type GeometryChunk, type GeometrySource,
  type GeometryHandle } from "../../data";
import { pageBox, type PageRegistry } from "./pageRegistry";

type Draw = { mesh: THREE.Object3D; prepare?(camera: THREE.Camera): void; dispose(): void };
type Page = { chunk: GeometryChunk; bounds: Bounds; bytes: number; draw?: Draw };
type Entry = { pages: Page[]; bounds: THREE.Box3; visible: boolean; gaussian: boolean; dispose(): void };
type Inputs = {
  container: THREE.Object3D;
  registry: PageRegistry;
  gaussian(kernels: Float32Array, bounds: Bounds): Draw;
  changed(): void;
};

function createDraw(page: Page, inputs: Inputs): Draw {
  const { chunk, bounds } = page;
  if (chunk.kind === "gaussian") return inputs.gaussian(chunk.kernels, bounds);
  const geometry = new THREE.BufferGeometry();
  const positions = chunk.kind === "points" ? chunk.positions : chunk.cluster.position;
  const colors = chunk.kind === "points" ? chunk.colors : chunk.cluster.colors;
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  if (colors) geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.boundingBox = pageBox(bounds);
  geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
  if (chunk.kind === "mesh") {
    const { normal, index } = chunk.cluster;
    if (normal) geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
    if (index) geometry.setIndex(new THREE.BufferAttribute(index, 1));
  }
  const mesh = chunk.kind === "points"
    ? new THREE.Points(geometry, new THREE.PointsMaterial({ vertexColors: !!colors, size: 1, sizeAttenuation: false }))
    : new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: !!colors, side: THREE.DoubleSide,
      color: colors ? 0xffffff : new THREE.Color(...chunk.cluster.color) }));
  return { mesh, dispose() { geometry.dispose(); mesh.material.dispose(); } };
}

function release(page: Page) {
  page.draw?.mesh.removeFromParent();
  page.draw?.dispose();
  page.draw = undefined;
}

/** @entry Render-only scene-space sources. A stream pulls at most one packet per completed upload frame. */
export class GeometrySources implements GeometryApi {
  private readonly entries = new Set<Entry>();
  private readonly waiting = new Map<Entry, () => void>();
  private readonly active = new Set<Page>();
  private readonly registered = new Map<object, Page>();
  private readonly box = new THREE.Box3();
  private disposed = false;
  private dirty = false;
  private gaussian = false;

  constructor(private readonly inputs: Inputs) {}

  get bounds(): THREE.Box3 | null {
    if (this.dirty) {
      this.box.makeEmpty();
      this.gaussian = false;
      for (const entry of this.entries) {
        if (!entry.visible) continue;
        this.box.union(entry.bounds);
        this.gaussian ||= entry.gaussian;
      }
      this.dirty = false;
    }
    return this.box.isEmpty() ? null : this.box;
  }

  get composition(): "opaque" | "gaussian" | undefined {
    if (!this.bounds) return;
    return this.gaussian ? "gaussian" : "opaque";
  }

  private changed() {
    this.dirty = true;
    if (!this.disposed) this.inputs.changed();
  }

  add(source: GeometrySource): GeometryHandle {
    if (this.disposed) throw new Error("Viewport disposed");
    const controller = new AbortController();
    const { signal } = controller;
    const { registry } = this.inputs;
    let iterator: AsyncIterator<GeometryChunk> | undefined;
    const entry: Entry = {
      pages: [], bounds: new THREE.Box3(), visible: true, gaussian: false,
      dispose: () => {
        if (!this.entries.delete(entry)) return;
        controller.abort();
        this.waiting.get(entry)?.();
        this.waiting.delete(entry);
        if (iterator) void Promise.resolve().then(() => iterator?.return?.()).catch(() => {});
        for (const page of entry.pages) {
          this.active.delete(page);
          this.registered.delete(page);
          registry.untrack(page);
          release(page);
        }
        entry.pages.length = 0;
        entry.visible = false;
        this.changed();
      }
    };
    this.entries.add(entry);
    const append = (chunk: GeometryChunk) => {
      const page = { chunk, ...validateChunk(chunk, signal) };
      registry.track(page, page.bounds);
      entry.pages.push(page);
      entry.gaussian ||= chunk.kind === "gaussian";
      entry.bounds.union(pageBox(page.bounds));
      if (entry.visible) this.registered.set(page, page);
      this.changed();
    };
    const read = async () => {
      if (typeof source !== "function") return append(source);
      iterator = source(signal)[Symbol.asyncIterator]();
      while (!signal.aborted) {
        const next = await iterator.next();
        signal.throwIfAborted();
        if (next.done) { iterator = undefined; return; }
        append(next.value);
        await new Promise<void>(resolve => this.waiting.set(entry, resolve));
      }
      signal.throwIfAborted();
    };
    const cancelled = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    const ready = Promise.race([read(), cancelled]).catch((error: unknown) => { entry.dispose(); throw error; });
    return {
      ready, dispose: entry.dispose,
      get count() { return entry.pages.length; },
      get visible() { return entry.visible; },
      setVisible: value => {
        if (signal.aborted || entry.visible === value) return;
        entry.visible = value;
        for (const page of entry.pages) {
          if (value) this.registered.set(page, page);
          else this.registered.delete(page);
        }
        this.changed();
      }
    };
  }

  begin(camera: THREE.Camera) {
    const { registry, container } = this.inputs;
    for (const page of this.active) if (page.draw) page.draw.mesh.visible = false;
    this.active.clear();
    if (!this.registered.size) return;
    for (const key of registry.candidates) {
      const page = this.registered.get(key);
      if (!page || !registry.admit(page, page.bytes, () => release(page))) continue;
      if (!page.draw) {
        page.draw = createDraw(page, this.inputs);
        container.add(page.draw.mesh);
      }
      this.active.add(page);
      page.draw.mesh.visible = true;
      page.draw.prepare?.(camera);
    }
  }

  end(submitted: boolean) {
    if (!submitted || this.inputs.registry.deferred) return;
    for (const [entry, resume] of this.waiting) {
      if (!entry.visible) continue;
      this.waiting.delete(entry);
      resume();
    }
  }

  clear() { for (const entry of this.entries) entry.dispose(); }
  dispose() { this.disposed = true; this.clear(); }
}
