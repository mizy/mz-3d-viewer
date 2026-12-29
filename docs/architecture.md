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
├── Geometry  geometry/ 与 contracts/
│   ├── geometryCluster.ts、prepareGeometry.ts、triangleViews.ts 负责簇复用、按需分簇和来源映射
│   └── geometrySource.ts、spatialIndex.ts 负责数据包协议、入口验证和包围盒层次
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
│   ├── pageRegistry.ts、pageResidency.ts、geometrySources.ts 负责视口内查询、驻留和流式数据源
│   ├── scenePages.ts、pageBody.ts、bufferPages.ts 负责源网格的临时绘制视图
│   ├── pageQueue.ts、page.worker.ts、indexedPage.ts、pageCulling.ts 负责分页简化和间接绘制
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
│   ├── cadSurfaceBatches.ts：逐件状态管理批内显隐，高亮保留原始部件和面区间
│   └── cadEdgeBatch.ts：批量提交当前可见边线，显隐变化时更新缓冲
├── 场结果绘制  fields/
│   └── pressureSurface.ts、pressureMesh.ts：绑定派生缓冲，按色标绘制压力
├── 体渲染  volume/
│   ├── vortex.worker.ts、volumeLayer.ts 负责生成、调度、时间和释放
│   └── gaussian.ts、rayMarching.ts、shading.ts 共享相机、裁剪和场参数
└── 帧与 GPU 资源  frames/
    ├── createRenderer.ts、dispose.ts：设备初始化与资源释放
    ├── frameLoop.ts、frameScheduler.ts：按需更新、合并帧请求和截图
    ├── frameBudget.ts：统一预算、瓶颈判断与分页误差上限
    ├── viewportRenderer.ts、framePipeline.ts、framePlan.ts：视口装配、帧执行协议与选路
    ├── geometryPass.ts、renderStrategy.ts：几何绑定、合批、剔除与 LOD
    ├── outputPass.ts、weightedTransparency.ts、inspectionOutline.ts：直绘、透明合成与检查描边
    ├── reconstruction.ts 负责离屏场景、空间重建和时域历史
    └── navigationQuality.ts、frameTiming.ts、pivotGizmo.ts：运动画质、计时与旋转中心标记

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
    ├── public/wasm/prism/cad-disk-cache.js（经典 Worker 资源）：OPFS 原子替换单份完整 STEP 网格
    └── 规划：按变量和时间步读写仿真结果块
