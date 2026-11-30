import { parsePressureVtp } from "./vtpParser";

import { preparePressureDisplay, type PressureSurface } from "../../postprocessing/presentation/pressureDisplay";

export type VtpResult = { ok: true; surface: PressureSurface } | { ok: false; error: string };

self.onmessage = async ({ data: { file, forDisplay } }: MessageEvent<{ file: File; forDisplay: boolean }>) => {
  try {
    const data = parsePressureVtp(await file.text(), file.name);
    const display = forDisplay ? data.parts.map(preparePressureDisplay) : [];
    const buffers = new Set(data.parts.flatMap((part) => [part.position.buffer, part.index!.buffer, part.pressure!.values.buffer]));
    for (const item of display) {
      buffers.add(item.positions.buffer);
      buffers.add(item.normals.buffer);
      buffers.add(item.fractions.buffer);
    }
    self.postMessage({ ok: true, surface: { data, display } } satisfies VtpResult, { transfer: [...buffers] as ArrayBuffer[] });
  } catch (error) {
    self.postMessage({ ok: false, error: String(error instanceof Error ? error.message : error) } satisfies VtpResult);
  }
};
