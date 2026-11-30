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
│   ├── fields.ts：压力的节点或单元关联、单位与值域
│   └── modelStore.ts：数据集注册、激活与移除
├── 数值数据  arrays/
│   ├── surface.ts：坐标、法线、索引、压力值及关联位置
│   └── cadFaces.ts：原始 CAD 面区间解码与查找
└── 生命周期  lifecycle/
    └── cadCache.ts：按内容和精度复用本标签页的网格缓冲

渲染  renderer/
├── 几何绘制  geometry/
│   ├── surfaceAdapter.ts、importedSurfaces.ts：CPU 部件与渲染树的适配
│   ├── cadBatches.ts：流式装配批次移交
│   ├── appearance.ts、materials.ts、environment.ts、inspectionLighting.ts：材质与光照
│   ├── buildEdges.ts、cadEdges.ts、edges.worker.ts、protocol.ts：边线提取与共享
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
│   └── cameraNavigation.ts、controller.ts：取景、投影、相机过渡及控制器适配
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
└── 大型结果缓存（规划）
    └── 按数据集、变量和时间步读写本地结果块（OPFS / IndexedDB）
```

## 运行时边界

- **应用装配**。浏览器从 `main.ts` 启动，SDK 从 `lib/` 导出，DOM 控件放在 `ui/`。它们通过 `viewer/` 协调六个业务模块。`Stage` 保留 SDK 的场景接口，导航状态归 `CameraNavigation`，帧调度与截图归 `FrameLoop`。
- **导入与数据**。`viewer/parseOne.ts` 连接解码器和渲染适配器。`viewer/importFile.ts` 逐批向场景发布部件，失败或取消时回滚。部署在 `public/wasm/occt/` 的经典 Worker 和 Wasm 是 CAD 转换的运行资源，由应用与 SDK 通过相同的资源 URL 契约加载。
- **渲染与交互**。GPU ID 绘制和单像素回读属于渲染。点击、悬停、测量与探针通过端口消费命中。渲染和交互之间没有直接导入；视图操作内部可以使用 Three 相机和控制器。
- **后处理**。VTP Worker 调用后处理模块生成展示数据。渲染器消费缓冲，探针按部件、三角形和局部坐标查询原始场值。CPU 数据管理和后处理独立于 Three。
- **范围**。大 STEP 使用有上限的标签页内存缓存，应用与引擎使用版本化 Cache Storage，偏好使用 localStorage。体网格切面、等值面、流线与 OPFS 大型结果磁盘缓存是后续能力。

`pnpm verify:architecture` 检查上述三级布局、静态依赖和 Worker 入口。`pnpm verify:package` 验证没有 Three 导入映射和 WebGPU 时的 CPU 数据入口（含 STL）。实际模型验收见 [README](../README.md#large-step-files)。
