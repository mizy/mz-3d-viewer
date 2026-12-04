import * as THREE from "three/webgpu";

/** Copy source arrays before giving a background worker ownership of their buffers. */
export function copyMeshArrays(mesh: THREE.Mesh) {
  const geometry = mesh.geometry, attribute = geometry.getAttribute("position");
  let positions: Float32Array<ArrayBuffer>;
  if (attribute instanceof THREE.BufferAttribute && attribute.array instanceof Float32Array && attribute.itemSize === 3) {
    positions = attribute.array.slice();
  } else {
    positions = new Float32Array(attribute.count * 3);
    const point = new THREE.Vector3();
    for (let i = 0; i < attribute.count; i++) mesh.getVertexPosition(i, point).toArray(positions, i * 3);
  }
  const index = geometry.index?.array;
  const indices = index instanceof Uint16Array || index instanceof Uint32Array
    ? index.slice() : index ? Uint32Array.from(index) : null;
  return { positions, indices };
}