```

## 运行时边界

- **应用装配**。浏览器从 `main.ts` 启动，SDK 从 `lib/` 导出，DOM 控件放在 `ui/`。它们通过 `viewer/` 协调六个业务模块。`Stage` 保留 SDK 的场景接口，导航状态归 `CameraNavigation`，帧调度与截图归 `FrameLoop`。
- **预制场景**。`viewer/scenePreset.ts` 管理背景色、摄影棚环境、直接光以及独立于模型树的地面。两个展示场景使用程序预计算的地面光照纹理，通过第二套 UV 和 `lightMap` 采样。
- **导入与数据**。`viewer/parseOne.ts` 连接解码器和渲染适配器。`viewer/modelLoader.ts` 逐批向场景发布部件，失败或取消时回滚。PWA 的 STEP 和 IGES 由 `public/wasm/prism/` 下的 Prism Rust/WASM 处理。独立 SDK、Storybook 和 PWA 共享这套资源。SDK 默认从包内 `dist-lib/prism/` 加载，`configureCadAssets({ baseUrl })` 仅指定部署路径。
- **渲染与交互**。GPU ID 绘制和单像素回读属于渲染。点击、悬停、测量与探针通过端口消费命中。渲染和交互之间没有直接导入；视图操作内部可以使用 Three 相机和控制器。
- **后处理**。VTP Worker 调用后处理模块生成展示数据。渲染器消费缓冲，探针按部件、三角形和局部坐标查询原始场值。CPU 数据管理和后处理独立于 Three。
- **范围**。大 STEP 依次查询标签页内存和有大小上限的 OPFS 缓存，应用与引擎使用版本化 Cache Storage，偏好使用 localStorage。体网格切面、等值面、流线与仿真时间序列缓存是后续能力。

### Geometry 中间层与唯一簇契约

几何数据流为 `Loader → Geometry → 渲染、拾取、测量`。Geometry 放在数据域的 `data/geometry`，沿用六域和 `data/index.ts` 公开入口。它只依赖本职责、纯数组和协议。`renderer/geometry` 负责绘制适配。格式解码、设备、Worker 和持久化均留在各自的所有者中。Prism、GLB/glTF 和 STL 已接入。GLB 由 Three 解码，在 importedSurfaceData 中取得 CPU 数组，继续沿用原始场景树、材质、蒙皮和实例。

| Loader 交付 | Geometry 的决策 | 消费者获得 |
|---|---|---|
| 已校验的簇，包括 Prism v1 累积快照 | 直接复用，跳过预算判断和构建器 | 原对象及原缓冲 |
| 普通网格直接绘制 | 保持原始 Mesh | 无额外 CPU 范围视图或 Meshlet |
| CPU 查询普通网格的簇，落在预算内 | 包装为一个簇，只增加来源映射 | 原始属性和索引视图 |
| CPU 查询普通网格的簇，超出三角形预算 | 按源三角形顺序建立连续视图 | 同一契约的一个或多个簇 |

`GeometryCluster` 是唯一公开簇类型。Prism 沿用 Body、实例、Face 与索引区间，快照更新替换旧版本。普通网格用数据集内源部件编号和三角形区间追溯实例、材质与附加属性。区间按输出顺序拼接，重排时拆为连续段。无 CAD 面时无需伪造 ID。SDK 原有同名导出继续限定为 Prism v1。GPU 合批、共享缓冲偏移和 LOD 映射都是派生资源，不能重定义源簇或覆盖拾取身份。

调用方按输入形态选择协议，预算仅用于无簇输入。下例的 `part` 是解码后的三角网格，`sourcePart` 指向源部件表。

```ts
planGeometry({ kind: "cluster", cluster }); // reuse
planGeometry({ kind: "mesh", part, sourcePart: 7, maxTriangles: 65536 }); // reuse 或 build
```

Loader 在入口校验外部缓冲、索引与来源，拒绝损坏的簇，禁止降级成普通网格重分。Geometry 只在 build 分支调用构建器。当前仅按区间建立视图，无需传输顶点。后续需要空间重排时，可由 Viewer 装配异步 Rust/WASM 或 WebGPU 实现。会话持有源数组和已接收的簇，消费者只读借用，不能 transfer 共用缓冲。Viewer 通过 AbortSignal 取消任务，构建器释放临时资源，取消后不发布迟到结果。卸载时渲染器释放派生 GPU 资源，会话解除 CPU 引用。

#### 分簇、绘制与回归

`prepareGeometry(parts, signal, offset)` 返回与源部件一一对应的簇列表，存放在 `SurfaceDataset.clusters`。CAD 每次流式追加使用本批起点，替换快照时回到零，缓存恢复和一次性交付走相同入口。Prism 快照本身可能累计多个原生包，Geometry 只借用该快照。源部件表仍负责统计、拾取编号、CAD 面区间及材质信息。

GLB、STL 和普通 CAD 导入完成时，`deferGeometry(data)` 为 CPU 消费者保留延迟入口。首次读取 `data.clusters` 时按 65,536 个三角形的预算生成连续视图，后续读取共享同一结果。索引网格共享完整顶点表，非索引网格截取属性视图并裁剪 STL solid 分组。源三角形编号等于 `firstTriangle + 局部编号`。这里沿用源包围盒。Prism 原生快照在交付时直接复用。全精度渲染和拾取可以直接消费源部件。

#### 计算和绘制分工

| 边界 | 负责的工作 | 输出和生命周期 |
|---|---|---|
| TypeScript | UI、SDK、场景增删、质量预算、绘制路径和资源管理 | 每个模型分别缓存局部剔除和整体 LOD，卸载时终止任务并销毁缓冲 |
| Rust/WASM | Prism 解析、面簇离散，运动时生成顺序索引、建立空间层次、按顶点与三角形预算分叶、打包索引和包围盒 | 解析结果保留 Body、Face 和实例身份。运动任务只返回渲染派生数据 |
| WebGPU | 直绘、原生实例、CAD 合批、视锥裁剪、投影误差判断、间接绘制 | 设备端选择绘制范围，正常渲染无命令回读 |

调用方照常使用 `await viewer.load(file)`。文件已有的实例继续由 Three 实例绘制。兼容的 CAD 部件由现有 Worker 打包，不依赖空间分叶。普通全质量绘制无需空间分叶。空间预处理和简化是两种独立任务，简化继续复用 meshoptimizer WASM。替换空间划分算法时保持 [Worker 消息协议](../src/renderer/geometry/protocol.ts) 和 [缓冲布局](prism-rendering.md#p4--交互期间绘制) 即可。拾取和测量只读原始网格。

#### 超大场景的分页绘制

SDK 仍调用 `await viewer.load(file)`。可见模型的源三角形总数达到 300 万时，实体模式优先对兼容静态网格使用 `ScenePages`。支持带索引和顺序顶点的单体及装配，Prism 已合批的部件继续使用原批。源网格继续拥有拾取、测量与 Body 标识。派生页只在提交期间生效，帧结束即恢复，移除模型时取消队列并释放派生缓冲。高亮、剖切、透明与动态网格不进入分页简化。

1. 申请不超过适配器能力和 1 GiB 的单缓冲上限。普通静态网格超限时沿三角形边界分段，索引网格按引用展开。该兼容路径会增加内存，不覆盖蒙皮、实例、变形和交错属性。
2. 运动预算默认 100 万个三角形，按可见模型源三角形占比分配，小于 4096 个三角形的部件保留。优先借用现有 GeometryCluster，缺少簇时由数据层创建最多 262144 个三角形的连续视图。准备失败时保留全精度。
3. 每个视口同时最多两个分页 Worker，传入页内数组或共享顶点表的私有副本，返回可转移的三档索引和空间表。Rust 按 Morton 码排序，每档输出至多 32 个包围盒。WebGPU 每页选择一个连续可见区间，内部空洞允许多画，避免 CPU 读回命令。
4. 普通帧按 64 MiB、运动降质帧按 16 MiB 增量接纳几何和索引，超出单帧额度的单页允许独占一帧。新页按需续帧，截图直接提交完整几何。缓存软上限 1536 MiB，以属性和索引字节估算，超限先回收旧页。当前帧引用的页不会被驱逐，外部格式解码和原始 CPU 数据不受此预算限制。
5. GPU 用包围球近端深度、视图高度及世界尺度投影简化器的误差估计，选择满足本帧投影误差目标的最粗级别。全景运动通常保持 3 px，最终降级档和局部放大运动见下文 P1。相机进入透视包围球时保留全精度。误差目标优先于运动预算，无法保证固定帧率或像素完全相同。

使用本地 UVF Original 93M 的 manifest 和完整的 152 个二进制文件复测。单独启动 `node scripts/serve-dist.mjs / 8901` 后运行 `pnpm verify:huge-model http://127.0.0.1:8901/ /path/to/manifest.json /path/to/huge-model`。测试适配器仅将 position 送入 Stage，不提供通用 UVF 文件加载接口。

