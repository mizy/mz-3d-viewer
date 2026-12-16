import * as THREE from "three/webgpu";
import type { Meta, StoryObj } from "@storybook/html-vite";
import type { ModelViewer, ScenePreset } from "../src/lib";
import { SCENE_PRESETS } from "../src/viewer/scenePreset";
import { useViewer, type ViewerUi } from "./support";

type Args = { weighted: boolean; reverse: boolean; preset: ScenePreset; blocker: boolean; selected: boolean; section: boolean; xray: boolean };

const meta: Meta<Args> = {
  title: "Viewer/Transparency",
  parameters: { layout: "fullscreen" },
  argTypes: { preset: { control: "select", options: Object.keys(SCENE_PRESETS) } }
};
export default meta;
type Story = StoryObj<Args>;

function useOriginal(viewer: ModelViewer, root: THREE.Group, name: string): void {
  const { stage } = viewer;
  stage.addModel({ root, format: "gltf", warnings: [], sourceUnit: { label: "毫米", mmPerUnit: 1 } }, name);
  stage.setActiveMaterial("original");
  stage.setStandardView("front", false);
  stage.fitToActive();
}

function buildLayers() {
  const root = new THREE.Group();
  const geometry = new THREE.BufferGeometry();
  const positions: number[] = [];
  const colors: number[] = [];
  const order = [0, 1, 2, 0, 2, 3];
  const layers = [0xf74549, 0x2fff9b, 0x4471ff, 0xffcd4a, 0x2adce1, 0xff62d7].map((hex, layer) => {
    const color = new THREE.Color(hex).toArray();
    for (const [horizontal, vertical] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      positions.push(horizontal * 42 + layer * 4 - 10, vertical * 40 + layer * 3 - 8, 36 - layer * 12);
      colors.push(...color);
    }
    return order.map(index => index + layer * 4);
  });
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const forward = Uint16Array.from(layers.flat());
  const reverse = Uint16Array.from([...layers].reverse().flat());
  geometry.setIndex(new THREE.BufferAttribute(forward.slice(), 1));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide
  }));
  mesh.name = "Six alpha layers";
  const blocker = new THREE.Mesh(new THREE.BoxGeometry(23, 66, 8), new THREE.MeshBasicMaterial({ color: 0x7186a2 }));
  blocker.position.set(9, -9, 12);
  blocker.name = "Opaque depth blocker";
  root.add(mesh, blocker);
  return { root, geometry, forward, reverse, blocker };
}

const layerFixtures = new WeakMap<ModelViewer, ReturnType<typeof buildLayers>>();

function setIndices(geometry: THREE.BufferGeometry, indices: ArrayLike<number>): void {
  const index = geometry.index!;
  index.array.set(indices);
  index.needsUpdate = true;
}

async function samplePixels(viewer: ModelViewer): Promise<Uint8ClampedArray> {
  const png = await viewer.stage.captureNextFrame();
  const image = new Image();
  image.src = png;
  await image.decode();
  const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height).data;
}

function differingPixels(first: Uint8ClampedArray, second: Uint8ClampedArray, tolerance: number): number {
  if (first.length !== second.length) throw new Error("验收过程中视口尺寸发生变化");
  let changed = 0;
  for (let index = 0; index < first.length; index += 4) {
    const red = Math.abs(first[index] - second[index]);
    const green = Math.abs(first[index + 1] - second[index + 1]);
    const blue = Math.abs(first[index + 2] - second[index + 2]);
    if (Math.max(red, green, blue) > tolerance) changed++;
  }
  return changed;
}

