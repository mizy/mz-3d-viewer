import * as THREE from "three/webgpu";
import { Break, Fn, If, Loop, cameraProjectionMatrixInverse, cameraWorldMatrix, dot, exp, float,
  max, min, mix, modelWorldMatrixInverse, positionLocal, screenUV, texture3D, vec2, vec3, vec4 } from "three/tsl";
import type { VolumeField } from "../../data";
import { fieldMaterial, type FieldUniforms } from "./shading";

/** Back faces delimit the ray exit. Stop at the first opaque surface in the reversed-Z depth copy. */
export function createRayMarching(field: VolumeField, inputs: FieldUniforms) {
  const { size } = field;
  const texture = new THREE.Data3DTexture(field.voxels, size, size, size);
  texture.format = THREE.RGBAFormat;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  const depth = new THREE.DepthTexture(1, 1, THREE.FloatType);
  // This material belongs to one viewport. Retain a single depth copy across target/scale changes.
  const opaque = new THREE.ViewportDepthTextureNode(screenUV, null, depth);
  opaque.getTextureForReference = () => depth;
  const material = fieldMaterial();
  material.side = THREE.BackSide;
  material.depthTest = false;
  material.colorNode = Fn(() => {
    const inverse = modelWorldMatrixInverse.mul(cameraWorldMatrix).mul(cameraProjectionMatrixInverse).toVar();
    const ndc = screenUV.mul(2).sub(1).mul(vec2(1, -1));
    const near = inverse.mul(vec4(ndc, 1, 1));
    const origin = near.xyz.div(near.w).toVar();
    const surface = inverse.mul(vec4(ndc, opaque.r, 1));
    const dir = positionLocal.sub(origin).normalize().toVar();
    const invDir = dir.abs().lessThan(vec3(1e-7)).select(vec3(1e-7), dir).reciprocal();
    const entry = min(vec3(-1).sub(origin).mul(invDir), vec3(1).sub(origin).mul(invDir));
    const start = max(max(entry.x, entry.y), max(entry.z, 0)).toVar();
    const end = min(positionLocal.sub(origin).length(), dot(surface.xyz.div(surface.w).sub(origin), dir)).toVar();
    for (const plane of inputs.planes) {
      const denom = dot(plane.xyz, dir);
      const distance = dot(plane, vec4(origin, 1));
      const t = distance.negate().div(denom);
      If(denom.greaterThan(1e-7), () => { start.assign(max(start, t)); })
        .ElseIf(denom.lessThan(-1e-7), () => { end.assign(min(end, t)); })
        .ElseIf(distance.lessThan(0), () => { end.assign(-1); });
    }
    const step = float(1.5 / size);
    const t = start.add(step.mul(0.5)).toVar();
    const color = vec3(0).toVar();
    const alpha = float(0).toVar();
    Loop(Math.ceil(size * 2.32), () => {
      If(t.greaterThan(end).or(alpha.greaterThan(0.995)), () => { Break(); });
      const coord = origin.add(dir.mul(t)).mul(0.5).add(0.5);
      const voxel = texture3D(texture, coord).level(float(0)).toVar();
      const a = exp(voxel.a.mul(-64).mul(step).mul(inputs.density)).oneMinus();
      const weight = alpha.oneMinus().mul(a);
      color.addAssign(mix(vec3(0), voxel.rgb.div(max(voxel.a, 1e-6)), weight));
      alpha.addAssign(weight);
      t.addAssign(step);
    });
    return vec4(color.div(max(alpha, 1e-6)), alpha);
  })();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), material);
  return { mesh, dispose() {
    mesh.geometry.dispose();
    material.dispose();
    depth.dispose();
    texture.dispose();
  } };
}