#### 统一渲染管线（P0）

Stage 经 `renderer/index.ts` 使用 `ViewportRenderer`。正常显示、导航、停止后的精绘和截图共用一个同步入口。拾取有独立的离屏目标和命中协议，不进入显示帧计数。调用方只提交当前视图，继续通过 `GraphicsFrame` 获取本帧统计。

```ts
const frame = viewport.draw({ scene, camera, models, style: "solid", pixelRatio, route, navigation });
// 截图使用原始分辨率，关闭运动降质和渐进上传预算。
const capture = viewport.draw({ scene, camera, models, style: "solid", pixelRatio: fullPixelRatio, route: "full", navigation: false });
```

`ViewportRenderer` 为每个视口装配一次 `createFramePipeline({ geometry, output })`。内部采用固定顺序的两个阶段。几何准备可以提交 Compute 命令，场景绘制只由输出阶段发起。直绘无需额外的颜色、深度附件或全屏复制。使用描边和加权透明时，由同一个 Three 场景 Pass 生成所需附件并合成。这个顺序允许单独替换任一实现，也避免为每种算法复制场景树。

| 阶段 | 输入与结果 | 所有权及约束 |
|---|---|---|
| 计划 | 执行器汇总可见模型三角形、场颜色和轮廓。纯函数 `planFrame` 将标量事实转为只读 `FramePlan` | 计划不含 Three 对象、缓冲或设备。每帧只汇总一次，不展开几何簇 |
| 几何准备 | `geometry.begin(GeometryInput)` 按计划临时绑定源网格、CAD 批、分页、间接索引和边线，可为批内成员补充轮廓 | Stage 保留模型身份与源数据。GeometryPass 持有每模型派生缓存、Worker 队列和每视口驻留预算。沿用 `renderStrategy` 做逐模型判断 |
| 输出 | 等待绑定完成后检查实际可见材质。`output.draw(OutputInput)` 只读借用场景、相机和轮廓，执行 direct、outline、weighted 三者之一 | 加权透明可同时合成轮廓。显式 sorted 或设备能力不足时跳过材质扫描。不兼容材质回退排序，保留轮廓。原始 VTP 色标临时关闭色调映射 |
| 回收 | 输出恢复色调映射和绘制回调，执行器在 `finally` 中调用 `geometry.end(submitted)` 并清空轮廓表 | 即使准备或提交抛错，也恢复源几何、显隐、边线和间接绑定。失败帧不参与剔除采样，不为未提交的帧追加重绘 |

CPU 数据层的 `GeometryCluster` 仍是唯一的几何簇协议。引入第二种几何来源时优先复用现有适配器和计划，合批与 LOD 保持独立。合成体场独立使用 `VolumeField`。体素与高斯核没有三角形拓扑，不生成虚构的面标识。

模型移除时 `viewport.remove(model)` 取消该模型的任务并释放派生资源。输出缓存按视口及场景复用，换相机只更新相机引用，显式切换 sorted 时释放加权管线，清空模型或更换场景时释放旧的合成资源。销毁视口会清理两个阶段，设备与源场景的销毁仍由 Stage 负责。

