import { Matrix4, Vector2, Vector3 } from "three";
import { capTriangles, sectionLoops } from "./sectionLoops";
import type { CutPlane, SectionMesh, SectionPart } from "./sectionProtocol";

type CutOutput = { fill: number[]; lines: number[] };
const distance = (p: CutPlane, v: Vector3) => p[0] * v.x + p[1] * v.y + p[2] * v.z + p[3];

class SectionFrame {
  private readonly normal: Vector3;
  private readonly origin: Vector3;
  private readonly u: Vector3;
  private readonly v: Vector3;

  constructor(plane: CutPlane) {
    this.normal = new Vector3(plane[0], plane[1], plane[2]);
    this.origin = this.normal.clone().multiplyScalar(-plane[3]);
    this.u = (Math.abs(plane[0]) < 0.7 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0))
      .cross(this.normal).normalize();
    this.v = this.normal.clone().cross(this.u);
  }

  project(point: Vector3): Vector2 {
    return new Vector2(this.u.dot(point), this.v.dot(point));
  }

  world(point: Vector2): Vector3 {
    return this.origin.clone().addScaledVector(this.u, point.x).addScaledVector(this.v, point.y);
  }
}

function intersectTriangles(mesh: SectionMesh, plane: CutPlane, matrix: Matrix4, frame: SectionFrame) {
  const { positions, indices } = mesh;
  const [nx, ny, nz, shift] = plane;
  const m = matrix.elements;
  const x = nx * m[0] + ny * m[1] + nz * m[2];
  const y = nx * m[4] + ny * m[5] + nz * m[6];
  const z = nx * m[8] + ny * m[9] + nz * m[10];
  const constant = nx * m[12] + ny * m[13] + nz * m[14] + shift;
  const first = new Vector3();
  const second = new Vector3();
  const sample = (v: number) => x * positions[v] + y * positions[v + 1] + z * positions[v + 2] + constant;
  function cross(a: number, b: number, da: number, db: number): Vector2 {
    first.fromArray(positions, a).lerp(second.fromArray(positions, b), da / (da - db)).applyMatrix4(matrix);
    return frame.project(first);
  }
  const segments: [Vector2, Vector2][] = [];
  const count = indices?.length ?? positions.length / 3;
  for (let i = 0; i + 2 < count; i += 3) {
    const a = (indices?.[i] ?? i) * 3, b = (indices?.[i + 1] ?? i + 1) * 3, c = (indices?.[i + 2] ?? i + 2) * 3;
    const da = sample(a), db = sample(b), dc = sample(c);
    const sa = da >= 0, sb = db >= 0, sc = dc >= 0;
    if (sa === sb && sb === sc) continue;
    // Start from the triangle vertex on the odd side of the plane.
    if (sa === sb) segments.push([cross(c, a, dc, da), cross(c, b, dc, db)]);
    else if (sa === sc) segments.push([cross(b, a, db, da), cross(b, c, db, dc)]);
    else segments.push([cross(a, b, da, db), cross(a, c, da, dc)]);
  }
  return segments;
}

function clipLine(a: Vector3, b: Vector3, planes: readonly CutPlane[]): boolean {
  for (const plane of planes) {
    const da = distance(plane, a), db = distance(plane, b);
    if (da < 0 && db < 0) return false;
    if (da < 0) a.lerp(b, da / (da - db));
    else if (db < 0) b.lerp(a, db / (db - da));
  }
  return true;
}

function clipCap(vertices: Vector3[], plane: CutPlane): Vector3[] {
  const polygon: Vector3[] = [];
  let a = vertices[vertices.length - 1], da = distance(plane, a);
  for (const b of vertices) {
    const db = distance(plane, b);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) polygon.push(a.clone().lerp(b, da / (da - db)));
    if (db >= 0) polygon.push(b);
    a = b;
    da = db;
  }
  return polygon;
}

function appendTriangle(out: number[], a: Vector3, b: Vector3, c: Vector3, plane: CutPlane): void {
  // Earcut orders in-plane triangles with u×v along n. The exposed side faces −n.
  const normal = b.clone().sub(a).cross(c.clone().sub(a));
  if (normal.lengthSq() === 0) return;
  if (normal.x * plane[0] + normal.y * plane[1] + normal.z * plane[2] > 0) [b, c] = [c, b];
  out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
}

type SeamInterval = { low: number; high: number; start: Vector3; end: Vector3 };

class SectionSeam {
  private readonly axis: Vector3;
  private readonly intervals: SeamInterval[] = [];

  constructor(main: CutPlane, private readonly other: CutPlane) {
    this.axis = new Vector3(main[0], main[1], main[2]).cross(new Vector3(other[0], other[1], other[2])).normalize();
  }

  trace(polygon: Vector3[], tolerance: number): void {
    for (const [j, a] of polygon.entries()) {
      const b = polygon[(j + 1) % polygon.length];
      if (Math.abs(distance(this.other, a)) > tolerance || Math.abs(distance(this.other, b)) > tolerance) continue;
      const x = this.axis.dot(a), y = this.axis.dot(b);
      if (Math.abs(x - y) <= tolerance) continue;
      this.intervals.push(x < y ? { low: x, high: y, start: a, end: b } : { low: y, high: x, start: b, end: a });
    }
  }

  emit(out: number[], tolerance: number): void {
    this.intervals.sort((a, b) => a.low - b.low);
    let joined: SeamInterval | undefined;
    const append = ({ start: a, end: b }: SeamInterval) => out.push(a.x, a.y, a.z, b.x, b.y, b.z);
    for (const next of this.intervals) {
      if (!joined || next.low > joined.high + tolerance) {
        if (joined) append(joined);
        joined = next;
      } else if (next.high > joined.high) {
        joined.high = next.high;
        joined.end = next.end;
      }
    }
    if (joined) append(joined);
  }
}

/** @entry Slice one tessellated part and trim its section against the other active cut planes. */
export function cutSection(mesh: SectionMesh, part: SectionPart, planes: readonly CutPlane[], canFill: () => boolean): CutOutput {
  const matrix = new Matrix4().fromArray(part.matrix);
  const fill: number[] = [], lines: number[] = [];
  for (const i of part.planes) {
    const plane = planes[i];
    const others = planes.filter((_, p) => p !== i);
    const frame = new SectionFrame(plane);
    const section = sectionLoops(intersectTriangles(mesh, plane, matrix, frame), part.tolerance);
    for (const [first, second] of section.segments) {
      const a = frame.world(first), b = frame.world(second);
      if (clipLine(a, b, others) && a.distanceToSquared(b) > part.tolerance ** 2) lines.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
    if (!part.fill || !section.complete || !section.loops.length || !canFill()) continue;
    // The earlier plane draws the shared seam once.
    const seams = planes.slice(i + 1).map(other => new SectionSeam(plane, other));
    for (const triangle of capTriangles(section.loops)) {
      let polygon = triangle.map(point => frame.world(point));
      for (const other of others) {
        polygon = clipCap(polygon, other);
        if (polygon.length < 3) break;
      }
      if (polygon.length >= 3) for (const seam of seams) seam.trace(polygon, part.tolerance);
      for (let j = 1; j + 1 < polygon.length; j++) appendTriangle(fill, polygon[0], polygon[j], polygon[j + 1], plane);
    }
    for (const seam of seams) seam.emit(lines, part.tolerance);
  }
  return { fill, lines };
}
