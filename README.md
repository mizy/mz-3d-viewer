# mz-3d-viewer

WebGPU PWA for looking at 3D models: **STL, OBJ, glTF/GLB, 3MF, STEP/IGES/BREP**.

Online: <https://mizy.github.io/mz-3d-viewer/>

Everything runs in the browser. Model files are never uploaded — there is no backend at all,
just static files, which is also what makes the offline install work.

## Run it

```bash
pnpm install
pnpm dev              # http://localhost:8899
pnpm storybook        # Storybook at http://localhost:6006 (rendering + package API stories)
pnpm build:storybook  # static Storybook into storybook-static/
pnpm verify:storybook # exercise Controls against the running Storybook
pnpm build            # vite build + dist/sw.js (precache manifest + build hash)
pnpm serve:dist       # serve dist/ exactly like GitHub Pages (static, cache-control: max-age=600)
pnpm build:pkg        # library build: dist-lib/ (ESM + .d.ts + occt/ assets)
pnpm verify:package   # drives dist-lib through STEP / 3MF / STL in real Chrome
pnpm verify           # built-site acceptance run in real Chrome
pnpm verify:tools     # touch, NavCube and explode checks against the running dev server
pnpm verify:inspection # canvas picking, measurement, scale and clipping
pnpm verify:loading   # import resources, cancellation, edge workers and idle rendering
pnpm verify:performance # dynamic graphics profiles, named views and WebGPU draw comparison
pnpm verify:large-step  # STEP batching, picking and same-tab reopen performance
pnpm verify:launch    # OS file-handle launches and failure handling against a running site
pnpm samples:3mf      # regenerate the committed 3MF samples (millimetre + inch)
pnpm typecheck
```

`pnpm verify` needs a Chrome with WebGPU (macOS/Windows Chrome 113+). It serves the build at a
sub-path (`/mz-3d-viewer/`) so the GitHub Pages layout is what gets tested. Flags: `--headless`,
`--base=/`.

## Storybook

`pnpm storybook` runs a vanilla HTML/Vite Storybook that exercises the same source the app and the
package ship. Sample files are served from `/samples/`, the OpenCascade worker/wasm from `/occt/`,
so no build step is needed for the rendering and API stories:

- **Viewer/Rendering** — `createModelViewer` on real sample files, then display styles, section
  cuts, explode, projection/views, grid/environment
  and material presets on the procedural assembly. The badge shows the backend that actually started.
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
OpenCascade assets live. `createModelViewer` rejects with `WebGPUUnavailableError` if the renderer
cannot start. The parsing APIs do not initialize a renderer.

```ts
import { configureCadAssets, createModelViewer } from "@mizy/mz-3d-viewer";

// Optional: the default is the occt/ directory shipped next to the package entry.
configureCadAssets({ baseUrl: "/static/mz-occt/" });

const viewer = await createModelViewer(canvas, { quality: "standard", edges: true });
await viewer.load(fileInput.files[0]);   // STEP / IGES / BREP / 3MF / STL / OBJ / glTF
```

Headless, when the geometry only has to land in your own scene:

```ts
import { parseModel } from "@mizy/mz-3d-viewer";

const { root, sourceUnit, warnings } = await parseModel(file, { quality: "fine" });
// sourceUnit.mmPerUnit is 1 for STEP/IGES, the declared factor for 3MF, null when unknown.
scene.add(root);
```

- `three` is a peer dependency for the viewer. The edge worker bundles the geometry code it runs
  in its own thread, and its three.js license ships in `dist-lib/LICENSE.three.txt`.
- The OpenCascade worker and Wasm ship in the tarball under
  `occt/`. If your bundler does not serve package assets, copy that directory into your static root
  and point `configureCadAssets` at it.
- Exports: `parseModel`, `parseFiles`, `detectFormat`, `ACCEPTED_EXTENSIONS`, `CAD_QUALITY_PRESETS`,
  `configureCadAssets`, `createModelViewer`, plus the `ParsedModel`, `ProgressReporter`,
  `DisplayStyle` and `CadQuality` types.

## Open models from Finder

Install the viewer with Chrome or Edge. In Finder, select a `.stl`, `.step` or `.stp` file,
choose **Get Info → Open with → 3D 查看器 → Change All**, and confirm. Repeat for each file
type if needed. The browser may ask for permission the first time it opens a file. If the app
was installed before this support was available, update or reinstall it if it is not offered
as an opener. Safari web apps do not currently support this file-handling API.

## Viewer controls

