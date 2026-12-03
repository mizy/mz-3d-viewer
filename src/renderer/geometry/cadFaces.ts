import type { BufferGeometry } from "three/webgpu";
import type { SurfacePart } from "../../data/arrays/surface";
import { faceSpans, findFace, type CadFaceSpan } from "../../data/arrays/cadFaces";
const cpuPart = new WeakMap<BufferGeometry, SurfacePart>();
const closedOutward = new WeakSet<BufferGeometry>();

export function noteClosedCadSurface(geometry: BufferGeometry): void { closedOutward.add(geometry); }
export function isClosedCadSurface(geometry: BufferGeometry): boolean { return closedOutward.has(geometry); }

export function bindCadPart(geometry: BufferGeometry, part: SurfacePart): void {
  cpuPart.set(geometry, part);
}

export function cadFaceSpans(geometry: BufferGeometry): readonly CadFaceSpan[] | null {
  const part = cpuPart.get(geometry);
  const spans = part && faceSpans(part);
  return spans?.length ? spans : null;
}

export function cadFaceAt(geometry: BufferGeometry, triangle: number | null): CadFaceSpan | null {
  const spans = cadFaceSpans(geometry);
  return spans && triangle !== null ? findFace(spans, triangle) : null;
}
