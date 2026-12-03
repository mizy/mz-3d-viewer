import * as THREE from "three/webgpu";

const indicesPerBlock = 32 * 3;
type CadPositions = THREE.BufferAttribute & { array: Float32Array };
type CadIndices = THREE.BufferAttribute & { array: Uint16Array | Uint32Array };
type CachedBlocks = {
  vertices: Float32Array;
  indices: Uint16Array | Uint32Array;
  positionVersion: number;
  indexVersion: number;
  bounds: Float32Array;
};
const cachedBlocks = new WeakMap<THREE.BufferGeometry, CachedBlocks>();

function triangleBlocks(geometry: THREE.BufferGeometry, position: CadPositions, index: CadIndices): Float32Array {
  const cached = cachedBlocks.get(geometry);
  const vertices = position.array;
  const indices = index.array;
  if (cached?.vertices === vertices && cached.indices === indices &&
      cached.positionVersion === position.version && cached.indexVersion === index.version) return cached.bounds;
  const bounds = new Float32Array(Math.ceil(indices.length / indicesPerBlock) * 6);
  for (let start = 0, block = 0; start < indices.length; start += indicesPerBlock, block += 6) {
    const end = Math.min(start + indicesPerBlock, indices.length);
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = start; i < end; i++) {
      const offset = indices[i] * 3;
      const x = vertices[offset], y = vertices[offset + 1], z = vertices[offset + 2];
      minX = Math.min(minX, x); minY = Math.min(minY, y); minZ = Math.min(minZ, z);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); maxZ = Math.max(maxZ, z);
    }
    bounds[block] = minX; bounds[block + 1] = minY; bounds[block + 2] = minZ;
    bounds[block + 3] = maxX; bounds[block + 4] = maxY; bounds[block + 5] = maxZ;
  }
  cachedBlocks.set(geometry, { vertices, indices, positionVersion: position.version, indexVersion: index.version, bounds });
  return bounds;
}

function cadPositions(attribute: unknown): attribute is CadPositions {
  return attribute instanceof THREE.BufferAttribute && attribute.array instanceof Float32Array &&
    attribute.itemSize === 3 && !attribute.normalized;
}

function cadIndices(attribute: THREE.BufferAttribute | null): attribute is CadIndices {
  return attribute !== null && (attribute.array instanceof Uint16Array || attribute.array instanceof Uint32Array) &&
    attribute.itemSize === 1 && !attribute.normalized && attribute.count === attribute.array.length;
}

/** Intersect original CAD triangles. Each block bounds a contiguous range of source indices. */
export class CadRay {
  private readonly local = new THREE.Ray();
  private readonly inverse = new THREE.Matrix4();
  private readonly box = new THREE.Box3();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly c = new THREE.Vector3();
  private readonly point = new THREE.Vector3();

  constructor(private readonly ray: THREE.Ray, private readonly visiblePoint: (world: THREE.Vector3) => boolean) {}

  /** Infinity means a miss. Null delegates unsupported source geometry to its normal raycast. */
  nearest(mesh: THREE.Mesh): number | null {
    const { geometry, material } = mesh;
    const { index, drawRange } = geometry;
    const position = geometry.getAttribute("position");
    const start = Math.max(0, drawRange.start);
    const end = Math.min(index?.count ?? 0, drawRange.start + drawRange.count);
    if (mesh.raycast !== THREE.Mesh.prototype.raycast || mesh.getVertexPosition !== THREE.Mesh.prototype.getVertexPosition ||
        Array.isArray(material) || !material ||
        geometry.morphAttributes.position?.length || !cadPositions(position) || !cadIndices(index) ||
        start % 3 || end % 3 || index.count < indicesPerBlock * 4) return null;
    if (end <= start) return Infinity;
    this.local.copy(this.ray).applyMatrix4(this.inverse.copy(mesh.matrixWorld).invert());
    if (geometry.boundingBox && !this.local.intersectsBox(geometry.boundingBox)) return Infinity;
    const bounds = triangleBlocks(geometry, position, index);
    const positions = position.array, indices = index.array;
    const back = material.side === THREE.BackSide;
    const cull = back || material.side === THREE.FrontSide;
    // Pad slab tests for double-precision roundoff when a ray grazes a block boundary.
    const margin = 32 * Number.EPSILON * Math.max(1, this.local.origin.length(), geometry.boundingSphere?.radius ?? 0);
    let nearest = Infinity;
    for (let block = Math.floor(start / indicesPerBlock); block * indicesPerBlock < end; block++) {
      const offset = block * 6;
      this.box.min.fromArray(bounds, offset);
      this.box.max.fromArray(bounds, offset + 3);
      this.box.expandByScalar(margin);
      if (!this.local.intersectsBox(this.box)) continue;
      const blockEnd = Math.min(end, (block + 1) * indicesPerBlock);
      for (let i = Math.max(start, block * indicesPerBlock); i < blockEnd; i += 3) {
        this.a.fromArray(positions, indices[i + (back ? 2 : 0)] * 3);
        this.b.fromArray(positions, indices[i + 1] * 3);
        this.c.fromArray(positions, indices[i + (back ? 0 : 2)] * 3);
        if (!this.local.intersectTriangle(this.a, this.b, this.c, cull, this.point)) continue;
        this.point.applyMatrix4(mesh.matrixWorld);
        const distance = this.ray.origin.distanceTo(this.point);
        if (distance < nearest && this.visiblePoint(this.point)) nearest = distance;
      }
    }
    return nearest;
  }
}
