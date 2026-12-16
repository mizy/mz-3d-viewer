# Viewer 三级架构

一级是业务模块，二级是职责目录，三级是源码实现。下图以 `src/` 为根。同一行的文件共同实现一项职责。「规划」标出已对齐、尚未落地的能力。

```text
数据导入与转换  loaders/
├── 文件入口  files/
│   ├── formats.ts：格式识别与主文件筛选
│   └── launchQueue.ts、progress.ts：系统打开文件、进度契约
├── CAD 转换  cad/
│   └── step.ts、cadAssets.ts：Worker 解析、取消、流式网格交付、引擎位置
├── 网格文件  mesh/
│   ├── stl.ts、stl.worker.ts、stlParser.ts：Worker 将文本及二进制 STL 解码到 CPU 数组
│   ├── obj.ts、gltf.ts、three-mf.ts：格式解码与场景层级
│   └── companions.ts、types.ts：本地配套资源与兼容结果契约
└── 仿真结果  results/
    └── vtp.ts、vtp.worker.ts、vtpParser.ts：异步解码三角表面与节点场、单元场

数据管理  data/
├── 元数据与索引  catalog/
│   ├── dataset.ts、units.ts：模型目录、源网格统计与单位换算
│   ├── assembly.ts：按源实例路径建立装配树，保留网格及拾取索引
│   ├── fields.ts：压力的节点或单元关联、单位与值域
│   ├── modelStore.ts：数据集注册、激活与移除
│   └── inspectionView.ts：检查视图、部件选集与剖面存储契约
├── 数值数据  arrays/
│   ├── surface.ts：坐标、法线、索引、压力值及关联位置
│   ├── cadFaces.ts：原始 CAD 面区间解码与查找
│   ├── cadLayers.ts：从网格边界识别共面的 CAD 薄板饰件
│   └── explodeLayout.ts：基于装配包围盒规划轴向位移和移动路径
└── 生命周期  lifecycle/
    ├── cadCache.ts：按内容和精度复用本标签页的网格缓冲
    └── inspectionViews.ts：按本地文件指纹匹配并读写检查视图

渲染  renderer/
├── 几何绘制  geometry/
│   ├── surfaceAdapter.ts、importedSurfaces.ts：CPU 部件与渲染树的适配
│   ├── cadBatches.ts：流式装配批次移交
│   ├── cadLayerDepth.ts：为共面饰件统一表面、边线和拾取的深度顺序
│   ├── appearance.ts、materials.ts、environment.ts、inspectionLighting.ts、bakedBackdrop.ts：材质、环境反射与预制背景光照
│   ├── buildEdges.ts、cadEdges.ts、edges.worker.ts、protocol.ts：CAD 面边界提取与共享
│   ├── explode.ts、explode.worker.ts、edgeHighlight.ts：部件变换、装配分离与边线高亮
│   ├── geometryCheck.worker.ts、meshHealth.ts、partGap.ts：网格体检、同色连通面组和装配间隙
│   ├── surfacePicker.ts、pickScene.ts、pickPass.ts、surfaceHit.ts、cadFaces.ts：GPU 命中与面解析
│   ├── measurementSources.ts：从源边界和 CAD 面提取测量样点
│   ├── sectionPlane.ts：将命中面转换为随部件变换的剖切平面
│   ├── sectionDisplay.ts、section.worker.ts：后台生成截线与封口，按段映射回源部件
│   ├── regionPick.ts、partQueries.ts：按屏幕框裁剪真实三角形，按射线排序候选部件
│   ├── cadRay.ts：按原始索引分块筛选，逐三角形计算邻近交点
│   ├── cadSurfaceBatches.ts：成员掩码管理批内显隐，高亮保留原始部件和面区间
│   └── cadEdgeBatch.ts：批量提交当前可见边线，显隐变化时更新缓冲
├── 场结果绘制  fields/
│   └── pressureSurface.ts、pressureMesh.ts：绑定派生缓冲，按色标绘制压力
└── 帧与 GPU 资源  frames/
    ├── createRenderer.ts、dispose.ts：设备初始化与资源释放
    ├── frameLoop.ts、frameScheduler.ts：按需更新、合并帧请求和截图
    └── viewportRenderer.ts、weightedTransparency.ts、inspectionOutline.ts、navigationQuality.ts、pivotGizmo.ts：透明合成、检查描边、运动画质与旋转中心标记

交互  interaction/
├── 视图操作  navigation/
│   ├── navigationInput.ts：导航输入
│   ├── cameraNavigation.ts、controller.ts：取景、投影、相机过渡及控制器适配
│   └── viewDepthBounds.ts：用视锥侧面裁剪模型包围盒，计算当前视口的近远深度
├── 拾取与选择  picking/
│   └── canvasSelection.ts、inspectionHover.ts、selection.ts：点击、悬停与实体选择状态
└── 测量与探查  inspection/
    ├── inspectionInput.ts：工具路由、点击顺序与过期读数处理
    ├── measurement.ts：局部锚点、距离、角度和比例尺
    └── featureMeasurement.ts：圆弧拟合、线长与平面法向距离和夹角

科学可视化后处理  postprocessing/
├── 场数据加工  fields/
│   ├── pressure.ts：节点压力插值与单元压力查询
│   └── 规划：派生量、选区统计与体单元采样
├── 派生几何  derivedGeometry/
│   ├── triangleSurface.ts：生成逐单元显示用的独立三角形及表面法线
│   └── 规划：体网格切面、等值面与流线
└── 结果展示定义  presentation/
    ├── pressureScale.ts：压力归一化与色标
    └── pressureDisplay.ts：组合派生表面和标量，供渲染器上传

离线与持久化  pwa/
├── 应用与引擎  appEngine/
│   ├── register.ts、assetBase.ts：注册、更新和部署路径
│   └── cadEngineWarm.ts、service-worker.template.js：当前构建的应用外壳与引擎缓存
├── 本地偏好  preferences/
│   └── viewPreferences.ts：相机、投影、画质和边线设置的持久化
└── 大型结果缓存
    ├── public/wasm/occt/cad-disk-cache.js（经典 Worker 资源）：OPFS 原子替换单份完整 STEP 网格
    └── 规划：按变量和时间步读写仿真结果块
```