`tests/unit/framePipeline.test.mjs` 用可替换的阶段检查准备、材质判断、单次输出、异常恢复和下一帧复用。`scripts/architecture-rules.mjs` 限制计划和执行器的运行时依赖，禁止两个阶段互引或从域入口导出具体阶段。两类夹具都进入提交和推送门禁。浏览器回归使用 `verify:huge-model`、`verify:large-step`、`verify:inspection`、`verify:pressure` 和下方的运动用例。

#### 统一资源和性能预算（P1）

`FrameLoop` 是唯一调度入口。`NavigationQuality` 按视口保存本次连续运动的采样和试验状态。`frameBudget.ts` 只处理数值和类型，禁止依赖 Three、Worker 或具体 Pass。`FramePlan` 只生成一次预算，`GeometryPass` 消费预算、维护分页缓存，`OutputPass` 沿用本帧分辨率。外部仍可使用原有画质模式。通过 `stage.graphicsFrame` 读取最近提交的预算和实际负载，不触发重绘或 GPU 回读。

```ts
const frame = stage.graphicsFrame;
if (frame?.budget && frame.load) {
  const { route, pixelRatio, pageErrorPx } = frame.budget;
  const { visibleTriangles, residentBytes, uploadedBytes, deferred } = frame.load;
  console.log({ route, pixelRatio, pageErrorPx, visibleTriangles, residentBytes, uploadedBytes, deferred });
}
```

| 路径 | 几何 | 像素 | 启用条件 |
|---|---|---|---|
| full | 原始精度，保留无损合批和原生实例 | 完整视口 | 静止、截图、质量模式、性能充足或试验无收益 |
| geometry | 允许原有剔除、LOD 和分页选档 | 完整视口 | 持续超时且有可优化网格或 CAD 批，源三角形至少 10 万 |
| pixels | 保留原始精度 | 按 GPU 耗时分档，缺少样本时沿用原有像素预算 | 持续超时、缺少几何优化路径，尝试缓解像素压力 |
| combined | 延续已生效的几何优化 | 自动模式按 GPU 基线估算，手动模式取完整像素比的 75%，最高 1 | geometry 有收益仍超时，或用户选择性能优先 |
| tight | 放宽分页屏幕误差到 4.5 至 12 px | 宽高各再乘 0.75，最低到原生的一半，若上档已更低则维持 | combined 有收益但仍超时 |

CPU 提交和 GPU 渲染的参考时间均为 16.67 ms。自动模式在连续三次运动帧间隔超过 25 ms 或 CPU 提交超时，或连续三个有效 GPU 样本超时时触发下一档试验。时间戳最多每 100 ms 异步取一次，180 ms 后过期。缺测帧不打断 GPU 连续采样，过期、其他路径或失败帧的计时不参与决策。未支持时间戳时使用帧间隔和 CPU 时间。若至少 128 次绘制且 CPU 超时占主导，保持全精度及可用合批，避免无效降低分辨率。瓶颈分类为启发式，不对不兼容材质强行合批。

切换路径不重建已有页索引。等待分页上传和异步准备后预热两帧，再以同一信号比较五次试验与三次基线的中位数。耗时至少降低 10% 才保留。保留一档后重新收集慢帧基线，仍超时才依次尝试 `geometry → combined → tight`。仅有像素压力时走 `pixels`。若收集有效样本超过 1.5 秒或收益不足，撤销当次试验，保留上一档并停止本次运动的试验。静止约 180 ms 后恢复，截图立即使用 full 并取消本帧上传限额。原有剔除与直绘的对照独立决定是否发出 Compute。所有试验只使用正常发生的绘制。

分页使用稳定的 100 万三角形软目标。普通降级档的误差上限随可见源三角形数增长，取 `clamp(3 × sqrt(可见三角形 / 300 万), 3, 8)` px。模型包围盒投影最大跨度小于等于 2.2 NDC 时仍为 3 px，之后按跨度线性增长至上限。GPU 以 uniform 接收阈值，在已有三档中选择。局部运动可能损失小特征，停止和截图使用原始几何。常规单体仍沿用 4 px 规则。`tight` 档将全景目标提高到 4.5 px，放大时上限为 12 px。驻留和上传量按视口管理的页资源估算，排除驱动开销、原始 CPU 数据和后处理目标。

`tests/unit/frameBudget.test.mjs` 覆盖尺寸、切换、计时失效、收益回退和资源约束，已进入 commit 与 push 门禁。`verify:performance` 验证自动降分辨率和静止恢复，`verify:huge-model` 验证全精度恢复、索引复用和卸载。

#### 体渲染与高斯泼溅（P2）

每个视口按需加载一个合成涡环。调用方可独立切换方法、显示状态、时间和密度，第二个视口拥有各自的场、相机和时间。涡环可单独展示或与工程模型混绘。双视图对照页沿用独立的 WebGL 2 展示，共用涡环生成 Worker。

```ts
const { stage, volume } = viewer;
await volume.showVortex({ method: "gaussian", center: [0, 0, 0], size: 2 });
stage.view.fit(false);
volume.setTime(4.5);
volume.setDensity(0.8);
volume.setMethod("ray-marching");
volume.setPlaying(true);
volume.setVisible(false);
volume.clear();
```

