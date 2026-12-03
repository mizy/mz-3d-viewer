import type { EdgeRequest, EdgeResponse, EdgeSegments } from "./protocol";
import { buildCadEdges } from "./cadEdges";

/** @entry Extract only boundaries supported by the source CAD face ranges. */
self.onmessage = (event: MessageEvent<EdgeRequest>) => {
  try {
    const result: EdgeSegments = buildCadEdges(event.data) ?? { positions: new Float32Array(), groups: null, closedOutward: false };
    const transfer = [result.positions.buffer];
    if (result.groups !== null) transfer.push(result.groups.starts.buffer, result.groups.groupBySegment.buffer);
    self.postMessage({ ok: true, ...result } satisfies EdgeResponse, { transfer });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    self.postMessage({ ok: false, message } satisfies EdgeResponse);
  }
};
