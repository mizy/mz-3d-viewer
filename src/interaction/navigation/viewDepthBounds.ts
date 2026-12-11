import * as THREE from "three/webgpu";

const BOX_FACES = [
  [0, 2, 6, 4], [1, 5, 7, 3],
  [0, 4, 5, 1], [2, 3, 7, 6],
  [0, 1, 3, 2], [4, 6, 7, 5]
];

// Include a small border for antialiased CAD strokes and their expanded pick quads.
const SIDE_LIMIT = 1.04;
const vertices = (count: number) => Array.from({ length: count }, () => new THREE.Vector3());

/** @entry Measure the part of each model bound that can project into the viewport. */
export class ViewDepthBounds {
  near = Infinity;
  far = -Infinity;
  private readonly corners = vertices(8);
  // Clipping a convex quad against each of four planes can add one vertex per plane.
  private readonly first = vertices(8);
  private readonly second = vertices(8);
  private readonly sides = Array.from({ length: 4 }, () => new THREE.Plane());
  private readonly eye = new THREE.Vector3();
  private boxNear = Infinity;
  private boxFar = -Infinity;

  update(camera: THREE.PerspectiveCamera | THREE.OrthographicCamera, bounds: readonly THREE.Box3[]): void {
    this.near = Infinity;
    this.far = -Infinity;
    if (!bounds.length) return;
    camera.updateWorldMatrix(true, false);
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.setSides(camera.projectionMatrix);
    for (const box of bounds) this.includeBox(box, camera);
  }

  /** Fit depth planes without changing camera pose or magnification. */
  apply(camera: THREE.PerspectiveCamera | THREE.OrthographicCamera, bounds: readonly THREE.Box3[]): void {
    this.update(camera, bounds);
    const { near: visibleNear, far: visibleFar } = this;
    if (!Number.isFinite(visibleNear) || !Number.isFinite(visibleFar)) return;
    const orthographic = ("isOrthographicCamera" in camera && camera.isOrthographicCamera);
    const front = orthographic ? visibleNear : Math.max(0, visibleNear);
    const margin = Math.max((visibleFar - front) * 0.01, Math.abs(visibleFar) * 1e-5, 1e-7);
    const far = visibleFar + margin;
    // Orthographic rays are parallel: moving the origin along the view direction does not
    // move the image. Keep signed depths so that crossing the origin cannot slice the model.
    // Perspective still needs positive near depth and must exclude geometry behind the eye.
    const near = orthographic ? front - margin : Math.max(
      Math.min(0.001, far * 1e-6),
      front - Math.min(Math.max(margin, front * 0.025), front * 0.05)
    );
    if (camera.near === near && camera.far === far) return;
    camera.near = near;
    camera.far = far;
    camera.updateProjectionMatrix();
  }

  private setSides(projection: THREE.Matrix4): void {
    const p = projection.elements;
    // clip x/y in [-w, w]. Use the side planes only so old near/far never exclude a new view.
    for (const [i, plane] of this.sides.entries()) {
      const row = i >> 1;
      const sign = i % 2 === 0 ? 1 : -1;
      plane.normal.set(p[3] * SIDE_LIMIT + sign * p[row], p[7] * SIDE_LIMIT + sign * p[4 + row],
        p[11] * SIDE_LIMIT + sign * p[8 + row]);
      plane.constant = p[15] * SIDE_LIMIT + sign * p[12 + row];
    }
  }

  private includeBox(box: THREE.Box3, camera: THREE.PerspectiveCamera | THREE.OrthographicCamera): void {
    if (box.isEmpty()) return;
    const { min, max } = box;
    for (const [i, corner] of this.corners.entries()) {
      corner.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z)
        .applyMatrix4(camera.matrixWorldInverse);
    }
    const perspective = "isPerspectiveCamera" in camera && camera.isPerspectiveCamera;
    if (perspective && this.corners.every(corner => corner.z >= 0)) return;
    let entirelyInside = true;
    for (const plane of this.sides) {
      let inside = 0;
      for (const corner of this.corners) if (plane.distanceToPoint(corner) >= 0) inside++;
      if (inside === 0) return;
      if (inside !== this.corners.length) entirelyInside = false;
    }
    this.boxNear = Infinity;
    this.boxFar = -Infinity;
    if (entirelyInside) this.includeDepth(this.corners, this.corners.length);
    else for (const face of BOX_FACES) this.includeFace(face);
    if (!Number.isFinite(this.boxFar) || (perspective && this.boxFar <= 0)) return;
    // When the eye is inside a perspective box, the frustum apex also belongs to the intersection.
    if (perspective && box.containsPoint(this.eye)) this.boxNear = 0;
    this.near = Math.min(this.near, this.boxNear);
    this.far = Math.max(this.far, this.boxFar);
  }

  private includeFace(face: readonly number[]): void {
    let input = this.first, output = this.second;
    let size = face.length;
    for (const [i, corner] of face.entries()) input[i].copy(this.corners[corner]);
    for (const plane of this.sides) {
      size = clipPolygon(input, size, output, plane);
      if (size === 0) return;
      [input, output] = [output, input];
    }
    this.includeDepth(input, size);
  }

  private includeDepth(points: readonly THREE.Vector3[], count: number): void {
    for (let i = 0; i < count; i++) {
      const depth = -points[i].z;
      this.boxNear = Math.min(this.boxNear, depth);
      this.boxFar = Math.max(this.boxFar, depth);
    }
  }
}

/** Clip one ordered convex polygon against a plane, including its boundary. */
function clipPolygon(input: THREE.Vector3[], count: number, output: THREE.Vector3[], plane: THREE.Plane): number {
  let size = 0;
  let from = input[count - 1];
  let start = plane.distanceToPoint(from);
  for (let i = 0; i < count; i++) {
    const to = input[i];
    const end = plane.distanceToPoint(to);
    if ((start < 0 && end > 0) || (start > 0 && end < 0)) {
      output[size++].lerpVectors(from, to, start / (start - end));
    }
    if (end >= 0) output[size++].copy(to);
    from = to;
    start = end;
  }
  return size;
}