## 运行时边界

- **应用装配**。浏览器从 `main.ts` 启动，SDK 从 `lib/` 导出，DOM 控件放在 `ui/`。它们通过 `viewer/` 协调六个业务模块。`Stage` 保留 SDK 的场景接口，导航状态归 `CameraNavigation`，帧调度与截图归 `FrameLoop`。
- **预制场景**。`viewer/scenePreset.ts` 管理背景色、摄影棚环境、直接光以及独立于模型树的地面。两个展示场景使用程序预计算的地面光照纹理，通过第二套 UV 和 `lightMap` 采样。
- **导入与数据**。`viewer/parseOne.ts` 连接解码器和渲染适配器。`viewer/modelLoader.ts` 逐批向场景发布部件，失败或取消时回滚。部署在 `public/wasm/occt/` 的经典 Worker 和 Wasm 是 CAD 转换的运行资源，由应用与 SDK 通过相同的资源 URL 契约加载。
- **渲染与交互**。GPU ID 绘制和单像素回读属于渲染。点击、悬停、测量与探针通过端口消费命中。渲染和交互之间没有直接导入；视图操作内部可以使用 Three 相机和控制器。
- **后处理**。VTP Worker 调用后处理模块生成展示数据。渲染器消费缓冲，探针按部件、三角形和局部坐标查询原始场值。CPU 数据管理和后处理独立于 Three。
- **范围**。大 STEP 依次查询标签页内存和有大小上限的 OPFS 缓存，应用与引擎使用版本化 Cache Storage，偏好使用 localStorage。体网格切面、等值面、流线与仿真时间序列缓存是后续能力。

### 模块边界和通信