- `src/renderer/volume/vortex.worker.ts` 生成一个 128³ RGBA8 纹理和 3797 个轴对称高斯核。每个核含三个 vec4，分别存位置与径向标准差、单位切向和轴向标准差、线性 RGB 和消光系数。Worker 用带 `ok` 的结果一次移交两个缓冲。连续调用共用在途任务，最后一次放置生效。清除或销毁终止 Worker，未完成的调用以 AbortError 结束。
- `VolumeLayer` 按需创建各方法的显示资源。只有当前方法挂载到场景。切换方法和隐藏保留数据，显式清除释放两套资源、排序缓冲与深度副本。时间以秒表示合成场绕局部 Z 轴旋转的相位，20 秒一圈。播放沿用 FrameLoop，每次推进最多 100 ms，暂停或隐藏后不为该场持续请求绘制。
- 模型存在时按当前模型边界定义轴向裁剪，支持已有面的斜切。单独显示时按体场边界定义轴向裁剪。两种方法都使用主相机并将最多三个世界裁剪平面转换到场坐标。先绘制不透明网格，再绘制体场，随后普通透明对象按排序路径处理。混合透明表面和体积采用对象级顺序，交叠透明层的逐像素精确积分尚未覆盖。
- 高斯核使用 WebGPU Compute 生成深度键，低 12 位保存核编号，按视线变更执行 GPU BitonicSort。投影椭圆用一次实例绘制提交，与网格共享深度测试，不写入深度。按核中心深度排序和视向投影属于近似，每页最多 4096 个核。射线步进用单采样可读深度，从反向 Z 重建不透明表面，裁剪采样段后按前向透射率积分。切换方法保留源几何和拾取逻辑。

#### 原生画布和图像重建（P3）

`stage.view.setReconstruction("auto" | "native" | "fsr1" | "taau")` 只改变运动重建偏好，嵌入时也可通过 `createModelViewer(canvas, { reconstruction: "taau" })` 指定。原有图形性能模式决定是否允许降质。画布和 DOM 工程标注保持原生视口尺寸。诊断 `GraphicsFrame.width/height` 表示内部渲染尺寸，`outputWidth/outputHeight` 表示实际画布，`reconstruction` 与 `volume` 记录本帧实际使用的方法。

| 条件 | 输出 |
|---|---|
| 静止、截图、显式 native、工程边线、剖切、选择轮廓、压力色标、加权透明 | 原生绘制或原生合成，不对输入图像降采样 |
| pixels 或 combined，允许空间重建 | Three.js FSR1 执行边缘自适应放大和对比度锐化 |
| 显式 taau，普通不透明实体、标准相机 | 非 MSAA 的颜色、深度和速度 MRT，Three.js TAAU 以独立相机副本施加抖动 |
| 显式 taau 且有体场、透明几何或自定义相机视窗 | 优先 FSR1，工程检查路径仍保留原生输出 |

自动模式优先原生，出现像素压力后默认试验 FSR1。如果有连续的 GPU 超时样本，按 `sqrt(16.67 / GPU 中位毫秒)` 估算宽高倍率，向下取到 1/8，范围 1/2 到 7/8。没有 GPU 基线时用完整像素比的 75%，上限 1。倍率在每一档试验内固定，收益判断覆盖整条重建路径，继续采用 P1 的 10% 门槛。性能优先模式允许强制降质，简单场景可能增加耗时。原生偏好仍允许独立的几何优化。

只有 `OutputPass` 能装配 `ReconstructionPass`。后者拥有离屏目标和历史，切换算法、相机、倍率和返回原生时释放旧管线。分辨率变化由 Three 重新初始化历史。体场和外部 Gaussian 页缺少可靠的逐像素运动向量，显示期间使用排序透明与空间重建。隐藏最后一个高斯页后可以重新使用时域历史。截图不会复用低分辨率帧。

`pnpm verify:rendering http://127.0.0.1:8901/` 在 Chrome 检查生成取消、两种体场方法、隐藏空闲、混绘遮挡、裁剪、运动和截图。设置环境变量 `RENDER_DPR=2` 可重测高分屏，`RENDER_SHOTS` 可指向已有目录留存截图和逐帧数据。配套正反例已加入帧计划、预算和模块导入夹具。

#### 扩展统一几何层（P4）

**调用方的选择**。文件仍交给 `viewer.load(file)` 以保留完整模型树、材料、装配、拾取和测量。应用已解码的常驻页与有限异步流都通过 `viewer.geometry.add(source)` 显示。SDK 保留原有 Prism 专用 `GeometryCluster` 导出，`SurfaceCluster` 直接引用数据层已有的通用簇。新增的 `GeometryChunk` 只描述一次交付的内容，点和高斯无需补三角形。流式是交付方式，可混合三种布局。

