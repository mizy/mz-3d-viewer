import * as THREE from "three/webgpu";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { ArcballControls } from "three/addons/controls/ArcballControls.js";
import { TrackballControls } from "three/addons/controls/TrackballControls.js";

export type ControllerKind = "orbit" | "arcball" | "trackball";

export const CONTROLLER_LABEL: Record<ControllerKind, string> = {
  orbit: "轨道 Orbit",
  arcball: "旋转球 Arcball",
  trackball: "轨迹球 Trackball"
};

export function isControllerKind(value: string): value is ControllerKind {
  return Object.hasOwn(CONTROLLER_LABEL, value);
}

/**
 * What the stage needs from a camera controller. All three implementations orbit a focal
 * point, which is what keeps framing, section planes, NavCube and the screenshot path
 * unchanged when the user switches mid-session.
 */
export type CameraController = {
  /** The camera navigation model behind this instance. */
  readonly kind: ControllerKind;
  /** Focal point the camera orbits and looks at. Framing writes it, the acceptance scripts read it. */
  readonly target: THREE.Vector3;
  /** Some controllers pan their actual pivot independently of the scripted framing target. */
  readonly viewTarget?: THREE.Vector3;
  /**
   * Moves whatever pivot bookkeeping the controller keeps of its own, after the host shifted the
   * camera and the focal point together. Only Arcball needs it; see `ControllerHost.setPivot`.
   */
  shiftAnchor(delta: THREE.Vector3): void;
  update(): void;
  /** Handles a wheel step that must be applied separately from drag rotation. */
  wheelWhileDragging?(event: WheelEvent): void;
  /** Rotates the camera around the focal point by a screen-space delta (NavCube drag / arrow keys). */
  rotateView(horizontal: number, vertical: number): void;
  /**
   * Re-reads the camera transform after the host moved it directly (fit, standard view, or every
   * frame of a scripted transition). A no-op for controllers that derive everything from the camera.
   */
  syncCamera(): void;
  /** Applies pending inertia now, so a scripted transition starts from a settled pose. */
  settle(): void;
  /** Canvas size changed; controllers that cache screen coordinates need to know. */
  handleResize(): void;
  /** Announces a host-driven camera change to "change" listeners (NavCube). */
  notifyChange(): void;
  addEventListener(type: "change", listener: () => void): void;
  dispose(): void;
};

const _offset = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _wheelRay = new THREE.Vector3();
const _wheelAnchor = new THREE.Vector3();

type CursorDolly = Pick<OrbitControls, "domElement" | "target" | "minDistance" | "maxDistance" | "minZoom" | "maxZoom">;

/** Keep the cursor ray fixed without advancing the controller's rotation or damping. */
function dollyAtCursor(camera: THREE.Camera, controls: CursorDolly, event: WheelEvent, scale: number): boolean {
  const rect = controls.domElement?.getBoundingClientRect();
  if (!rect?.width || !rect.height || scale === 1 || !Number.isFinite(scale) || scale <= 0) return false;
  const x = 2 * (event.clientX - rect.left) / rect.width - 1;
  const y = 1 - 2 * (event.clientY - rect.top) / rect.height;
  camera.updateWorldMatrix(true, false);

  if (camera instanceof THREE.PerspectiveCamera) {
    const distance = camera.position.distanceTo(controls.target);
    const next = THREE.MathUtils.clamp(distance * scale, controls.minDistance, controls.maxDistance);
    _wheelRay.set(x, y, 0.5).unproject(camera).sub(camera.position).normalize();
    camera.position.addScaledVector(_wheelRay, distance - next);
    controls.target.copy(_wheelRay.set(0, 0, -next).applyQuaternion(camera.quaternion).add(camera.position));
  } else if (camera instanceof THREE.OrthographicCamera) {
    _wheelAnchor.set(x, y, 0).unproject(camera);
    camera.zoom = THREE.MathUtils.clamp(camera.zoom / scale, controls.minZoom, controls.maxZoom);
    camera.updateProjectionMatrix();
    _wheelRay.set(x, y, 0).unproject(camera);
    _wheelAnchor.sub(_wheelRay);
    camera.position.add(_wheelAnchor);
    controls.target.add(_wheelAnchor);
  }
  camera.updateWorldMatrix(true, false);
  return true;
}

