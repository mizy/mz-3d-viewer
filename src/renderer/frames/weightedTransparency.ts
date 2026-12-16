import * as THREE from "three/webgpu";
import { cameraFar, cameraNear, max, mix, output, positionView, vec4 } from "three/tsl";

export type TransparencyMode = "weighted" | "sorted";

type SurfaceMaterial = THREE.Material & {
  transmission?: number;
  transmissionNode?: unknown;
  fragmentNode?: unknown;
  mrtNode?: unknown;
};

export function usesWeightedTransparency(material: THREE.Material): boolean {
  const surface: SurfaceMaterial = material;
  return surface.transparent && surface.blending === THREE.NormalBlending && !surface.premultipliedAlpha &&
    surface.depthTest && !surface.depthWrite && !surface.alphaToCoverage && !surface.stencilWrite &&
    (surface.transmission ?? 0) <= 0 && !surface.transmissionNode && !surface.fragmentNode && !surface.mrtNode;
}

/** @entry Choose weighted blending only when every visible translucent surface can share it. */
export function shouldUseWeightedTransparency(scene: THREE.Scene, camera: THREE.Camera): boolean {
  let hasAlpha = false;
  let requiresSorted = false;
  scene.traverseVisible(object => {
    if (requiresSorted || !object.layers.test(camera.layers) || object.userData["viewportOverlay"]) return;
    const source = (object as THREE.Mesh).material;
    if (!source) return;
    for (const material of Array.isArray(source) ? source : [source]) {
      if (!material.visible || !material.colorWrite) continue;
      const surface: SurfaceMaterial = material;
      if (surface.fragmentNode || surface.mrtNode || (surface.transmission ?? 0) > 0 || surface.transmissionNode) {
        requiresSorted = true;
      } else if (surface.transparent || (surface.blending !== THREE.NormalBlending && surface.blending !== THREE.NoBlending)) {
        if (!(object instanceof THREE.Mesh) || !usesWeightedTransparency(surface)) requiresSorted = true;
        else hasAlpha = true;
      }
    }
  });
  return hasAlpha && !requiresSorted;
}

export function supportsWeightedTransparency(renderer: THREE.WebGPURenderer): boolean {
  const { device, compatibilityMode } = renderer.backend as THREE.Backend & {
    device?: GPUDevice;
    compatibilityMode?: boolean;
  };
  return Boolean(device && !compatibilityMode && device.limits.maxColorAttachments >= 4 &&
    device.limits.maxColorAttachmentBytesPerSample >= 32 && renderer.getOutputBufferType() === THREE.HalfFloatType);
}

/** @entry Accumulate straight-alpha fragments behind the existing opaque depth test. */
export function weightedAttachments(route: THREE.Node<"vec4">) {
  const depth = positionView.z.negate().sub(cameraNear).div(max(cameraFar.sub(cameraNear), 1e-6)).clamp();
  const alpha = output.a.clamp().mul(route.a);
  const weighted = alpha.mul(mix(2, 0.5, depth));
  const add = new THREE.BlendMode(THREE.CustomBlending);
  add.blendSrc = add.blendDst = THREE.OneFactor;
  const reveal = add.clone();
  reveal.blendSrcAlpha = THREE.ZeroFactor;
  reveal.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  return {
    outputs: { output: output.mul(route.a.oneMinus()), accum: vec4(output.rgb.mul(weighted), weighted),
      reveal: vec4(route.rg.mul(weighted), 0, alpha) },
    add, reveal
  };
}
