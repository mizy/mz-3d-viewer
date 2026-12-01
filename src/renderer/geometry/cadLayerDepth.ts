import type { Material, Mesh } from "three/webgpu";
import type { SurfacePart } from "../../data/arrays/surface";
import { cadLayerRanks } from "../../data/arrays/cadLayers";

const depthUnits = new WeakMap<Mesh, number>();

/** @entry Resolve depth ties in source order, without moving geometry or changing measurement data. */
export function bindCadLayerDepth(parts: readonly SurfacePart[], meshes: readonly { mesh: Mesh }[]): boolean {
  const ranks = cadLayerRanks(parts);
  for (const [index, rank] of ranks) {
    const mesh = meshes[index]?.mesh;
    if (mesh) depthUnits.set(mesh, Math.min(rank, 8) * 64);
  }
  return ranks.size > 0;
}

export function cadLayerDepth(mesh: Mesh): number {
  return depthUnits.get(mesh) ?? 0;
}

/** Cache draw variants per owner so a shared source material keeps its original depth state. */
export class CadDepthMaterials {
  private readonly materials = new Map<Material, Map<number, Material>>();

  get<T extends Material>(source: T, units: number): T {
    if (!units) return source;
    let variants = this.materials.get(source);
    if (!variants) {
      variants = new Map();
      this.materials.set(source, variants);
    }
    const existing = variants.get(units);
    if (existing) return existing as T;
    const material = source.clone();
    material.polygonOffset = true;
    material.polygonOffsetUnits += units;
    variants.set(units, material);
    return material;
  }

  dispose(): void {
    for (const variants of this.materials.values()) for (const material of variants.values()) material.dispose();
    this.materials.clear();
  }
}