/**
 * Orbits the camera without a controller: azimuth around the camera's own up axis, then pitch
 * around its right axis. Unlike a Y-up spherical conversion this still behaves for the top and
 * bottom standard views, where camera.up is ±Z rather than +Y.
 */
function orbitCamera(camera: THREE.Camera, target: THREE.Vector3, horizontal: number, vertical: number): void {
  _offset.copy(camera.position).sub(target);
  if (_offset.lengthSq() < 1e-12) {
    return;
  }
  _axis.copy(camera.up).normalize();
  _offset.applyAxisAngle(_axis, -horizontal);
  _axis.crossVectors(_offset, camera.up);
  if (_axis.lengthSq() > 1e-12) {
    _offset.applyAxisAngle(_axis.normalize(), vertical);
  }
  camera.position.copy(target).add(_offset);
  camera.lookAt(target);
}

/**
 * ArcballControls keeps a cached camera matrix that only its own gestures refresh, and it declares
 * neither the cache refresh nor `target` in the shipped typings (both exist at runtime).
 */
type ArcballInternals = {
  target: THREE.Vector3;
  updateMatrixState(): void;
  _gizmos?: THREE.Object3D;
  _currentTarget?: THREE.Vector3;
};

function arcballInternals(controls: ArcballControls): ArcballInternals {
  return controls as unknown as ArcballInternals;
}

class OrbitAdapter implements CameraController {
  readonly kind = "orbit" as const;
  private readonly controls: OrbitControls;

  constructor(camera: THREE.Camera, canvas: HTMLCanvasElement) {
    this.controls = new OrbitControls(camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = true;
    this.controls.zoomToCursor = true;
  }

  get target(): THREE.Vector3 {
    return this.controls.target;
  }

  update(): void {
    this.controls.update();
  }

  wheelWhileDragging(event: WheelEvent): void {
    if (!this.controls.enabled || !this.controls.enableZoom) return;
    const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
    const scale = Math.pow(0.95, -event.deltaY * units * this.controls.zoomSpeed * 0.01);
    if (dollyAtCursor(this.controls.object, this.controls, event, scale)) this.notifyChange();
  }

  shiftAnchor(): void {}

  rotateView(horizontal: number, vertical: number): void {
    this.controls.rotateLeft(horizontal);
    this.controls.rotateUp(vertical);
    this.controls.update();
  }

  /** OrbitControls re-derives its spherical coordinates from the live camera on every update. */
  syncCamera(): void {}

  settle(): void {
    const damping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = damping;
  }

  handleResize(): void {}

  notifyChange(): void {
    this.controls.dispatchEvent({ type: "change" });
  }

  addEventListener(type: "change", listener: () => void): void {
    this.controls.addEventListener(type, listener);
  }

  dispose(): void {
    this.controls.dispose();
  }
}

class ArcballAdapter implements CameraController {
  readonly kind = "arcball" as const;
  private readonly controls: ArcballControls;
  private readonly internals: ArcballInternals;
  private readonly camera: THREE.Camera;

  constructor(camera: THREE.Camera, canvas: HTMLCanvasElement, scene: THREE.Scene) {
    this.camera = camera;
    this.controls = new ArcballControls(camera, canvas, scene);
    this.internals = arcballInternals(this.controls);
    this.controls.cursorZoom = true;
    // The gizmo sphere is an interaction aid; the host renders its own grid and nav cube.
    this.controls.setGizmosVisible(false);
    // Double-click focus would move the camera outside the host's transitions; keep the three
    // models comparable: rotate, pan and zoom only.
    this.controls.enableFocus = false;
    // Frame the model by distance, not by walking near/far: the stage owns those per framing.
    this.controls.adjustNearFar = false;
  }

  get target(): THREE.Vector3 {
    return this.internals.target;
  }

  get viewTarget(): THREE.Vector3 {
    return this.internals._gizmos?.position ?? this.target;
  }

