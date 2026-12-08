import type {
  PrintabilityInput,
  PrintabilityParams,
  PrintabilityProgress,
  PrintabilityReport,
  PrintabilitySource
} from "./types";

/** The main thread transfers both geometry buffers and must not touch them afterwards. */
export type PrintabilityWorkerRequest = Readonly<{
  positions: Float32Array<ArrayBuffer>;
  index: Uint32Array<ArrayBuffer> | null;
  params: Partial<PrintabilityParams>;
  source: Partial<PrintabilitySource>;
}>;

export type PrintabilityWorkerMessage =
  | { type: "progress"; progress: PrintabilityProgress }
  | { type: "done"; report: PrintabilityReport }
  | { type: "error"; message: string };

export function requestToInput(request: PrintabilityWorkerRequest): PrintabilityInput {
  return {
    mesh: { positions: request.positions, index: request.index },
    params: request.params,
    source: request.source
  };
}
