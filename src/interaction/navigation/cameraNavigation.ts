import * as THREE from "three/webgpu";
import { ViewDepthBounds } from "./viewDepthBounds";
import { ControllerHost, type ControllerKind } from "./controller";

export type StandardView = "front" | "back" | "left" | "right" | "top" | "bottom" | "iso";
export type ViewDirection = readonly [x: number, y: number, z: number];
export type Projection = "perspective" | "orthographic";
export type CameraView = Readonly<{
  projection: Projection;
  controller: ControllerKind;
  position: THREE.Vector3;
  rotation: THREE.Quaternion;
  up: THREE.Vector3;
  target: THREE.Vector3;
  zoom: number;
  near: number;
  far: number;
}>;
/** The viewer's vertical field of view; also converts between a perspective distance and an ortho zoom. */
const PERSPECTIVE_FOV = 45;
const VIEW_DIRECTIONS: Record<StandardView, ViewDirection> = {
  front: [0, 0, 1],
  back: [0, 0, -1],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  top: [0, 1, 0],
  bottom: [0, -1, 0],
  iso: [1, 0.8, 1]
};

type NavigationHost = {
  bounds(): THREE.Box3 | null;
  invalidate(): void;
  onFrameBounds(x: number, y: number, z: number): void;
  onPivotCleared(): void;
};

