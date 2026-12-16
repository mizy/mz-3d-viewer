import { createStudioEnvironment, createBakedBackdrop, type BackdropBake } from "../renderer";
import * as THREE from "three/webgpu";

type Preset = Readonly<{
  background: number;
  environment: readonly [ambient: number, panels: number, intensity: number] | null;
  direct: number;
  backdrop?: BackdropBake;
}>;

export const SCENE_PRESETS = {
  "studio-dark": { background: 0x090d12, environment: [1, 1, 0.5], direct: 1 },
  "studio-bright": { background: 0xc1cbd3, environment: [3.5, 1, 0.7], direct: 0.8 },
  "glass-showcase": { background: 0x617f99, environment: [2.5, 1.6, 0.8], direct: 0.6,
    backdrop: { ambient: 0.7, lights: [
      { x: -0.22, y: -0.2, height: 0.28, irradiance: 0.23, color: 0x9acaff },
      { x: 0.27, y: 0.18, height: 0.26, irradiance: 0.14, color: 0xffae69 }
    ] } },
  "baked-lighting": { background: 0x29282c, environment: [1.6, 0.8, 0.6], direct: 0.55,
    backdrop: { ambient: 0.2, lights: [
      { x: -0.18, y: -0.06, height: 0.23, irradiance: 0.26, color: 0xffca99 },
      { x: 0.23, y: 0.24, height: 0.24, irradiance: 0.17, color: 0x8abaff }
    ] } },
  "technical-flat": { background: 0x282f38, environment: null, direct: 0.9 }
} as const satisfies Record<string, Preset>;

export type ScenePreset = keyof typeof SCENE_PRESETS;

export function isScenePreset(value: string | null): value is ScenePreset {
  return value !== null && Object.hasOwn(SCENE_PRESETS, value);
}

/** @entry Own the backdrop and environment for one Stage, outside the model tree. */
export class ScenePresets {
  private preset: ScenePreset = "studio-dark";
  private environmentOn = true;
  private lightBackground = false;
  private environment: THREE.Texture | null = null;
  private backdrop?: ReturnType<typeof createBakedBackdrop>;
  private readonly floorBounds = new THREE.Box3();
  private readonly modelBounds = new THREE.Box3();
  private readonly lastBounds = new THREE.Box3();
  private readonly lightPower: number[];

  constructor(private readonly scene: THREE.Scene, private readonly lights: readonly THREE.Light[]) {
    this.lightPower = lights.map(light => light.intensity);
    this.apply(SCENE_PRESETS[this.preset]);
  }

  get current(): ScenePreset { return this.preset; }
  get reflections(): boolean { return this.environmentOn && this.environment !== null; }

  set(preset: ScenePreset): void {
    if (preset === this.preset) return;
    this.preset = preset;
    this.apply(SCENE_PRESETS[preset]);
  }

  setEnvironment(enabled: boolean): void {
    this.environmentOn = enabled;
    this.scene.environment = this.reflections ? this.environment : null;
  }

  setLightBackground(enabled: boolean): void {
    this.lightBackground = enabled;
    const color = this.lightBackground ? 0xc4cbd0 : SCENE_PRESETS[this.preset].background;
    if (this.scene.background instanceof THREE.Color) this.scene.background.setHex(color);
    else this.scene.background = new THREE.Color(color);
  }

  syncBackdrop(models: readonly { root: THREE.Object3D; box: THREE.Box3 }[]): THREE.Box3 | null {
    const mesh = this.backdrop?.mesh;
    if (!mesh) return null;
    this.modelBounds.makeEmpty();
    for (const model of models) if (model.root.visible) this.modelBounds.union(model.box);
    mesh.visible = !this.modelBounds.isEmpty();
    if (!mesh.visible) return null;
    if (!this.lastBounds.equals(this.modelBounds)) {
      const { min, max } = this.modelBounds;
      const span = Math.max(max.x - min.x, max.y - min.y, max.z - min.z, 0.001);
      mesh.position.set((min.x + max.x) / 2, min.y - span * 0.025, (min.z + max.z) / 2);
      mesh.scale.setScalar(span * 3);
      mesh.updateMatrixWorld();
      this.floorBounds.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld);
      this.lastBounds.copy(this.modelBounds);
    }
    return this.floorBounds;
  }

  dispose(): void {
    this.scene.environment = null;
    this.environment?.dispose();
    this.environment = null;
    this.backdrop?.mesh.removeFromParent();
    this.backdrop?.dispose();
    this.backdrop = undefined;
    this.lastBounds.makeEmpty();
  }

  private apply(preset: Preset): void {
    this.dispose();
    const environment = preset.environment;
    this.environment = environment ? createStudioEnvironment(environment[0], environment[1]) : null;
    this.scene.environmentIntensity = environment?.[2] ?? 0;
    this.setEnvironment(this.environmentOn);
    this.setLightBackground(this.lightBackground);
    for (const [index, light] of this.lights.entries()) light.intensity = this.lightPower[index] * preset.direct;
    if (preset.backdrop) {
      this.backdrop = createBakedBackdrop(preset.backdrop);
      this.backdrop.mesh.visible = false;
      this.scene.add(this.backdrop.mesh);
    }
  }
}
