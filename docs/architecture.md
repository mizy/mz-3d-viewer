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
│   └── modelStore.ts：数据集注册、激活与移除
├── 数值数据  arrays/
│   ├── surface.ts：坐标、法线、索引、压力值及关联位置
│   ├── cadFaces.ts：原始 CAD 面区间解码与查找
│   └── cadLayers.ts：从网格边界识别共面的 CAD 薄板饰件
└── 生命周期  lifecycle/
    └── cadCache.ts：按内容和精度复用本标签页的网格缓冲

渲染  renderer/
├── 几何绘制  geometry/
│   ├── surfaceAdapter.ts、importedSurfaces.ts：CPU 部件与渲染树的适配
│   ├── cadBatches.ts：流式装配批次移交
│   ├── cadLayerDepth.ts：为共面饰件统一表面、边线和拾取的深度顺序
│   ├── appearance.ts、materials.ts、environment.ts、inspectionLighting.ts：材质与光照
│   ├── buildEdges.ts、cadEdges.ts、edges.worker.ts、protocol.ts：CAD 面边界提取与共享
│   ├── explode.ts、edgeHighlight.ts：部件变换与边线高亮
│   ├── surfacePicker.ts、pickScene.ts、pickPass.ts、surfaceHit.ts、cadFaces.ts：GPU 命中与面解析
│   └── cadSurfaceBatches.ts：成员掩码管理批内显隐，高亮保留原始部件和面区间
├── 场结果绘制  fields/
│   └── pressureSurface.ts、pressureMesh.ts：绑定派生缓冲，按色标绘制压力
└── 帧与 GPU 资源  frames/
    ├── createRenderer.ts、dispose.ts：设备初始化与资源释放
    ├── frameLoop.ts、frameScheduler.ts：按需更新、合并帧请求和截图
    └── viewportRenderer.ts、navigationQuality.ts：绘制提交与运动画质

交互  interaction/
├── 视图操作  navigation/
│   ├── navigationInput.ts、pivotGizmo.ts：导航输入与旋转中心反馈
│   ├── cameraNavigation.ts、controller.ts：取景、投影、相机过渡及控制器适配
│   └── viewDepthBounds.ts：用视锥侧面裁剪模型包围盒，计算当前视口的近远深度
├── 拾取与选择  picking/
│   └── canvasSelection.ts、inspectionHover.ts、selection.ts：点击、悬停与实体选择状态
└── 测量与探查  inspection/
    ├── inspectionInput.ts：工具路由、点击顺序与过期读数处理
    └── measurement.ts：局部锚点、距离、角度和比例尺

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
- **导入与数据**。`viewer/parseOne.ts` 连接解码器和渲染适配器。`viewer/importFile.ts` 逐批向场景发布部件，失败或取消时回滚。部署在 `public/wasm/occt/` 的经典 Worker 和 Wasm 是 CAD 转换的运行资源，由应用与 SDK 通过相同的资源 URL 契约加载。
- **渲染与交互**。GPU ID 绘制和单像素回读属于渲染。点击、悬停、测量与探针通过端口消费命中。渲染和交互之间没有直接导入；视图操作内部可以使用 Three 相机和控制器。
- **后处理**。VTP Worker 调用后处理模块生成展示数据。渲染器消费缓冲，探针按部件、三角形和局部坐标查询原始场值。CPU 数据管理和后处理独立于 Three。
- **范围**。大 STEP 依次查询标签页内存和有大小上限的 OPFS 缓存，应用与引擎使用版本化 Cache Storage，偏好使用 localStorage。体网格切面、等值面、流线与仿真时间序列缓存是后续能力。

`pnpm verify:architecture` 检查上述三级布局、静态依赖和 Worker 入口。`pnpm verify:package` 验证没有 Three 导入映射和 WebGPU 时的 CPU 数据入口（含 STL）。实际模型验收见 [README](../README.md#large-step-files)。

## Web platform support

| 能力 | 接入位置和兼容路径 | 验证 |
| --- | --- | --- |
| **OPFS** | STEP Worker 在内存未命中后按内容 SHA-256、精度、引擎和格式版本查询。缓存保留共享缓冲布局、面区间和批次成员。完整条目通过校验后才发送给主线程，写入关闭时原子替换。 | `verify:large-step --offline --disk-reopen --member-states` 用同一文件核对跨标签页恢复、几何哈希和命中。小装配单独覆盖写入中断、缓存损坏和精度切换。[OPFS](https://developer.chrome.com/docs/capabilities/web-apis/file-system-access) |
| **原生三角形编号** | `PickScene` 在支持的 WebGPU 设备上使用 `primitive_index`，按 draw range 起点映射回原始面。拾取代理按源部件绘制，实例编号独立。缺少能力时复用已有精细拾取。 | `verify:inspection` 和 `verify:pressure --fallback` 覆盖实例、剖切、面选择和压力采样。大装配支持 `--measure-picks`。[WGSL](https://www.w3.org/TR/WGSL/#builtin-values-primitive_index) |
| **带标注的压力截图** | 应用截图从 `FrameLoop` 取得全分辨率底图，通过 `pressureCapture.ts` 在导出时合成色标和读数。支持时绘制 drawable HTML，其他环境使用 Canvas 2D。 | `verify:pressure` 检查 DPR 2、标签像素、读数更新和实际下载。可用 `--fallback` 强制兼容路径。[HTML-in-Canvas](https://developer.chrome.com/blog/html-in-canvas) |
| **WebMCP** | `ui/modelTools.ts` 通过 `document.modelContext` 注册模型摘要与压力采样。读取数据层和原始压力，按模型 ID 校验采样目标，部件名称分页返回。 | `verify:pressure --webmcp --offline` 在启用接口的 Chrome 中实际发现、执行工具，并验证中心 100 Pa。[WebMCP](https://developer.chrome.com/docs/ai/webmcp/imperative-api) |

### 93.24 MiB STEP 实测

2026-11-30，在 Apple Metal、Chrome 158、相同 CAD 精度和固定视角下回归。原文件 SHA-256 以 `35b10ada0912` 开头。完整模型为 2,746 个部件、1,099,164 个三角形。

- 最后一轮断网冷开首帧 20.14 秒，首批 18,100 个三角形，完整帧 25.62 秒。同页内存重开 139 毫秒。关页后在同一浏览器配置中新开标签页，OPFS 从 41.70 MiB 缓存恢复完整帧用时 298 毫秒。另一次包含取消回滚的运行中，跨页完整帧为 1.20 秒。两轮磁盘命中均跳过 OCCT。
- 在实体 ID 缓冲预热后，对四个不同的可见部件分别做首次精确拾取。最后一组兼容路径与原生路径的中位耗时为 3.0 和 0.3 毫秒，对应的展开位置缓冲为 1,150,524 和 0 字节。样本只覆盖该视角。相同几何、部件和面 ID、三角形、三维命中点，以及显隐和高亮图像均通过对照。
- 在隔离的本地测试源用同一份启用 pthread 的 OCCT 二进制切换内部网格器的并行选项，按 1、4、4、1 的次序冷开。单线程原生细分耗时 5.63 和 6.62 秒，四线程耗时 8.12 和 8.45 秒。四次 Wasm 堆均为 546.7 MiB。另一次在线程入口计数的复核确认确有 1 和 4 个线程分别参与面网格划分，耗时为 5.83 和 8.34 秒。相同精度下几何哈希一致。产品使用原单线程引擎，多线程构建及对照命令保留用于其他模型。[复现实验](../README.md#compare-threaded-occt-on-the-same-file)