  update(): void {
    this.controls.update();
  }

  /**
   * Arcball rotates around its gizmo anchor and compares `target` with a cached copy every
   * update() — a target that moved without its anchor would rebuild the gizmo geometry. Carry
   * all three along with the host's shift instead.
   */
  shiftAnchor(delta: THREE.Vector3): void {
    const gizmos = this.internals._gizmos;
    if (gizmos !== undefined) {
      gizmos.position.add(delta);
      gizmos.updateMatrix();
    }
    this.internals._currentTarget?.add(delta);
  }

  rotateView(horizontal: number, vertical: number): void {
    this.reanchor();
    orbitCamera(this.camera, this.internals.target, horizontal, vertical);
    // Without this the next arcball gesture rebuilds the pose from its stale cached matrix and
    // snaps the camera back to wherever it was before the host moved it.
    this.syncCamera();
    this.notifyChange();
  }

  syncCamera(): void {
    this.camera.updateMatrix();
    this.internals.updateMatrixState();
  }

  settle(): void {
    const animations = this.controls.enableAnimations;
    this.controls.enableAnimations = false;
    this.controls.update();
    this.controls.enableAnimations = animations;
  }

  handleResize(): void {}

  notifyChange(): void {
    this.controls.dispatchEvent({ type: "change" });
  }

  addEventListener(type: "change", listener: () => void): void {
    this.controls.addEventListener(type, listener);
  }

  dispose(): void {
    this.controls.dispose();
  }

  /**
   * Arcball pans by moving its gizmo anchor while `target` stays put, and update() looks at the
   * anchor. Re-anchoring before a NavCube rotation keeps the pivot on the visible centre.
   */
  private reanchor(): void {
    const gizmos = this.internals._gizmos;
    if (gizmos !== undefined) {
      this.internals.target.copy(gizmos.position);
    }
  }
}

class TrackballAdapter implements CameraController {
  readonly kind = "trackball" as const;
  private readonly controls: TrackballControls;
  private readonly camera: THREE.Camera;
  private readonly wheelCursor = new THREE.Vector2();
  private readonly wheelShift = new THREE.Vector3();
  private readonly gestures = new AbortController();

  constructor(camera: THREE.Camera, canvas: HTMLCanvasElement) {
    this.camera = camera;
    this.controls = new TrackballControls(camera, canvas);
    this.controls.staticMoving = false;
    this.controls.dynamicDampingFactor = 0.14;
    this.controls.rotateSpeed = 1.1;
    const options = { passive: true, signal: this.gestures.signal };
    canvas.addEventListener("wheel", event => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width && rect.height) this.wheelCursor.set(
        2 * (event.clientX - rect.left) / rect.width - 1,
        1 - 2 * (event.clientY - rect.top) / rect.height
      );
    }, options);
    canvas.addEventListener("pointerdown", () => this.wheelCursor.set(0, 0), options);
  }

  get target(): THREE.Vector3 {
    return this.controls.target;
  }

  update(): void {
    if (this.wheelCursor.lengthSq() === 0) {
      this.controls.update();
      return;
    }
    // Trackball applies wheel inertia in update(). Keep the cursor ray fixed on every zoom step.
    const before = this.focalHalfHeight();
    this.controls.update();
    const change = before - this.focalHalfHeight();
    if (change === 0) return;
    const projection = this.camera.projectionMatrix.elements;
    const aspect = projection[5] / projection[0];
    this.wheelShift.set(this.wheelCursor.x * aspect * change, this.wheelCursor.y * change, 0)
      .applyQuaternion(this.camera.quaternion);
    this.camera.position.add(this.wheelShift);
    this.target.add(this.wheelShift);
    this.camera.updateMatrixWorld();
  }

  wheelWhileDragging(event: WheelEvent): void {
    const { controls } = this;
    if (!controls.enabled || controls.noZoom) return;
    // Apply the wheel's approximate total damped scale in one step, so it cannot
    // continue shifting the camera around the old wheel cursor during the next rotation.
    const units = event.deltaMode === 1 ? 0.01 : event.deltaMode === 2 ? 0.025 : 0.00025;
    const scale = Math.exp(event.deltaY * units * controls.zoomSpeed / controls.dynamicDampingFactor);
    if (dollyAtCursor(this.camera, controls, event, scale)) this.notifyChange();
  }

  private focalHalfHeight(): number {
    const depth = this.camera instanceof THREE.PerspectiveCamera ? this.camera.position.distanceTo(this.target) : 1;
    return depth / this.camera.projectionMatrix.elements[5];
  }

  shiftAnchor(): void {}

  rotateView(horizontal: number, vertical: number): void {
    orbitCamera(this.camera, this.controls.target, horizontal, vertical);
    this.controls.update();
  }

  /** TrackballControls rebuilds its eye vector from the live camera and re-syncs its own cache. */
  syncCamera(): void {}

  settle(): void {
    const staticMoving = this.controls.staticMoving;
    this.controls.staticMoving = true;
    this.update();
    this.controls.staticMoving = staticMoving;
  }

  handleResize(): void {
    this.controls.handleResize();
  }

  notifyChange(): void {
    this.controls.dispatchEvent({ type: "change" });
  }

  addEventListener(type: "change", listener: () => void): void {
    this.controls.addEventListener(type, listener);
  }

  dispose(): void {
    this.gestures.abort();
    this.controls.dispose();
  }
}

