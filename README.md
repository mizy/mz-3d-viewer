# mz-3d-viewer

Open local CAD assemblies, mesh files and surface-pressure results in a WebGPU viewer. The app runs entirely in the browser and can be installed for offline use. [Open the viewer](https://mizy.github.io/mz-3d-viewer/)

## Start here

| I want to… | Start with | Expected result |
| --- | --- | --- |
| Render a volume with a model | Select 查看 WebGPU 涡环 or 场景设置 → 体渲染. | Switch between Gaussian splatting and ray marching with shared time, density, camera, depth and clipping. |
| Compare volume rendering | Select 查看体渲染对比 on the start screen. | A WebGL 2 comparison of ray marching and Gaussian splatting on synthetic vortex rings. The example runs separately from the CAD scene and requires no input file. |
| View a model | Open or drop STL, OBJ, glTF/GLB, 3MF, STEP, IGES or BREP files. Drop companion textures, MTL or BIN files together. | A pickable model with units and a parts panel. [Viewer controls](#viewer-controls) |
| Read arrays or sample a pressure field | Use `readSurfaceData(file)` from the browser SDK's `./data` entry. | A CPU dataset usable without Three or WebGPU. [Pressure example](#cpu-data-rendering-and-interaction) |
| Embed the viewer | Call `createModelViewer(canvas)`, then `viewer.load(files)`. | A WebGPU viewport owned by your app. [Package setup](#use-it-as-a-package) |
| Change or test the code | Start at `src/main.ts` for the app and `src/lib/` for the SDK. | Find the owning module and its acceptance check. [Architecture](https://github.com/mizy/mz-3d-viewer/blob/main/docs/architecture.md) · [Repository instructions](https://github.com/mizy/mz-3d-viewer/blob/main/AGENTS.md) |
| Check a browser-specific feature | Look up its implementation, fallback and acceptance test. | [Web platform support](https://github.com/mizy/mz-3d-viewer/blob/main/docs/architecture.md#web-platform-support) |

### Agent skill

The repository and SDK tarball both include the [`mz-3d-viewer` skill](.agents/skills/mz-3d-viewer/SKILL.md). The web app also advertises the same Markdown through its HTML `link[rel="help"][type="text/markdown"]`. From a checkout, invoke `$mz-3d-viewer` in a skill-aware agent. For example, ask “Use $mz-3d-viewer to read the bundled pressure plate at the centre and report the value and unit.”

To use a skill-bearing SDK release in another project, run the following from that project after [installing the package](#use-it-as-a-package). Refresh the copy when upgrading the SDK.

```sh
mkdir -p .agents/skills
cp -R node_modules/@mizy/mz-3d-viewer/.agents/skills/mz-3d-viewer .agents/skills/
```

When `document.modelContext.registerTool` is available, the app also registers two read-only WebMCP tools.
`mz_model_info({ offset: 0 })` returns the active model ID, units, pressure range and a page of parts.
Pass that ID to `mz_probe_pressure({ modelId, part: 0, triangle: 0, point: [0, 0, 0] })` for the sample plate.
Coordinates are part-local and must lie on the specified source triangle. Agents using other browsers can use the same CPU SDK and skill.

## Run it

The repository CI uses Node 24 and pnpm 12.18.0. For local browser checks, use Chrome with an available WebGPU adapter.

```bash
pnpm install --frozen-lockfile
pnpm dev              # http://localhost:8899
pnpm storybook        # Storybook at http://localhost:6006 (rendering + package API stories)
pnpm build:storybook  # static Storybook into storybook-static/
pnpm verify:storybook # exercise Controls against the running Storybook
pnpm build            # vite build + dist/sw.js (precache manifest + build hash)
pnpm serve:dist       # serve dist/ exactly like GitHub Pages (static, cache-control: max-age=600)
pnpm build:geometry   # optional, only after editing rust/geometry (wasm32-unknown-unknown)
pnpm build:pkg        # library build: dist-lib/ (ESM + .d.ts + prism/ assets)
pnpm verify:package   # drives dist-lib through STEP / 3MF / STL in real Chrome
pnpm verify           # built-site acceptance run in real Chrome
pnpm verify:depth     # occlusion and picking on faces 0.01 mm apart during zoom
pnpm verify:section     # section contours, material caps, source picks and offline support
pnpm verify:selection-tools # desktop-style rectangular and overlapping part selection
pnpm verify:preprocessing # multi-select, oriented CAD sections and saved offline inspection views
pnpm verify:explode        # fixed anchor, cover travel and array alignment
pnpm verify:geometry-checks --url=http://localhost:8901/ # offline health, auto groups and part clearance
pnpm verify:entities  # assembly hierarchy and right-click visibility on STEP and STL
pnpm verify:tools     # touch, NavCube and explode checks against the running dev server
pnpm verify:measure-features # CAD edges and planar measurements against analytic dimensions
pnpm verify:inspection # canvas picking, cursor zoom, measurement and clipping
pnpm verify:printability # cube volume, thin-wall grading, orientation advice and screenshot
pnpm verify:navigation # cursor anchoring through a held drag, wheel and continued drag
pnpm verify:loading   # import resources, cancellation, edge workers and idle rendering
pnpm verify:geometry http://localhost:8901/ # indexed GLB, shared buffers, points, Gaussian pages and streams
pnpm verify:rendering   # WebGPU volume, opaque depth, clipping, FSR1 and TAAU
pnpm verify:volume http://localhost:8901/ # volume controls and Gaussian switching
pnpm verify:performance # dynamic graphics profiles, named views and WebGPU draw comparison
pnpm verify:large-step  # STEP batching, picking and same-tab reopen performance
pnpm verify:pressure    # pressure colors and probe readings against a running app
pnpm verify:launch    # OS file-handle launches and failure handling against a running site
pnpm samples:3mf      # regenerate the committed 3MF samples (millimetre + inch)
pnpm typecheck
```

`pnpm verify` starts its own server for the built site. It serves the build at a
sub-path (`/mz-3d-viewer/`) so the GitHub Pages layout is what gets tested. Flags: `--headless`,
`--base=/`.

## Storybook

`pnpm storybook` runs a vanilla HTML/Vite Storybook that exercises the same source the app and the
package ship. Sample files are served from `/samples/`, the Prism worker/wasm from `/prism/`,
so no build step is needed for the rendering and API stories:

- **Viewer/Rendering** — `createModelViewer` on real sample files, then display styles, section
  cuts, explode, projection/views, grid/environment
  and material presets on the procedural assembly. The badge shows the backend that actually started.
- **Viewer/Transparency → Alpha Layers** — compare forward and reversed triangle submission on the
  same geometry in `weighted` and `sorted` modes. Controls also expose an opaque blocker, selection,
  clipping, X-ray and scene presets. **Layered Glass** shows native transmission over colored targets
  and the baked floor. Both stories report the render path used for the frame.
- **Package/API** — `detectFormat` / `ACCEPTED_EXTENSIONS` / exports table, `parseModel` with progress
  and quality presets, `parseFiles` with OBJ companion files, `configureCadAssets`, and aborting a
  running STEP parse.
- **Package/Built dist-lib** — loads the published `dist-lib/index.js` itself through Vite, so its
  bare `three` imports resolve like a consumer's bundle. Run `pnpm build:pkg` before opening this
  story (and restart Storybook if `dist-lib/` was created after it started); without it the story
  prints the build hint instead of breaking the preview.

Stories create and dispose a real renderer on mount/unmount; controls re-create the viewer with the
new arguments. The viewer requires a working WebGPU adapter.

## Use it as a package

Authenticate to GitHub Packages with a personal access token (classic) with `read:packages`.
Use your own GitHub username and enter the token as the password when prompted.

```sh
npm login --scope=@mizy --registry=https://npm.pkg.github.com --auth-type=legacy
pnpm add @mizy/mz-3d-viewer
```

The same source ships two ways: the app (`pnpm build` → `dist/`) and a library (`pnpm build:pkg` →
`dist-lib/`). The library exports the parsers, an embeddable viewer, and the switch for where the
Prism assets live. `createModelViewer` rejects with `WebGPUUnavailableError` if the renderer
cannot start. The parsing APIs do not initialize a renderer.

### Migrating from 1.x to 2.0.0

CAD now uses Prism. Replace 1.x asset imports with `@mizy/mz-3d-viewer/prism/*` and
remove any copy rules for the old directory. If the package is served intact, the
worker resolves next to the module and needs no configuration.

For a bundled app, copy the entire `node_modules/@mizy/mz-3d-viewer/dist-lib/prism/`
directory to a public path such as `/static/mz-prism/`. Deploy the worker, helpers
and Wasm together from the same package version. Set the path once before creating
the viewer or reading CAD data.

```ts
import { configureCadAssets } from "@mizy/mz-3d-viewer";

configureCadAssets({ baseUrl: "/static/mz-prism/" });
```

### Viewer and parser usage

```ts
import { createModelViewer } from "@mizy/mz-3d-viewer";

const viewer = await createModelViewer(canvas, { quality: "standard", edges: true });
await viewer.load(fileInput.files[0]);   // STEP / IGES / BREP / 3MF / STL / OBJ / glTF
```

For the synthetic vortex demo, use the same canvas as the model. Placement uses scene coordinates.
Without a model, call `viewer.stage.view.fit(false)` after the field is ready.

```ts
await viewer.volume.showVortex({ center: [0, 0, 0], size: 2, method: "gaussian" });
viewer.stage.view.fit(false);
viewer.volume.setMethod("ray-marching");
viewer.volume.setDensity(0.8);
viewer.volume.setPlaying(true);
viewer.stage.view.setReconstruction("auto"); // auto, native, fsr1 or taau
```

Use `viewer.volume.setVisible(false)` to pause drawing and retain the field.
`viewer.volume.clear()` cancels generation and frees the field. `viewer.clear()` removes models, external geometry pages and the field.
The demo uses generated vortex rings. It does not import external Gaussian or CFD volume files.

For decoded geometry in scene coordinates, add a single page or a function that returns an async iterable of pages.
Use `viewer.load(file)` when you need a model tree, materials, picking or measurements.

```ts
const cloud = viewer.geometry.add({
  kind: "points",
  bounds: [-1, -1, -1, 1, 1, 1],
  positions: Float32Array.of(-1, 0, 0, 0, 0, 0, 1, 0, 0)
});
await cloud.ready;
viewer.stage.view.fit(false);
cloud.setVisible(false);
cloud.dispose();
```

Bounds contain the XYZ minimum followed by the XYZ maximum and must cover the entire page.
The other page kinds are `mesh` with an existing scene-space `SurfaceCluster` and `gaussian` with up to 4096 kernels per page.
Pack `kernels` as a Float32Array of center XYZ, radial sigma, unit axis XYZ, axial sigma, linear RGB and extinction.
For a stream, pass `viewer.geometry.add(signal => decodedPages(signal))`. Keep the borrowed arrays immutable.
The handle's `ready` promise settles when the producer finishes. Dispose the handle to cancel a pending stream and release its pages.
Hiding a stream pauses further pulls. See the [geometry contracts and limits](docs/architecture.md#扩展统一几何层p4).

Drag with the left mouse button from a model surface to rotate around the pressed point. The viewer
draws a small crosshair at the rotation centre in the canvas.

To update an overlay after each draw, call `viewer.stage.on("render", drawOverlay)`.
Pass the same function to `viewer.stage.off("render", drawOverlay)` to stop listening.
Each stage fires its own render events and clears its listeners on disposal. A listener that
throws is reported without preventing the remaining listeners from running.

For progress and cancellation, start a task instead of awaiting `viewer.load()` directly.
Both APIs use the same loader. The task accepts a single File or a File array.

```ts
const task = viewer.models.load(Array.from(fileInput.files ?? []), { quality: "standard" });
task.on("progress", ({ file, label }) => console.log(file.name, label));
task.on("preview", handle => console.log("Preview", handle.id));
await task.result;

viewer.stage.parts.hide(0);
viewer.commands.undo();
viewer.commands.redo();
```

Call `task.cancel()` to abort only this task. Its result rejects with an AbortError.
An unfinished preview is removed. Files already imported in the batch stay in the scene.
`viewer.clear()` cancels all tasks and removes the models. `viewer.dispose()` also releases
the observer, listeners and stage. Use `task.off(event, listener)` to unsubscribe early.
`viewer.load()` and `viewer.models.load()` also accept external files through `companions`.

```ts
await viewer.load(meshFile, { companions: [materialFile, textureFile] });
```

Stage groups its API under `models`, `parts`, `materials`, `section`, `view` and `selection`.
These groups are the canonical application API. Existing flat methods, the Three.js camera and
the `stage.sections` array remain as a compatibility layer. Use the grouped setters for undoable
visibility, material, source unit and section edits.
The app also records explosion adjustments and inspection view recalls. History keeps up
to 100 edits, targets the original model and removes affected entries when a model is
removed. Hover, camera movement and file imports stay outside history. In the app use
Ctrl/Cmd+Z to undo and Ctrl/Cmd+Shift+Z or Ctrl+Y to redo.

Headless, when the geometry only has to land in your own scene:

```ts
import { parseModel } from "@mizy/mz-3d-viewer";

const { root, sourceUnit, warnings } = await parseModel(file, { quality: "fine" });
// sourceUnit.mmPerUnit is 1 for STEP/IGES, the declared factor for 3MF, null when unknown.
scene.add(root);
```

- `three` is a peer dependency for the viewer. The CAD edge worker derives boundaries from source face ranges. The Three.js license ships in `dist-lib/LICENSE.three.txt`.
- Exports: `parseModel`, `parseFiles`, `detectFormat`, `ACCEPTED_EXTENSIONS`, `CAD_QUALITY_PRESETS`,
  `configureCadAssets`, `createModelViewer`, `analyzePrintability`, plus the `ParsedModel`,
  `ProgressReporter`, `DisplayStyle`, `CadQuality`, `PrintabilityReport`, `PrintabilityParams`
  and related printability types.

Headless printability analysis takes a merged mesh and returns the same report the panel exports:

```ts
import { analyzePrintability, DEFAULT_PRINTABILITY_PARAMS } from "@mizy/mz-3d-viewer";

const report = analyzePrintability({
  mesh: { positions, index },          // world-space, millimetres
  params: { ...DEFAULT_PRINTABILITY_PARAMS, voxelSizeMm: 0.6 },
  source: { name: "bracket.stl", format: "stl", objectCount: 1, mmPerUnit: 1 }
});
console.log(report.grade, report.thickness.minThicknessMm, report.orientation.recommended);
```

## Open models from Finder

Install the viewer with Chrome or Edge. In Finder, select a `.stl`, `.step` or `.stp` file,
choose **Get Info → Open with → 3D 查看器 → Change All**, and confirm. Repeat for each file
type if needed. The browser may ask for permission the first time it opens a file. If the app
was installed before this support was available, update or reinstall it if it is not offered
as an opener. Safari web apps do not currently support this file-handling API.

## Viewer controls

The canvas always fills the screen, including while a panel is open. The floating dock keeps the
current display mode, picking mode, Fit and Tools within reach. Tools opens Parts, Material, Explode, Measure or Scene Settings.
On phones, Scene Settings opens as a bottom sheet (swipe the heading down to close).

- **NavCube:** tap a face, beveled edge or corner for one of 26 view directions. Each bevel is a single target. Drag to rotate directly. Reduced-motion preferences skip the transition. Keyboard: arrows rotate, 1–6 select front/back/left/right/top/bottom, Home selects isometric.
- **Axis triad:** the cube carries the axes itself — the three edges of the corner nearest the eye turn into X/Y/Z (red/green/blue, letters at the tips) and swap corner as the camera turns. A face-on view collapses whichever axis points at you into a dot, and the cube's own white edges are what the coloured arms land on: the overlay is projected with the same CSS perspective the cube is drawn with, so they coincide exactly and no second GPU canvas is needed.
- **Projection:** use 正交 (Orthographic) or 透视 (Perspective) under the NavCube. Orthographic keeps parallel geometry parallel. The switch preserves the camera pose and the scale at the focal point, and the choice is remembered across reloads.
- **Camera model:** the sidebar picks between 轨道 Orbit (target-locked, poles clamped), 旋转球 Arcball (no polar clamp, unlimited flipping) and 轨迹球 Trackball (free rolling, closest to a traditional CAD feel). All three work in either projection and share framing, section, NavCube and screenshot behaviour; the choice is remembered too.
- **Named views:** under 场景设置 → 视角操作, save an inspection view with its camera, part selection, visibility, transparency, exploded state and section planes. Reopen the same local file at the same CAD precision to recover its views. Use 仅恢复选集 to recall only the named selection.
- **Wheel zoom:** point at a detail and scroll to enlarge or reduce it. The detail stays under the pointer in both projections, with Orbit, Arcball and Trackball. Wheel zoom also works while holding the left button to rotate.
- **Cursor pivot:** pressing the left button on a part makes the point under the cursor the centre of the next rotation, so the part stays put while the rest swings — UVF's cursor point. Pressing empty space, the NavCube, or a framing action goes back to the framed centre. The camera is not moved when the pivot changes: the host re-expresses whatever the controller rotated as a rotation about that point, which is why a press never shifts the image. A crosshair is drawn into the canvas at the rotation centre and clears shortly after release.
- **Right-click menu:** right-click a surface to fit, hide or isolate the part under the pointer or hide its model. With a part selected, right-click empty canvas to hide or isolate the selection within its model. Use Show All to restore visibility across the scene. The menu opens on right-button release so a right-drag still pans the camera.
- **Home:** the MZ logo (top-left) clears the scene and returns to the landing state in place, without a reload; the anchor keeps its `href`, so ⌘/middle click still opens a clean copy. It carries a full 44px target with hover feedback.
- **Grid:** off on first load. The sidebar switch or `g` turns the floor grid on.
- **Scene presets:** choose a dark studio, bright studio, glass showcase, baked lighting or technical lighting under Scene Settings → Display. The studios use local procedural HDR lighting. The glass and baked presets add a floor with a precomputed irradiance light map on a second UV channel. The floor stays outside model picking and framing. The environment switch controls reflections, and the light background switch overrides the preset's background color.
- **Transparency:** Scene Settings → Graphics Performance defaults to weighted order-independent alpha blending for X-ray, ghosted parts and ordinary translucent surfaces. The viewer uses its existing sorted render path for transmission glass, incompatible blend modes or adapters without the required MRT support. Choose **原始材质** to inspect authored glTF glass or alpha while using these presets.
- **Open files:** the picker, or a drop anywhere in the window — top bar, dock and nav cube included. A file drag is announced over the whole window, cancels the browser's own "open this file" default, and closes the workspace panel so the drop target stays visible.
- **Explode:** first opening animates to 50%. CAD layouts hold a principal body in place, add spacing along thin axes, and try axis-aligned exits that preserve the separation of the other parts throughout travel. Regular arrays retain their rows and columns. Drag up to 200% or reassemble at 0%. Offsets belong to the active model, edge lines follow the parts, and dimensions retain their assembled values.
- **Display and material:** STEP and IGES models with CAD face boundaries open with Edges enabled. Tessellated mesh formats open as solid surfaces. The camera fits its depth range to the portions of model bounds inside the viewport. This preserves the depth order of closely spaced surfaces during navigation and deep zoom. Click the current mode in the dock to choose 实体, 带边线, 线框 or X 光. The same modes are available in the right-click menu and cycle with `w`. Use 拾取 to choose 面 / 边 or 部件. Edges are
  screen-space quads (`Line2NodeMaterial`), so the width slider under 边线粗细 is real CSS pixels
  (1 by default, retina-aware: the material divides by `viewport / pixelRatio` itself) rather than
  the one-pixel hairline the GPU gives `LineBasicMaterial`; a negative polygon offset puts them in
  front of the faces they belong to instead of fighting with them. CAD models open with the source's solid and face colors. Unstyled CAD surfaces use neutral gray.
  Material presets apply to the active model. Choose Original to restore source colors and textures.
  Select one part to show its imported PBR parameters in the collapsed **选中部件材质** section of the
  parts panel; the readout keeps source values while a display preset is active.
- **Picking and framing:** the picker next to the display controls switches between **面 / 边**
  and **体**. Face mode highlights one CAD face (one triangle on polygonal models) or a visible
  edge. Body mode highlights the whole part. Hover shows a thin amber outline. Selected faces and parts have a thicker blue
  outline around their visible region. Textures, part colors and pressure values stay readable inside. Clicking empty space clears
  the selection. Edge picking is available while the edge overlay is visible.
  CAD boundaries are grouped by their adjacent faces. GPU IDs and view depth drive selection, rotation and measurement.
  Double-click to frame the selected part, or press Shift+F to frame the visible scene.
- **Measurement:** use Measure for two points (distance with XYZ components) or three points (angle at the middle point). Choose 边长与圆弧 for a CAD edge or a circle with a validated mesh fit. Choose 两平面 for the normal distance or acute angle between supporting planes of planar CAD faces. Enable vertex snapping for point measurements. Distances follow the display unit when the model's scale is known. Orthographic views then show a scale bar.
- **Section:** enable one or more of X, Y and Z. Set the offset from the minimum end of the model along each axis using the slider or the displayed unit. Choose 选面建立剖面 to cut parallel to the picked CAD triangle, then enter a signed offset from the face or flip the kept side. Contour and fill modes report the active model's visible contour length and filled area. Solid caps retain through-holes. Click a cap to pick its source part and location. Inspection views retain the presentation.
- **Geometry checks:** under 场景设置 → 几何检查, scan the current tessellation for open edges, non-manifold edges, inconsistent winding and degenerate triangles. Pick an affected part to locate it. For a selected CAD part, preview automatically generated groups of connected faces with the same source color. Select two parts for minimum distance, contact or mesh interference in the original assembled pose. An optional clearance limit flags small gaps. Open meshes with zero surface distance report surface contact or intersection. The results use the current tessellation.
- **Background:** toggle a light background in the workspace when inspecting dark models.
- **Entities:** expand the source assembly tree or search by product or part name. Matching parts keep their parent chain. Repeated occurrences have separate rows and visibility. Right-click a part or assembly to hide or show it, including hidden entries. Click a part to select it or use its frame button to locate it. Shift-click in the viewport or the tree to toggle whole parts in a selection. The tree’s 多选 button also supports touch. Hide, isolate or make the selected parts semi-transparent as a group. Choose 框选 in the parts panel for a window selection. Drag left to right to contain whole parts, or right to left to select geometry that intersects the box. Hold Shift to add or Ctrl/Cmd to invert the hits. Right-click a surface and choose 选择其他部件 to list its front and occluded parts in depth order. Files without an assembly open as a flat list. Rectangle selection uses the active model and respects section planes and part visibility. The panel overlays the canvas without resizing the view.
- **On-demand rendering:** input, scene changes and incoming geometry request a frame. Inertia and transitions request frames until they settle. While idle, the camera, outline pass and Three renderer clock sleep. A hidden tab or offscreen canvas defers ordinary changes until visible again. An explicit screenshot can wake the renderer for one full-resolution frame, and simultaneous screenshots share it.
- **Graphics modes** under 场景设置 → 图形性能 apply immediately. 自动 starts each gesture at full quality. Three slow frames or three over-budget GPU samples can trigger a geometry or pixel trial. Median time must improve by at least 10% to keep each change. If a geometry trial succeeds but the scene remains slow, the viewer can also reduce internal resolution and then relax the projected error budget. A failed trial restores the last successful level. 高画质 keeps native quality. 性能优先 permits both reductions during motion. The canvas, measurements and annotations stay at the full viewport resolution. The internal scene can render at a lower resolution with FSR1 or optional TAAU for opaque meshes. CAD edges, sections, pressure fields, selection and PNG captures retain native precision. Full detail returns after about 180 ms of quiet. See the [frame budgets](docs/architecture.md#统一资源和性能预算p1) and [reconstruction modes](docs/architecture.md#原生画布和图像重建p3).
- **Cancellation:** cancelling a CAD import terminates its worker immediately. Edge calculations also run in a worker, share one pending task per model, and stop when the display mode changes.
- **Parts:** independent mesh roots from the imported hierarchy. A single-mesh STL cannot be split into semantic components. No geometry is modified or guessed apart.
- **Demo:** “体验装配示例” opens an 11-part local procedural assembly.
- **Touch:** one finger rotates, two fingers pan/pinch. Mobile rendering caps pixel density at 1.5; framing accounts for narrow viewports.

`pnpm verify:tools --url=http://localhost:8901/` can also test a running production preview.
With the original GT8 assembly available, pass `--gt8=/path/to/GT8_PRO_手机背板_白模_STP.stp` to
`pnpm verify:depth` to check the reported close-up, including the round and square camera trims, their right-click targets, and the deeply zoomed 200M lettering.
It covers four viewport sizes, actual touch events, exact reassembly under nested transforms,
edge alignment, six cube faces, single-mesh handling and console/network errors. Every camera
model gets its own pass: cube faces, the first drag after a scripted view (a controller that
rebuilds the pose from a cached matrix snaps back instead of continuing), touch rotate, pinch,
and the sidebar picks surviving a reload. Orthographic gets its own pass: the framing has to keep
its screen size, the cube faces still land exactly, and the wheel changes the zoom rather than the
camera distance. It also pins the cube's axis edges per standard view
(horizontal/vertical arms, and the axis facing the eye collapsing to a dot), checks the brand
returns to the landing state, that the floor grid starts hidden, and drops a file on the top bar,
the dock and the body to prove the browser default is cancelled everywhere.

For the real-file explosion regression, pass `--model=/path/to/assembly.step` to `verify:explode`
against the production preview. It compares assembly bounding boxes at 25%, 100% and 200%, source
array identity and exact restoration at zero, after the app and engine have been cached offline.
Pass the GT8 back assembly as `--model` to `verify:geometry-checks` to check its camera trim pair.

## 打印检查

工具栏 **工具 → 打印检查** 对当前已加载模型做一次可打印性预检：参数面板 → 结果面板 →
问题分级 → 6 向摆放对比 → 导出 JSON。分析直接复用场景里的网格，不要求再次上传文件。

![打印检查面板](outputs/screenshots/printability.png)

参数：

- **喷嘴**：挤出线宽基准。最小壁厚红/黄阈值按 4×/6× 喷嘴直径计算。
- **层高**：层数与打印时间粗估的输入。
- **材料**：PLA 1.24 / PETG 1.27 / ABS 1.04 g/cm³，用于重量估算。
- **体素**：壁厚距离场的网格边长。越小越准也越慢；超过单轴 180 或总单元 4.5M 时自动放大并标注。
- **悬垂阈值**：朝下表面与水平面的夹角超过该值才计入悬垂，默认 45°。
- **填充率**：只影响重量与时间估算，不改变几何和壁厚。

输出包含：包围盒、体积、表面积、悬垂面积占比、最小壁厚与位置、细杆/最小特征警告、
重量与时间粗估、6 个轴对齐方向的评分和推荐方向。问题分为红/黄/绿，红色代表需要先处理
（非封闭网格、明显悬垂、壁厚不足、超出 256 mm 立方构建体积等），黄色代表建议检查。

算法边界：

- **体素精度**：最小壁厚来自表面体素化 + 射线奇偶填充 + 3D 欧氏距离场 + 内法线射线。
  结果带约 ±1 个体素的量化误差；最薄处落在分辨率下限时会明确提示，需用更小体素复测。
- **多对象**：3MF / 装配体会把场景里的所有网格（包括暂时隐藏的部件）合并成一个整体分析；
  面板会写明对象数。不区分对象各自的摆放、支撑或装配间隙。
- **非流形网格**：体积按散度定理计算，壁厚依赖封闭体素填充。开放边、非流形边或朝向
  不一致会让体积、壁厚和悬垂失真；报告会先给红色拓扑问题，建议在切片器修复后复测。
- **单位**：STL 没有单位声明，默认按毫米；STEP/3MF 等已换算为毫米。源单位未知时面板会提示。
- **方向建议**：只比较 ±X/±Y/±Z 六个轴对齐方向；评分 = 悬垂占比 × 85 + 相对高度 × 15，
  不模拟支撑、桥接、回抽或真实切片路径。
- **计算位置**：分析是纯函数，运行在 Web Worker 里；面板显示阶段进度，取消会终止 worker，
  不阻塞主线程。

验收：

```bash
pnpm dev
pnpm verify:printability
```

脚本在真实 Chrome 中加载 `samples/stl/cube.stl`、`thin_box.stl`、`overhang.stl`，断言立方体
体积误差 <5%、薄壁盒产生红色壁厚问题、悬垂件的悬垂比例 >0 且推荐方向不再是默认 +Z，并写出
`outputs/screenshots/printability.png`。这三个 STL 由原 `mz-print-check` 的
`scripts/generate-samples.mjs` 程序化生成，不含第三方模型素材。

## Architecture

The six domains use three levels of ownership: domain, responsibility, implementation.
The [architecture tree](https://github.com/mizy/mz-3d-viewer/blob/main/docs/architecture.md) maps the running code to each level and lists the
allowed dependency directions. Run `pnpm verify:architecture` to check the layout and imports.
`pnpm typecheck` also runs this check.

`main.ts` and the SDK compose the same domain modules. `viewer/parseOne.ts` connects the decoders
to render adapters, `viewer/modelLoader.ts` owns progressive scene publication and rollback, and
`viewer/stage.ts` exposes scene operations to the SDK and DOM shell. The CPU-only package entry
uses the decoders directly. `window.__mzViewer` exposes the stage, capture and summary for browser
acceptance tests and local diagnostics.

## Verification

The Linux browser jobs run Chrome with SwiftShader for both WebGPU and ANGLE.
To reproduce their software rendering setup locally, run `MZ_SWIFTSHADER=1 pnpm verify --headless`
or `MZ_SWIFTSHADER=1 pnpm verify:package` after the corresponding build.

`pnpm verify` prints its check results; all of them run against a real Chrome and the built site served at
`/mz-3d-viewer/` (the Pages layout, relative asset paths and SW scope included). It covers: backend
detection, every file format, render output measured against a model-hidden baseline frame, edge /
wireframe / section / view / unit switches, model list operations, manifest + worker + cache contents,
and offline behaviour after `Network.clearBrowserCache` — the HTTP cache is wiped first on purpose,
because GitHub Pages' `cache-control: max-age=600` otherwise makes "offline" pass without a service
worker at all.

Run the same suite against the deployment: `node scripts/verify-site.mjs --url=https://mizy.github.io/mz-3d-viewer/`（远程模式自动把超时放宽 4 倍）。

`pnpm verify:loading --url=http://localhost:8901/` runs the import regressions against a built preview.
It checks external glTF BIN/PNG files, OBJ/glTF object URL cleanup, texture and ImageBitmap disposal,
immediate CAD worker cancellation, CAD-only boundary extraction and cancellation, stable entity rows, stationary rendering and simultaneous screenshot requests. The built-site
suite also seeds another app's caches and verifies that service-worker activation preserves them.

`pnpm verify:performance --url=http://localhost:8901/` checks the graphics presets, screenshot
resolution, inspection during navigation, idle restoration after touch pinch, preference persistence,
named views and automatic handling of a 288-instance assembly. It compares draw calls, rendered pixels and median
CPU render submission time over the same camera motion. Add `--model=/path/to/assembly.step` for a
local model comparison.

The viewport follows the interactive detail controls documented by [SOLIDWORKS Large Assembly Settings](https://help.solidworks.com/2025/english/SolidWorks/sldworks/r_Large_Assembly_Mode_SWassy.htm) and [xeokit FastNav](https://xeokit.github.io/xeokit-sdk/docs/class/src/plugins/FastNavPlugin/FastNavPlugin.js~FastNavPlugin.html). Separating model counts from renderer statistics follows the [Onshape Performance Panel](https://cad.onshape.com/help/Content/Home/performance_panel.htm). Camera-only bookmarks follow the orientation, zoom and projection controls in [Onshape Named Views](https://cad.onshape.com/help/Content/View/named_views.htm).

## Format notes

- **STL** — ASCII and binary, normals taken from the file when present.
- **OBJ** — drop `.obj` + `.mtl` + textures together; companion files are resolved by basename through a
  `LoadingManager` URL modifier. Without an `.mtl` the mesh still loads and a warning says so.
- **3MF** — a ZIP/OPC package read with three's bundled fflate (no extra dependency): core geometry,
  components, base materials, textures and vertex colours, plus beam lattices. The `unit` the package
  declares (or its millimetre default) is applied to the model, because three's loader only stores
  that attribute. The source-unit label distinguishes declared, default and unreadable units.
- **glTF/GLB** — Draco and meshopt decoders ship through three's `new URL(..., import.meta.url)` assets;
  KTX2 compressed textures depend on the backend supporting them and warn instead of failing the load.
  glTF's metre coordinates are converted to millimetres for the scene and dimensions.
- **STEP / IGES** — tessellated by Prism. Quality preset (快速 / 标准 / 精细) controls
  `linearDeflection`/`angularDeflection`; large assemblies want 快速. STEP/IGES output is explicitly
  millimetres. IGES coverage is partial. The [BREP subset](docs/prism-pwa.md) assumes millimetres and accepts up to 32 MiB per file. The worker reports CAD conversion and
  tessellation separately with elapsed time, plus measured progress for engine downloads and mesh packing.

## CPU data, rendering and interaction

Call this browser function with the local [pressure plate](https://github.com/mizy/mz-3d-viewer/blob/main/samples/pressure/plate.vtp) selected in a file input. With this fixture the result is `{ parts: 1, pressure: 100, unit: "Pa" }`.

```ts
import { probePressure, readSurfaceData } from "@mizy/mz-3d-viewer/data";

export async function readPlateCentre(file: File) {
  const dataset = await readSurfaceData(file);
  const part = dataset.parts[0];
  const pressure = probePressure(part, 0, [0, 0, 0]);
  return { parts: dataset.parts.length, pressure, unit: part.pressure?.unit };
}
```

The `./data` package entry exports `readSurfaceData(file)` for ASCII/binary STL, STEP, IGES, BREP and triangular pressure
VTP. It returns part-local positions, triangle indices, CAD face ranges, units, fields and warnings as
plain values and typed arrays. It can run in a browser with no WebGPU adapter or Three import map.
Treat returned arrays as read-only. A part is identified by its index within the dataset; appending a
CAD batch preserves earlier part IDs. The GPU scene borrows the STL and CAD buffers. Scene disposal releases
GPU resources separately from the bounded same-tab CPU cache. Where the device supports `primitive-index`, the pick pass reads the source triangle on the original indexed surface. Other devices use the existing detail pass.

`src/data` owns the surface catalog, model IDs, field buffers, CAD cache and face lookup.
`src/renderer` adapts datasets to Three, draws frames and supplies the GPU hit/depth service.
`src/interaction` handles pointer gestures, tool routing, hover, selection and measurement math.
`Stage` composes those owners and preserves the existing SDK camera, picking and scene API.
The OBJ/glTF/3MF import adapters still use their Three codecs for hierarchy, textures and animation.
They expose a CPU catalog of pickable part surfaces alongside the SDK's render tree.

## Pressure contours and probes

**Save screenshot** in Scene Settings exports the full-resolution pressure image with its range,
unit and current probe reading. Supported browsers draw the label with HTML-in-Canvas. Other
browsers draw the same information in Canvas 2D. The embedded SDK's `stage.captureNextFrame()`
continues to return the raw viewport for custom layouts.

Open a local `.vtp`, or use **查看压力场示例** on the landing screen. The legend shows the dataset range,
association and unit. **点选读数** probes the visible triangle. Point data uses barycentric interpolation
in part-local coordinates. Cell data uses the triangle's source cell value. Disable the probe to select
parts normally. **原始材质** restores the field after choosing a CAD material preset.

This stage supports serial VTK XML PolyData with ASCII Points and triangular Polys (connectivity and
offsets). Supply a scalar array named `Pressure` or `p` in PointData or CellData. When both are present
the reader uses PointData. Pieces must agree on association and units and share one color range.
An optional `Units` or `units` attribute labels the field; absent units appear as **文件单位**.
Pressure values are read as Float64, display positions as Float32. A scene with a visible pressure
map uses untonemapped output so captured colors agree with the legend. Binary/appended arrays, strips, volume cells
and field time series are outside this importer. The [pressure plate](https://github.com/mizy/mz-3d-viewer/blob/main/samples/pressure/plate.vtp)
is a synthetic 0–200 Pa interpolation example.

`pnpm verify:pressure --url=http://127.0.0.1:8901/ --offline` exercises visible colors and numerical
readouts, constant and negative pressure, and invalid inputs after clearing the HTTP cache.
`pnpm verify:package` also checks the CPU-only import without a renderer.

## Large STEP files

- The CAD worker reads the file locally and transfers typed geometry buffers. STEP files of at least
  64 MiB use solid and shell tessellation with the same selected tolerances. The Wasm heap can grow
  to 4 GiB as needed. Browser memory and the complexity of individual surfaces still limit import size.
- When opening these large assemblies, the app draws finished parts in batches while the worker
  tessellates the remaining parts. Visible faces are pickable during import. Selection and measurement
  anchors keep their mesh identity as more parts arrive. Cancelling removes the partial model.
  Edge extraction and explode become available once the assembly is complete.
- The app batches compatible opaque CAD parts. Prism batches up to 65,536 vertices per draw, independent of part count. Contiguous visible
  members share one draw range. When visibility has gaps, only that batch rewrites its display index.
  Highlighted members retain their original materials and face groups while their neighbors stay batched.
  Picking and measurements use the original part geometry.
- Static GLB, STL and STEP meshes draw directly. CPU range views are lazy. During reduced-quality
  navigation, eligible meshes use GPU selection between full and simplified indices for distant
  views, or Rust-generated spatial ranges and WebGPU culling for close-ups. A full-quality capture always uses the source geometry.
- Packed CAD boundaries also stay batched after hiding or isolating parts. The renderer uploads
  the visible segments when visibility changes and keeps the original part lines for picking.
- The app checks tab memory first for STEP files up to 32 MiB. Where OPFS is writable, its
  Worker also keeps one completed mesh result per viewer scope on disk (96 MiB limit). The disk key
  includes file content, precision, engine and cache format. A fresh tab can reselect the original
  file offline. An aborted replacement retains the previous entry. Missing, corrupt, evicted or
  over-quota entries fall back to local conversion. Saved inspection views reuse the same file
  fingerprint. Clearing the site's storage removes this cache.
- The CAD Worker compiles the deferred WebAssembly engine as it receives the bytes on servers
  serving `application/wasm`. It accepts a generic binary response through the buffered loader.

Run `pnpm verify:large-step --model=/path/to/assembly.step` against a running app for time to first
drawable frame, first complete frame, ready edges, reopen time and WebGPU draw counts. Add
`--check-stream --cancel-stream` for a large assembly to check picking during import and cancellation.
The built-in fixture also compares
batched and individual surfaces pixel-for-pixel and checks face selection and part visibility.
Add `--offline --model-only --single-open` and use a served production build to verify that the
same file parses after the HTTP cache has been cleared and networking disabled.
Add `--disk-reopen` to close that tab and verify OPFS restoration in a fresh one. With the built-in
fixture this also tests corruption and interrupted writes. `--measure-picks` reports first exact reads
on distinct visible parts and their expanded position bytes. Use `--legacy-picks` for the comparison.
For the 93 MiB regression, add `--member-states --save-states=/tmp/before.json` on the baseline,
then `--member-states --compare-states=/tmp/before.json` on the candidate. Keep the adjacent PNGs
with the JSON. The comparison checks geometry bytes, exact picks, hidden members, highlight images
and WebGPU draw calls in the same view.
Use `--check-edge-visibility` with a real assembly to compare visible CAD segments, screenshots
and draw calls after hiding and isolating parts. The same option on `verify:performance` compares
rotation with a part hidden, using the same resolution and camera motion for both draw paths.
The rotation benchmark reports median CPU submission time (`submitMs`) and median summed GPU render
pass time per frame (`gpuRenderMs`, null without WebGPU timestamp queries). It reads back timestamps
after each rotation. CPU and GPU work can overlap.

Use `pnpm verify:large-step --url=http://localhost:8901/ --gpu-culling` to try experimental WebGPU
frustum culling on the 96-part assembly. The compute pass trims the ends of each intact batch
and writes one indexed indirect command. The test checks identical pixels at 1×, 6× and 1×,
counting triangles only in batches submitted after Three's frustum test. Only the test reads
commands back. This test forces culling independently of the navigation budget. Use the 93 MiB model for the same zoom comparison.

See [Prism kernel updates and limitations](docs/prism-pwa.md) for the build procedure.

## Known limits

- glTF files that reference external `.bin`/textures by relative path only work when those files are
  opened together with the `.gltf` (there is no server directory to fetch siblings from).
- Units: STL and OBJ do not provide reliable source units. Their bounding boxes show file
  coordinates until the user sets a source unit for that model, which rescales its scene geometry
  and dimensions. The separate display-unit selector only changes the readout.
- Section fill uses closed contours from the source triangles. Open contours still display their intersections.
- The graphics preset changes viewport detail. For an expensive STEP tessellation, select 快速 under
  CAD 精度 before importing. Large polygon meshes still submit their original surface triangles.
- The Prism engine is a one-time download per build and is then available offline.
  The sidebar footer reports its state; on a slow link the first STEP file is slow, later ones are not.
- KTX2 texture support depends on the adapter's compressed texture capabilities.

## Deployment

`.github/workflows/deploy.yml` builds on every push to `main`, typechecks, and publishes `dist/`
through GitHub Pages (Pages source = GitHub Actions, no build output committed). Assets use relative
URLs, so the site works from `/` and from `/<repo>/` without a rebuild. The sidebar shows the build
hash; compare it with the newest commit when investigating "I still see the old version" reports —
the service worker plus Pages' fixed `cache-control: max-age=600` are the usual suspects.
Service-worker cache names include the site's scope; activation only removes older caches with that
same scope, preserving other applications hosted on the same origin.

## Package releases

[Publish npm package](.github/workflows/publish-package.yml) checks the package on pull requests and
publishes to GitHub Packages from `main` after the package checks, static tests and
Chrome WebGPU regressions pass. The largest change since the previous release wins.

| Commit message | Version increment |
| --- | --- |
| `feat!:`, another conventional subject with `!`, or a `BREAKING CHANGE:` footer | Major |
| `feat:` | Minor |
| `fix:` or `perf:` | Patch |
| Other commits, such as `docs:` and `chore:` | No release |

Scoped subjects such as `fix(loader): preserve STEP units` work too. With squash merges, use the
appropriate commit subject on the squash commit. The workflow applies the version to the tarball
and pushes `vX.Y.Z` to the exact source commit after publishing. If a run stops between those
steps, the next attempt recovers the tag using the published package before calculating a new version.

Run `node --test scripts/release-package.test.mjs` for version and publish recovery checks, or
`pnpm build:pkg && node scripts/release-package.mjs check` to build and verify the planned tarball
locally.

## License

MIT — see `LICENSE`. Bundled third-party components retain their own license terms.
Both builds include the [meshoptimizer license](public/licenses/meshoptimizer.txt)
under `licenses/meshoptimizer.txt`.