function bindOrderCheck(viewer: ModelViewer, ui: ViewerUi, signal: AbortSignal, fixture: ReturnType<typeof buildLayers>): void {
  const { stage } = viewer;
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "对比正反绘制顺序";
  ui.insertBefore(button, ui.canvas);
  button.addEventListener("click", async () => {
    const previousIndex = fixture.geometry.index!.array.slice();
    const previousMode = stage.transparencyMode;
    button.disabled = true;
    async function compare(weighted: boolean): Promise<number> {
      stage.setTransparencyMode(weighted ? "weighted" : "sorted");
      setIndices(fixture.geometry, fixture.forward);
      const first = await samplePixels(viewer);
      if (weighted && stage.activeTransparency !== "weighted") throw new Error("当前帧使用排序兼容路径");
      setIndices(fixture.geometry, fixture.reverse);
      return differingPixels(first, await samplePixels(viewer), 2);
    }
    try {
      const weighted = await compare(true);
      const sorted = await compare(false);
      signal.throwIfAborted();
      ui.setInfo(`顺序无关相差 ${weighted} 像素 · 深度排序相差 ${sorted} 像素（RGB 容差 2）\n` +
        (weighted === 0 && sorted > 0 ? "通过" : "请检查透明层覆盖范围和 GPU 输出"));
    } catch (error) {
      if (!signal.aborted) ui.setInfo(String(error));
    } finally {
      setIndices(fixture.geometry, previousIndex);
      if (!signal.aborted) stage.setTransparencyMode(previousMode);
      button.disabled = false;
    }
  }, { signal });
}

/** @entry Same triangles, materials and camera with reversed submission order. */
export const AlphaLayers: Story = {
  args: { weighted: true, reverse: false, blocker: true, preset: "studio-dark", selected: false, section: false, xray: false },
  parameters: { controls: { include: ["weighted", "reverse", "blocker", "preset", "selected", "section", "xray"] } },
  render: args => useViewer("六层透明与不透明遮挡", {
    viewerOptions: { edges: false },
    setup(viewer, ui, signal) {
      const fixture = buildLayers();
      layerFixtures.set(viewer, fixture);
      useOriginal(viewer, fixture.root, "Alpha layers");
      bindOrderCheck(viewer, ui, signal, fixture);
    },
    async update(viewer, ui, signal) {
      const { stage } = viewer;
      const fixture = layerFixtures.get(viewer)!;
      setIndices(fixture.geometry, args.reverse ? fixture.reverse : fixture.forward);
      fixture.blocker.visible = args.blocker;
      stage.setScenePreset(args.preset);
      stage.setTransparencyMode(args.weighted ? "weighted" : "sorted");
      await stage.setDisplayStyle(args.xray ? "xray" : "solid");
      signal.throwIfAborted();
      stage.selectPart(args.selected ? 0 : null);
      stage.setSections(args.section ? [{ axis: "x", ratio: 0.5, reversed: false }] : []);
      await stage.captureNextFrame();
      if (!signal.aborted) ui.setInfo(`实际混合路径 · ${stage.activeTransparency} · ${args.reverse ? "反序" : "正序"}`);
    }
  })
};

function buildGlass(): THREE.Group {
  const root = new THREE.Group();
  const shapes = [
    { color: 0xcbf4ff, x: -11, z: 13, roughness: 0.07 },
    { color: 0xffd4ac, x: 15, z: -9, roughness: 0.18 }
  ];
  for (const { color, x, z, roughness } of shapes) {
    const glass = new THREE.Mesh(new THREE.SphereGeometry(28, 48, 24), new THREE.MeshPhysicalMaterial({
      color, roughness, transmission: 0.94, ior: 1.5, thickness: 24, attenuationDistance: 80
    }));
    glass.name = "Physical glass";
    glass.position.set(x, 2, z);
    root.add(glass);
  }
  for (const [column, color] of [0x204478, 0xc7e5ff, 0xc84d19, 0xffd58a, 0x26604a].entries()) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(19, 77, 5), new THREE.MeshBasicMaterial({ color }));
    strip.position.set((column - 2) * 19, 0, -51);
    root.add(strip);
  }
  return root;
}

/** @entry Inspect native glass transmission with a contrasting background and a baked floor. */
export const LayeredGlass: Story = {
  args: { weighted: true, preset: "glass-showcase" },
  parameters: { controls: { include: ["weighted", "preset"] } },
  render: args => useViewer("双层玻璃和烘焙背景", {
    viewerOptions: { edges: false },
    setup(viewer) { useOriginal(viewer, buildGlass(), "Layered glass"); },
    async update({ stage }, ui, signal) {
      stage.setScenePreset(args.preset);
      stage.setTransparencyMode(args.weighted ? "weighted" : "sorted");
      await stage.captureNextFrame();
      if (!signal.aborted) ui.setInfo(`实际混合路径 · ${stage.activeTransparency} · 保留玻璃透射`);
    }
  })
};
