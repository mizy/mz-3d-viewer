import type { ModelViewer } from "../../src/lib";
import { createEventEmitter } from "../../src/viewer/stageEvents";

const events = createEventEmitter<{ render: []; changed: [id: string, active: boolean] }>();
events.on("changed", (id, active) => active && id.toUpperCase());
events.fire("changed", "A", true);
events.fire("render");
// @ts-expect-error The payload must match the named event.
events.fire("changed", false);
// @ts-expect-error Render is a zero-argument event.
events.fire("render", "A");
// @ts-expect-error A different event cannot reuse an incompatible listener.
events.on("changed", (id: number) => id);

declare const viewer: ModelViewer;
viewer.stage.on("activeModelChanged", id => id?.toUpperCase());
const ratio: number = viewer.stage.sections[0].ratio;
viewer.stage.section.cuts.some(cut => cut.ratio === ratio);
viewer.stage.camera.position.length();
viewer.models.load([]).on("progress", info => info.file.name);
viewer.models.load([], { companions: [] });
viewer.stage.view.setController("orbit");
viewer.stage.selection.pick(0, 0, { exact: true });
// @ts-expect-error Only the owner publishes frame events.
viewer.stage.fire("render");
// @ts-expect-error The viewer only accepts known notifications.
viewer.stage.on("rendered", () => {});
