import { assetBase, registerServiceWorker } from "./pwa";
import { configureCadAssets } from "./loaders/cpu";
import { createApp } from "./ui";
import { createRenderer, WebGPUUnavailableError } from "./renderer";
import { Stage } from "./viewer";
import { consumeLaunchQueue } from "./loaders";

function must<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (node === null) {
    throw new Error(`缺少必需的界面元素 #${id}`);
  }
  return node as T;
}

const canvas = must<HTMLCanvasElement>("view");
canvas.dataset["assetBase"] = assetBase;
configureCadAssets({ baseUrl: `${assetBase}wasm/prism/`, prism: true });

try {
  const renderer = await createRenderer(canvas);
  const stage = new Stage(renderer, canvas);
  stage.resize();

  const app = createApp(stage);
  const resizeObserver = new ResizeObserver(() => stage.resize());
  resizeObserver.observe(canvas);

  consumeLaunchQueue((files) => void app.openFiles(files), app.reportFileOpenError);
  registerServiceWorker((state) => app.setCadEngineState(state));
} catch (error) {
  if (!(error instanceof WebGPUUnavailableError)) throw error;
  must("app").hidden = true;
  must("webgpuUnavailable").hidden = false;
}
