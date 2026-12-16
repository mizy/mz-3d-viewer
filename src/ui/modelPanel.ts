import { convertLength, type Stage, type MeasurementUnit } from "../viewer";

const FORMAT_TITLES: Record<string, string> = {
  vtp: "VTK PolyData",
  stl: "STL",
  obj: "OBJ",
  gltf: "glTF",
  "3mf": "3MF",
  step: "STEP",
  iges: "IGES",
  brep: "BREP"
};

type PanelOptions = {
  stage: Stage;
  modelList: HTMLUListElement;
  statsBox: HTMLDListElement;
  sourceUnitSelect: HTMLSelectElement;
  shotBtn: HTMLButtonElement;
  setStatus: (text: string) => void;
  cancel: () => void;
};

export function createModelPanel(options: PanelOptions) {
  const { stage, modelList, statsBox, sourceUnitSelect, shotBtn, setStatus, cancel } = options;

  function renderList(): void {
    modelList.replaceChildren();
    if (stage.modelList.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty";
      empty.textContent = "打开一个模型，开始探索";
      modelList.append(empty);
      shotBtn.disabled = true;
      return;
    }
    shotBtn.disabled = false;

    for (const handle of stage.modelList) {
      const item = document.createElement("li");
      item.className = handle.id === stage.active?.id ? "model-item active" : "model-item";

      const pick = document.createElement("button");
      pick.type = "button";
      pick.className = "name";
      pick.hidden = false;
      pick.style.background = "transparent";
      pick.style.border = "none";
      pick.style.color = "inherit";
      pick.style.textAlign = "left";
      pick.style.cursor = "pointer";
      pick.style.padding = "0";
      pick.title = "设为当前模型（剖面 / 视图以它为准）";
      const nameSpan = document.createElement("div");
      nameSpan.className = "name";
      nameSpan.textContent = handle.name;
      const subSpan = document.createElement("div");
      subSpan.className = "sub";
      subSpan.textContent = `${FORMAT_TITLES[handle.format] ?? handle.format} · ${handle.stats.triangles.toLocaleString()} 面`;
      pick.append(nameSpan, subSpan);
      pick.addEventListener("click", () => {
        stage.models.activate(handle.id);
      });

      const visibility = document.createElement("button");
      visibility.type = "button";
      visibility.className = "icon-btn";
      const visible = stage.models.isVisible(handle.id);
      visibility.textContent = visible ? "◉" : "◎";
      visibility.title = visible ? "隐藏" : "显示";
      visibility.addEventListener("click", () => {
        stage.models.setVisible(handle.id, !visible);
      });

      const fit = document.createElement("button");
      fit.type = "button";
      fit.className = "icon-btn";
      fit.textContent = "⤢";
      fit.title = "缩放到这个模型";
      fit.addEventListener("click", () => {
        stage.models.activate(handle.id);
        stage.view.fit();
      });

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "icon-btn";
      remove.textContent = "×";
      remove.title = "移除";
      remove.addEventListener("click", () => {
        if (handle.loading) { cancel(); return; }
        stage.models.remove(handle.id);
      });

      item.append(pick, visibility, fit, remove);
      modelList.append(item);
    }
  }

  function renderStats(unit: MeasurementUnit): void {
    statsBox.replaceChildren();
    const handle = stage.active;
    if (handle === null) {
      sourceUnitSelect.disabled = true;
      sourceUnitSelect.options[0].textContent = "选择源单位";
      sourceUnitSelect.value = "";
      setStatus("等待文件");
      addStat("状态", "等待文件");
      return;
    }
    const size = handle.stats.size;
    const manual = handle.sourceUnit.manualUnit !== undefined;
    sourceUnitSelect.disabled = handle.sourceUnit.mmPerUnit !== null && !manual;
    sourceUnitSelect.options[0].textContent = handle.sourceUnit.mmPerUnit === null ? "选择源单位" : "文件单位已确定";
    sourceUnitSelect.options[0].disabled = manual;
    sourceUnitSelect.value = handle.sourceUnit.manualUnit ?? "";
    addStat("文件", handle.name);
    addStat("格式", FORMAT_TITLES[handle.format] ?? handle.format);
    addStat("源单位", handle.sourceUnit.label);
    addStat("顶点", handle.stats.vertices.toLocaleString());
    addStat("三角面", handle.stats.triangles.toLocaleString());
    addStat("独立网格部件", String(handle.parts.length));
    const dimensions = size.toArray().map((value) =>
      (handle.sourceUnit.mmPerUnit === null ? value : convertLength(value, unit))
        .toLocaleString("zh-CN", { maximumFractionDigits: 6 })
    ).join(" × ");
    addStat("包围盒 X × Y × Z", `${dimensions} ${handle.sourceUnit.mmPerUnit === null ? "文件坐标（单位未知）" : unit}`);
    addStat("文件大小", `${(handle.bytes / 1024 / 1024).toFixed(2)} MB`);
    setStatus(`已加载 ${stage.modelList.length} 个模型`);
  }

  function addStat(label: string, value: string): void {
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = value;
    dd.title = value;
    statsBox.append(dt, dd);
  }

  return { renderList, renderStats };
}
