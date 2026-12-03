import type { Point3, SurfacePart } from "./surface";

/** Original CAD face span, expressed as offsets into the geometry's index buffer. */
export type CadFaceSpan = Readonly<{ start: number; count: number }>;
export type CadPlane = Readonly<{ point: Point3; normal: Point3 }>;
export type CadEdgeSegment = readonly [Point3, Point3];
const byPart = new WeakMap<SurfacePart, readonly CadFaceSpan[]>();

/** @entry Decode compact CAD face metadata once per CPU part, shared by render and analysis consumers. */
export function faceSpans(part: SurfacePart): readonly CadFaceSpan[] {
  const cached = byPart.get(part);
  if (cached) return cached;
  const faces = part.faceRanges;
  const triangles = (part.index?.length ?? part.position.length / 3) / 3;
  const spans: CadFaceSpan[] = [];
  let previous = -1;
  for (let offset = 0; offset + 1 < faces.length; offset += 2) {
    const first = faces[offset];
    const last = faces[offset + 1];
    if (first <= previous || last < first || last >= triangles) continue;
    spans.push({ start: first * 3, count: (last - first + 1) * 3 });
    previous = last;
  }
  byPart.set(part, spans);
  return spans;
}

export function findFace(faces: readonly CadFaceSpan[], triangle: number): CadFaceSpan | null {
  if (!Number.isInteger(triangle) || triangle < 0) return null;
  const offset = triangle * 3;
  let low = 0;
  let high = faces.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const span = faces[middle];
    if (offset < span.start) high = middle - 1;
    else if (offset >= span.start + span.count) low = middle + 1;
    else return span;
  }
  return null;
}
