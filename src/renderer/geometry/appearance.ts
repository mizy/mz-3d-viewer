import * as THREE from "three/webgpu";
import { mrt, vec4 } from "three/tsl";
import { cadLayerDepth, CadDepthMaterials } from "./cadLayerDepth";
import { isClosedCadSurface } from "./cadFaces";
import type { CadFaceSpan } from "../../data/arrays/cadFaces";

export type DisplayStyle = "solid" | "edges" | "wireframe" | "xray";
export const MATERIAL_PRESETS = {
  gray: { color: 0x696969, roughness: 0.76, metalness: 0 },
  blue: { color: 0x326ca5, roughness: 0.82, metalness: 0 },
  aluminum: { color: 0x98a4ad, roughness: 0.34, metalness: 0.75 }
} as const;
export type MaterialPreset = keyof typeof MATERIAL_PRESETS | "original";
type SurfaceColor = THREE.MeshStandardNodeMaterial["colorNode"];
export type SurfaceHighlight = Readonly<{ mesh: THREE.Mesh; face: CadFaceSpan | null }>;

type SurfaceEntry = { mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] };

type AppliedState = Readonly<{
  style: DisplayStyle;
  preset: MaterialPreset;
}>;

type OutlineMark = { face: CadFaceSpan; selected: boolean };
export type MeshOutline = { appearance: ModelAppearance; body: "selected" | "hovered" | null; marks: OutlineMark[] };

const nodeMaterials = new THREE.StandardNodeLibrary();
const masks = {
  selected: mrt({ inspection: vec4(0, 1, 0, 1) }),
  hovered: mrt({ inspection: vec4(1, 0, 0, 1) }),
  both: mrt({ inspection: vec4(1, 1, 0, 1) })
};
export const SELECTED_EDGE_COLOR = 0x3da8ff;

export type ModelAppearance = {
  surfaces: SurfaceEntry[];
  byMesh: Map<THREE.Mesh, SurfaceEntry>;
  xray: Map<THREE.Material, THREE.Material>;
  ghosted: Set<THREE.Mesh>;
  ghostMaterials: Map<THREE.Material, { shell?: THREE.Material; solid?: THREE.Material }>;
  depthMaterials: CadDepthMaterials;
  maskMaterials: Record<keyof typeof masks, Map<THREE.Material, THREE.NodeMaterial>>;
  outlines: Map<THREE.Object3D, MeshOutline>;
  preset: MaterialPreset;
  override: { solid: THREE.MeshStandardNodeMaterial; xray: THREE.MeshStandardNodeMaterial } | null;
  applied: AppliedState | null;
};

/** Capture imported materials so temporary inspection styles never replace their source. */
export function createAppearance(root: THREE.Object3D, surfaceColor: SurfaceColor, preset: MaterialPreset = "gray"): ModelAppearance {
  const surfaces: ModelAppearance["surfaces"] = [];
  root.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) {
      const mesh = node as THREE.Mesh;
      surfaces.push({ mesh, material: mesh.material });
    }
  });
  const appearance: ModelAppearance = {
    surfaces,
    byMesh: new Map(surfaces.map((surface) => [surface.mesh, surface])),
    xray: new Map(),
    ghosted: new Set(),
    ghostMaterials: new Map(),
    depthMaterials: new CadDepthMaterials(),
    preset: "original",
    override: null,
    maskMaterials: { selected: new Map(), hovered: new Map(), both: new Map() },
    outlines: new Map(),
    applied: null
  };
  setMaterialPreset(appearance, preset, surfaceColor);
  return appearance;
}

/** @entry Apply a uniform material to one model while retaining its imported surfaces. */
export function setMaterialPreset(appearance: ModelAppearance, preset: MaterialPreset, surfaceColor: SurfaceColor): void {
  if (appearance.preset !== preset) {
    disposeMaskMaterials(appearance);
    disposeGhostMaterials(appearance);
    appearance.depthMaterials.dispose();
  }
  appearance.preset = preset;
  if (preset === "original") {
    disposeMaterialOverride(appearance);
    return;
  }
  if (appearance.override === null) {
    const solid = new THREE.MeshStandardNodeMaterial({
      side: THREE.DoubleSide
    });
    solid.colorNode = surfaceColor;
    const xray = solid.clone();
    xray.transparent = true;
    xray.opacity = 0.3;
    xray.depthWrite = false;
    appearance.override = { solid, xray };
  }
  const settings = MATERIAL_PRESETS[preset];
  for (const material of [appearance.override.solid, appearance.override.xray]) {
    material.color.set(settings.color);
    material.roughness = settings.roughness;
    material.metalness = settings.metalness;
  }
}

function disposeMaterialOverride(appearance: ModelAppearance): void {
  appearance.override?.solid.dispose();
  appearance.override?.xray.dispose();
  appearance.override = null;
}