function createController(kind: ControllerKind, camera: THREE.Camera, canvas: HTMLCanvasElement, scene: THREE.Scene): CameraController {
  switch (kind) {
    case "arcball":
      return new ArcballAdapter(camera, canvas, scene);
    case "trackball":
      return new TrackballAdapter(camera, canvas);
    default:
      return new OrbitAdapter(camera, canvas);
  }
}

/**
 * The object the stage holds. It stays alive across controller and camera switches so NavCube's
 * single "change" subscription and `stage.controls.target` reads keep working, whichever model and
 * whichever camera is active.
 */
export class ControllerHost implements CameraController {
  private current: CameraController;
  private readonly listeners = new Set<() => void>();
  /**
   * Called with the pivot whenever a drag actually rotates about it, so the stage can show its
   * marker. Fires once per frame that rotated, not once per press.
   */
  onPivotRotate: ((pivot: THREE.Vector3) => void) | null = null;
  /** World point a drag rotates around; null means "the focal point", the classic behaviour. */
  private pivot: THREE.Vector3 | null = null;
  /** Camera orientation at the last settled frame, to recover the rotation a controller applied. */
  private readonly pivotQuaternion = new THREE.Quaternion();
  private readonly appliedRotation = new THREE.Quaternion();
  private readonly pivotOffset = new THREE.Vector3();
  private readonly pivotShift = new THREE.Vector3();

  constructor(
    private camera: THREE.Camera,
    private readonly canvas: HTMLCanvasElement,
    private readonly scene: THREE.Scene,
    kind: ControllerKind
  ) {
    this.current = createController(kind, camera, canvas, scene);
    this.bridge();
  }

  get kind(): ControllerKind {
    return this.current.kind;
  }

  get target(): THREE.Vector3 {
    return this.current.target;
  }

  get viewTarget(): THREE.Vector3 {
    return this.current.viewTarget ?? this.target;
  }

  /**
   * Swaps the navigation model in place. The camera pose and focal point are carried over, because
   * ArcballControls' constructor re-aims the camera at the origin via setCamera().
   */
  setKind(kind: ControllerKind): void {
    if (kind === this.current.kind) {
      return;
    }
    this.rebuild(kind, this.camera);
  }

  /** Hand the same navigation model to another camera, e.g. when the projection changes. */
  setCamera(camera: THREE.Camera): void {
    if (camera === this.camera) {
      return;
    }
    this.camera = camera;
    this.rebuild(this.current.kind, camera);
  }

  /** Rebuild from a saved pose, dropping gesture and damping state from the previous view. */
  restoreView(kind: ControllerKind, target: THREE.Vector3): void {
    this.rebuild(kind, this.camera, target);
  }

  update(): void {
    this.current.update();
    this.settlePivot();
  }

