import { bindCanvasClick } from "../picking/canvasSelection";

export type InspectionTool = "select" | "distance" | "angle" | "pressure" | "section" | "edge" | "planes";
type PickRequest = { snap?: boolean; exact?: boolean; inspect?: boolean; triangle?: boolean; includeEdges?: boolean };

type InspectionPort<Hit> = {
  activeId(): string | null;
  tool(): InspectionTool;
  canPick(): boolean;
  snap(): boolean;
  pick(x: number, y: number, options: PickRequest): Promise<Hit | null>;
  accept(tool: InspectionTool, hit: Hit | null, extend: boolean): void;
};

/** @entry Deliver ruler/angle anchors in click order. Selection and scalar probes prefer the latest click. */
export function bindInspectionInput<Hit>(canvas: HTMLCanvasElement, port: InspectionPort<Hit>): () => void {
  let generation = 0;
  let latest = 0;
  let queue = Promise.resolve();
  bindCanvasClick(canvas, (event) => {
    const model = port.activeId();
    if (model === null || !port.canPick()) return Promise.resolve();
    const tool = port.tool();
    const epoch = generation;
    const click = ++latest;
    const ordered = tool === "distance" || tool === "angle" || tool === "select" || tool === "planes";
    const extend = event.shiftKey || event.metaKey || event.ctrlKey;
    const current = () => epoch === generation && model === port.activeId() && tool === port.tool() &&
      port.canPick() && (ordered || click === latest);
    const options = tool === "pressure" || tool === "section" || tool === "planes" ? { exact: true, triangle: true }
      : tool === "edge" ? { exact: true, includeEdges: true }
      : tool === "select" ? { inspect: !extend } : { exact: true, snap: port.snap() };
    const next = queue.then(async () => {
      if (!current()) return;
      const hit = await port.pick(event.clientX, event.clientY, options);
      if (current()) port.accept(tool, hit, extend);
    });
    queue = next.catch(() => {}); // A failed read must not block subsequent requests.
    return next;
  });
  return () => { generation++; queue = Promise.resolve(); };
}
