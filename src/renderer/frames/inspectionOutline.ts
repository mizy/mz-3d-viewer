import { inspectionMarks, maskMaterial, type MeshOutline } from "../geometry/appearance";
import * as THREE from "three/webgpu";
import { Fn, If, max, min, mix, mrt, output, pass, renderOutput, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import { usesWeightedTransparency, weightedAttachments } from "./weightedTransparency";

function createSceneOutputs(scenePass: ReturnType<typeof pass>, weighted: boolean) {
  const route = uniform(new THREE.Vector4()).onObjectUpdate(({ material, object }, node) => {
    const marks = material && inspectionMarks.get(material);
    const overlay = object?.userData["viewportOverlay"] === true;
    const pickedEdge = material?.userData["inspectionEdge"] === true;
    const cadLine = material instanceof THREE.Line2NodeMaterial && !pickedEdge;
    const alpha = weighted && !overlay && object instanceof THREE.Mesh && material && usesWeightedTransparency(material);
    node.value.set(marks?.hovered ? 1 : 0, marks?.selected ? 1 : 0, overlay ? 2 : pickedEdge ? 1 : cadLine ? -1 : 0, alpha ? 1 : 0);
  });
  const markAlpha = max(route.r, route.g);
  const maskAlpha = max(markAlpha, output.a.mul(route.b.greaterThanEqual(0).select(1, 0)));
  const inspection = vec4(route.rg, route.b.greaterThan(0).select(1, 0), maskAlpha).mul(route.a.oneMinus());
  const weight = weighted ? weightedAttachments(route) : null;
  const attachments = mrt(weight ? { ...weight.outputs, inspection } : { output, inspection })
    .setBlendMode("inspection", new THREE.BlendMode(THREE.NormalBlending))
    .setClearColor("inspection", 0, 0);
  scenePass.setMRT(attachments);
  const mask = scenePass.getTextureNode("inspection");
  mask.value.type = THREE.UnsignedByteType;
  if (!weight) return { color: scenePass.getTextureNode(), marksAt: (coord: THREE.Node<"vec2">) => mask.sample(coord).rg, protectedPixels: mask.b };

  attachments.setBlendMode("accum", weight.add).setClearColor("accum", 0, 0)
    .setBlendMode("reveal", weight.reveal).setClearColor("reveal", 0, 1);
  const accum = scenePass.getTextureNode("accum");
  const reveal = scenePass.getTextureNode("reveal");
  accum.value.type = reveal.value.type = THREE.HalfFloatType;
  const base = scenePass.getTextureNode();
  const coverage = reveal.a.oneMinus().clamp();
  const scale = max(accum.a, 1e-5);
  const color = mix(mix(base.rgb, accum.rgb.div(scale), coverage), base.rgb, mask.b);
  function marksAt(coord: THREE.Node<"vec2">) {
    const sample = reveal.sample(coord);
    return mix(mask.sample(coord).rg, sample.rg.div(max(accum.sample(coord).a, 1e-5)), sample.a.oneMinus().clamp());
  }
  return { color: vec4(color, base.a), marksAt, protectedPixels: mask.b };
}

/** @entry Resolve scene color and inspection masks with a shared depth and clipping setup. */
export function createInspectionOutline({ renderer, scene, camera, weighted, ray }: {
  renderer: THREE.WebGPURenderer; scene: THREE.Scene; camera: THREE.Camera; weighted: boolean; ray: boolean;
}) {
  const scenePass = pass(scene, camera, ray ? { samples: 0 } : {});
  const { color, marksAt, protectedPixels } = createSceneOutputs(scenePass, weighted);
  const texel = uniform(new THREE.Vector2());
  const hasOutlines = uniform(true);

  // One dark outside edge and one colored inside edge keep the outline legible on colored parts.
  function stroke(channel: "r" | "g", radius: number) {
    const step = texel.mul(radius);
    const center = marksAt(uv());
    let low = center[channel], high = low;
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1], [.707, .707], [-.707, .707], [.707, -.707], [-.707, -.707]]) {
      const neighbor = marksAt(uv().add(step.mul(vec2(x, y))))[channel];
      low = min(low, neighbor);
      high = max(high, neighbor);
    }
    return { inside: center[channel].sub(low), outside: high.sub(center[channel]) };
  }

  const surface = renderOutput(color);
  const pipeline = new THREE.RenderPipeline(renderer, Fn(() => {
    const composite = vec4(surface).toVar();
    If(hasOutlines, () => {
      const hover = stroke("r", 1.75);
      const selected = stroke("g", 3);
      const contrast = mix(composite.rgb, vec3(0.10, 0.13, 0.17), max(hover.outside, selected.outside).mul(0.72));
      const preview = mix(contrast, vec3(1, 0.72, 0.20), hover.inside);
      const result = mix(preview, vec3(0.24, 0.66, 1), selected.inside);
      composite.rgb.assign(mix(result, composite.rgb, protectedPixels));
    });
    return composite;
  })());
  pipeline.outputColorTransform = false;
  const size = new THREE.Vector2();
  return {
    draw(camera: THREE.Camera, outlines: ReadonlyMap<THREE.Object3D, MeshOutline>) {
      scenePass.camera = camera;
      hasOutlines.value = outlines.size > 0;
      if (!outlines.size) { pipeline.render(); return; }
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