The canvas always fills the screen, including while a panel is open. The floating dock keeps
Edges, Fit and Tools within reach. Tools opens Parts, Material, Explode, Measure or Scene Settings.
On phones, Scene Settings opens as a bottom sheet (swipe the heading down to close).

- **NavCube:** tap a face, beveled edge or corner for one of 26 view directions. Each bevel is a single target. Drag to rotate directly. Reduced-motion preferences skip the transition. Keyboard: arrows rotate, 1–6 select front/back/left/right/top/bottom, Home selects isometric.
- **Axis triad:** the cube carries the axes itself — the three edges of the corner nearest the eye turn into X/Y/Z (red/green/blue, letters at the tips) and swap corner as the camera turns. A face-on view collapses whichever axis points at you into a dot, and the cube's own white edges are what the coloured arms land on: the overlay is projected with the same CSS perspective the cube is drawn with, so they coincide exactly and no second GPU canvas is needed.
- **Projection:** use 正交 (Orthographic) or 透视 (Perspective) under the NavCube. Orthographic keeps parallel geometry parallel. The switch preserves the camera pose and the scale at the focal point, and the choice is remembered across reloads.
- **Camera model:** the sidebar picks between 轨道 Orbit (target-locked, poles clamped), 旋转球 Arcball (no polar clamp, unlimited flipping) and 轨迹球 Trackball (free rolling, closest to a traditional CAD feel). All three work in either projection and share framing, section, NavCube and screenshot behaviour; the choice is remembered too.
- **Named views:** under 场景设置 → 视角操作, save and recall the camera orientation, pan, zoom, projection and controller while inspecting a scene. Saved views are available until the last model closes or the page reloads.
- **Wheel zoom:** point at a detail and scroll to enlarge or reduce it. The detail stays under the pointer in both projections, with Orbit, Arcball and Trackball.
- **Cursor pivot:** pressing the left button on a part makes the point under the cursor the centre of the next rotation, so the part stays put while the rest swings — UVF's cursor point. Pressing empty space, the NavCube, or a framing action goes back to the framed centre. The camera is not moved when the pivot changes: the host re-expresses whatever the controller rotated as a rotation about that point, which is why a press never shifts the image. A crosshair marker (26 CSS px, DOM overlay so it stays crisp on retina) sits on the centre while you rotate and fades a moment after the last rotation.
- **Right-click menu:** fit all / fit this part, hide, isolate, hide the model, show everything, reset the view (isometric + fit), and the four display modes, on the part under the pointer. It opens on right-button release so a right-drag still pans the camera.
- **Home:** the MZ logo (top-left) clears the scene and returns to the landing state in place, without a reload; the anchor keeps its `href`, so ⌘/middle click still opens a clean copy. It carries a full 44px target with hover feedback.
- **Grid:** off on first load. The sidebar switch or `g` turns the floor grid on.
- **Environment:** a studio environment map painted in code (no HDR to download, still offline) lights the scene and gives glass, paint and chrome something to reflect. Without it a window is effectively invisible: a dielectric reflects about 4%, so the glass only shows the cabin behind it. The sidebar switch turns it off for flat, light-only shading.
- **Open files:** the picker, or a drop anywhere in the window — top bar, dock and nav cube included. A file drag is announced over the whole window, cancels the browser's own "open this file" default, and closes the workspace panel so the drop target stays visible.
- **Explode:** first opening animates to 50%. Slider changes and fully separated / reassemble use a 400ms transition with matching camera framing; reopening preserves the chosen value. Offsets belong to the active model, edge lines follow the parts, and dimensions retain their assembled values.
- **Display and material:** models open with Edges enabled. The dock's 边线 button toggles edges on and off; the 显示 button opens the four CAD modes (实体 / 边线 / 线框 / 透射), which are also in the right-click menu and cycle with `w`. Edges are
  screen-space quads (`Line2NodeMaterial`), so the width slider under 边线粗细 is real CSS pixels
  (1 by default, retina-aware: the material divides by `viewport / pixelRatio` itself) rather than
  the one-pixel hairline the GPU gives `LineBasicMaterial`; a negative polygon offset puts them in
  front of the faces they belong to instead of fighting with them. Models open in neutral gray with directional lighting and a small
  depth cue in the surface shader. Material presets apply to the active model. Choose Original to see
  the file's colors and textures.
