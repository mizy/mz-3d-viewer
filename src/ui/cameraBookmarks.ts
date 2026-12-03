import type { ModelHandle, Stage } from "../viewer/stage";
import { captureInspectionView, restoreInspectionView } from "../viewer/inspectionView";
import { fingerprintInspectionFiles, readInspectionViews, saveInspectionView, removeInspectionView,
  type SavedInspectionView } from "../data/lifecycle/inspectionViews";

type ViewSource = { key: string; files: readonly File[]; fingerprint?: Promise<string | null> };
type ModelViews = { views: SavedInspectionView[]; source?: ViewSource; busy: boolean };

/** @entry Restore an inspection view or its named part selection. */
export function createCameraBookmarks(stage: Stage, onRestore: () => void) {
  const panel = document.getElementById("viewBookmarks")!;
  const form = document.getElementById("saveViewForm") as HTMLFormElement;
  const submit = form.querySelector("button")!;
  const name = document.getElementById("viewName") as HTMLInputElement;
  const actions = document.getElementById("savedViewActions")!;
  const select = document.getElementById("savedViews") as HTMLSelectElement;
  const recallSelection = document.getElementById("recallSelectionBtn") as HTMLButtonElement;
  const note = document.getElementById("viewSaveStatus")!;
  const models = new WeakMap<ModelHandle, ModelViews>();
  let shown: ModelHandle | null = null;
  let displayed: SavedInspectionView[] | undefined;

  function state(handle: ModelHandle): ModelViews {
    let entries = models.get(handle);
    if (!entries) { entries = { views: [], busy: false }; models.set(handle, entries); }
    return entries;
  }

  function render(preferred?: string): void {
    const handle = stage.active;
    const entries = handle && state(handle);
    panel.hidden = !handle;
    submit.disabled = !handle || handle.loading || !!entries?.busy;
    name.disabled = submit.disabled;
    if (shown !== handle) {
      shown = handle;
      name.value = "";
      note.textContent = "保存当前视角、部件显示和剖切。";
    }
    const views = entries ? entries.views : undefined;
    if (displayed !== views) {
      const keep = preferred ?? select.value;
      select.replaceChildren(...(views ?? []).map(entry => new Option(entry.name, entry.id, false, entry.id === keep)));
      displayed = views;
    }
    actions.hidden = !views?.length;
    select.disabled = !views?.length;
    recallSelection.hidden = !views?.some(entry => entry.id === select.value && entry.view.selected.length);
  }

  function identity(source: ViewSource): Promise<string | null> {
    return source.fingerprint ??= fingerprintInspectionFiles(source.files).catch(() => null);
  }

  function bindFile(handle: ModelHandle, files: readonly File[], variant: string): void {
    const entries = state(handle);
    const key = JSON.stringify([variant, handle.parts.length, files[0].size, files.slice(1).map(file => [file.name, file.size])]);
    const source: ViewSource = { key, files };
    entries.source = source;
    if (!readInspectionViews(key).length) return;
    entries.busy = true;
    void identity(source).then(fingerprint => {
      entries.views = fingerprint ? readInspectionViews(key).filter(entry => entry.fingerprint === fingerprint) : [];
      entries.busy = false;
      if (stage.active === handle) render();
    });
  }

  async function save(): Promise<void> {
    const handle = stage.active;
    const view = captureInspectionView(stage);
    if (!handle || !view) return;
    const entries = state(handle);
    if (entries.busy) return;
    const title = name.value.trim() || `视图 ${entries.views.length + 1}`;
    const source = entries.source;
    entries.busy = true;
    render();
    const fingerprint = source ? await identity(source) : null;
    const entry = { id: crypto.randomUUID(), name: title, fingerprint: fingerprint ?? "", view };
    const stored = !!(source && fingerprint && saveInspectionView(source.key, entry));
    entries.views = [...entries.views, entry];
    entries.busy = false;
    if (stage.active !== handle) return;
    name.value = "";
    render(entry.id);
    note.textContent = stored ? "已保存到此浏览器。" : "已保存到本次会话。";
    select.focus();
  }

  function activeEntry() {
    const handle = stage.active;
    const entries = handle && state(handle);
    const entry = entries && entries.views.find(item => item.id === select.value);
    return entries && entry && !handle.loading ? { entries, entry } : null;
  }

  form.addEventListener("submit", event => { event.preventDefault(); void save(); });
  select.addEventListener("change", () => render());
  document.getElementById("recallViewBtn")!.addEventListener("click", () => {
    const match = activeEntry();
    if (match) { restoreInspectionView(stage, match.entry.view); onRestore(); }
  });
  recallSelection.addEventListener("click", () => {
    const match = activeEntry();
    if (match) { stage.restoreInspectionSelection(match.entry.view.selected); onRestore(); }
  });
  document.getElementById("deleteViewBtn")!.addEventListener("click", () => {
    const match = activeEntry();
    if (!match) return;
    const { entries, entry } = match;
    if (entries.source && entry.fingerprint && !removeInspectionView(entries.source.key, entry.id)) {
      note.textContent = "无法更新本地存储，请稍后重试。";
      return;
    }
    entries.views = entries.views.filter(item => item !== entry);
    render();
    (actions.hidden ? name : select).focus();
  });

  return { render, bindFile };
}