/** @entry Apply display materials and record the visible surface ranges to outline on the next frame. */
export function applyAppearance(
  appearance: ModelAppearance, style: DisplayStyle,
  selected: readonly SurfaceHighlight[], hovered: SurfaceHighlight | null
): void {
  const previous = appearance.applied;
  const all = previous === null || previous.style !== style || previous.preset !== appearance.preset;
  appearance.applied = { style, preset: appearance.preset };
  if (all) {
    if (previous !== null && previous.style !== style) disposeMaskMaterials(appearance);
    if (appearance.override !== null) appearance.override.solid.wireframe = style === "wireframe";
    for (const surface of appearance.surfaces) {
      const material = surfaceMaterial(appearance, surface.material, style);
      const depth = style === "edges" || style === "solid" ? cadLayerDepth(surface.mesh) : 0;
      const base = Array.isArray(material) ? material : appearance.depthMaterials.get(material, depth);
      const ghosted = appearance.ghosted.has(surface.mesh) && style !== "xray";
      const closed = ghosted && isClosedCadSurface(surface.mesh.geometry);
      surface.mesh.material = !ghosted ? base : Array.isArray(base)
        ? base.map(source => ghostMaterial(appearance, source, style, closed))
        : ghostMaterial(appearance, base, style, closed);
    }
  }
  appearance.outlines.clear();
  function mark(mesh: THREE.Object3D, face: CadFaceSpan | null, selected: boolean): void {
    if (!(mesh instanceof THREE.Mesh)) return;
    let outline = appearance.outlines.get(mesh);
    if (!outline) {
      outline = { appearance, body: null, marks: [] };
      appearance.outlines.set(mesh, outline);
    }
    if (face === null) {
      outline.body ??= selected ? "selected" : "hovered";
      return;
    }
    if (outline.marks.some(mark => mark.face.start === face.start && mark.face.count === face.count)) return;
    outline.marks.push({ face, selected });
    outline.marks.sort((a, b) => a.face.start - b.face.start);
  }
  function outline(target: SurfaceHighlight, persistent: boolean): void {
    if (target.face) mark(target.mesh, target.face, persistent);
    else target.mesh.traverse(mesh => mark(mesh, null, persistent));
  }
  for (const target of selected) outline(target, true);
  if (hovered) outline(hovered, false);
}

function ghostMaterial(appearance: ModelAppearance, source: THREE.Material, style: DisplayStyle, closed: boolean): THREE.Material {
  let variants = appearance.ghostMaterials.get(source);
  if (!variants) { variants = {}; appearance.ghostMaterials.set(source, variants); }
  const side = closed ? "solid" : "shell";
  let material = variants[side];
  if (!material) {
    material = source.clone();
    material.transparent = true;
    material.opacity *= 0.35;
    material.depthWrite = false;
    if (closed) material.side = THREE.FrontSide;
    variants[side] = material;
  }
  if ("wireframe" in material) material.wireframe = style === "wireframe";
  return material;
}

function disposeGhostMaterials(appearance: ModelAppearance): void {
  for (const { shell, solid } of appearance.ghostMaterials.values()) {
    shell?.dispose();
    solid?.dispose();
  }
  appearance.ghostMaterials.clear();
}

/** Keep the source shader and alpha; only tag its visible fragments in the second attachment. */
export function maskMaterial(appearance: ModelAppearance, source: THREE.Material, selected: boolean, hovered: boolean): THREE.Material {
  if (!selected && !hovered) return source;
  const kind = selected && hovered ? "both" : selected ? "selected" : "hovered";
  const cache = appearance.maskMaterials[kind];
  const cached = cache.get(source);
  if (cached !== undefined) return cached;
  const variant = nodeMaterials.fromMaterial(source.clone());
  if (variant === null) return source;
  variant.mrtNode = masks[kind];
  cache.set(source, variant);
  return variant;
}

function disposeMaskMaterials(appearance: ModelAppearance): void {
  for (const cache of Object.values(appearance.maskMaterials)) {
    for (const material of cache.values()) material.dispose();
    cache.clear();
  }
}

function surfaceMaterial(
  appearance: ModelAppearance, source: THREE.Material | THREE.Material[], style: DisplayStyle
): THREE.Material | THREE.Material[] {
  const override = appearance.override;
  if (override !== null) return style === "xray" ? override.xray : override.solid;
  for (const material of Array.isArray(source) ? source : [source]) {
    if ("wireframe" in material) material.wireframe = style === "wireframe";
  }
  if (style !== "xray") return source;
  return Array.isArray(source)
    ? source.map((material) => xrayMaterial(appearance, material))
    : xrayMaterial(appearance, source);
}

function xrayMaterial(appearance: ModelAppearance, original: THREE.Material): THREE.Material {
  const cached = appearance.xray.get(original);
  if (cached !== undefined) return cached;
  const transparent = original.clone();
  transparent.transparent = true;
  transparent.opacity *= 0.3;
  transparent.depthWrite = false;
  transparent.side = THREE.DoubleSide;
  appearance.xray.set(original, transparent);
  return transparent;
}

export function disposeAppearance(appearance: ModelAppearance): void {
  appearance.outlines.clear();
  for (const surface of appearance.surfaces) surface.mesh.material = surface.material;
  disposeGhostMaterials(appearance);
  disposeMaterialOverride(appearance);
  appearance.depthMaterials.dispose();
  for (const material of appearance.xray.values()) material.dispose();
  disposeMaskMaterials(appearance);
}
