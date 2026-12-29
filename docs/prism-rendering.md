# Prism 分簇、计算与渲染计划

## 当前生效的架构约束

[Geometry 中间层](architecture.md#geometry-中间层与唯一簇契约)统一处理已有簇与普通网格。下文的 v1 快照是该契约的 Prism 输入，原生面分簇属于解析器内部调度。

PWA 的 STEP、IGES 继续复用 Prism Rust/WASM 和现有 Worker。SDK 与 PWA 使用同一份 Prism 分发文件。浏览器按实体定义解码，符合条件的大单体在定义内继续按面分簇。现有 `public/volume` 是独立的 WebGL2 双视图示例。

保留六个业务域。以下职责按需设置目录。表中限制针对源码直接导入，包括类型、再导出、动态导入和静态 Worker 路径。各目录允许引用自身实现。

| 可选职责 | 状态与资源归属 | 允许的其他依赖 |
|---|---|---|
| `data/contracts` | 几何簇、场数据、计算请求和结果的纯数据契约 | 本域 arrays、catalog |
| `postprocessing/compute` | Rust/WASM 计算适配器、Worker 与临时内存 | data 公开入口 |
| `renderer/compute` | WebGPU Compute、WGSL 与临时 GPU 缓冲，借用渲染设备 | data 公开入口和现有 Three 包 |
| `renderer/volume` | 射线步进、高斯泼溅的显示资源与绘制 | data 公开入口和现有 Three 包 |

两个 compute 目录由各自域根显式导出工厂，内部其他职责不得直接导入 compute 实现。`viewer/compute.ts` 是唯一可直接引用 postprocessing 公开入口的 Viewer 装配文件。它同时从 renderer 入口获取 GPU 工厂。调用方只持有按操作注入的接口，替换计算后端无需修改绘制方法。Prism 文件解码仍归 loaders/cad，主渲染器不解释 STEP 记录。

运行 `pnpm verify:architecture` 检查实际 src 文件，运行 `node --test tests/unit/architecture.test.mjs` 检查虚拟模块正反例。检查不覆盖 public 下独立示例、Rust 仓库、间接运行时行为或性能。Worker 协议和实际设备由下方的独立夹具覆盖。

## 已接入的路径

### P0 与 P1 · 按面流式导入

在 PWA 的 Prism Viewer 路径，单定义、单放置、至少 4096 面且不需要共享曲线的平面直边 STEP 复用原生 Shell 的排序、朝向和分簇方法。先取外壳首尾的 256 面。多实例、曲面、独立 CPU 解码和不符合条件的模型沿用原路径。Prism Rust 源码位于相邻的 `prism-geometry` 仓库，更新后按 [PWA 构建步骤](prism-pwa.md) 一起生成 kernel.js 与 prism.wasm。

- 内核每次传输一个 v1 包。簇头含 `clusterId`、`total`、`instanceId`。当前只接受唯一放置，实例编号固定为 0。每个 span 是四个 u64，依次为 Body、Face、起始索引和排他结束索引。位置为 f32 毫米坐标，末尾六项为最小和最大坐标。法线与顶点对齐，索引为簇内 u32，颜色为 RGBA8。Rust 校验面数、局部索引和有限值，并在单位转换时计算包围盒。
- 每条解码通道同时只借出一个包。外层 Worker 按编号消费，检查面唯一性、区间连续性和完整性。首批、累计索引数量翻倍时和最终批发布连续快照，等待接收方确认后继续。这样能直接复用已有拾取和测量代码，代价是 Worker 仍保留原始簇到最终合并，快照需要复制和上传。
- `GeometryCluster` 是 Viewer 收到的快照。选择键为导入会话内的 `(prism.bodyId, prism.instanceId)`，Body 用十进制字符串保留全部位数，`faceIds` 是与 `faceRanges` 平行的 BigUint64Array。更新只替换原 Mesh 上的 geometry，释放旧资源。取消移除预览。分簇缺面、修复或校验失败时，场景加载器先回滚，再整件解析一次。取消不会触发回退。

### P2 · 成本调度

Rust 在扫描 ADVANCED_FACE 时估计孔数 h，用 `1 + h × (4 + floor(log2(h + 1)))` 估计工作量。预览之后按连续区间累计至 4096，超预算的单面独占任务，较重任务先派发。此估计值只影响顺序，不参与几何计算。它不能限制异常大单面的内存，也没有为任意曲面拟合代价。

### P3 · 规则区域计算

SDK 调用方提供 Prism 静态资源目录和一批规则网格。每个 Bézier 面需要 16 个 xyz 控制点。NURBS 使用两条展开的结点向量、控制点和可选权重。每轴分段数为 1 到 512。

```ts
import { configureCadAssets, sampleSurfaceGrids, type GridSurface } from "mz-3d-viewer";

configureCadAssets({ baseUrl: "/wasm/prism/", prism: true });
const surfaces: GridSurface[] = [{
  kind: "bezier", steps: 96,
  controls: Float64Array.from({ length: 48 }, (_, i) => Math.sin(i))
}];
const controller = new AbortController();
const signal = controller.signal;
const reference = await sampleSurfaceGrids(surfaces, { signal });
const result = await sampleSurfaceGrids(surfaces, { device, signal });
```

省略 device 时由 Prism Worker 计算 f64。传入渲染器已有的 GPUDevice 时复用 Rust Plan 打包和 WGSL 求值，按相同顺序生成 f32 xyz 与 u32 三角索引。offsets 按顶点计，包含结束哨兵。调用方拥有返回数组，输入不转移。调用 `controller.abort()` 取消等待或丢弃已提交的结果。适配器释放临时缓冲区，不销毁借用的设备。显式指定 GPU 失败时返回错误。裁剪面、跨面共边和约束三角化仍由原 STEP 路径负责。暂不自动把 STEP 曲面切到 GPU。

### P4 · 交互期间绘制

[场景渲染路由](architecture.md#场景渲染路由)独立选择 CAD 合批、全精度 Meshlet 剔除和 LOD。Prism 继续负责 Rust/WASM 离散和原生面簇。CAD Worker 仅在大装配或足够大的交付批次上准备合批，按 16 位顶点寻址容量截断。全显时跳过原始部件树的重复矩阵更新，局部显隐按成员状态重新选择连续区间或压紧索引。

[统一几何层](architecture.md#扩展统一几何层p4)对兼容的大型索引网格和装配启用分页，Prism 原有批次与未合批的大部件共享视口预算。下述单体运动路径接受可共享顶点属性、整段绘制的静态单体。主线程保留原几何，结构化克隆输入到 `meshlets.worker.ts`，按模型与任务类型复用结果。返回消息用 `ok` 区分成功和错误，用 `mode` 区分绘制布局。创建期间与计算失败时继续直绘。卸载模型时终止 Worker 并释放 GPU 资源，派生几何只拥有索引和间接命令。

- `direct`。十万三角形起的兼容单体 GLB 将 u32 索引副本交给 `indexOrder.worker.ts`。每 96 个索引统计一次不同顶点数，已有较高复用率时跳过。meshoptimizer 重排三角形后映射回原顶点编号，仅在累计引用数降低超过 10% 时采用。原始索引继续用于拾取。
- `cull`。Rust 对三角形中心生成每轴 10 位的 Morton 码，基数排序后按预算划分连续区间。每个叶子最多 128 个顶点和 128 个三角形，非索引三角形通常先碰到顶点预算。构建过程中以深度优先顺序输出叶子，丢弃内部节点。每叶输出两个 vec4，分别是局部最小坐标加首索引、最大坐标加结束索引（不含）。索引偏移存为 f32，因此达到 2²⁴ 个索引时保留直接绘制。每 32 叶共用一条间接命令，末组补零。GPU 保守裁掉两端，区间内可能保留不可见三角形。这个空间索引只供绘制，未接管精确拾取。
- `lod`。已有 u32 索引直接复用，其他输入统一到 u32。有索引时将法线加入简化误差。只有位置和法线的无索引三角网格先合并同位置且单位法线点积大于 0.999 的角点，再稀疏简化。缺少可用法线时保持原精度。meshoptimizer WASM 简化后保留三角形不超过一半的结果。Worker 输出连续的简化和原始索引、简化索引数及物空间误差。代价是多驻留一份完整索引。GPU 按模型比例、投影、画布高度与包围球近端深度估算屏幕误差，阈值 4 px。透视相机进入包围球时使用完整索引。每次只发出一条 indexed indirect 命令。正常帧不读回。

空间内核源码在 `rust/geometry/lib.rs`。安装 `wasm32-unknown-unknown` 目标后用 `pnpm build:geometry` 重建并同步提交 `src/renderer/geometry/spatial.wasm`。二进制内联在按需启动的 Worker 中，应用与 SDK 共用同一实现。每个任务单独实例化，调用可能扩容的导出函数后重新获取内存视图。架构夹具限制加载入口并直接验证发布的 WASM，覆盖非索引输入、重复三角形、绕序、空间范围、顶点预算和非法索引。

[主视口体渲染](architecture.md#体渲染与高斯泼溅p2)支持在 WebGPU 射线步进和高斯泼溅之间实时切换，独立页面保留双视图对照。不同方法，共享同一份合成场、时间、相机和密度。隐藏的方法不绘制也不排序。切换显示方法不重建数据，不改变计算后端。暂不将合成涡环当作 CAD 体数据导入。

## 后续扩展和验收清单

0. 运行时协议夹具。用真实 Prism WASM 验证 STEP 立方体，再用人工拆分的大单体隔离验证背压。拒绝非法布局和重复簇。验证同体多簇、多实例、取消、后端替换、离线切换。
1. 移植 Prism 原生分簇到浏览器。先复用单放置平面直边、至少 4096 面、首批 256 面、后续最多 4096 面的路径。遇修复或缺面清理临时场景后整件回退一次。保持选中、显隐、测量锚点及源边去重。比较整件和分簇的源 ID、面三角形、颜色、边和装配路径。
2. 用边数、孔数、曲面类型和预估三角形数拟合任务成本，在成本和内存预算内分组。优先覆盖整体包围盒，避免全量预扫描拖慢首帧。
3. Rust f64 保留边界、共享采样和约束三角化。复用 Prism Tile 与 WGSL，比较 CPU 和 GPU 规则区求值，检查裂缝、法向、误差及传输成本。WebGPU 设备由渲染端提供。
4. 单独评估 Meshlet、裁剪和 LOD。绘制粒度独立于离散任务。与现有 CAD Batching 对照，通过实测再切换默认路径。

涉及性能的迭代对 fluid_domain、5 万 Box、GT8、93 MiB STEP 分别记录冷开首个正式绘制帧、完整耗时、峰值内存、传输字节、帧间隔 P95 和拾取一致性。桌面端的 296 ms 首帧仅作历史参考。参考 [现有 PWA 接入](prism-pwa.md)。

## 当前复现实测

在本机 Chrome WebGPU、1200 × 800 视口用 205 MiB 的 fluid_domain.step 跑三轮，每种模式各开一个浏览器。各列为第 1 / 2 / 3 轮，单位毫秒。首帧从指定文件前开始计时，在 Stage 的 render 事件中记录首个含三角形的帧。完整帧为最终三角形数量首次出现的时刻，不含后续边线和 Meshlet 的后台准备。

| 模式 | 首帧 | 完整帧 | 通道最后结果到达时间差 | 最慢单任务 | 解码通道 WASM 线性内存峰值之和 |
| --- | --- | --- | --- | --- | --- |
| 整件 | 7862 / 6754 / 3054 | 7862 / 6754 / 3054 | 不适用 | 未采集 | 未采集 |
| 固定 32 簇 | 1195 / 1286 / 610 | 6326 / 5713 / 2341 | 2148 / 1474 / 743 | 2276 / 1970 / 794 | 每轮 154 MiB |
| 自适应 141 簇 | 2115 / 493 / 538 | 9924 / 2380 / 2490 | 295 / 61 / 65 | 1065 / 378 / 284 | 每轮 77 MiB |

内存只统计各解码实例上报的 memory.buffer.byteLength，不含索引、快照、浏览器和 GPU。通道时间差包含背压和传输。三轮都有内存与尾部等待收益。机器负载波动大，第一轮和第三轮自适应完整帧慢于固定分簇，尚不能断言其端到端更快。取消和模拟中途故障的回归中，重试仅一次，最终与整件按源面 ID 逐项比较 123784 面、546676 个三角形的坐标、法线、颜色及索引展开顺序，结果一致。

规则网格夹具包含 96 个 Bézier 面和一个加权 NURBS 面，共 926144 顶点。最近一次 Rust / GPU 首次调用 30 / 33 ms，第二轮 31 / 26 ms，包含 Worker 启动、打包、传输和回读。最大坐标分量绝对误差 5.89 × 10⁻⁶，三角索引与 offsets 完全一致。GPU 首次编译耗时有波动，其他规模和坐标范围需要重新对照。

路由改造前的运动测试保持像素比一致，实体模式下每帧等待 GPU 队列完成。两条路径各预热 4 帧，再以完整、简化、简化、完整的顺序各画 32 帧。按每轮均值取三轮中位数，原路径 1.64 ms，Meshlet 1.21 ms。完整网格 546676 三角形，简化网格 60289 三角形，视锥外 GPU 命令回读为 0。单 Body 在原 CAD Batching 中走普通绘制，此对照不代表多部件合批性能或真实屏幕刷新率。

在 Viewer 根目录运行以下命令。构建预览与开发服务器分别在两个终端启动，曲面夹具从开发服务器导入 SDK 源入口。

```sh
pnpm typecheck && pnpm test && pnpm build
pnpm exec vite preview --port 18971 --strictPort
pnpm exec vite --port 18972 --strictPort
```

```sh
model=../prism-geometry/dist/fluid_domain.step
url=http://localhost:18971/
node scripts/verify-face-clusters.mjs "$model" "$url" whole
node scripts/verify-face-clusters.mjs "$model" "$url" fixed
node scripts/verify-face-clusters.mjs "$model" "$url" adaptive --motion
node scripts/check-cluster-parity.mjs "$model" "$url"
node scripts/verify-surface-grids.mjs http://localhost:18972/
```
