import type { SurfacePart } from "../../data/arrays/surface";

/** Build the indexed or per-cell triangle surface used by the pressure presentation. */
export function prepareTriangleSurface(part: SurfacePart, cell: boolean) {
  let positions = part.position;
  let indices = part.index;
  if (cell && indices) {
    positions = new Float32Array(indices.length * 3);
    for (let i = 0; i < indices.length; i++) {
      const offset = indices[i] * 3;
      for (let axis = 0; axis < 3; axis++) positions[3 * i + axis] = part.position[offset + axis];
    }
    indices = null;
  }
  // Shared vertex normals for alternate lit materials; cell colors use independent triangle vertices.
  const normals = new Float32Array(positions.length);
  const corners = indices?.length ?? positions.length / 3;
  for (let i = 0; i < corners; i += 3) {
    const a = 3 * (indices?.[i] ?? i), b = 3 * (indices?.[i + 1] ?? i + 1), c = 3 * (indices?.[i + 2] ?? i + 2);
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const offset of [a, b, c]) {
      normals[offset] += x; normals[offset + 1] += y; normals[offset + 2] += z;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= length; normals[i + 1] /= length; normals[i + 2] /= length;
  }
  return { positions, indices, normals };
}
