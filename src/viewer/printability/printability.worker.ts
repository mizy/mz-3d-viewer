import { analyzePrintability } from "./analyze";
import { requestToInput, type PrintabilityWorkerMessage, type PrintabilityWorkerRequest } from "./protocol";

self.onmessage = (event: MessageEvent<PrintabilityWorkerRequest>) => {
  try {
    const report = analyzePrintability(requestToInput(event.data), {
      onProgress: (progress) => {
        self.postMessage({ type: "progress", progress } satisfies PrintabilityWorkerMessage);
      }
    });
    self.postMessage({ type: "done", report } satisfies PrintabilityWorkerMessage);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    self.postMessage({ type: "error", message } satisfies PrintabilityWorkerMessage);
  }
};