| 输入 | 保留的表达 | 可复用资源 |
|---|---|---|
| Indexed Mesh | 原始 Uint16 或 Uint32 索引，按三角形顺序借用区间 | 每个分页 Worker 缓存上一份顶点和法线表，页内压紧后交给简化器与 Rust 空间内核，结果映射回源顶点 |
| GLB 大场景 | 节点变换、各自材质和原始网格 | 同一模型共享 BufferGeometry 的节点共用属性和 LOD 索引，每个实例独立维护世界包围盒与间接命令 |
| Prism 装配 | 原生 Body、Face 与完整 CAD 批 | 整批按包围盒接纳，局部显隐保留原成员范围，未覆盖的大部件可走分页 |
| 点云 | 世界坐标 XYZ，选填线性 RGB，均为 Float32Array | 每页一个 Points 对象，按视锥懒上传 |
| Gaussian | 每核三个 vec4，布局与 P2 一致，每页最多 4096 个 | 页内复用 GPU 排序与投影，跨页采用透明对象排序。内置涡环的两种表示也计入驻留预算 |
| 流式源 | `(signal) => AsyncIterable<GeometryChunk>` | 上一批完成帧提交且没有待上传页时，才请求下一批。隐藏暂停后续拉取，已发出的请求可返回一批 |

**空间与生命周期**。`ViewportRenderer` 为每个视口创建一个 `PageRegistry`。`SpatialIndex` 仅保存包围盒，按注册顺序建立二叉层次，叶子变化沿父链更新。每个视口每帧共用一次视锥查询，对象移动时仅更新相关页的世界包围盒。先筛出候选页，再按驻留预算接纳，着色与 Compute 仍由对应的绘制模块执行。`GraphicsFrame.load` 的 `trackedPages` 为索引条目数，`visiblePages` 为视锥相交数，包含被业务隐藏的候选页。`residentBytes` 和 `uploadedBytes` 不重复计算共享的网格表。预算为软上限，允许首个大分配独占一帧，优先回收未被当前帧引用的资源。

```ts
const stream = viewer.geometry.add(async function* (signal) {
  for await (const chunk of decodedPages(signal)) yield chunk;
});
await stream.ready;
viewer.stage.view.fit(false);
stream.setVisible(false);
stream.setVisible(true);
stream.dispose();
```

数据源负责解码和 I/O，必须提供场景坐标、有效索引和覆盖图元的有限包围盒 `[minX, minY, minZ, maxX, maxY, maxZ]`。直接交付的 mesh 需把节点或实例变换烘焙进坐标。句柄借用不可变数组，直到释放或失败。`ready` 表示数据源交付完成，等待实际显示用 `stage.captureNextFrame()`。中途 `dispose()` 触发 AbortSignal、调用迭代器的 return 并忽略迟到页，未完成的 ready 以 AbortError 结束。错误会释放该流已交付的页。`viewer.geometry.clear()` 仅清除这些外部页，`viewer.clear()` 同时清理模型与涡环。无限流需在应用层分段并释放旧句柄，缓存回收仅释放 GPU 表示。

**边界与验证**。外部页是显示层，暂不创建可测量的 Body。原生 InstancedMesh、蒙皮、变形动画、交错属性和部分绘制范围保留原路径。外部 Gaussian 页的排序仅在页内逐核执行。使用 `pnpm verify:geometry http://127.0.0.1:8901/` 验证 24 个 GLB 节点共享几何、剔除、混合流、隐藏、取消和回收。配合 `verify:large-step`、`verify:huge-model`、`verify:rendering` 和 `verify:package` 检查模型与 SDK。协议、索引映射、预算回退与模块边界的正反例进入提交和推送门禁。

#### 场景渲染路由

`renderer/frames/framePlan.ts` 决定本帧允许的路径，`renderStrategy.ts` 细化单模型策略，`GeometryPass` 持有每个模型的派生资源。数据域的几何层不接触相机、WebGPU 或帧预算。

| 场景 | 提交策略 |
|---|---|
| 一般网格、全质量单体 | Direct，默认原始索引。大型单体 GLB 可在后台优化全精度索引顺序 |
| 兼容 CAD 装配 | Batched，按 Worker 交付批与 65,536 顶点上限合并，逐件保留显隐、材质和拾取 |
| 降质运动、装配局部放大 | 每批最多 32 个连续范围包围盒，WebGPU Compute 写入间接绘制参数，部分显隐的批保留普通绘制 |
| 降质运动、单体局部放大 | 按需构建全精度 Meshlet 和视锥剔除命令 |
| 降质运动、单体整体可见 | GPU 选择简化或原始索引，估算误差超过 4 px 时使用原始索引 |

运动派生路径的起点为 10 万三角形。模型包围盒投影越过 ±1.1 NDC 视为局部视图。单体限定实体模式、无剖切、无高亮、无爆炸的兼容静态不透明网格。绘制后立即恢复原几何，截图保持全质量。移除模型时终止 Worker，释放派生索引和 GPU 计算资源。

