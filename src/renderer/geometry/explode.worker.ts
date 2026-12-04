import { planExplodeLayout, type ExplodeLayout } from "../../data/arrays/explodeLayout";
import type { Bounds } from "../../data/arrays/surface";

export type ExplodeRequest = { parts: Bounds[]; assembly: Bounds };
export type ExplodeResponse = { ok: true; layout: ExplodeLayout } | { ok: false };

// Input consists of copied bounds. Terminating this worker cancels its layout.
self.onmessage = ({ data }: MessageEvent<ExplodeRequest>) => {
  try { self.postMessage({ ok: true, layout: planExplodeLayout(data.parts, data.assembly) } satisfies ExplodeResponse); }
  catch { self.postMessage({ ok: false } satisfies ExplodeResponse); }
};
