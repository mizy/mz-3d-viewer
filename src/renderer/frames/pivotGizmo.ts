import * as THREE from "three/webgpu";

const SIZE_PX = 26;
const LINGER_MS = 400;

/** @entry Draw a fixed-size crosshair at the world point the camera rotates around. */
export class PivotGizmo {
  private marker: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null = null;
  private readonly anchor = new THREE.Vector3();
  private readonly view = new THREE.Vector3();
  private shown = false;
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
    if (this.shown) this.hideTimer = window.setTimeout(() => this.hide(), LINGER_MS);
  }

  showAt(point: THREE.Vector3): void {
    if (!this.dragging) return;
    if (this.marker === null) {
      this.marker = createMarker();
      this.scene.add(this.marker);
    }
    this.anchor.copy(point);
    this.shown = true;
  }

  /** Draw a camera-facing mesh at the anchor's screen position, inside the active depth range. */
  sync(camera: THREE.PerspectiveCamera | THREE.OrthographicCamera, renderer: THREE.WebGPURenderer): void {
    const marker = this.marker;
    if (!marker || !this.shown) return;
    camera.updateWorldMatrix(true, false);
    this.view.copy(this.anchor).applyMatrix4(camera.matrixWorldInverse);
    const depth = -this.view.z;
    marker.visible = depth > 0;
    if (!marker.visible) return;

    // A UI marker should survive a tight near/far fit. Moving it along the view ray
    // preserves the clicked screen point while avoiding clip-plane precision loss.
    const padding = (camera.far - camera.near) * 0.2;
    const d = THREE.MathUtils.clamp(depth, camera.near + padding, camera.far - padding);
    const perspective = "isPerspectiveCamera" in camera && camera.isPerspectiveCamera;
    if (perspective) this.view.multiplyScalar(d / depth);
    this.view.z = -d;
    marker.position.copy(this.view).applyMatrix4(camera.matrixWorld);
    marker.quaternion.copy(camera.quaternion);
    renderer.getSize(this.size);
    const projection = camera.projectionMatrix.elements;
    const scale = perspective ? d : 1;
    marker.scale.set(2 * SIZE_PX * scale / (this.size.x * projection[0]),
      2 * SIZE_PX * scale / (this.size.y * projection[5]), 1);
  }

  hide(): void {
    window.clearTimeout(this.hideTimer);
    this.hideTimer = 0;
    if (!this.shown) return;
    this.shown = false;
    if (this.marker) this.marker.visible = false;
    this.invalidate();
  }

  dispose(): void {
    window.clearTimeout(this.hideTimer);
    if (this.marker === null) return;
    this.scene.remove(this.marker);
    this.marker.material.map?.dispose();
    this.marker.material.dispose();
    this.marker.geometry.dispose();
    this.marker = null;
  }
}

function createMarker() {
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
  const material = new THREE.MeshBasicMaterial({
    map, transparent: true, depthTest: false, depthWrite: false, toneMapped: false
  });
  const marker = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  marker.userData["viewportOverlay"] = true;
  marker.visible = false;
  marker.frustumCulled = false;
  marker.renderOrder = 1000;
  return marker;
}