- 跨域调用从域根的 `index.ts` 按名称导入。入口只显式转出本域的实现。域内直接引用本地文件，避免经入口绕回。加载器另有 `loaders/cpu.ts` 供纯数据路径使用，SDK 保持主入口和 `./data` 两个公开入口。
- `scripts/architecture-rules.mjs` 中的 `dependencies` 声明允许的依赖方向。六个业务域均不能反向导入场景、界面或 SDK。渲染适配器可从加载器导入 `ParsedModel` 类型。Worker 由实现域提供创建函数，调用者负责取消和终止。
- 有返回值或需要等待的命令直接调用类型化接口。局部状态变化通过注入的回调通知。绘制完成后由 Stage 内部调用 `events.fire("render")`。观察者通过 `stage.on("render", listener)` 监听，使用相同函数引用调用 `stage.off("render", listener)` 退订。重复注册自动去重，派发期间的增删从下次派发生效，Stage 销毁时立即停止并清空订阅。单个监听器抛错会报告并继续通知其余监听器。SDK 的 `onRender` 保留独立位置。检查器拦截直接的全局事件派发、`CustomEvent` 和 `BroadcastChannel` 构造，原生控件输入事件可继续使用。
- `viewer/modelHandle.ts` 负责模型初始化和几何统计，`modelEdges.ts` 管理边线构建与高亮，`explodeController.ts` 管理规划任务和动画。`ui/fileOpening.ts` 管理打开与取消，`modelPanel.ts` 和 `graphicsSettings.ts` 分别负责模型面板和图形设置。
- Stage 持有场景状态，界面订阅 `modelsChanged`、`activeModelChanged`、`selectionChanged`、`visibilityChanged`、`materialChanged` 和 `sectionsChanged`，从当前状态刷新面板。悬停与选择分开处理。新增观察者只需订阅对应实例，保留回调引用以便退订。
- `stage.models.load(files)` 返回独立任务，提供 `on/off`、`result` 和 `cancel()`。`companions` 用于同一个 OBJ 或 glTF 主文件引用的材质、二进制和纹理。界面只取消自己启动的任务。模型交给场景前由加载器回收，发布后由 Stage 负责，失败或取消时移除未完成的预览。SDK 的 `ResourceScope` 按注册逆序断开观察器并释放 Stage。
- 一次性 Worker 使用 `loaders/cpu.ts` 导出的任务工具。转移后由接收方持有缓冲区，成功、失败或取消均终止 Worker，忽略迟到的结果。流式 CAD 与复用池保留各自的协议和生命周期。
- `stage.parts.hide(0)` 等分组编辑由 `StageCommands` 记录模型 ID 和恢复数据。剖切复合操作与连续拖动各合并为一步。撤销和重做使用底层方法，防止重复入栈。历史最多保留 100 步，新编辑清空重做记录，移除模型时清除关联命令。
- `models`、`parts`、`materials`、`sections`、`view` 和 `selection` 是界面的规范入口。平铺 Stage 方法只保留给旧调用方，架构检查阻止 `ui/` 新代码继续调用这些方法。
- 文件预算按非空行计算，默认 500 行。两个存量装配文件按本次拆分后的规模封顶，`viewer/stage.ts` 845 行，`ui/app.ts` 633 行。后续拆分时同步降低上限。行数用于提示职责增长，代码审查仍需判断职责是否单一。

