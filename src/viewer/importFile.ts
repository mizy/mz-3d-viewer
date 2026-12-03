import type { Stage, ModelHandle, CameraView } from "./stage";
import type { CadQuality } from "../loaders/cad/step";
import type { ProgressReporter } from "../loaders/files/progress";
import type { ParsedModel } from "../loaders/mesh/types";
import { parseOne } from "./parseOne";
import { disposeObject } from "../renderer/frames/dispose";

/** @entry Publish streamed parts to one stage and roll back the partial model on cancellation. */
export async function importFile({ file, files, signal, stage, quality, report, refresh, streaming, syncCamera }: {
  file: File; files: File[]; signal: AbortSignal; stage: Stage; quality: CadQuality;
  report: ProgressReporter; refresh(): void; streaming(value: boolean): void; syncCamera(): void;
}): Promise<{ model: ParsedModel; handle: ModelHandle }> {
  const preview: { handle?: ModelHandle; fitted?: CameraView } = {};
  const previous = stage.active;
  const previousView = stage.captureCameraView();
  try {
    const model = await parseOne(file, files, {
      renderer: stage.renderer, quality, optimizeCadForViewer: true, signal,
      report,
      onCadParts(partial, added) {
        if (!preview.handle) {
          preview.handle = stage.addModel(partial, file.name, true);
          stage.setBytes(preview.handle.id, file.size);
          stage.fitToActive();
          preview.fitted = stage.captureCameraView();
          streaming(true);
        } else {
          const handle = preview.handle;
          const before = handle.box;
          stage.appendCadParts(handle, added);
          if (preview.fitted && stage.active === handle && !before.containsBox(handle.box)) {
            const last = preview.fitted;
            const camera = stage.camera;
            const unchanged = camera.position.distanceToSquared(last.position) < 1e-10 &&
              Math.abs(camera.quaternion.dot(last.rotation)) > 1 - 1e-10 && camera.zoom === last.zoom &&
              stage.projectionKind === last.projection;
            if (unchanged) {
              stage.fitToActive();
              preview.fitted = stage.captureCameraView();
            } else preview.fitted = undefined;
          }
        }
        refresh();
      }
    });
    if (signal.aborted) {
      if (!preview.handle) disposeObject(model.root);
      signal.throwIfAborted();
    }
    if (preview.handle) {
      stage.finishCadImport(preview.handle);
      return { model, handle: preview.handle };
    }
    const handle = stage.addModel(model, file.name);
    stage.setBytes(handle.id, file.size);
    stage.fitToActive();
    return { model, handle };
  } catch (error) {
    if (preview.handle && stage.modelList.includes(preview.handle)) {
      const wasActive = stage.active === preview.handle;
      stage.removeModel(preview.handle.id);
      if (wasActive) {
        if (previous && stage.modelList.includes(previous)) stage.setActive(previous.id);
        stage.restoreCameraView(previousView);
        syncCamera();
      }
    }
    throw error;
  } finally {
    streaming(false);
  }
}