单模型实体导航按投影尺寸分档比较局部剔除与直绘（装配用普通合批作基线）。两帧预热后交替各取六帧，从提交前计到 GPU 队列完成，包含排队和回调延迟。剔除耗时中位数至少降低 5% 才继续使用。采样间隔超过 3 秒重新开始，决策缓存约 30 秒。每档同时最多一次等待，不主动产生新帧。显式强制剔除和手动分路径基准跳过反馈。

运行以下命令复核。

```sh
pnpm verify:architecture
pnpm build
node scripts/serve-dist.mjs / 8901
# 在另一终端运行，替换为本地文件
node scripts/verify-geometry-views.mjs http://127.0.0.1:8901/ model.glb model.stl
# 以下运动测试需要可简化的大单体
node scripts/verify-geometry-views.mjs http://127.0.0.1:8901/ large.glb large.stl --motion
node scripts/verify-face-clusters.mjs ../prism-geometry/dist/fluid_domain.step http://127.0.0.1:8901/ adaptive --motion
```

### 模块边界和通信

[Prism 分簇、计算后端和体渲染约束](prism-rendering.md)规定了四个可选职责的依赖方向。目录出现时自动检查，当前无需创建空实现。仅预留 `viewer/compute.ts` 从后处理公开入口装配计算后端，其他 Viewer 模块保持原依赖方向。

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

### Git 提交与推送门禁

每次 commit、push 前必须通过架构夹具和全量源码检查。禁止使用 `--no-verify` 绕过，也不要为通过检查扩大预算。失败时查看文件、行号和具体规则，修复后重新暂存。

- 在仓库根目录运行 `pnpm install` 时，prepare 安装本仓库的 pre-commit 和 pre-push。禁用生命周期脚本时运行 `pnpm hooks:install`。已有同名 hook 或自定义 core.hooksPath 会保留，需将 `node scripts/architecture-gate.mjs pre-commit` 和 `node scripts/architecture-gate.mjs pre-push` 分别接入原 hook，传递失败状态。pre-push 需要 Git 的原始标准输入。
- 两个 hook 先运行本地 `tests/unit/architecture.test.mjs` 正反例，再用本地规则读取 Git 对象。提交检查暂存树，推送检查每个非删除目标的最终树，相同树只检查一次。无需 checkout，不执行待推送分支的脚本。历史中间提交不重复扫描。
- `pnpm verify:architecture` 手动检查工作区，`pnpm typecheck` 包含同一门禁，供 CI 复核。范围是 src 下的 JS、TS、JSX 和 TSX 源文件，不扫描生成产物或 public 下的独立示例。Git 本地 hook 无法替代远端分支保护。
- 新文件最多 500 个非空行，存量装配入口见上文。新函数体最多 100 行（按物理行近似，忽略空行、整行注释和单独的花括号），控制流嵌套最多 4 层，else if 与 if 同层，回调单独计算嵌套。超过 4 个形参改用命名输入对象。禁止显式 any。已有 24 个超限函数在 `scripts/function-budgets.mjs` 按文件、函数和具体指标逐项封顶，重构时同步调低或删除例外。
- 依赖方向、公开入口、通信、Worker 归属及上述预算由静态检查执行。资源释放、取消、按需绘制和相同几何的缓冲复用仍需相应的行为回归和人工评审。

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

同机 FreeCAD 1.0 在 0.2 mm 和 0.5 rad 下读入 93.24 MiB 模型用时 14.67 秒，细分 2,746 个实体用时 39.28 秒，输出 1,138,927 个三角形。GT8 的对应计时为 6.55 秒和 6.17 秒，153 个实体和 22 个独立壳体共输出 301,022 个三角形。两套引擎的三角密度仍有差别。FreeCAD 的文档导入是另一条入口，93.24 MiB 模型导入和重算用时 103.86 秒，包含 25,842 个文档对象。

### 93.24 MiB STEP 历史实测（切换 Prism 之前）

2026-11-30，在 Apple Metal、Chrome 158、相同 CAD 精度和固定视角下回归。原文件 SHA-256 以 `35b10ada0912` 开头。完整模型为 2,746 个部件、1,099,164 个三角形。

- 最后一轮断网冷开首帧 20.14 秒，首批 18,100 个三角形，完整帧 25.62 秒。同页内存重开 139 毫秒。关页后在同一浏览器配置中新开标签页，OPFS 从 41.70 MiB 缓存恢复完整帧用时 298 毫秒。另一次包含取消回滚的运行中，跨页完整帧为 1.20 秒。两轮磁盘命中均跳过重新解析。
- 在实体 ID 缓冲预热后，对四个不同的可见部件分别做首次精确拾取。最后一组兼容路径与原生路径的中位耗时为 3.0 和 0.3 毫秒，对应的展开位置缓冲为 1,150,524 和 0 字节。样本只覆盖该视角。相同几何、部件和面 ID、三角形、三维命中点，以及显隐和高亮图像均通过对照。

