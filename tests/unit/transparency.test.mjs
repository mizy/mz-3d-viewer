import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three/webgpu";
import { shouldUseWeightedTransparency, usesWeightedTransparency } from "../../src/renderer/frames/weightedTransparency.ts";
import { createBakedBackdrop } from "../../src/renderer/geometry/bakedBackdrop.ts";

test("ordinary alpha qualifies while depth-writing, transmission and custom blending do not", () => {
  const state = { transparent: true, depthWrite: false };
  assert(usesWeightedTransparency(new THREE.MeshStandardMaterial(state)));
  assert(usesWeightedTransparency(new THREE.MeshStandardNodeMaterial(state)));
  assert(!usesWeightedTransparency(new THREE.MeshStandardMaterial({ transparent: true })));
  assert(!usesWeightedTransparency(new THREE.MeshPhysicalMaterial({ ...state, transmission: 1 })));
  assert(!usesWeightedTransparency(new THREE.MeshPhysicalNodeMaterial({ ...state, transmission: 1 })));
  assert(!usesWeightedTransparency(new THREE.MeshBasicMaterial({ ...state, blending: THREE.AdditiveBlending })));
});

test("scene fallback follows visible effective materials and ignores the cursor overlay", () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const alpha = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
  const overlay = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({ transparent: true, depthTest: false }));
  overlay.userData.viewportOverlay = true;
  const glass = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshPhysicalMaterial({ transmission: 0.9 }));
  const group = new THREE.Group();
  group.add(glass);
  scene.add(alpha, overlay, group);

  assert(!shouldUseWeightedTransparency(scene, camera));
  group.visible = false;
  assert(shouldUseWeightedTransparency(scene, camera));
  alpha.visible = false;
  assert(!shouldUseWeightedTransparency(scene, camera));
});

test("the baked backdrop binds independent light map UVs and spatial irradiance", () => {
  const floor = createBakedBackdrop({ ambient: 0.25, lights: [
    { x: 0, y: 0, height: 0.2, irradiance: 0.2, color: 0xffb060 }
  ] });
  const { lightMap } = floor.mesh.material;
  const { data, width } = lightMap.image;
  const center = ((width + 1) * (width / 2)) * 4;
  assert.equal(lightMap.channel, 1);
  assert.notEqual(floor.mesh.geometry.getAttribute("uv"), floor.mesh.geometry.getAttribute("uv1"));
  assert(THREE.DataUtils.fromHalfFloat(data[center]) > THREE.DataUtils.fromHalfFloat(data[0]));
  floor.dispose();
});
