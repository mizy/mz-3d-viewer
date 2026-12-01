import { maskMaterial, type MeshOutline } from "../geometry/appearance";
import * as THREE from "three/webgpu";
import { max, min, mix, mrt, output, pass, renderOutput, uniform, uv, vec2, vec3, vec4 } from "three/tsl";

/** The color and the two visibility masks share one scene draw, depth test and clipping setup. */
export function createInspectionOutline(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera) {
  const scenePass = pass(scene, camera);
  // CAD feature lines keep the face mask below them. Picked edges keep their own stroke color.
  const edge = uniform(new THREE.Vector2()).onObjectUpdate(({ material }, node) => {
    const picked = material?.userData.inspectionEdge === true;
    node.value.set(picked ? 1 : 0, material instanceof THREE.Line2NodeMaterial && !picked ? 0 : 1);
  });
  scenePass.setMRT(mrt({ output, inspection: vec4(0, 0, edge.x, output.a.mul(edge.y)) })
    .setBlendMode("inspection", new THREE.BlendMode(THREE.NormalBlending))
    .setClearColor("inspection", 0, 0));
  const mask = scenePass.getTextureNode("inspection");
  mask.value.type = THREE.UnsignedByteType;
  const texel = uniform(new THREE.Vector2());
  const center = mask.rg;

  // One dark outside edge and one colored inside edge keep the outline legible on colored parts.
  function stroke(channel: "r" | "g", radius: number) {
    const step = texel.mul(radius);
    let low = center[channel], high = low;
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1], [.707, .707], [-.707, .707], [.707, -.707], [-.707, -.707]]) {
      const neighbor = mask.sample(uv().add(step.mul(vec2(x, y))))[channel];
      low = min(low, neighbor);
      high = max(high, neighbor);
    }
    return { inside: center[channel].sub(low), outside: high.sub(center[channel]) };
  }

  const hover = stroke("r", 1.75);
  const selected = stroke("g", 3);
  const surface = renderOutput(scenePass);
  const keyline = vec3(0.10, 0.13, 0.17);
  const contrast = mix(surface.rgb, keyline, max(hover.outside, selected.outside).mul(0.72));
  const preview = mix(contrast, vec3(1, 0.72, 0.20), hover.inside);
  const result = mix(preview, vec3(0.24, 0.66, 1), selected.inside);
  // Explicitly picked CAD edges have their own depth-tested stroke color.
  const pipeline = new THREE.RenderPipeline(renderer, vec4(mix(result, surface.rgb, mask.b), surface.a));
  pipeline.outputColorTransform = false;
  const size = new THREE.Vector2();
  return {
    draw(camera: THREE.Camera, outlines: ReadonlyMap<THREE.Object3D, MeshOutline>) {
      scenePass.camera = camera;
      renderer.getSize(size);
      texel.value.set(1 / size.x, 1 / size.y);
      const previous = renderer.getRenderObjectFunction();
      const render = previous ?? renderer.renderObject.bind(renderer);
      renderer.setRenderObjectFunction((obj, currentScene, cam, geo, material, group, lights, clip, passId) => {
        const outline = currentScene === scene ? outlines.get(obj) : undefined;
        if (!outline) {
          render(obj, currentScene, cam, geo, material, group, lights, clip, passId);
          return;
        }
        // Split this draw only. Other instances may share these geometry groups and materials.
        const end = group ? group.start + group.count : geo.index?.count ?? geo.attributes.position.count;
        let cursor = group?.start ?? 0;
        const drawRange = (start: number, stop: number, mat: THREE.Material) => {
          if (start < stop) render(obj, currentScene, cam, geo, mat,
            { start, count: stop - start, materialIndex: group?.materialIndex ?? 0 }, lights, clip, passId);
        };
        const selectedBody = outline.body === "selected";
        const hoveredBody = outline.body === "hovered";
        const base = maskMaterial(outline.appearance, material, selectedBody, hoveredBody);
        for (const { face, selected } of outline.marks) {
          const start = Math.max(cursor, face.start);
          const stop = Math.min(end, face.start + face.count);
          if (start >= stop) continue;
          drawRange(cursor, start, base);
          drawRange(start, stop, maskMaterial(outline.appearance, material, selectedBody || selected, hoveredBody || !selected));
          cursor = stop;
        }
        drawRange(cursor, end, base);
      });
      try { pipeline.render(); }
      finally { renderer.setRenderObjectFunction(previous); }
    },
    dispose() {
      pipeline.dispose();
      scenePass.dispose();
    }
  };
}
