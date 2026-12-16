import type { StlDataset } from "../../data";
import { decodeStl } from "./stlParser";

export type StlResult = { ok: true; data: StlDataset } | { ok: false; error: string };

self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  try {
    const data = decodeStl(await file.arrayBuffer(), file.name);
    const { position, normal, colors } = data.parts[0];
    const transfer = [position.buffer, normal.buffer];
    if (colors) transfer.push(colors.buffer);
    self.postMessage({ ok: true, data } satisfies StlResult, { transfer: transfer as ArrayBuffer[] });
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) } satisfies StlResult);
  }
};
