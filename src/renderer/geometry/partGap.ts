import { Box3, BufferAttribute, BufferGeometry, DoubleSide, Matrix4, Plane, Ray, Triangle, Vector3 } from "three";
import { MeshBVH, type HitPointInfo } from "three-mesh-bvh";
import { meshHealth } from "./meshHealth";
import type { AssemblyMesh, PartGap } from "./geometryCheckProtocol";

const identity = new Matrix4();
const direction = new Vector3(1, Math.SQRT2, Math.sqrt(3)).normalize();
type Part = { geometry: BufferGeometry; bvh: MeshBVH; inverse: Matrix4; closed: boolean; orientation: number };

function prepare(mesh: AssemblyMesh, origin: Vector3): Part {
  const health = meshHealth({ ...mesh, faces: [] });
  const watertight = !health.open && !health.nonManifold && !health.winding;
  const matrix = new Matrix4().makeTranslation(-origin.x, -origin.y, -origin.z).multiply(new Matrix4().fromArray(mesh.matrix));
  const geometry = new BufferGeometry().setAttribute("position", new BufferAttribute(mesh.positions, 3));
  if (mesh.indices) geometry.setIndex(new BufferAttribute(mesh.indices, 1));
  geometry.applyMatrix4(matrix);
  geometry.computeBoundingBox();
  const bvh = new MeshBVH(geometry, { indirect: true });
  geometry.boundsTree = bvh;
  const orientation = watertight ? signedOrientation(geometry) : 0;
  return { geometry, bvh, closed: orientation !== 0, inverse: matrix.invert(), orientation };
}

function signedOrientation(geometry: BufferGeometry): number {
  const { index, attributes: { position } } = geometry;
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  let sum = 0;
  for (let i = 0, count = index?.count ?? position.count; i + 2 < count; i += 3) {
    a.fromBufferAttribute(position, index?.getX(i) ?? i);
    b.fromBufferAttribute(position, index?.getX(i + 1) ?? i + 1);
    c.fromBufferAttribute(position, index?.getX(i + 2) ?? i + 2);
    sum += a.dot(b.cross(c));
  }
  return Math.sign(sum);
}

function inside(part: Part, point: Vector3, tolerance: number): boolean {
  if (!part.geometry.boundingBox?.containsPoint(point)) return false;
  const crossings = part.bvh.raycast(new Ray(point, direction), DoubleSide);
  if (crossings.some(hit => hit.distance <= tolerance)) return false;
  crossings.sort((a, b) => a.distance - b.distance);
  let unique = 0, previous = -Infinity;
  for (const hit of crossings) {
    if (hit.distance - previous > tolerance) unique++;
    previous = hit.distance;
  }
  return unique % 2 === 1;
}

function hasContainedVertex(a: Part, b: Part, tolerance: number): boolean {
  if (!a.geometry.boundingBox?.intersectsBox(b.geometry.boundingBox!)) return false;
  const positions = a.geometry.getAttribute("position");
  const vertex = new Vector3();
  for (let i = 0; i < positions.count; i++) {
    vertex.fromBufferAttribute(positions, i);
    if (inside(b, vertex, tolerance)) return true;
  }
  return false;
}

function penetrates(a: Part, b: Part, tolerance: number): boolean {
  const first = new Plane(), second = new Plane(), point = new Vector3();
  function straddles(triangle: Triangle, plane: Plane): boolean {
    const distances = [plane.distanceToPoint(triangle.a), plane.distanceToPoint(triangle.b), plane.distanceToPoint(triangle.c)];
    return Math.min(...distances) < -tolerance && Math.max(...distances) > tolerance;
  }
  return a.bvh.bvhcast(b.bvh, identity, {
    intersectsTriangles(x, y) {
      if (!x.intersectsTriangle(y, undefined, true)) return false;
      x.getPlane(first);
      y.getPlane(second);
      if (straddles(x, second) && straddles(y, first)) return true;
      // For coincident or edge-aligned triangles, test a point just inside
      // each closed mesh. Opposite sides of a shared face remain contact.
      x.getMidpoint(point).addScaledVector(first.normal, -a.orientation * tolerance * 8);
      if (inside(b, point, tolerance) && inside(a, point, tolerance)) return true;
      y.getMidpoint(point).addScaledVector(second.normal, -b.orientation * tolerance * 8);
      return inside(a, point, tolerance) && inside(b, point, tolerance);
    }
  });
}

/** @entry Check two assembled tessellated surfaces in a common, rebased coordinate frame. */
export function checkPartGap(meshes: readonly [AssemblyMesh, AssemblyMesh]): PartGap {
  const origin = new Vector3().fromArray(meshes[0].matrix, 12);
  const a = prepare(meshes[0], origin);
  const b = prepare(meshes[1], origin);
  try {
    const first: HitPointInfo = { point: new Vector3(), distance: 0, faceIndex: -1 };
    const second: HitPointInfo = { point: new Vector3(), distance: 0, faceIndex: -1 };
    if (!a.bvh.closestPointToGeometry(b.geometry, identity, first, second)) throw Error("两件需要可查询的三角表面");
    const box = new Box3().union(a.geometry.boundingBox!).union(b.geometry.boundingBox!);
    const tolerance = Math.max(1e-7, box.getSize(new Vector3()).length() * 2e-7);
    let relation: PartGap["relation"] = "clear";
    if (a.closed && b.closed) {
      if (first.distance <= tolerance) relation = penetrates(a, b, tolerance) ? "interference" : "contact";
      else if (hasContainedVertex(a, b, tolerance) || hasContainedVertex(b, a, tolerance)) relation = "interference";
    } else if (first.distance <= tolerance) relation = "surface";
    return { relation, distance: relation === "clear" ? first.distance : 0,
      points: [first.point.applyMatrix4(a.inverse).toArray(), second.point.applyMatrix4(b.inverse).toArray()] };
  } finally {
    a.geometry.dispose();
    b.geometry.dispose();
  }
}
