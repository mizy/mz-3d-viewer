import { drawSurface } from "../../data";
import type { StlDataset, SurfaceDataset, SurfacePart, CadBatchBuffers } from "../../data";
import type { ParsedModel } from "../../loaders";
import * as THREE from "three/webgpu";
import { createCadFaceMaterial, createDefaultModelMaterial } from "./materials";
import { disposeObject } from "../frames/dispose";
import { bindCadPart } from "./cadFaces";
import { CadSurfaceGroup } from "./cadSurfaceBatches";
import { registerCadBatches } from "./cadBatches";

export type RenderPartsReady = (model: ParsedModel, added: THREE.Mesh[]) => void;

function adapt(data: SurfaceDataset, root: THREE.Object3D): ParsedModel {
  return { format: data.format, sourceUnit: data.sourceUnit, warnings: data.warnings, root, data };
}

/** @entry Materialize decoded chunks and keep their mesh identities through the final frame. */
export function createCadSceneAdapter(onParts: RenderPartsReady | undefined, shareMaterials: boolean) {
  const partial = new CadSurfaceGroup();
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  function append(source: SurfaceDataset, chunk: readonly SurfacePart[], batches: readonly CadBatchBuffers[]): void {
    const existing = partial.children[0];
    if (chunk[0]?.prism && existing instanceof THREE.Mesh) {
      const part = drawSurface(chunk[0], source.clusters?.[0]);
      const prior = existing.geometry;
      existing.geometry = cadGeometry(part);
      prior.dispose();
      onParts?.(adapt(source, partial), []);
      return;
    }
    const added: THREE.Mesh[] = [];
    for (const part of chunk) {
      const mesh = buildMesh(part, materials);
      if (mesh) {
        partial.add(mesh);
        added.push(mesh);
      }
    }
    if (added.length) {
      registerCadBatches(partial, batches);
      onParts?.(adapt(source, partial), added);
    }
  }
  return {
    onParts: onParts && append,
    async finish(data: SurfaceDataset, batches: readonly CadBatchBuffers[], signal: AbortSignal): Promise<ParsedModel> {
      signal.throwIfAborted();
      if (partial.children.length) return adapt(data, partial);
      return renderSurface(data, signal, shareMaterials, batches);
    }
  };
}

/** @entry Materialize CPU-owned geometry without copying CAD vertex buffers. */
async function renderSurface(data: SurfaceDataset, signal: AbortSignal, forViewer: boolean,
  batches: readonly CadBatchBuffers[] = []): Promise<ParsedModel> {
  const root = await buildGroup(data, signal, forViewer);
  registerCadBatches(root, batches);
  return adapt(data, root);
}

async function buildGroup(data: SurfaceDataset, signal: AbortSignal, forViewer: boolean): Promise<THREE.Group> {
  const group = new CadSurfaceGroup();
  const materials = forViewer ? new Map<string, THREE.MeshStandardMaterial>() : null;
  let sliceStarted = performance.now();
  try {
    for (const [index, payload] of data.parts.entries()) {
      signal.throwIfAborted();
      if (index % 32 === 0 && performance.now() - sliceStarted > 6) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
        signal.throwIfAborted();
        sliceStarted = performance.now();
      }
      const mesh = buildMesh(payload, materials);
      if (mesh !== null) group.add(mesh);
    }
    if (group.children.length === 0) {
      throw new Error("CAD 没有产出任何网格（文件可能不是实体/曲面模型）");
    }
    return group;
  } catch (error) {
    disposeObject(group);
    throw error;
  }
}

/** @entry Bind STL data to the original single-mesh SDK representation, sharing the worker's arrays. */
export function renderStlSurface(data: StlDataset): ParsedModel {
  const part = data.parts[0];
  const geometry = surfaceGeometry(part);
  if (part.groups) {
    geometry.userData["groupNames"] = part.groups.map(group => group.name);
    part.groups.forEach(({ start, count }, i) => geometry.addGroup(start, count, i));
  }
  if (part.colors) {
    geometry.setAttribute("color", new THREE.BufferAttribute(part.colors, 3));
    Object.assign(geometry, { hasColors: true, alpha: part.alpha });
  }
  const mesh = new THREE.Mesh(geometry, createDefaultModelMaterial());
  mesh.name = part.name;
  return adapt(data, mesh);
}

function surfaceGeometry({ position, normal, index, bounds }: SurfacePart): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  if (index !== null) geometry.setIndex(new THREE.BufferAttribute(index, 1));
  if (normal !== null && normal.length === position.length) {
    geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  } else {
    geometry.computeVertexNormals();
  }
  const [x0, y0, z0, x1, y1, z1] = bounds;
  geometry.boundingBox = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
  // A conservative sphere avoids scanning every vertex again on the first visible frame.
  geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
  return geometry;
}

function cadGeometry(payload: SurfacePart): THREE.BufferGeometry {
  const geometry = surfaceGeometry(payload);
  bindCadPart(geometry, payload);
  if (payload.colors) geometry.setAttribute("color", new THREE.BufferAttribute(payload.colors, 3));
  return geometry;
}

function buildMesh(payload: SurfacePart, materials: Map<string, THREE.MeshStandardMaterial> | null): THREE.Mesh | null {
  const { position, color, name } = payload;
  if (position.length === 0) return null;
  const geometry = cadGeometry(payload);
  const materialKey = payload.colors ? "vertex" : color.join(",");
  let material = materials?.get(materialKey);
  if (material === undefined) {
    material = createCadFaceMaterial(payload.colors ? [1, 1, 1] : color);
    material.vertexColors = Boolean(payload.colors);
    materials?.set(materialKey, material);
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.userData["cadFace"] = true;
  return mesh;
}
