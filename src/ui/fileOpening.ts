import { type ModelHandle, type Stage } from "../viewer";
import { ACCEPTED_EXTENSIONS, primaryFiles, type CadQuality } from "../loaders/cpu";
import { describeError } from "../loaders";

type FileOpeningHost = {
  stage: Stage;
  quality(): CadQuality;
  setStatus(text: string): void;
  toast(text: string, kind: "warn" | "info" | "error", duration?: number): void;
  showProgress(label: string, ratio: number | null): void;
  hideProgress(): void;
  streaming(value: boolean): void;
  syncCamera(): void;
  bindFile(handle: ModelHandle, files: readonly File[], variant: string): void;
  opened(): void;
  onEdgeProgress(done: number, total: number): void;
};

/** @entry Own the pending import until completion or explicit cancellation. */
export function createFileOpening(host: FileOpeningHost) {
  const { stage, toast, setStatus, showProgress } = host;
  const loader = stage.models;
  let pending: ReturnType<typeof loader.load> | undefined;

  async function openFiles(files: File[]): Promise<void> {
    if (pending) {
      toast("上一个文件还在解析，稍等一下…", "warn");
      return;
    }
    const primaries = primaryFiles(files);
    if (primaries.length === 0) {
      toast(`没识别到模型文件，支持：${ACCEPTED_EXTENSIONS.join(" ")}`, "error", 7000);
      return;
    }

    const quality = host.quality();
    setStatus("解析中…");
    let opened = 0;
    const notes: string[] = [];
    try {
      pending = loader.load(files, {
        quality,
        onEdgeProgress: host.onEdgeProgress,
        optimizeCadForViewer: true,
        onFileStart: file => showProgress(`读取 ${file.name}`, null),
        onProgress: ({ label, ratio, file }) => showProgress(`${file.name} · ${label}`, ratio),
        onStreaming: host.streaming,
        onModel: ({ model, handle, file }) => {
          const companions = model.format === "obj" || model.format === "gltf"
            ? files.filter(other => !primaries.includes(other)).sort((a, b) => a.name.localeCompare(b.name))
            : [];
          const cad = model.format === "step" || model.format === "iges" || model.format === "brep";
          host.bindFile(handle, [file, ...companions], cad ? `${model.format}:${quality}:${import.meta.env.MZ_CAD_REVISION}` : model.format);
          opened += 1;
          notes.push(...model.warnings);
        }
      });
      await pending.result;
      if (opened > 0) {
        host.opened();
        const summary = opened === 1 ? `已打开 ${primaries[0].name}` : `已打开 ${opened} 个模型`;
        toast(notes.length === 0 ? summary : `${summary} · ${notes.join(" · ")}`, notes.length === 0 ? "info" : "warn", notes.length === 0 ? 4000 : 9000);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        toast("已取消", "warn");
      } else {
        const message = describeError(error);
        toast(`打开失败：${message}`, "error", 9000);
        setStatus("打开失败");
      }
    } finally {
      pending = undefined;
      host.hideProgress();
      host.syncCamera();
    }
  }

  return { openFiles, cancel: () => pending?.cancel(), get busy() { return pending !== undefined; } };
}
