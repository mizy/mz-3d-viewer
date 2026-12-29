import type { Stage } from "../viewer";
import { el } from "./element";

/** Actions shared by standalone volumes, isolated meshes and mixed scenes. */
export function syncSceneActions(stage: Stage) {
  const visible = stage.volume.visible;
  el<HTMLElement>("dropHint").hidden = visible || stage.modelList.length > 0;
  el<HTMLElement>("navigation").hidden = !visible && !stage.active;
  el<HTMLButtonElement>("shotBtn").disabled = !visible && !stage.active;
  el<HTMLButtonElement>("fitBtn").disabled = !visible && !stage.active;
  el<HTMLButtonElement>("fitAllBtn").disabled = !visible && !stage.modelList.some(m => m.root.visible);
}

/** @entry One field per stage. Closing the layer keeps its prepared data until explicitly removed. */
export function bindVolumeSettings(stage: Stage) {
  const { volume } = stage;
  const method = el<HTMLSelectElement>("volumeMethod");
  const density = el<HTMLInputElement>("volumeDensity");
  const time = el<HTMLInputElement>("volumeTime");
  const play = el<HTMLButtonElement>("volumePlay");
  const status = el<HTMLElement>("volumeStatus");
  const start = el<HTMLButtonElement>("vortexDemoBtn");
  const options = el<HTMLElement>("volumeOptions");
  const timeValue = el<HTMLOutputElement>("volumeTimeValue");
  const hint = status.textContent;
  let visible = false;
  let request = 0;

  async function show(value: string) {
    const token = ++request;
    status.textContent = hint;
    start.disabled = false;
    if (value === "off") { volume.setVisible(false); return; }
    if (value !== "gaussian" && value !== "ray-marching") return;
    if (volume.visible) { volume.setMethod(value); return; }
    const box = stage.active?.box;
    const size = box?.getSize(box.min.clone());
    start.disabled = true;
    status.textContent = "正在生成涡环…";
    try {
      await volume.showVortex({ method: value, center: box?.getCenter(box.min.clone()).toArray(),
        size: size ? Math.max(size.x, size.y, size.z) * 1.3 : 2 });
      if (token === request && volume.visible && !stage.active) stage.view.fit(false);
    } catch (error) {
      if (token === request && !(error instanceof DOMException && error.name === "AbortError")) {
        status.textContent = "涡环生成失败，请重试。";
        method.value = "off";
        return;
      }
    } finally {
      if (token === request) start.disabled = false;
    }
    if (token === request) status.textContent = hint;
  }

  start.addEventListener("click", () => {
    el<HTMLDetailsElement>("volumeDetails").open = true;
    void show("gaussian");
  });
  method.addEventListener("change", () => void show(method.value));
  density.addEventListener("input", () => {
    volume.setDensity(density.valueAsNumber);
    el<HTMLOutputElement>("volumeDensityValue").value = volume.density.toFixed(2);
  });
  play.addEventListener("click", () => volume.setPlaying(!volume.playing));
  time.addEventListener("input", () => volume.setTime(time.valueAsNumber));
  el<HTMLButtonElement>("volumeClear").addEventListener("click", () => volume.clear());

  return function syncVolume() {
    if (visible !== volume.visible) {
      visible = volume.visible;
      options.hidden = !visible;
      method.value = visible ? volume.method : "off";
      syncSceneActions(stage);
    }
    if (!visible) return;
    if (method.value !== volume.method) method.value = volume.method;
    const label = volume.playing ? "暂停" : "播放";
    if (play.textContent !== label) play.textContent = label;
    const seconds = (volume.time % 20 + 20) % 20;
    if (Math.abs(time.valueAsNumber - seconds) > 0.005) time.value = seconds.toFixed(2);
    const text = `${seconds.toFixed(1)} s`;
    if (timeValue.value !== text) timeValue.value = text;
  };
}
