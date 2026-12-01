import * as THREE from "three/webgpu";

/**
 * Shared surface material for formats that carry no material data (STL, OBJ without
 * .mtl, OpenCascade meshes without color).
 */
export function createDefaultModelMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0xb9c3d2,
    metalness: 0.08,
    roughness: 0.55,
    side: THREE.DoubleSide
  });
}

export function createCadFaceMaterial(color: [number, number, number]): THREE.MeshStandardMaterial {
  const material = createDefaultModelMaterial();
  material.color.setRGB(...color);
  material.roughness = 0.76;
  material.metalness = 0;
  return material;
}
