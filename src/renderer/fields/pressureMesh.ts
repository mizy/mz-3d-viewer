import type { SurfacePart } from "../../data";
import { type PressureDisplay, PRESSURE_COLORS } from "../../postprocessing";
import * as THREE from "three/webgpu";
import { attribute, color, mix } from "three/tsl";

/** @entry Interpolate the scalar first, then apply the legend's transfer function per fragment. */
export function createPressureMesh(part: SurfacePart, display: PressureDisplay): THREE.Mesh {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(display.positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(display.normals, 3));
  geometry.setAttribute("pressureFraction", new THREE.BufferAttribute(display.fractions, 1));
  if (display.indices) geometry.setIndex(new THREE.BufferAttribute(display.indices, 1));
  const t = attribute("pressureFraction", "float");
  const [low, mid, high] = PRESSURE_COLORS.map((stop) => color(new THREE.Color(stop)));
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, toneMapped: false });
  material.colorNode = mix(mix(low, mid, t.mul(2).clamp()), high, t.mul(2).sub(1).clamp());
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = part.name;
  return mesh;
}