2026-12-02，在同一份 93.24 MiB 文件的带符号 Wasm 采样中，STEP 读流用时 5.34 秒，CAD 实体转换 14.59 秒，原生细分 4.93 秒，导出网格缓冲 0.18 秒。CAD 转换中的 `ShapeFix_Shape::Perform` 约占 11.63 秒采样时间。去掉 STEP 实体类型的重复查表后，交换运行顺序的两组 Node 对照分别节省 188 和 119 毫秒读流时间，装配路径、颜色和几何缓冲逐字节一致。将 Wasm 分配器换成 emmalloc 的对照多用约 0.9 至 1.0 秒，产品保持原分配器。

应用生产构建的断网回归中，93.24 MiB 首帧 18.84 秒，完整帧 23.83 秒，跨标签页从 OPFS 恢复完整帧用时 385 毫秒。首帧的 18,100 个三角形可以完成面拾取，全部 23 个网格批次传完后，所选部件和面保持一致。完整场景与改动前对照的几何、装配路径、精确命中及显隐、高亮截图一致。GT8 断网首帧和完整帧均为 11.91 秒，跨页恢复完整帧为 123 毫秒。两份实模保存及恢复检查视图时，主线程均复用了 CAD Worker 校验过的文件内容指纹。

同轮 93.24 MiB 旋转测试使用 1440 × 900 视口和 DPR 2。性能档提交与清晰档相同的几何，移动时像素数由 518.4 万降至 129.6 万。两档的浏览器帧回调间隔中位数均为 16.7 毫秒，P95 分别为 16.7 与 16.8 毫秒。

GT8 的逐部件细分对照将 Wasm 堆容量从 1.68 GiB 降到 755 MiB，同一偏差输入下三角形从 269,350 变为 269,352，法向缓冲也有差异。该实验保留在隔离构建，应用继续使用通过逐字节对照的细分策略。

曲面修复现在在发现边的顶点需要更新时才复制曲线表示，继续执行原有的修复和容差步骤。93.24 MiB 样本在同一 Chrome、同一 WebGPU 前端、断网冷开下按旧、新、新、旧的顺序切换引擎。首帧从 18.65–18.75 秒降到 17.35–17.47 秒，完整帧从 23.69–23.84 秒降到 22.55–22.67 秒。GT8 和 93.24 MiB 的引擎输出均通过逐字节对照。

93.24 MiB 样本开启边线时，隐藏一个部件后为 89 次绘制，使用逐部件边线时为 2,833 次。间隔隐藏约三分之一的部件后分别为 90 和 1,920 次。两种绘制方式的可见线段坐标和顺序一致。在固定 DPR 2、相同转动轨迹和性能档下，单部件隐藏后的帧回调间隔 P95 从 33.3 毫秒降到 16.7 毫秒，CPU 提交中位数从 6.6 毫秒降到 1.3 毫秒。截图中的最大样本差异为 129.6 万像素中 12 个像素，其中 1 个像素的通道差大于 2。模型全显示、几何拾取和离线重开沿用同文件回归。

GT8 的新构建断网首帧和完整帧均为 11.33 秒，跨页磁盘恢复为 125 毫秒。全选 175 个部件用 9 次绘制，逐件轮廓用 176 次。框选局部的 64 个部件分别用 10 和 69 次，两组对照均无通道差超过 8 的像素。GT8 断网剖切、检查视图恢复、后摄饰件圆弧测量和近距离拾取也通过回归。

“选择其他部件”在部件包围盒内继续用每组 32 个原始三角形的包围盒筛选。命中候选保留原三角形的相交计算和深度排序规则。索引按渲染几何缓存，首次查询才生成。`verify:selection-tools --model=FILE --offline` 在清除 HTTP 缓存、断网并重载后，用各 49 条固定射线与逐三角形遍历比较。GT8 命中查询的 P95 从 21.1 毫秒降到第一轮的 1.4 毫秒、重复查询的 0.5 毫秒，93.24 MiB 样本从 23.4 毫秒降到 2.5 和 1.8 毫秒。透视、显隐、正交剖切和爆炸视图的命中部件、距离和顺序一致。

2026-12-03，CAD Assistant 1.6.0 在同一台 Mac 上打开两个原始 STEP，实际窗口可见源颜色和边线，拖动改变了两个模型的视角。进行窗口采样时，从 Finder 的“打开方式”选中 CAD Assistant，记录每次观察的时刻、导入指示与可见画面。GT8 在约 55.8 秒仍显示导入，约 67.0 秒采到完整画面。93.24 MiB 样本在约 5.7 秒仍显示导入，约 67.9 秒采到完整画面。桌面窗口使用 Shaded with Edges、LOD0、100% 渲染分辨率，抗锯齿关闭。采样间隔内的首帧、实际网格偏差和操控帧时间仍需核对。
