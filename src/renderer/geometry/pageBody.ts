import * as THREE from "three/webgpu";
import type { GeometryCluster } from "../../data";
import { BufferPages } from "./bufferPages";
import { pageTriangles } from "./sceneBudget";

/** Instances share GPU buffers and worker results. Each occurrence owns its own indirect binding. */
type Allocation = { bytes: number; motionBytes: number; resident: number; pages: Page[] };
export type Page = {
  cluster: GeometryCluster;
  geometry: THREE.BufferGeometry;
  mesh: THREE.Mesh;
  allocation: Allocation;
  coarse?: number;
  medium?: number;
  boxes?: Float32Array;
  motion?: THREE.BufferGeometry;
};
export type Body = { draw: BufferPages; pages: Page[]; current(): boolean };

export function pageCount(page: Page) {
  return (page.geometry.index?.count ?? page.geometry.attributes.position.count) / 3;
}

function allocation(bytes: number): Allocation {
  return { bytes, resident: 0, motionBytes: 0, pages: [] };
}

function indexed(source: THREE.BufferGeometry, clusters: readonly GeometryCluster[]) {
  const index = source.index!;
  const attrs = Object.entries(source.attributes);
  const table = new THREE.BufferGeometry();
  const unique = new Set<THREE.TypedArray>();
  for (const [name, attr] of attrs) {
    if (!(attr instanceof THREE.BufferAttribute)) return;
    const alias = new THREE.BufferAttribute(attr.array, attr.itemSize, attr.normalized);
    alias.gpuType = attr.gpuType;
    table.setAttribute(name, alias);
    unique.add(attr.array);
  }
  const storage = allocation(index.array.byteLength + [...unique].reduce((n, array) => n + array.byteLength, 0));
  const views = [];
  let offset = 0;
  for (const cluster of clusters) {
    const ids = cluster.index;
    if (!ids || ids.buffer !== index.array.buffer || ids.byteOffset !== index.array.byteOffset +
        offset * index.array.BYTES_PER_ELEMENT || ids.length % 3) return;
    // Draw limits do not change the logical identity or provenance of a native cluster.
    for (let start = 0; start < ids.length; start += pageTriangles * 3) {
      const geometry = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(table.attributes)) geometry.setAttribute(name, attr);
      geometry.setIndex(new THREE.BufferAttribute(ids.subarray(start, start + pageTriangles * 3), 1));
      views.push({ cluster, geometry, allocation: storage });
    }
    offset += ids.length;
  }
  return offset === index.count ? views : undefined;
}

function sequential(source: THREE.BufferGeometry, clusters: readonly GeometryCluster[]) {
  const position = source.attributes.position;
  const views = [];
  let offset = 0;
  for (const cluster of clusters) {
    const points = cluster.position;
    if (cluster.index || points.buffer !== position.array.buffer || points.byteOffset !== position.array.byteOffset + offset * 12 ||
        points.length % 9 || points.length > pageTriangles * 9) return;
    const geometry = new THREE.BufferGeometry();
    const end = offset + points.length / 3;
    let bytes = 0;
    for (const [name, attr] of Object.entries(source.attributes)) {
      const array = attr.array.subarray(offset * attr.itemSize, end * attr.itemSize);
      geometry.setAttribute(name, new THREE.BufferAttribute(array, attr.itemSize, attr.normalized));
      bytes += array.byteLength;
    }
    views.push({ cluster, geometry, allocation: allocation(bytes) });
    offset = end;
  }
  return offset === position.count ? views : undefined;
}

/** @entry Keep animated, partial, grouped and native instanced draws on their original path. */
export function pageBody(mesh: THREE.Mesh, clusters: readonly GeometryCluster[], shared?: Body): Body | undefined {
  const source = mesh.geometry;
  const position = source.attributes.position;
  const index = source.index;
  const version = index?.version;
  const count = index?.count ?? position.count;
  if (!clusters.length || source.groups.length || source.drawRange.start || count > source.drawRange.count ||
      mesh instanceof THREE.SkinnedMesh || mesh instanceof THREE.InstancedMesh || mesh.morphTargetInfluences ||
      !(position instanceof THREE.BufferAttribute) || position.itemSize !== 3 || !(position.array instanceof Float32Array) ||
      Object.values(source.attributes).some(a => !(a instanceof THREE.BufferAttribute) || a.count !== position.count)) return;
  const views = shared?.pages ?? (index ? indexed(source, clusters) : sequential(source, clusters));
  if (!views?.length) return;
  const pages = views.map(({ cluster, geometry, allocation }) => {
    geometry.boundingSphere = source.boundingSphere;
    geometry.boundingBox = source.boundingBox;
    const page = { mesh, cluster, geometry, allocation };
    allocation.pages.push(page);
    return page;
  });
  const attributes = Object.entries(source.attributes).map(([name, a]) => {
    const revision = a instanceof THREE.BufferAttribute ? a.version : -1;
    return () => a === source.attributes[name] && a instanceof THREE.BufferAttribute && a.version === revision;
  });
  const current = () => mesh.geometry === source && source.index === index && index?.version === version &&
    !source.groups.length && !source.drawRange.start && count <= source.drawRange.count && attributes.every(valid => valid());
  return { draw: new BufferPages(mesh, pages.map(p => p.geometry)), pages, current };
}