/** Own both cameras, their controls, framing and pose transitions for one viewport. */
export class CameraNavigation {
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  readonly controls: ControllerHost;
  private readonly perspectiveCamera: THREE.PerspectiveCamera;
  private readonly orthographicCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 5000);
  private projection: Projection = "perspective";
  private readonly viewDepth = new ViewDepthBounds();
  private viewTransition: {
    started: number;
    fromRotation: THREE.Quaternion;
    rotation: THREE.Quaternion;
    fromTarget: THREE.Vector3;
    target: THREE.Vector3;
    fromDistance: number;
    distance: number;
    /** Orthographic size is a zoom, not a distance, so it interpolates separately. */
    fromZoom: number;
    zoom: number;
    up: THREE.Vector3;
  } | null = null;

  constructor(private readonly canvas: HTMLCanvasElement, scene: THREE.Scene, private readonly host: NavigationHost) {
    this.perspectiveCamera = new THREE.PerspectiveCamera(PERSPECTIVE_FOV, 1, 0.1, 5000);
    this.perspectiveCamera.position.set(70, 55, 70);
    this.perspectiveCamera.lookAt(0, 0, 0);
    this.camera = this.perspectiveCamera;

    this.controls = new ControllerHost(this.camera, canvas, scene, "orbit");
    this.controls.addEventListener("change", () => host.invalidate());
  }

  interrupt(): void { this.viewTransition = null; }

  /** Move the cursor pivot, or clear it, and keep its marker in step. */
  clearPivot(): void {
    this.controls.clearPivot();
    this.host.onPivotCleared();
  }

  setPivot(point: THREE.Vector3, rotationAtPress: THREE.Quaternion): void {
    this.controls.setPivot(point, rotationAtPress);
    this.host.invalidate();
  }

  get controllerKind(): ControllerKind {
    return this.controls.kind;
  }

  /** Swaps the camera navigation model, keeping the current pose and focal point. */
  setController(kind: ControllerKind): void {
    if (kind === this.controls.kind) {
      return;
    }
    this.viewTransition = null;
    this.clearPivot();
    this.controls.settle();
    this.controls.setKind(kind);
  }

  fitBounds(box: THREE.Box3, animate: boolean): void {
    this.host.invalidate();
    this.viewTransition = null;
    this.clearPivot();
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(sphere.radius, 0.001);
    const distance = this.fitDistance(radius);
    const zoom = this.fitZoom(radius);
    const direction = this.camera.position.clone().sub(this.controls.target);
    if (direction.lengthSq() < 1e-9) {
      direction.set(...VIEW_DIRECTIONS.iso);
    }
    direction.normalize();
    const fromDistance = this.camera.position.distanceTo(this.controls.target);

    if (animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.viewTransition = {
        started: performance.now(), fromRotation: this.camera.quaternion.clone(), rotation: this.camera.quaternion.clone(),
        fromTarget: this.controls.target.clone(), target: sphere.center,
        fromDistance, distance, fromZoom: this.currentZoom(), zoom, up: this.camera.up.clone()
      };
    } else {
      this.controls.target.copy(sphere.center);
      this.camera.position.copy(sphere.center).addScaledVector(direction, distance);
      this.applyZoom(zoom);
    }
    this.camera.updateProjectionMatrix();
    this.host.onFrameBounds(sphere.center.x, box.min.y, sphere.center.z);
    this.controls.update();
    this.controls.syncCamera();
  }

  setStandardView(view: StandardView, animate = true): void {
    this.setViewDirection(VIEW_DIRECTIONS[view], animate);
  }

  /** @entry Frame the active model from a face, edge or corner direction. */
  setViewDirection([x, y, z]: ViewDirection, animate = true): void {
    this.host.invalidate();
    this.clearPivot();
    const bounds = this.host.bounds();
    const target = bounds === null || bounds.isEmpty()
      ? new THREE.Vector3(0, 0, 0)
      : bounds.getBoundingSphere(new THREE.Sphere()).center;
    const radius = bounds === null || bounds.isEmpty()
      ? 60
      : Math.max(bounds.getBoundingSphere(new THREE.Sphere()).radius, 0.001);
    const distance = this.fitDistance(radius);
    const zoom = this.fitZoom(radius);

    const up = x === 0 && z === 0
      ? new THREE.Vector3(0, 0, -Math.sign(y))
      : new THREE.Vector3(0, 1, 0);
    const direction = new THREE.Vector3(x, y, z).normalize();
    const rotation = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().lookAt(direction, new THREE.Vector3(), up)
    );
    // Drain any pending inertia before handing the camera to the transition.
    this.controls.settle();
    this.viewTransition = null;
    const fromDistance = this.camera.position.distanceTo(this.controls.target);
    if (animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.viewTransition = {
        started: performance.now(), fromRotation: this.camera.quaternion.clone(), rotation,
        fromTarget: this.controls.target.clone(), target,
        fromDistance, distance, fromZoom: this.currentZoom(), zoom, up
      };
    } else {
      this.camera.up.copy(up);
      this.controls.target.copy(target);
      this.camera.position.copy(target).addScaledVector(direction, distance);
      this.applyZoom(zoom);
      this.controls.update();
    }
    this.camera.updateProjectionMatrix();
    this.controls.syncCamera();
  }

  get projectionKind(): Projection {
    return this.projection;
  }

  /** @entry Capture a detached camera bookmark for the current scene. */
  captureCameraView(): CameraView {
    return {
      projection: this.projection, controller: this.controllerKind,
      position: this.camera.position.clone(), rotation: this.camera.quaternion.clone(), up: this.camera.up.clone(),
      target: this.controls.viewTarget.clone(), zoom: this.camera.zoom, near: this.camera.near, far: this.camera.far
    };
  }

  /** @entry Recall a viewpoint through the same camera and controls used by navigation. */
  restoreCameraView(view: CameraView): void {
    this.viewTransition = null;
    this.clearPivot();
    this.setProjection(view.projection);
    this.camera.position.copy(view.position);
    this.camera.quaternion.copy(view.rotation);
    this.camera.up.copy(view.up);
    this.camera.zoom = view.zoom;
    this.camera.near = view.near;
    this.camera.far = view.far;
    this.camera.updateProjectionMatrix();
    this.controls.restoreView(view.controller, view.target);
    this.host.invalidate();
  }

  /**
   * Switches between a perspective and an orthographic camera, carrying the pose and the *apparent
   * size* across so the model does not jump: a perspective camera's framing is a distance, an
   * orthographic one's is a zoom over a unit frustum, and the two convert through the field of view.
   */
  setProjection(projection: Projection): void {
    if (projection === this.projection) {
      return;
    }
    this.viewTransition = null;
    this.clearPivot();
    this.controls.settle();
    const height = this.visibleHeight();
    const next = projection === "orthographic" ? this.orthographicCamera : this.perspectiveCamera;
    next.position.copy(this.camera.position);
    next.quaternion.copy(this.camera.quaternion);
    next.up.copy(this.camera.up);

    if (isOrthographic(next)) {
      const aspect = this.viewportAspect;
      next.left = -aspect;
      next.right = aspect;
      next.top = 1;
      next.bottom = -1;
      next.zoom = 2 / height;
    } else {
      next.aspect = this.viewportAspect;
      const direction = this.camera.position.clone().sub(this.controls.target);
      if (direction.lengthSq() < 1e-9) {
        direction.set(...VIEW_DIRECTIONS.iso);
      }
      const distance = height / (2 * Math.tan(THREE.MathUtils.degToRad(PERSPECTIVE_FOV) / 2));
      next.position.copy(this.controls.target).addScaledVector(direction.normalize(), distance);
    }

    next.updateProjectionMatrix();

    this.projection = projection;
    this.host.invalidate();
    this.camera = next;
    this.controls.setCamera(next);
    this.controls.update();
  }

  /** @entry Fit depth to model bounds clipped to the current viewport. */
  updateDepthRange(bounds: readonly THREE.Box3[]): void {
    const camera = this.camera;
    this.viewDepth.update(camera, bounds);
    const { near: visibleNear, far: visibleFar } = this.viewDepth;
    if (visibleFar <= 0) return;
    const margin = Math.max((visibleFar - Math.max(0, visibleNear)) * 0.01, visibleFar * 1e-5, 1e-7);
    const far = visibleFar + margin;
    const orthographic = isOrthographic(camera);
    const floor = orthographic ? 0 : Math.min(0.001, far * 1e-6);
    // Leave visible faces clear of depth zero, where float depth-bias units get very small.
    // Cap the padding so a nearly touching front bound keeps a useful near plane.
    const front = Math.max(0, visibleNear);
    const frontPadding = orthographic ? margin : Math.min(Math.max(margin, front * 0.025), front * 0.05);
    const near = Math.max(floor, front - frontPadding);
    if (camera.near === near && camera.far === far) return;
    camera.near = near;
    camera.far = far;
    camera.updateProjectionMatrix();
  }

  /** A sphere containing everything worth framing; the fallback matches the empty scene's grid. */
  viewRadius(): number {
    const bounds = this.host.bounds();
    if (bounds !== null && !bounds.isEmpty()) {
      return Math.max(bounds.min.distanceTo(bounds.max) / 2, 0.001);
    }
    return 60;
  }

  /** Canvas aspect; framing needs it for either projection, and the entity panel resizes around it. */
  get viewportAspect(): number {
    return Math.max(this.canvas.clientWidth, 1) / Math.max(this.canvas.clientHeight, 1);
  }

  /** Perspective framing is a distance from the focal point; the limiting half-angle accounts for the viewport. */
  private fitDistance(radius: number): number {
    const verticalFov = THREE.MathUtils.degToRad(PERSPECTIVE_FOV);
    const fov = Math.min(verticalFov, 2 * Math.atan(Math.tan(verticalFov / 2) * this.viewportAspect));
    return (radius / Math.sin(fov / 2)) * 1.08;
  }

  /** The orthographic equivalent: a unit frustum scaled by zoom, so fit is a single number. */
  private fitZoom(radius: number): number {
    return Math.min(1, this.viewportAspect) / (radius * 1.08);
  }

  /** World height the camera shows across the focal plane, whichever projection is active. */
  private visibleHeight(): number {
    if (isOrthographic(this.camera)) {
      return 2 / this.camera.zoom;
    }
    return 2 * Math.tan(THREE.MathUtils.degToRad(PERSPECTIVE_FOV) / 2) * this.camera.position.distanceTo(this.controls.target);
  }

  private currentZoom(): number {
    return isOrthographic(this.camera) ? this.camera.zoom : 1;
  }

  private applyZoom(zoom: number): void {
    if (isOrthographic(this.camera)) {
      this.camera.zoom = zoom;
    }
  }

  /** Direct cube dragging interrupts a pending snap at its current pose. */
  rotateView(horizontal: number, vertical: number): void {
    this.viewTransition = null;
    // The NavCube rotates about the framed centre, not about wherever the last press landed.
    this.clearPivot();
    this.controls.rotateView(horizontal, vertical);
  }

  get orthographicUnitsPerPixel(): number | null {
    return this.projection === "orthographic" ? this.visibleHeight() / Math.max(this.canvas.clientHeight, 1) : null;
  }

  resize(width: number, height: number): void {
    if (isOrthographic(this.camera)) {
      // The unit frustum is the vertical extent; width follows the viewport. Size stays in zoom.
      this.camera.left = -(width / height);
      this.camera.right = width / height;
    } else {
      this.camera.aspect = width / height;
    }
    this.camera.updateProjectionMatrix();
    this.controls.handleResize();
  }

  update(now: number): void {
    const transition = this.viewTransition;
    if (transition) {
      this.host.invalidate();
      const t = Math.min((now - transition.started) / 400, 1);
      const eased = t * t * (3 - 2 * t);
      this.controls.target.lerpVectors(transition.fromTarget, transition.target, eased);
      this.camera.quaternion.slerpQuaternions(transition.fromRotation, transition.rotation, eased);
      this.camera.position.set(0, 0, THREE.MathUtils.lerp(transition.fromDistance, transition.distance, eased))
        .applyQuaternion(this.camera.quaternion).add(this.controls.target);
      this.camera.up.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
      if (isOrthographic(this.camera)) {
        // Orthographic framing lives in the zoom, so the size interpolates separately from the pose.
        this.camera.zoom = THREE.MathUtils.lerp(transition.fromZoom, transition.zoom, eased);
        this.camera.updateProjectionMatrix();
      }
      if (t === 1) {
        this.camera.up.copy(transition.up);
        this.viewTransition = null;
        this.controls.update();
        this.controls.syncCamera();
      } else {
        // Keep controllers that cache the camera matrix in step with the animated pose, so the
        // first drag after the transition does not rebuild it from the pre-transition pose.
        this.controls.syncCamera();
      }
      // NavCube listens to this same event during both orbit gestures and animated snaps.
      this.controls.notifyChange();
    } else this.controls.update();
  }

  dispose(): void { this.controls.dispose(); }
}

/**
 * three marks cameras with runtime flags, but its typings declare them as plain booleans, so they
 * cannot narrow a union on their own.
 */
function isOrthographic(camera: THREE.PerspectiveCamera | THREE.OrthographicCamera): camera is THREE.OrthographicCamera {
  return (camera as { isOrthographicCamera?: boolean }).isOrthographicCamera === true;
}