- **Picking and framing:** the picker next to the display controls switches between **面 / 边**
  and **体**. Face mode highlights one CAD face (one triangle on polygonal models) or a visible
  edge. Body mode highlights the whole part. Hover is amber, selection is green, and clicking
  empty space clears the selection. Edge picking is available while the edge overlay is visible.
  CAD boundaries are grouped by their adjacent faces; the crease-angle control applies to
  polygonal edge extraction. GPU IDs and view depth drive selection, rotation and measurement.
  Double-click to frame the selected part, or press Shift+F to frame the visible scene.
- **Measurement:** use Measure for two points (distance) or three points (angle at the middle point). Enable vertex snapping to pick nearby mesh vertices. Distances follow the display unit when the model's scale is known. Orthographic views then show a scale bar.
- **Section:** enable one or more of X, Y and Z. Set each plane's position and reverse its kept side independently.
- **Background:** toggle a light background in the workspace when inspecting dark models.
- **Entities:** search parts by their imported names, select/highlight, hide/show, isolate, restore all or frame a part. The panel overlays the canvas without resizing the view.
- **Idle rendering:** scene changes and input schedule a frame. Inertia and transitions request more frames until they settle. The viewer stops drawing and updating camera controls while idle.
- **Graphics modes:** under 场景设置 → 图形性能, 自动 reduces viewport detail during navigation when the last full frame submits at least 250 draws or 750,000 triangles, or several moving frames run slowly. 高画质 keeps full viewport quality. 性能优先 reduces detail whenever the camera moves. The saved preset applies immediately. Reduced detail caps the viewport DPR at 1 or 75% of its usual value, whichever is lower, and temporarily hides regular edge overlays. Detail returns after about 180 ms of quiet. Picking, measurement and PNG capture use the normal viewport resolution. The panel reports resolution, draw calls and submitted triangles for the most recent displayed frame.
- **Cancellation:** cancelling a CAD import terminates its worker immediately. Edge calculations also run in a worker, share one pending task per model, and stop when the display mode or edge angle changes.
- **Parts:** independent mesh roots from the imported hierarchy. A single-mesh STL cannot be split into semantic components. No geometry is modified or guessed apart.
- **Demo:** “体验装配示例” opens an 11-part local procedural assembly.
- **Touch:** one finger rotates, two fingers pan/pinch. Mobile rendering caps pixel density at 1.5; framing accounts for narrow viewports.

`pnpm verify:tools --url=http://localhost:8901/` can also test a running production preview.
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

## Architecture

The six domains use three levels of ownership: domain, responsibility, implementation.
The [architecture tree](docs/architecture.md) maps the running code to each level and lists the
allowed dependency directions. Run `pnpm verify:architecture` to check the layout and imports.
`pnpm typecheck` also runs this check.

`main.ts` and the SDK compose the same domain modules. `viewer/parseOne.ts` connects the decoders
to render adapters, `viewer/importFile.ts` owns progressive scene publication and rollback, and
`viewer/stage.ts` exposes scene operations to the SDK and DOM shell. The CPU-only package entry
uses the decoders directly. `window.__mzViewer` exposes the stage, capture and summary for browser
acceptance tests and local diagnostics.

## Verification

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
immediate CAD worker cancellation, a 120,000-triangle STL's edge worker responsiveness, rapid edge
retargets, stable entity rows, stationary rendering and simultaneous screenshot requests. The built-site
suite also seeds another app's caches and verifies that service-worker activation preserves them.

`pnpm verify:performance --url=http://localhost:8901/` checks the graphics presets, screenshot
resolution, inspection during navigation, idle restoration after touch pinch, preference persistence,
named views and automatic handling of a 144-instance assembly. It compares draw calls, rendered pixels and median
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
- **STEP / IGES / BREP** — tessellated by OpenCascade. Quality preset (快速 / 标准 / 精细) controls
  `linearDeflection`/`angularDeflection`; large assemblies want 快速. STEP/IGES output is explicitly
  millimetres. BREP has no reliable unit declaration. The worker reports CAD conversion and
  tessellation separately with elapsed time, plus measured progress for engine downloads and mesh packing.

## CPU data, rendering and interaction

The `./data` package entry exports `readSurfaceData(file)` for ASCII/binary STL, STEP, IGES, BREP and triangular pressure
VTP. It returns part-local positions, triangle indices, CAD face ranges, units, fields and warnings as
plain values and typed arrays. It can run in a browser with no WebGPU adapter or Three import map.
Treat returned arrays as read-only. A part is identified by its index within the dataset; appending a
CAD batch preserves earlier part IDs. The GPU scene borrows the STL and CAD buffers. Scene disposal releases
GPU resources separately from the bounded same-tab CPU cache.

