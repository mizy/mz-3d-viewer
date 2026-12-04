import { meshHealth } from "./meshHealth";
import { checkPartGap } from "./partGap";
import type { GeometryCheckReply, GeometryCheckRequest } from "./geometryCheckProtocol";

// Snapshot buffers belong to the worker. Terminating it cancels the scan or pair query.
self.onmessage = ({ data }: MessageEvent<GeometryCheckRequest>) => {
  try {
    const result: GeometryCheckReply = data.type === "scan" ? { type: "scan", parts: data.meshes.map(meshHealth) } :
      { type: "gap", result: checkPartGap(data.meshes) };
    self.postMessage(result);
  } catch (error) {
    self.postMessage({ type: "error", message: error instanceof Error ? error.message : String(error) } satisfies GeometryCheckReply);
  }
};
