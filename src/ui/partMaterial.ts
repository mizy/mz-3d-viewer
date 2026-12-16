import type { ModelHandle } from "../viewer";
import * as THREE from "three/webgpu";

type MaterialField = { label: string; value: string };
type PbrMaterial = THREE.Material & {
  color?: THREE.Color;
  metalness?: number;
  roughness?: number;
  map?: THREE.Texture | null;
  metalnessMap?: THREE.Texture | null;
  roughnessMap?: THREE.Texture | null;
  normalMap?: THREE.Texture | null;
  aoMap?: THREE.Texture | null;
  emissive?: THREE.Color;
  emissiveMap?: THREE.Texture | null;
  opacity?: number;
  envMapIntensity?: number;
  transmission?: number;
  transmissionMap?: THREE.Texture | null;
  thickness?: number;
  ior?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  sheen?: number;
  sheenColor?: THREE.Color;
  sheenRoughness?: number;
  iridescence?: number;
  iridescenceIOR?: number;
  iridescenceThicknessMinimum?: number;
  iridescenceThicknessMaximum?: number;
  anisotropy?: number;
  specularIntensity?: number;
  specularColor?: THREE.Color;
  dispersion?: number;
  attenuationColor?: THREE.Color;
  isMeshPhysicalMaterial?: boolean;
  isMeshPhysicalNodeMaterial?: boolean;
  clearcoatMap?: THREE.Texture | null;
  clearcoatRoughnessMap?: THREE.Texture | null;
  clearcoatNormalMap?: THREE.Texture | null;
  sheenColorMap?: THREE.Texture | null;
  sheenRoughnessMap?: THREE.Texture | null;
  iridescenceMap?: THREE.Texture | null;
  iridescenceThicknessMap?: THREE.Texture | null;
  anisotropyMap?: THREE.Texture | null;
  specularIntensityMap?: THREE.Texture | null;
  specularColorMap?: THREE.Texture | null;
  thicknessMap?: THREE.Texture | null;
  alphaMap?: THREE.Texture | null;
  bumpMap?: THREE.Texture | null;
  attenuationDistance?: number;
};

const format = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 3 });

function number(value: number | undefined): string | null {
  return value === undefined || !Number.isFinite(value) ? null : format.format(value);
}

function color(value: THREE.Color | undefined): string | null {
  return value === undefined ? null : `#${value.getHexString()}`;
}

function texture(value: THREE.Texture | null | undefined): string | null {
  return value ? "已绑定" : null;
}

function physical(material: PbrMaterial): boolean {
  return material.isMeshPhysicalMaterial === true || material.isMeshPhysicalNodeMaterial === true ||
    (material.type.startsWith("MeshPhysical") && material.transmission !== undefined);
}

/** @entry Describe the source material of one part without exposing temporary inspection overrides. */
export function partMaterialFields(handle: ModelHandle, partIndex: number | null): MaterialField[] {
  const mesh = partIndex === null ? undefined : handle.parts[partIndex]?.mesh;
  if (!mesh) return [];
  const source = handle.appearance.byMesh.get(mesh)?.material;
  const materials = Array.isArray(source) ? source : source ? [source] : [];
  if (materials.length === 0) return [];
  const material = materials[0] as PbrMaterial;
  const fields: MaterialField[] = [{ label: "材质类型", value: material.type }];
  const push = (label: string, value: string | null): void => {
    if (value !== null) fields.push({ label, value });
  };
  push("基础色", color(material.color));
  push("金属度", number(material.metalness));
  push("粗糙度", number(material.roughness));
  push("基础色贴图", texture(material.map));
  push("透明度贴图", texture(material.alphaMap));
  push("金属度贴图", texture(material.metalnessMap));
  push("粗糙度贴图", texture(material.roughnessMap));
  push("法线贴图", texture(material.normalMap));
  push("凹凸贴图", texture(material.bumpMap));
  push("环境遮蔽贴图", texture(material.aoMap));
  push("自发光", color(material.emissive));
  push("自发光贴图", texture(material.emissiveMap));
  push("透明度", number(material.opacity));
  push("环境强度", number(material.envMapIntensity));
  if (physical(material)) {
    push("透射", number(material.transmission));
    push("透射贴图", texture(material.transmissionMap));
    push("厚度", number(material.thickness));
    push("厚度贴图", texture(material.thicknessMap));
    push("折射率", number(material.ior));
    push("镜面强度", number(material.specularIntensity));
    push("镜面颜色", color(material.specularColor));
    push("镜面强度贴图", texture(material.specularIntensityMap));
    push("镜面颜色贴图", texture(material.specularColorMap));
    push("清漆", number(material.clearcoat));
    push("清漆贴图", texture(material.clearcoatMap));
    push("清漆粗糙度", number(material.clearcoatRoughness));
    push("清漆粗糙度贴图", texture(material.clearcoatRoughnessMap));
    push("清漆法线贴图", texture(material.clearcoatNormalMap));
    push("光泽", number(material.sheen));
    push("光泽颜色", color(material.sheenColor));
    push("光泽粗糙度", number(material.sheenRoughness));
    push("光泽颜色贴图", texture(material.sheenColorMap));
    push("光泽粗糙度贴图", texture(material.sheenRoughnessMap));
    push("虹彩", number(material.iridescence));
    push("虹彩贴图", texture(material.iridescenceMap));
    push("虹彩 IOR", number(material.iridescenceIOR));
    push("虹彩膜厚范围", material.iridescenceThicknessMinimum === undefined || material.iridescenceThicknessMaximum === undefined
      ? null : `${format.format(material.iridescenceThicknessMinimum)}–${format.format(material.iridescenceThicknessMaximum)}`);
    push("虹彩膜厚贴图", texture(material.iridescenceThicknessMap));
    push("各向异性", number(material.anisotropy));
    push("各向异性贴图", texture(material.anisotropyMap));
    push("衰减距离", number(material.attenuationDistance));
    push("衰减颜色", color(material.attenuationColor));
    push("色散", number(material.dispersion));
  }
  if (materials.length > 1) push("材质组", `${materials.length} 个`);
  return fields;
}

/** @entry Render a collapsed, read-only PBR summary into the part panel. */
export function createPartMaterialDetails(): (handle: ModelHandle | null, partIndex: number | null) => void {
  const details = document.getElementById("entityMaterialDetails") as HTMLDetailsElement;
  const list = document.getElementById("entityMaterial")!;
  const note = document.getElementById("entityMaterialNote")!;
  return (handle, partIndex) => {
    const fields = handle ? partMaterialFields(handle, partIndex) : [];
    details.hidden = fields.length === 0;
    if (!fields.length) {
      list.replaceChildren();
      note.hidden = true;
      return;
    }
    const rows = fields.flatMap(({ label, value }) => {
      const term = document.createElement("dt");
      term.textContent = label;
      const definition = document.createElement("dd");
      definition.textContent = value;
      return [term, definition];
    });
    list.replaceChildren(...rows);
    const preset = handle?.appearance.preset === "original" ? null
      : "当前显示的是材质预设；这里读取导入时的原始 PBR 参数。";
    const support = "物理扩展仅在材质支持时显示；已绑定表示贴图存在，实际显示以 WebGPU 渲染为准。";
    const message = preset ? `${preset} ${support}` : support;
    note.textContent = message ?? "";
    note.hidden = message === null;
  };
}