`src/data` owns the surface catalog, model IDs, field buffers, CAD cache and face lookup.
`src/renderer` adapts datasets to Three, draws frames and supplies the GPU hit/depth service.
`src/interaction` handles pointer gestures, tool routing, hover, selection and measurement math.
`Stage` composes those owners and preserves the existing SDK camera, picking and scene API.
The OBJ/glTF/3MF import adapters still use their Three codecs for hierarchy, textures and animation.
They expose a CPU catalog of pickable part surfaces alongside the SDK's render tree.

## Pressure contours and probes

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
and field time series are outside this importer. The [pressure plate](samples/pressure/plate.vtp)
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
- Large-assembly export indexes XCAF component labels once per document and resolves each mesh's
  name and color from the same label. Repeated occurrences retain their original lookup order.
- The STEP scanner reads buffered blocks and uses full transition tables. Straight edges projected
  onto planar faces use the existing OCCT projectors directly when the result stays a line. Other
  curves follow the general projection path.
- The app batches compatible opaque CAD parts. Each batch tracks up to 32 members. Contiguous visible
  members share one draw range. When visibility has gaps, only that batch rewrites its display index.
  Highlighted members retain their original materials and face groups while their neighbors stay batched.
  Picking and measurements use the original part geometry.
- The latest successful STEP of at least 16 MiB can reopen from the current tab's memory. The cache
  matches the full file content and CAD precision, caps packed buffers at 96 MiB and ends with the tab.

Run `pnpm verify:large-step --model=/path/to/assembly.step` against a running app for time to first
drawable frame, first complete frame, ready edges, reopen time and WebGPU draw counts. Add
`--check-stream --cancel-stream` for a large assembly to check picking during import and cancellation.
The built-in fixture also compares
batched and individual surfaces pixel-for-pixel and checks face selection and part visibility.
Add `--offline --model-only --single-open` and use a served production build to verify that the
same file parses after the HTTP cache has been cleared and networking disabled.
For the 93 MiB regression, add `--member-states --save-states=/tmp/before.json` on the baseline,
then `--member-states --compare-states=/tmp/before.json` on the candidate. Keep the adjacent PNGs
with the JSON. The comparison checks geometry bytes, exact picks, hidden members, highlight images
and WebGPU draw calls in the same view.

The OpenCascade and occt-import-js revisions are pinned in the rebuild recipe. With Emscripten 3.1.69
active, run `bash scripts/occt/build.sh public/wasm/occt` to rebuild the shipped engine, then
`node scripts/occt/verify.mjs` to compare names, colors, positions, normals, indices and face ranges
with stock occt-import-js on the STEP, IGES and BREP fixtures. The rebuild also prepares upstream
Flex 2.6.4. Set `OCCT_FLEX` to an existing upstream binary to reuse it.

For a byte-for-byte comparison with an earlier viewer build, save its `occt-import-js.js` and
`occt-import-js.wasm` in one directory and run
`node --expose-gc scripts/occt/verify.mjs --reference-engine=/path/to/baseline /path/to/assembly.step`.

## Known limits

- glTF files that reference external `.bin`/textures by relative path only work when those files are
  opened together with the `.gltf` (there is no server directory to fetch siblings from).
- Units: STL, OBJ and BREP do not provide reliable source units. Their bounding boxes show file
  coordinates until the user sets a source unit for that model, which rescales its scene geometry
  and dimensions. The separate display-unit selector only changes the readout.
- Section view clips without capping the cut, so a hollow part shows its interior.
- The graphics preset changes viewport detail. For an expensive STEP tessellation, select 快速 under
  CAD 精度 before importing. Large polygon meshes still submit their original surface triangles.
- The OpenCascade engine is a one-time download per build and is then available offline.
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
publishes to GitHub Packages from `main`. The largest change since the previous release wins:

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

MIT — see `LICENSE`. Bundled third-party components keep their own terms: OpenCascade Technology,
compiled through `occt-import-js` and shipped as a WebAssembly module under `occt/`, is LGPL-2.1 with
the Open CASCADE exception. Both licence texts travel with the package
(`occt/license.occt.txt`, `occt/license.occt-import-js.txt`). The module is replaceable via
`configureCadAssets`. Its corresponding source and build instructions are in
[occt-import-js 0.0.23](https://github.com/kovacsv/occt-import-js/tree/c2148e54b456b571238d35cac037d304053d64b2).
