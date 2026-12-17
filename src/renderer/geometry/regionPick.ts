import type { RegionSelection } from "../../data";
import * as THREE from "three/webgpu";
import { isVisible, partBounds, type ViewQuery } from "./partQueries";

export type RegionPart = { mesh: THREE.Mesh; range?: { start: number; count: number } };

// The viewport has four sides and two depth planes. Axis section mode adds up to three.
const vertices = () => Array.from({ length: 12 }, () => new THREE.Vector3());

function sidePlane(p: number[], row: 0 | 1, boundary: number, sign: number): THREE.Plane {
  return new THREE.Plane(new THREE.Vector3(sign * (p[row] - boundary * p[3]),
    sign * (p[4 + row] - boundary * p[7]), sign * (p[8 + row] - boundary * p[11])),
  sign * (p[12 + row] - boundary * p[15])).normalize();
}

/** Classify a conservative AABB before inspecting the triangles that cross the selection boundary. */
function relation(box: THREE.Box3, planes: readonly THREE.Plane[]): "out" | "in" | "cut" {
  if (box.isEmpty()) return "out";
  const { min, max } = box;
  let inside = true;
  for (const { normal: { x, y, z }, constant } of planes) {
    const far = x * (x >= 0 ? max.x : min.x) + y * (y >= 0 ? max.y : min.y) + z * (z >= 0 ? max.z : min.z) + constant;
    if (far < -1e-7) return "out";
    const near = x * (x >= 0 ? min.x : max.x) + y * (y >= 0 ? min.y : max.y) + z * (z >= 0 ? min.z : max.z) + constant;
    inside &&= near >= -1e-7;
  }
  return inside ? "in" : "cut";
}

function clip(input: THREE.Vector3[], count: number, out: THREE.Vector3[], plane: THREE.Plane): number {
  let size = 0, a = input[count - 1], da = plane.distanceToPoint(a);
  for (let i = 0; i < count; i++) {
    const b = input[i], db = plane.distanceToPoint(b);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) out[size++].lerpVectors(a, b, da / (da - db));
    if (db >= 0) out[size++].copy(b);
    a = b;
    da = db;
  }
  return size;
}

/** @entry Intersect clipped part triangles with a screen rectangle. Fully contained boxes take the fast path. */
export function partsInRegion(parts: readonly RegionPart[], view: ViewQuery, area: RegionSelection): number[] {
  const { camera, viewport } = view;
  const left = (Math.min(area.x0, area.x1) - viewport.left) / viewport.width * 2 - 1;
  const right = (Math.max(area.x0, area.x1) - viewport.left) / viewport.width * 2 - 1;
  const top = 1 - (Math.min(area.y0, area.y1) - viewport.top) / viewport.height * 2;
  const bottom = 1 - (Math.max(area.y0, area.y1) - viewport.top) / viewport.height * 2;
  camera.updateWorldMatrix(true, false);
  const projection = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const frustum = new THREE.Frustum().setFromProjectionMatrix(projection, camera.coordinateSystem, camera.reversedDepth);
  const common = [...frustum.planes.slice(4), ...view.planes];
  const p = projection.elements;
  const rectangle = [sidePlane(p, 0, left, 1), sidePlane(p, 0, right, -1), sidePlane(p, 1, bottom, 1), sidePlane(p, 1, top, -1)];
  const contain = area.x1 >= area.x0;
  const picker = new RegionTriangles(contain ? common : [...common, ...rectangle], rectangle, contain);
  const fallback = new THREE.Box3();
  const selected: number[] = [];
  for (const [index, { mesh, range }] of parts.entries()) {
    if (!isVisible(mesh) || mesh.geometry.drawRange.count === 0 || (mesh instanceof THREE.InstancedMesh && !mesh.count)) continue;
    mesh.updateWorldMatrix(true, false);
    const box = partBounds(mesh, fallback);
    const depth = relation(box, common), window = relation(box, rectangle);
    if (depth === "out" || window === "out") continue;
    if ((depth === "in" && window === "in") || picker.test(mesh, range)) selected.push(index);
  }
  return selected;
}

class RegionTriangles {
  private readonly first = vertices();
  private readonly second = vertices();
  private readonly local = new THREE.Matrix4();
  private readonly world = new THREE.Matrix4();

  constructor(private readonly clips: THREE.Plane[], private readonly rectangle: THREE.Plane[], private readonly contain: boolean) {}

  test(mesh: THREE.Mesh, range = mesh.geometry.drawRange): boolean {
    const geometry = mesh.geometry;
    const positions = geometry.getAttribute("position");
    if (!positions) return false;
    const indices = geometry.index;
    const limit = Math.min(indices?.count ?? positions.count, range.start + range.count);
    const instances = mesh instanceof THREE.InstancedMesh ? mesh.count : 1;
    let inside = false;
    for (let instance = 0; instance < instances; instance++) {
      this.world.copy(mesh.matrixWorld);
      if (mesh instanceof THREE.InstancedMesh) {
        mesh.getMatrixAt(instance, this.local);
        this.world.multiply(this.local);
      }
      for (let start = range.start; start + 2 < limit; start += 3) {
        const result = this.triangle(mesh, indices, start);
        if (result === null) continue;
        if (!this.contain || !result) return result;
        inside = true;
      }
    }
    return inside;
  }

  private triangle(mesh: THREE.Mesh, indices: THREE.BufferAttribute | null, start: number): boolean | null {
    let input = this.first, output = this.second, count = 3;
    for (let i = 0; i < 3; i++) mesh.getVertexPosition(indices?.getX(start + i) ?? start + i, input[i]).applyMatrix4(this.world);
    for (const plane of this.clips) {
      count = clip(input, count, output, plane);
      if (count === 0) return null;
      [input, output] = [output, input];
    }
    if (!this.contain) return true;
    for (const plane of this.rectangle)
      for (let i = 0; i < count; i++) if (plane.distanceToPoint(input[i]) < -1e-7) return false;
    return true;
  }
}
