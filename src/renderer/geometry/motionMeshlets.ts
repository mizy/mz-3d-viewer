import { createLodSelection } from "./lodSelection";
import * as THREE from "three/webgpu";
import { createRangeCulling } from "./cadFrustum";
import { meshletsPerDraw, type IndexOrderRequest, type MeshletRequest, type MeshletResponse } from "./protocol";

/** @entry Only swap the index during an opaque draw. All CPU queries see the original mesh. */
export function prepareDrawIndices(mesh: THREE.Mesh, mode: "lod" | "cull" | "direct") {
  const source = mesh.geometry;
  const attribute = source.attributes.position;
  if (!(attribute instanceof THREE.BufferAttribute) || attribute.itemSize !== 3 || attribute.normalized ||
      mesh instanceof THREE.SkinnedMesh || mesh instanceof THREE.InstancedMesh || mesh.morphTargetInfluences ||
      Array.isArray(mesh.material) || mesh.material.transparent || source.drawRange.start !== 0) return;
  const positions = attribute.array, indices = source.index?.array ?? null;
  const count = indices?.length ?? attribute.count;
  if (source.drawRange.count < count || count < 300_000 || count % 3) return;
  if (!(positions instanceof Float32Array) || (indices && !(indices instanceof Uint32Array || indices instanceof Uint16Array))) return;
  if (count >= 2 ** 24) return;
  const normal = source.attributes.normal;
  const positionVersion = attribute.version;
  const normalVersion = normal instanceof THREE.BufferAttribute ? normal.version : undefined;
  if (mode === "lod" && (!(normal instanceof THREE.BufferAttribute) || normal.normalized ||
      normal.itemSize !== 3 || !(normal.array instanceof Float32Array))) return;
  if (mode === "direct" && (!(indices instanceof Uint32Array) || source.groups.length || mesh.material.alphaTest)) return;
  const indexVersion = source.index?.version;
  const worker = mode === "direct"
    ? new Worker(new URL("./indexOrder.worker.ts", import.meta.url), { type: "module" })
    : new Worker(new URL("./meshlets.worker.ts", import.meta.url), { type: "module" });
  let indirect: ReturnType<typeof createLodSelection> | undefined;
  let geometry: THREE.BufferGeometry | undefined;
  let triangles = 0;
  let active = false;
  let pending = true;
  worker.onmessage = ({ data }: MessageEvent<MeshletResponse>) => {
    pending = false;
    worker.terminate();
    if (!data.ok || data.mode !== mode || mesh.geometry !== source) return;
    if (data.mode === "direct") {
      if (data.indices.length !== count) return;
      triangles = count / 3;
    } else if (data.mode === "cull") {
      if (data.indices.length !== count || !data.boxes.length || data.boxes.length % (meshletsPerDraw * 8)) return;
      indirect = createRangeCulling(data.boxes);
      triangles = count / 3;
    } else {
      if (!data.coarseCount || data.coarseCount % 3 || data.indices.length !== count + data.coarseCount ||
          !Number.isFinite(data.error) || data.error < 0) return;
      if (!source.boundingSphere) source.computeBoundingSphere();
      indirect = createLodSelection(source.boundingSphere!, data.coarseCount, count, data.error);
      triangles = data.coarseCount / 3;
    }
    geometry = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(source.attributes)) geometry.setAttribute(name, attribute);
    geometry.boundingBox = source.boundingBox;
    geometry.boundingSphere = source.boundingSphere;
    geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
    indirect?.bindAll(geometry);
  };
  worker.onerror = worker.onmessageerror = () => { pending = false; worker.terminate(); };
  try {
    if (mode === "direct") {
      if (!(indices instanceof Uint32Array) || !(indices.buffer instanceof ArrayBuffer)) throw new Error("Unsupported index buffer");
      worker.postMessage({ indices, vertices: attribute.count } satisfies IndexOrderRequest);
    } else {
      const normals = mode === "lod" && normal?.array instanceof Float32Array ? normal.array : undefined;
      const weld = !indices && Object.keys(source.attributes).every(name => name === "normal" || name === "position");
      worker.postMessage({ mode, positions, indices, normals, weld } satisfies MeshletRequest);
    }
  } catch {
    worker.terminate();
    return;
  }
  return {
    mode,
    get pending() { return pending; },
    get triangles() { return triangles; },
    begin(renderer: THREE.WebGPURenderer, camera: THREE.Camera) {
      if (!geometry || indexVersion !== source.index?.version || (source.index?.array ?? null) !== indices ||
          source.drawRange.start !== 0 || source.drawRange.count < count || attribute.version !== positionVersion ||
          (mode === "lod" && (normal !== source.attributes.normal || !(normal instanceof THREE.BufferAttribute) || normal.version !== normalVersion)) ||
          source.attributes.position !== attribute || mesh.geometry !== source || !mesh.visible || Array.isArray(mesh.material) ||
          mesh.material.transparent || mesh.material.opacity < 1 || ("wireframe" in mesh.material && mesh.material.wireframe === true)) return;
      indirect?.update(renderer, camera, mesh);
      mesh.geometry = geometry;
      active = true;
    },
    end() {
      if (active) mesh.geometry = source;
      active = false;
    },
    dispose() {
      worker.onmessage = null;
      worker.terminate();
      indirect?.dispose();
      if (!geometry) return;
      // Attributes are borrowed. The full geometry remains their sole owner.
      for (const name of Object.keys(geometry.attributes)) geometry.deleteAttribute(name);
      geometry.dispose();
    }
  };
}
