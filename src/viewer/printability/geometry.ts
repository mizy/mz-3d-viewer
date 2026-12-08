import type { PrintabilityBounds, PrintabilityMesh, PrintabilityMeshHealth, PrintabilityVec3 } from "./types";

export type TriangleGeometry = Readonly<{
  triangleCount: number;
  /** Unit face normals, three floats per triangle. */
  normals: Float32Array;
  /** Triangle areas in square model units, one float per triangle. */
  areas: Float32Array;
  bounds: PrintabilityBounds;
  signedVolume: number;
  surfaceArea: number;
  degenerateTriangles: number;
}>;

export function triangleCountOf(mesh: PrintabilityMesh): number {
  const index = mesh.index;
  if (index !== undefined && index !== null) return Math.floor(index.length / 3);
  return Math.floor(mesh.positions.length / 9);
}

function vertexOffset(mesh: PrintabilityMesh, triangle: number, corner: 0 | 1 | 2): number {
  const index = mesh.index;
  const slot = triangle * 3 + corner;
  return (index !== undefined && index !== null ? index[slot] : slot) * 3;
}

export function emptyBounds(): PrintabilityBounds {
  const zero = { x: 0, y: 0, z: 0 } satisfies PrintabilityVec3;
  return { min: zero, max: zero, size: zero, center: zero };
}

/** @entry Compute bounds, face normals/areas, surface area and the divergence-theorem volume. */
export function computeTriangleGeometry(mesh: PrintabilityMesh): TriangleGeometry {
  const p = mesh.positions;
  const triangleCount = triangleCountOf(mesh);
  const normals = new Float32Array(triangleCount * 3);
  const areas = new Float32Array(triangleCount);
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let surfaceArea = 0;
  let signedVolume = 0;
  let degenerateTriangles = 0;

  for (let t = 0; t < triangleCount; t++) {
    const a = vertexOffset(mesh, t, 0);
    const b = vertexOffset(mesh, t, 1);
    const c = vertexOffset(mesh, t, 2);
    const ax = p[a];
    const ay = p[a + 1];
    const az = p[a + 2];
    const bx = p[b];
    const by = p[b + 1];
    const bz = p[b + 2];
    const cx = p[c];
    const cy = p[c + 1];
    const cz = p[c + 2];

    minX = Math.min(minX, ax, bx, cx);
    minY = Math.min(minY, ay, by, cy);
    minZ = Math.min(minZ, az, bz, cz);
    maxX = Math.max(maxX, ax, bx, cx);
    maxY = Math.max(maxY, ay, by, cy);
    maxZ = Math.max(maxZ, az, bz, cz);

    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const acx = cx - ax;
    const acy = cy - ay;
    const acz = cz - az;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const length = Math.hypot(nx, ny, nz);
    areas[t] = length / 2;
    surfaceArea += areas[t];
    if (length < 1e-12) {
      degenerateTriangles++;
    } else {
      normals[t * 3] = nx / length;
      normals[t * 3 + 1] = ny / length;
      normals[t * 3 + 2] = nz / length;
    }
    signedVolume += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }

  if (triangleCount === 0) {
    return { triangleCount, normals, areas, bounds: emptyBounds(), signedVolume: 0, surfaceArea: 0, degenerateTriangles: 0 };
  }

  const min = { x: minX, y: minY, z: minZ } satisfies PrintabilityVec3;
  const max = { x: maxX, y: maxY, z: maxZ } satisfies PrintabilityVec3;
  const size = { x: maxX - minX, y: maxY - minY, z: maxZ - minZ } satisfies PrintabilityVec3;
  const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2 } satisfies PrintabilityVec3;
  return { triangleCount, normals, areas, bounds: { min, max, size, center }, signedVolume, surfaceArea, degenerateTriangles };
}

/**
 * Welds vertices by 1e-4 quantization and counts edge usage.
 * One use means a boundary edge; more than two means non-manifold.
 */
export function checkMeshHealth(mesh: PrintabilityMesh, degenerateTriangles: number): PrintabilityMeshHealth {
  const p = mesh.positions;
  const triangleCount = triangleCountOf(mesh);
  const vertices = new Map<string, number>();
  const edges = new Map<number, number>();
  let nextVertexId = 0;

  const idAt = (offset: number): number => {
    const x = Math.round(p[offset] / 1e-4);
    const y = Math.round(p[offset + 1] / 1e-4);
    const z = Math.round(p[offset + 2] / 1e-4);
    const key = `${x},${y},${z}`;
    const known = vertices.get(key);
    if (known !== undefined) return known;
    const id = nextVertexId++;
    vertices.set(key, id);
    return id;
  };

  for (let t = 0; t < triangleCount; t++) {
    const ids = [idAt(vertexOffset(mesh, t, 0)), idAt(vertexOffset(mesh, t, 1)), idAt(vertexOffset(mesh, t, 2))];
    for (let corner = 0; corner < 3; corner++) {
      const u = ids[corner];
      const v = ids[(corner + 1) % 3];
      if (u === v) continue;
      const key = Math.min(u, v) * 10_000_019 + Math.max(u, v);
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }

  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  for (const count of edges.values()) {
    if (count === 1) boundaryEdges++;
    else if (count > 2) nonManifoldEdges++;
  }

  return {
    weldedVertices: nextVertexId,
    boundaryEdges,
    nonManifoldEdges,
    degenerateTriangles,
    isClosed: boundaryEdges === 0 && nonManifoldEdges === 0,
    isManifold: nonManifoldEdges === 0
  };
}
