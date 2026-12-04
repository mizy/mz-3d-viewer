import * as THREE from "three/webgpu";

const SIZE_PX = 26;
const LINGER_MS = 400;

/** @entry Draw a fixed-size crosshair at the world point the camera rotates around. */
export class PivotGizmo {
  private sprite: THREE.Sprite | null = null;
  private readonly size = new THREE.Vector2();
  private hideTimer = 0;
  private dragging = false;

  constructor(private readonly scene: THREE.Scene, private readonly invalidate: () => void) {}

  beginGesture(): void {
    this.dragging = true;
    this.hide();
  }

  endGesture(): void {
    this.dragging = false;
    if (this.sprite?.visible) this.hideTimer = window.setTimeout(() => this.hide(), LINGER_MS);
  }

  showAt(point: THREE.Vector3): void {
    if (!this.dragging) return;
    if (this.sprite === null) {
      this.sprite = createSprite();
      this.scene.add(this.sprite);
    }
    this.sprite.position.copy(point);
    this.sprite.visible = true;
  }

  /** SpriteNodeMaterial handles perspective depth. The projection sets the size in CSS pixels. */
  sync(camera: THREE.Camera, renderer: THREE.WebGPURenderer): void {
    if (!this.sprite?.visible) return;
    renderer.getSize(this.size);
    const projection = camera.projectionMatrix.elements;
    this.sprite.scale.set(2 * SIZE_PX / (this.size.x * projection[0]),
      2 * SIZE_PX / (this.size.y * projection[5]), 1);
  }

  hide(): void {
    window.clearTimeout(this.hideTimer);
    this.hideTimer = 0;
    if (!this.sprite?.visible) return;
    this.sprite.visible = false;
    this.invalidate();
  }

  dispose(): void {
    window.clearTimeout(this.hideTimer);
    if (this.sprite === null) return;
    this.scene.remove(this.sprite);
    this.sprite.material.map?.dispose();
    this.sprite.material.dispose();
    this.sprite = null;
  }
}

function createSprite(): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE_PX * 4;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(4, 4);
  const center = SIZE_PX / 2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(center + 7, center);
  ctx.arc(center, center, 7, 0, 2 * Math.PI);
  for (let i = 0; i < 4; i++) {
    const angle = i * Math.PI / 2;
    const x = Math.cos(angle), y = Math.sin(angle);
    ctx.moveTo(center + x * 10, center + y * 10);
    ctx.lineTo(center + x * 11.5, center + y * 11.5);
  }
  ctx.strokeStyle = "#05090c";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.strokeStyle = ctx.fillStyle = "#b7fbd8";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(center, center, 1.5, 0, 2 * Math.PI);
  ctx.fill();

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteNodeMaterial({
    map, sizeAttenuation: false, transparent: true, depthTest: false, depthWrite: false, toneMapped: false
  });
  const sprite = new THREE.Sprite(material);
  sprite.frustumCulled = false;
  sprite.renderOrder = 1000;
  return sprite;
}