`pnpm typecheck` 已包含 `pnpm verify:architecture` 对应的检查，覆盖整个 `src/` 下的静态导入、类型导入、再导出、动态导入及 Worker 路径。`pnpm test` 用 `tests/unit/architecture.test.mjs` 的合法和违规样例验证规则，包括界面只能使用分组 Stage 入口。`pnpm verify:package` 验证没有 Three 导入映射和 WebGPU 时的 CPU 数据入口（含 STL），以及单文件加 `companions` 的 glTF 加载。实际模型验收见 [README](../README.md#large-step-files)。

## Web platform support

| 能力 | 接入位置和兼容路径 | 验证 |
| --- | --- | --- |
| **OPFS** | STEP Worker 在内存未命中后按内容 SHA-256、精度、引擎和格式版本查询。缓存保留共享缓冲布局、面区间和批次成员。完整条目通过校验后才发送给主线程，写入关闭时原子替换。 | `verify:large-step --offline --disk-reopen --member-states` 用同一文件核对跨标签页恢复、几何哈希和命中。小装配单独覆盖写入中断、缓存损坏和精度切换。[OPFS](https://developer.chrome.com/docs/capabilities/web-apis/file-system-access) |
| **原生三角形编号** | `PickScene` 在支持的 WebGPU 设备上使用 `primitive_index`，按 draw range 起点映射回原始面。拾取代理按源部件绘制，实例编号独立。缺少能力时复用已有精细拾取。 | `verify:inspection` 和 `verify:pressure --fallback` 覆盖实例、剖切、面选择和压力采样。大装配支持 `--measure-picks`。[WGSL](https://www.w3.org/TR/WGSL/#builtin-values-primitive_index) |
| **带标注的压力截图** | 应用截图从 `FrameLoop` 取得全分辨率底图，通过 `pressureCapture.ts` 在导出时合成色标和读数。支持时绘制 drawable HTML，其他环境使用 Canvas 2D。 | `verify:pressure` 检查 DPR 2、标签像素、读数更新和实际下载。可用 `--fallback` 强制兼容路径。[HTML-in-Canvas](https://developer.chrome.com/blog/html-in-canvas) |
| **WebMCP** | `ui/modelTools.ts` 通过 `document.modelContext` 注册模型摘要与压力采样。读取数据层和原始压力，按模型 ID 校验采样目标，部件名称分页返回。 | `verify:pressure --webmcp --offline` 在启用接口的 Chrome 中实际发现、执行工具，并验证中心 100 Pa。[WebMCP](https://developer.chrome.com/docs/ai/webmcp/imperative-api) |

### 桌面装配检查对标

- 框选沿用桌面装配的方向语义。左到右要求完整包含，右到左接受相交。先用包围盒筛选，再用当前裁剪后的源三角形判断边界上的部件。右键的候选列表按源几何命中的深度排序。[SOLIDWORKS 框选](https://help.solidworks.com/2024/English/SolidWorks/sldworks/c_Box_Selection.htm) · [SOLIDWORKS 选择其他对象](https://help.solidworks.com/2023/English/SolidWorks/sldworks/HIDD_SelectOther_dlg.htm)
- `pnpm verify:selection-tools --url=http://localhost:8901/ --model=/path/to/assembly.step` 检查局部与全屏批量高亮。用同一模型、材质、三角形和视角，和逐件高亮对照绘制调用及像素。另记录框选查询延迟和一道射线上可选的部件数。
- 截面工作流支持仅裁剪、轮廓和轮廓与填充。截面专用 Worker 复用只读网格副本，拖动时保留正常剖切并合并连续请求。重复转动相机不需要重算。两平面交割、通孔、开放壳体和截面拾取有可算面积的回归样例。[SOLIDWORKS 截面操作](https://help.solidworks.com/2022/english/solidworks/sldworks/t_section_views_models.htm)
- 特征测量支持 XYZ 两点位移、CAD 边长、圆弧半径和直径，以及两平面的法向距离和夹角。圆弧校验平面偏差、径向残差和覆盖角，弯曲面通过整面与源法向校验拒绝作为平面。FreeCAD Python 的 `scripts/measure-desktop-step.py FILE --mode circles --output reference.json` 输出解析圆弧与源文件哈希，`verify:measure-features --model=FILE --native-reference=reference.json` 对照实际拾取的圆心与直径。[eDrawings 测量类型](https://help.solidworks.com/2022/english/eDrawings/c_Types_of_Measurements.htm)
- 冷开对照需要同一设备、同一源文件和相同显示精度。分别记录文件读取、可见首帧、完整显示和交互延迟。用带 FreeCAD 库的 Python 运行 `scripts/measure-desktop-step.py FILE --mode document` 测量文档就绪，或用 `--mode geometry` 分开记录几何读取和细分。几何对照覆盖实体、独立壳体和独立面，默认采用 MZ 标准档的绝对线性偏差 0.2 mm 和角偏差 0.5 rad。两项计时均为 CPU 入口，桌面可见首帧和交互需从实际视口采集。

2026-12-02 同机 93.24 MiB 样本。全选 2,746 个部件时，合批轮廓用 89 次绘制，逐件轮廓用 2,747 次。局部框选 1,669 个部件时分别为 147 和 1,737 次。两组各有 1 个像素的通道差大于 8。四十九个射线采样位置中，十九个命中装配，最深位置可列出 15 个不同部件。

93.24 MiB 样本在离线状态下沿 Y 轴剖切，位置 50% 和 51% 分别得到 3,856 和 3,957 个填充三角形。Worker 往返为 14.2 和 14.6 毫秒，主线程准备和提交用时 1.9 和 1.6 毫秒，Worker 保留约 2.7 MiB 的源网格副本。计时来自同一轮两次截面更新。

GT8 背板实模在断网浏览器中点选后摄饰件的圆弧，读数为直径 3.900 mm。与 FreeCAD 1.0 从相同源文件读取的解析曲线对照，该圆弧的直径误差为约 0.0000017 mm，圆心位置误差为约 0.0000010 mm。这组误差对应这一条实测圆弧。 同一轮 GT8 标准档断网冷开首帧和完整帧均为 13.74 秒，跨标签页磁盘重开为 130 毫秒，固定视角实体绘制为 9 次。

同机 FreeCAD 1.0、OCCT 7.8.1 在 0.2 mm 和 0.5 rad 下读入 93.24 MiB 模型用时 14.67 秒，细分 2,746 个实体用时 39.28 秒，输出 1,138,927 个三角形。GT8 的对应计时为 6.55 秒和 6.17 秒，153 个实体和 22 个独立壳体共输出 301,022 个三角形。两套引擎的三角密度仍有差别。FreeCAD 的文档导入是另一条入口，93.24 MiB 模型导入和重算用时 103.86 秒，包含 25,842 个文档对象。

### 93.24 MiB STEP 实测

2026-11-30，在 Apple Metal、Chrome 158、相同 CAD 精度和固定视角下回归。原文件 SHA-256 以 `35b10ada0912` 开头。完整模型为 2,746 个部件、1,099,164 个三角形。

- 最后一轮断网冷开首帧 20.14 秒，首批 18,100 个三角形，完整帧 25.62 秒。同页内存重开 139 毫秒。关页后在同一浏览器配置中新开标签页，OPFS 从 41.70 MiB 缓存恢复完整帧用时 298 毫秒。另一次包含取消回滚的运行中，跨页完整帧为 1.20 秒。两轮磁盘命中均跳过 OCCT。
- 在实体 ID 缓冲预热后，对四个不同的可见部件分别做首次精确拾取。最后一组兼容路径与原生路径的中位耗时为 3.0 和 0.3 毫秒，对应的展开位置缓冲为 1,150,524 和 0 字节。样本只覆盖该视角。相同几何、部件和面 ID、三角形、三维命中点，以及显隐和高亮图像均通过对照。
- 在隔离的本地测试源用同一份启用 pthread 的 OCCT 二进制切换内部网格器的并行选项，按 1、4、4、1 的次序冷开。单线程原生细分耗时 5.63 和 6.62 秒，四线程耗时 8.12 和 8.45 秒。四次 Wasm 堆均为 546.7 MiB。另一次在线程入口计数的复核确认确有 1 和 4 个线程分别参与面网格划分，耗时为 5.83 和 8.34 秒。相同精度下几何哈希一致。产品使用原单线程引擎，多线程构建及对照命令保留用于其他模型。[复现实验](../README.md#compare-threaded-occt-on-the-same-file)

2026-12-02，在同一份 93.24 MiB 文件的带符号 Wasm 采样中，STEP 读流用时 5.34 秒，CAD 实体转换 14.59 秒，原生细分 4.93 秒，导出网格缓冲 0.18 秒。CAD 转换中的 `ShapeFix_Shape::Perform` 约占 11.63 秒采样时间。去掉 STEP 实体类型的重复查表后，交换运行顺序的两组 Node 对照分别节省 188 和 119 毫秒读流时间，装配路径、颜色和几何缓冲逐字节一致。将 Wasm 分配器换成 emmalloc 的对照多用约 0.9 至 1.0 秒，产品保持原分配器。

应用生产构建的断网回归中，93.24 MiB 首帧 18.84 秒，完整帧 23.83 秒，跨标签页从 OPFS 恢复完整帧用时 385 毫秒。首帧的 18,100 个三角形可以完成面拾取，全部 23 个网格批次传完后，所选部件和面保持一致。完整场景与改动前对照的几何、装配路径、精确命中及显隐、高亮截图一致。GT8 断网首帧和完整帧均为 11.91 秒，跨页恢复完整帧为 123 毫秒。两份实模保存及恢复检查视图时，主线程均复用了 CAD Worker 校验过的文件内容指纹。

同轮 93.24 MiB 旋转测试使用 1440 × 900 视口和 DPR 2。性能档提交与清晰档相同的几何，移动时像素数由 518.4 万降至 129.6 万。两档的浏览器帧回调间隔中位数均为 16.7 毫秒，P95 分别为 16.7 与 16.8 毫秒。

GT8 的逐部件细分对照将 Wasm 堆容量从 1.68 GiB 降到 755 MiB，同一偏差输入下三角形从 269,350 变为 269,352，法向缓冲也有差异。该实验保留在隔离构建，应用继续使用通过逐字节对照的细分策略。

曲面修复现在在发现边的顶点需要更新时才复制曲线表示，继续执行原有的修复和容差步骤。93.24 MiB 样本在同一 Chrome、同一 WebGPU 前端、断网冷开下按旧、新、新、旧的顺序切换引擎。首帧从 18.65–18.75 秒降到 17.35–17.47 秒，完整帧从 23.69–23.84 秒降到 22.55–22.67 秒。GT8 和 93.24 MiB 的引擎输出均通过逐字节对照。

93.24 MiB 样本开启边线时，隐藏一个部件后为 89 次绘制，使用逐部件边线时为 2,833 次。间隔隐藏约三分之一的部件后分别为 90 和 1,920 次。两种绘制方式的可见线段坐标和顺序一致。在固定 DPR 2、相同转动轨迹和性能档下，单部件隐藏后的帧回调间隔 P95 从 33.3 毫秒降到 16.7 毫秒，CPU 提交中位数从 6.6 毫秒降到 1.3 毫秒。截图中的最大样本差异为 129.6 万像素中 12 个像素，其中 1 个像素的通道差大于 2。模型全显示、几何拾取和离线重开沿用同文件回归。

GT8 的新构建断网首帧和完整帧均为 11.33 秒，跨页磁盘恢复为 125 毫秒。全选 175 个部件用 9 次绘制，逐件轮廓用 176 次。框选局部的 64 个部件分别用 10 和 69 次，两组对照均无通道差超过 8 的像素。GT8 断网剖切、检查视图恢复、后摄饰件圆弧测量和近距离拾取也通过回归。

“选择其他部件”在部件包围盒内继续用每组 32 个原始三角形的包围盒筛选。命中候选保留原三角形的相交计算和深度排序规则。索引按渲染几何缓存，首次查询才生成。`verify:selection-tools --model=FILE --offline` 在清除 HTTP 缓存、断网并重载后，用各 49 条固定射线与逐三角形遍历比较。GT8 命中查询的 P95 从 21.1 毫秒降到第一轮的 1.4 毫秒、重复查询的 0.5 毫秒，93.24 MiB 样本从 23.4 毫秒降到 2.5 和 1.8 毫秒。透视、显隐、正交剖切和爆炸视图的命中部件、距离和顺序一致。

2026-12-03，CAD Assistant 1.6.0 在同一台 Mac 上打开两个原始 STEP，实际窗口可见源颜色和边线，拖动改变了两个模型的视角。进行窗口采样时，从 Finder 的“打开方式”选中 CAD Assistant，记录每次观察的时刻、导入指示与可见画面。GT8 在约 55.8 秒仍显示导入，约 67.0 秒采到完整画面。93.24 MiB 样本在约 5.7 秒仍显示导入，约 67.9 秒采到完整画面。桌面窗口使用 Shaded with Edges、LOD0、100% 渲染分辨率，抗锯齿关闭。采样间隔内的首帧、实际网格偏差和操控帧时间仍需核对。