  wheelWhileDragging(event: WheelEvent): boolean {
    // Apply an already processed pointermove's pivot correction before taking the wheel ray.
    this.settlePivot();
    if (!this.current.wheelWhileDragging) {
      this.camera.updateWorldMatrix(true, false);
      return false;
    }
    this.current.wheelWhileDragging(event);
    return true;
  }

  /**
   * @entry Orbit around `point` from now on, without moving the image.
   *
   * All three controllers rotate about their focal point, and that focal point is pinned to the
   * centre of the screen by their own `lookAt` — so pressing on a part cannot simply move it.
   * The host instead re-expresses whatever they rotated as a rotation about `point`: rotating
   * about the focal point T and then translating by (I − R)(P − T) is exactly a rotation about P,
   * and translating the focal point along keeps the controller's `lookAt` consistent.
   */
  setPivot(point: THREE.Vector3): void {
    this.pivot = point.clone();
    this.pivotQuaternion.copy(this.camera.quaternion);
  }

  /** Forget the cursor pivot; the next rotation is about the focal point again. */
  clearPivot(): void {
    this.pivot = null;
  }

  shiftAnchor(delta: THREE.Vector3): void {
    this.current.shiftAnchor(delta);
  }

  /** See `setPivot`. Runs after every controller update, so it sees one drag step at a time. */
  private settlePivot(): void {
    const pivot = this.pivot;
    if (pivot === null || this.pivotQuaternion.equals(this.camera.quaternion)) return;
    // Damping approaches zero without reaching it. Ignoring what the eye cannot see keeps the
    // marker's linger timer from being pushed out by the last millionth of a degree.
    const dot = Math.min(1, Math.abs(this.pivotQuaternion.dot(this.camera.quaternion)));
    if (2 * Math.acos(dot) < 1e-4) {
      this.pivotQuaternion.copy(this.camera.quaternion);
      return;
    }
    const target = this.current.target;
    this.appliedRotation.copy(this.pivotQuaternion).invert().premultiply(this.camera.quaternion);
    this.onPivotRotate?.(pivot);
    this.pivotOffset.copy(pivot).sub(target);
    this.pivotShift.copy(this.pivotOffset).applyQuaternion(this.appliedRotation).negate().add(this.pivotOffset);
    this.pivotQuaternion.copy(this.camera.quaternion);
    // A rotation can move the camera by at most 2·|P − T|, so anything past that came from a
    // programmatic pose change that slipped through without clearing the pivot.
    if (this.pivotShift.length() > this.pivotOffset.length() * 4 + 1e-6) {
      this.pivot = null;
      return;
    }
    this.camera.position.add(this.pivotShift);
    target.add(this.pivotShift);
    this.current.shiftAnchor(this.pivotShift);
    this.current.syncCamera();
  }

  rotateView(horizontal: number, vertical: number): void {
    this.current.rotateView(horizontal, vertical);
  }

  syncCamera(): void {
    this.current.syncCamera();
  }

  settle(): void {
    this.current.settle();
  }

  handleResize(): void {
    this.current.handleResize();
  }

  notifyChange(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  addEventListener(_type: "change", listener: () => void): void {
    this.listeners.add(listener);
  }

  dispose(): void {
    this.current.dispose();
    this.listeners.clear();
  }

  private bridge(): void {
    this.current.addEventListener("change", () => this.notifyChange());
  }

  /** A fresh controller for the given model and camera, carrying the pose and focal point over. */
  private rebuild(kind: ControllerKind, camera: THREE.Camera, target = this.current.target): void {
    this.pivot = null;
    const focal = target.clone();
    const position = camera.position.clone();
    const quaternion = camera.quaternion.clone();
    const up = camera.up.clone();
    this.current.dispose();
    this.current = createController(kind, camera, this.canvas, this.scene);
    camera.position.copy(position);
    camera.quaternion.copy(quaternion);
    camera.up.copy(up);
    this.current.target.copy(focal);
    this.current.update();
    this.current.syncCamera();
    this.bridge();
    this.notifyChange();
  }
}
