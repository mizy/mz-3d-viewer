import type { PageRegistry } from "./pageRegistry";
import { createPageCulling } from "./pageCulling";
import * as THREE from "three/webgpu";
import { prepareGeometry, type SurfaceDataset } from "../../data";
import { pageBody, pageCount, type Body, type Page } from "./pageBody";
import { allocateTriangles, minPageTriangles, pageTriangles } from "./sceneBudget";
import type { PageQueue, PageJob } from "./pageQueue";

type Source = { data: SurfaceDataset; parts: readonly { mesh: THREE.Mesh }[] };

function job(page: Page, target: number, complete: PageJob["complete"]): PageJob {
  const { position, normal } = page.cluster;
  const index = page.geometry.index;
  const vertices = () => ({ positions: position.slice(), normals: normal?.slice() });
  return {
    table: index ? page.allocation : undefined,
    request: reuse => index
      ? { mode: "indexed", index: (index.array as Uint16Array | Uint32Array).slice(),
        vertices: reuse ? undefined : vertices(), target }
      : { mode: "page", ...vertices(), target },
    complete
  };
}

function evict(allocation: Page["allocation"]) {
  allocation.resident = 0;
  for (const p of allocation.pages) {
    p.motion?.dispose();
    p.geometry.dispose();
  }
}

/** A model owns page views and workers, never the source arrays or application meshes. */
export class ScenePages {
  private readonly bodies: Body[] = [];
  private readonly pages: Page[] = [];
  private cancel?: () => void;
  private culling?: ReturnType<typeof createPageCulling>;
  pending = 0;
  failed = 0;
  indexBytes = 0;

  private readonly cache: PageRegistry;
  private readonly queue: PageQueue;

  constructor(model: Source, readonly allocation: number,
    context: { cache: PageRegistry; queue: PageQueue; covered?: { contains(mesh: THREE.Mesh): boolean } }) {
    const { cache, queue, covered } = context;
    this.cache = cache;
    this.queue = queue;
    const signal = new AbortController().signal;
    const existing = model.data.clusters;
    const shared = new Map<THREE.BufferGeometry, Body>();
    for (const [i, { mesh }] of model.parts.entries()) {
      const part = model.data.parts[i];
      if (!part || covered?.contains(mesh)) continue;
      const clusters = existing?.[i] ?? prepareGeometry([part], signal, i, pageTriangles)[0];
      const body = pageBody(mesh, clusters, shared.get(mesh.geometry));
      if (!body) continue;
      shared.set(mesh.geometry, body);
      this.bodies.push(body);
      for (const page of body.pages) {
        this.pages.push(page);
        this.cache.track(page, page.cluster.bounds, mesh);
      }
    }
  }

  get available() { return this.pages.length > 0; }

  private start() {
    const counts = this.pages.map(pageCount);
    const targets = allocateTriangles(counts, this.allocation);
    const groups = new Map<THREE.BufferGeometry, Page[]>();
    for (const [i, page] of this.pages.entries()) {
      if (counts[i] < minPageTriangles || targets[i] >= counts[i]) continue;
      let instances = groups.get(page.geometry);
      if (!instances) groups.set(page.geometry, instances = []);
      instances.push(page);
    }
    const jobs: PageJob[] = [];
    for (const [i, page] of this.pages.entries()) {
      const instances = groups.get(page.geometry);
      if (!instances || page !== instances[0]) continue;
      jobs.push(job(page, targets[i], result => {
        this.pending--;
        if (!result.ok) { this.failed++; return; }
        this.indexBytes += result.indices.byteLength;
        page.allocation.motionBytes += result.indices.byteLength;
        const attribute = new THREE.BufferAttribute(result.indices, 1);
        for (const instance of instances) {
          const motion = new THREE.BufferGeometry();
          for (const [key, attr] of Object.entries(page.geometry.attributes)) motion.setAttribute(key, attr);
          motion.boundingSphere = page.geometry.boundingSphere;
          motion.setIndex(attribute);
          motion.setDrawRange(0, result.coarse);
          instance.coarse = result.coarse;
          instance.medium = result.medium;
          instance.boxes = result.boxes;
          instance.motion = motion;
        }
      }));
    }
    this.pending = jobs.length;
    this.cancel = this.queue.add(jobs);
  }

  begin(reduced: boolean, gpu: THREE.WebGPURenderer, camera: THREE.Camera, errorPx: number) {
    if (reduced && !this.cancel) this.start();
    if (reduced && this.indexBytes) {
      this.culling ??= createPageCulling(this.pages);
      this.culling.update(gpu, camera, errorPx);
    }
    for (const { draw, pages, current } of this.bodies) {
      if (!current() || Array.isArray(draw.mesh.material) || draw.mesh.material.transparent || !draw.mesh.visible) continue;
      let count = 0;
      for (const page of pages) {
        if (!this.cache.inView(page)) continue;
        const motion = reduced && page.motion;
        const a = page.allocation;
        const bytes = Math.max(a.resident, a.bytes + (motion ? a.motionBytes : 0));
        if (this.cache.admit(a, bytes, () => evict(a))) {
          a.resident = bytes;
          draw.pages[count++] = motion || page.geometry;
        } else if (a.resident) draw.pages[count++] = page.geometry;
      }
      draw.begin(count);
    }
  }

  end() { for (const body of this.bodies) body.draw.end(); }

  dispose() {
    this.cancel?.();
    this.culling?.dispose();
    this.end();
    const allocations = new Set<Page["allocation"]>();
    for (const page of this.pages) {
      this.cache.untrack(page);
      allocations.add(page.allocation);
    }
    for (const allocation of allocations) {
      this.cache.forget(allocation);
      evict(allocation);
    }
  }
}
