import { convertLength, type MeasurementUnit } from "../data/catalog/units";
import { checkablePart, inspectAssembledPart, inspectPart } from "../renderer/geometry/geometryCheckInput";
import type { GeometryCheckReply, GeometryCheckRequest, MeshHealth, PartGap } from "../renderer/geometry/geometryCheckProtocol";
import type { Stage } from "../viewer/stage";

/** @entry Inspect geometry on demand. Each request owns its copied mesh buffers and worker. */
export function createGeometryChecks(stage: Stage, readUnit: () => MeasurementUnit, refreshModel: () => void) {
  const scan = document.querySelector<HTMLButtonElement>("#scanGeometryBtn")!;
  const compare = document.querySelector<HTMLButtonElement>("#checkGapBtn")!;
  const cancel = document.querySelector<HTMLButtonElement>("#cancelGeometryCheck")!;
  const status = document.getElementById("geometryCheckStatus")!;
  const issue = document.querySelector<HTMLSelectElement>("#geometryIssuePart")!;
  const groups = document.querySelector<HTMLSelectElement>("#autoFaceGroup")!;
  const reading = document.getElementById("partGapReading")!;
  const limit = document.querySelector<HTMLInputElement>("#partGapLimit")!;
  const limitUnit = document.getElementById("partGapLimitUnit")!;
  const panel = document.getElementById("geometryCheckPanel") as HTMLDetailsElement;
  const overlay = document.querySelector<SVGSVGElement>("#partGapOverlay")!;
  const segment = overlay.querySelector("line")!;
  const dots = overlay.querySelectorAll("circle");
  const format = new Intl.NumberFormat("zh-CN", { maximumSignificantDigits: 6 });
  let worker: Worker | null = null;
  let source: string | null = null;
  let results: MeshHealth[] = [];
  let shownPart: number | null = null;
  let activeGroups: number[][] | undefined;
  let pair: { indices: readonly [number, number]; result: PartGap } | null = null;

  function note(message: string): void { status.textContent = message; status.hidden = !message; }
  function stop(): void { worker?.terminate(); worker = null; }
  const selected = () => [...(stage.active?.selectedParts ?? [])].sort((a, b) => a - b);

  function render(): void {
    const model = stage.active;
    const key = model ? `${model.id}:${model.sourceUnit.mmPerUnit}` : null;
    if (source !== key) {
      source = key;
      stop();
      results = [];
      pair = null;
      issue.replaceChildren();
      issue.parentElement!.hidden = true;
      limit.value = "";
      note("");
    }
    const picks = selected();
    scan.disabled = !model || model.loading || worker !== null;
    compare.disabled = scan.disabled || picks.length !== 2 || !picks.every(index => checkablePart(model!.parts[index]));
    cancel.hidden = worker === null;
    const part = model?.selectedPart ?? null;
    const available = results.find(item => item.part === part)?.groups;
    if (shownPart !== part || available !== activeGroups) {
      shownPart = part;
      activeGroups = available;
      stage.showAutoFaceGroup(-1, []);
      groups.replaceChildren(new Option("选择面组", ""), ...(available ?? []).map((faces, i) =>
        new Option(`组 ${i + 1} · ${faces.length} 面`, String(i))));
      groups.parentElement!.hidden = !available?.length;
    }
    if (pair && (picks.length !== 2 || picks[0] !== pair.indices[0] || picks[1] !== pair.indices[1])) pair = null;
    renderReading();
  }

  function renderReading(): void {
    const model = stage.active;
    const result = pair?.result;
    const unit = model?.sourceUnit.mmPerUnit == null ? "文件单位" : readUnit();
    const distance = result && (unit === "文件单位" ? result.distance : convertLength(result.distance, unit));
    const labels = { clear: "", contact: "接触", interference: "检测到网格干涉", surface: "表面接触或相交" };
    const failed = result?.relation === "clear" && result.distance < limit.valueAsNumber;
    const label = !result ? "" : result.relation === "clear"
      ? `最小间隙 ${format.format(distance ?? 0)} ${unit}${failed ? " · 低于允许间隙" : ""}` : labels[result.relation];
    const inputUnit = unit === "文件单位" ? "（文件单位）" : "（mm）";
    if (limitUnit.textContent !== inputUnit) limitUnit.textContent = inputUnit;
    limit.parentElement!.hidden = result?.relation !== "clear";
    if (reading.textContent !== label) reading.textContent = label;
    reading.hidden = !label;
    const points = pair && model && model.explode === 0 && result?.relation === "clear" && result.points.map((localPoint, i) =>
      stage.locateAnchor({ modelId: model.id, partIndex: pair!.indices[i], localPoint })?.ndc);
    if (!points || !points[0] || !points[1]) { overlay.setAttribute("hidden", ""); return; }
    overlay.removeAttribute("hidden");
    const x = (i: 0 | 1) => String((1 + points[i]![0]) * overlay.clientWidth / 2);
    const y = (i: 0 | 1) => String((1 - points[i]![1]) * overlay.clientHeight / 2);
    for (const i of [0, 1] as const) {
      dots[i].setAttribute("cx", x(i)); dots[i].setAttribute("cy", y(i));
      segment.setAttribute(`x${i + 1}`, x(i)); segment.setAttribute(`y${i + 1}`, y(i));
    }
  }

  function run(request: GeometryCheckRequest, pairIndices?: readonly [number, number]): void {
    stop();
    let job: Worker;
    try { job = new Worker(new URL("../renderer/geometry/geometryCheck.worker.ts", import.meta.url), { type: "module" }); }
    catch { note("无法启动几何检查，可重试"); return; }
    worker = job;
    const finish = (reply: GeometryCheckReply) => {
      if (worker !== job) return;
      stop();
      if (reply.type === "scan") showScan(reply.parts);
      else if (reply.type === "gap" && pairIndices) {
        pair = { indices: pairIndices, result: reply.result };
        note("按原装配姿态的网格计算");
      } else if (reply.type === "error") note(reply.message);
      render();
    };
    job.onmessage = ({ data }: MessageEvent<GeometryCheckReply>) => finish(data);
    const fail = () => finish({ type: "error", message: "几何检查失败，可重试" });
    job.onerror = fail;
    job.onmessageerror = fail;
    const buffers = request.meshes.flatMap(mesh => mesh.indices ? [mesh.positions.buffer, mesh.indices.buffer] : [mesh.positions.buffer]);
    try { job.postMessage(request, buffers); }
    catch { fail(); }
    render();
  }

  function showScan(parts: MeshHealth[]): void {
    results = parts;
    const model = stage.active;
    const count = (key: "open" | "nonManifold" | "winding" | "degenerate") => parts.reduce((sum, part) => sum + part[key], 0);
    const found = parts.filter(part => part.open || part.nonManifold || part.winding || part.degenerate);
    issue.replaceChildren(new Option("选择部件", ""), ...found.map(part =>
      new Option(model?.parts[part.part].mesh.name || `部件 ${part.part + 1}`, String(part.part))));
    issue.parentElement!.hidden = !found.length;
    const skipped = (model?.parts.length ?? parts.length) - parts.length;
    note(`网格体检 · 开放边 ${count("open")} · 非流形边 ${count("nonManifold")} · 反向接缝 ${count("winding")} · 退化三角形 ${count("degenerate")}${skipped ? ` · 跳过 ${skipped} 件` : ""}`);
  }

  scan.onclick = () => {
    const model = stage.active;
    if (!model) return;
    const meshes = model.parts.flatMap((part, i) => checkablePart(part) ? [inspectPart(i, part, model.data.parts[i])] : []);
    if (!meshes.length) { note("当前模型无可检查的静态三角网格"); return; }
    note("正在扫描几何…");
    run({ type: "scan", meshes });
  };
  compare.onclick = () => {
    const model = stage.active, indices = selected();
    if (!model || indices.length !== 2) return;
    const [a, b] = indices;
    if (!checkablePart(model.parts[a]) || !checkablePart(model.parts[b])) return;
    pair = null;
    note("正在检查装配间隙…");
    run({ type: "gap", meshes: [inspectAssembledPart(a, model.parts[a]), inspectAssembledPart(b, model.parts[b])] }, [a, b]);
  };
  cancel.onclick = () => { stop(); note("已取消几何检查"); render(); };
  limit.addEventListener("input", renderReading);
  panel.addEventListener("toggle", () => { if (panel.open) render(); });
  issue.onchange = () => {
    if (issue.value === "") return;
    const part = Number(issue.value);
    stage.selectPart(part);
    stage.fitToPart(part);
    refreshModel();
  };
  groups.onchange = () => stage.showAutoFaceGroup(shownPart ?? -1, groups.value === "" ? [] : activeGroups?.[Number(groups.value)] ?? []);
  return { render, renderReading };
}
