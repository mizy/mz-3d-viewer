import { readPreference, storePreference } from "../pwa";
import type { Stage } from "../viewer";
import { isReconstruction, isGraphicsMode, type GraphicsMode } from "../renderer";
import { el } from "./element";

const GRAPHICS_HINT: Record<GraphicsMode, string> = {
  auto: "场景负载较高时简化导航画面，停稳后恢复细节。",
  quality: "旋转、平移、缩放时也保持完整分辨率和边线。",
  performance: "运动时可简化几何和降低内部渲染分辨率，CAD 边线保持原生分辨率。"
};

/** @entry Bind the local graphics preference and show diagnostics for the latest visible frame. */
export function bindGraphicsSettings(stage: Stage, sidebar: HTMLDialogElement): () => void {
  const details = el<HTMLDetailsElement>("graphicsDetails");
  const select = el<HTMLSelectElement>("graphicsMode");
  const hint = el<HTMLElement>("graphicsHint");
  const reconstruction = el<HTMLSelectElement>("reconstruction");
  const internal = el<HTMLElement>("graphicsInput");
  reconstruction.addEventListener("change", () => {
    if (isReconstruction(reconstruction.value)) stage.view.setReconstruction(reconstruction.value);
  });
  const stats = el<HTMLDListElement>("graphicsStats");
  const resolution = el<HTMLElement>("graphicsResolution");
  const calls = el<HTMLElement>("graphicsDrawCalls");
  const triangles = el<HTMLElement>("graphicsTriangles");
  const format = new Intl.NumberFormat("zh-CN");
  const remembered = readPreference("graphics");
  if (isGraphicsMode(remembered)) stage.view.setGraphicsMode(remembered);
  select.value = stage.graphicsMode;
  hint.textContent = GRAPHICS_HINT[stage.graphicsMode];
  select.addEventListener("change", () => {
    const mode = select.value;
    if (!isGraphicsMode(mode)) return;
    stage.view.setGraphicsMode(mode);
    storePreference("graphics", mode);
    hint.textContent = GRAPHICS_HINT[mode];
  });

  function renderStats(): void {
    if (!sidebar.open || !details.open) return;
    const frame = stage.graphicsFrame;
    stats.hidden = !stage.volume.visible && stage.active === null || frame === null;
    if (stats.hidden || frame === null) return;
    resolution.textContent = `${frame.outputWidth} × ${frame.outputHeight} px`;
    internal.textContent = `${frame.width} × ${frame.height} · ${frame.reconstruction?.toUpperCase()}`;
    calls.textContent = format.format(frame.drawCalls);
    triangles.textContent = format.format(frame.triangles);
  }

  details.addEventListener("toggle", renderStats);
  return renderStats;
}
