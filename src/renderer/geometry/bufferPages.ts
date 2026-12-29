import * as THREE from "three/webgpu";

/** Render-only pages. The original Mesh, triangle order and CPU attributes survive the frame. */
export class BufferPages {
  private mask = 0;
  private active = false;
  private readonly children: THREE.Mesh[] = [];
  readonly original: THREE.BufferGeometry;

  readonly mesh: THREE.Mesh;
  readonly pages: THREE.BufferGeometry[];

  constructor(mesh: THREE.Mesh, pages: THREE.BufferGeometry[]) {
    this.mesh = mesh;
    this.pages = pages;
    this.original = mesh.geometry;
    for (const page of pages.slice(1)) this.children.push(new THREE.Mesh(page, mesh.material));
  }

  begin(count = this.pages.length) {
    const mesh = this.mesh;
    if (!mesh.visible || mesh.geometry !== this.original || !this.pages.length) return;
    this.mask = mesh.layers.mask;
    if (count === 0) mesh.layers.disableAll();
    else mesh.geometry = this.pages[0];
    for (const [i, child] of this.children.entries()) {
      if (i + 1 >= count) break;
      child.geometry = this.pages[i + 1];
      child.material = mesh.material;
      child.layers.mask = mesh.layers.mask;
      child.renderOrder = mesh.renderOrder;
      mesh.add(child);
    }
    this.active = true;
  }

  end() {
    if (!this.active) return;
    this.mesh.layers.mask = this.mask;
    this.mesh.geometry = this.original;
    for (const child of this.children) this.mesh.remove(child);
    this.active = false;
  }

  dispose() {
    this.end();
    for (const page of this.pages) page.dispose();
  }
}

/** Triangle-aligned fallback for ordinary static attributes. Indexed pages gather only referenced vertices. */
export function splitOversized(mesh: THREE.Mesh, limit: number) {
  const g = mesh.geometry;
  const attrs = Object.entries(g.attributes);
  if (![...Object.values(g.attributes), g.index].some(a => a && a.array.byteLength > limit)) return;
  if (mesh instanceof THREE.InstancedMesh || mesh instanceof THREE.SkinnedMesh || mesh.morphTargetInfluences ||
      attrs.some(([,a]) => !(a instanceof THREE.BufferAttribute))) throw new RangeError("Unsupported oversized dynamic mesh");
  const stride = Math.max(...attrs.map(([,a]) => a.itemSize * a.array.BYTES_PER_ELEMENT));
  const capacity = 3 * Math.floor(limit / (stride * 3));
  if (!capacity) throw new RangeError("Buffer cannot hold one triangle");
  const total = g.index?.count ?? g.attributes.position.count;
  const pages: THREE.BufferGeometry[] = [];
  for (let first = 0; first < total; first += capacity) {
    const end = Math.min(first + capacity, total);
    const page = new THREE.BufferGeometry();
    for (const [name, a] of attrs) {
      const size = a.itemSize;
      const values = g.index ? new (a.array.constructor as THREE.TypedArrayConstructor)((end - first) * size)
        : a.array.subarray(first * size, end * size);
      if (g.index) {
        for (let i = first; i < end; i++) {
          const start = g.index.array[i] * size;
          values.set(a.array.subarray(start, start + size), (i - first) * size);
        }
      }
      page.setAttribute(name, new THREE.BufferAttribute(values, size, a.normalized));
    }
    for (const group of g.groups) {
      const start = Math.max(first, group.start);
      const stop = Math.min(end, group.start + group.count);
      if (stop > start) page.addGroup(start - first, stop - start, group.materialIndex);
    }
    const from = Math.max(first, g.drawRange.start);
    page.setDrawRange(from - first, Math.max(0, Math.min(end, g.drawRange.start + g.drawRange.count) - from));
    page.boundingSphere = g.boundingSphere;
    pages.push(page);
  }
  return new BufferPages(mesh, pages);
}
