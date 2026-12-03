import { cutSection } from "./sectionCut";
import { closedSectionMesh } from "./sectionLoops";
import type { SectionMesh, SectionRequest, SectionResponse } from "./sectionProtocol";

const sources = new Map<number, { mesh: SectionMesh; closed?: boolean }>();
let latest = 0;

self.onmessage = (event: MessageEvent<SectionRequest>) => {
  const request = event.data;
  if ("cancel" in request) { latest = request.cancel; return; }
  latest = request.id;
  for (const id of request.discard) sources.delete(id);
  for (const mesh of request.meshes) sources.set(mesh.id, { mesh, closed: mesh.closed });
  void assemble(request).catch((error: unknown) => {
    if (request.id === latest) self.postMessage({ ok: false, id: request.id, error: String(error) } satisfies SectionResponse);
  });
};

async function assemble({ id, parts, planes }: Exclude<SectionRequest, { cancel: number }>): Promise<void> {
  const offsets: number[] = [], owners: number[] = [];
  const pieces: ReturnType<typeof cutSection>[] = [];
  let fillSize = 0, lineSize = 0, nextYield = performance.now() + 8;
  for (const part of parts) {
    if (id !== latest) return;
    const source = sources.get(part.id);
    if (!source) continue;
    const piece = cutSection(source.mesh, part, planes, () => source.closed ??= closedSectionMesh(source.mesh));
    pieces.push(piece);
    fillSize += piece.fill.length;
    lineSize += piece.lines.length;
    if (piece.fill.length) {
      owners.push(part.id);
      offsets.push(fillSize / 9);
    }
    if (performance.now() >= nextYield) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      nextYield = performance.now() + 8;
    }
  }
  if (id !== latest) return;
  const fill = new Float32Array(fillSize), lines = new Float32Array(lineSize);
  let faceOffset = 0, lineOffset = 0;
  for (const piece of pieces) {
    fill.set(piece.fill, faceOffset);
    lines.set(piece.lines, lineOffset);
    faceOffset += piece.fill.length;
    lineOffset += piece.lines.length;
  }
  const ids = Uint32Array.from(owners), ends = Uint32Array.from(offsets);
  self.postMessage({ ok: true, id, fill, lines, ids, ends } satisfies SectionResponse,
    { transfer: [fill.buffer, lines.buffer, ids.buffer, ends.buffer] });
}
