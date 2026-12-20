/** Lightweight runtime entry for real-time scene consumers. It intentionally excludes CAD parsers. */
export { createRenderer, WebGPUUnavailableError } from "../renderer";
export { FrameLoop, type GraphicsFrame } from "../renderer";
export type { GraphicsMode } from "../renderer";
