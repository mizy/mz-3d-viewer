import type { StlDataset } from "../../data/catalog/dataset";
import type { Bounds } from "../../data/arrays/surface";

type StlPart = StlDataset["parts"][0];
type Facets = Pick<StlPart, "position" | "normal" | "groups" | "colors" | "alpha">;

function linear(value: number): number {
  return value < 0.04045 ? value * 0.0773993808 : (value * 0.9478672986 + 0.0521327014) ** 2.4;
}

function binaryFacets(view: DataView, count: number): Facets {
  if (count === 0 || 84 + count * 50 > view.byteLength) throw new Error("STL 三角形数据不完整");
  const position = new Float32Array(count * 9);
  const normal = new Float32Array(position.length);
  const header = new Uint8Array(view.buffer, 0, 80);
  const marker = new TextDecoder("latin1").decode(header).indexOf("COLOR=");
  const colored = marker >= 0 && marker + 10 <= 80;
  const colors = colored ? new Float32Array(position.length) : undefined;
  for (let face = 0; face < count; face++) {
    const offset = 84 + face * 50;
    const packed = view.getUint16(offset + 48, true);
    for (let axis = 0; axis < 3; axis++) {
      const n = view.getFloat32(offset + axis * 4, true);
      if (!Number.isFinite(n)) throw new Error("STL 法线无效");
      const tint = !colors ? 0 : linear((packed & 0x8000) !== 0
        ? header[marker + 6 + axis] / 255
        : ((packed >> (axis * 5)) & 31) / 31);
      for (let vertex = 0; vertex < 3; vertex++) {
        const i = vertex * 3 + axis;
        position[face * 9 + i] = view.getFloat32(offset + 12 + i * 4, true);
        normal[face * 9 + i] = n;
        if (colors) colors[face * 9 + i] = tint;
      }
    }
  }
  return { position, normal, colors, alpha: colored ? header[marker + 9] / 255 : undefined };
}

function fillFacetNormal(position: Float32Array, normal: Float32Array, first: number): void {
  const ax = position[first + 3] - position[first];
  const ay = position[first + 4] - position[first + 1];
  const az = position[first + 5] - position[first + 2];
  const bx = position[first + 6] - position[first];
  const by = position[first + 7] - position[first + 1];
  const bz = position[first + 8] - position[first + 2];
  const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
  const length = Math.hypot(x, y, z) || 1;
  const unit = [x / length, y / length, z / length];
  for (let i = first; i < first + 9; i += 3) normal.set(unit, i);
}

function asciiFacets(text: string): Facets {
  const groups = [];
  const number = /([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.source;
  const vector = `\\s+${number}\\s+${number}\\s+${number}(?=\\s|$)`;
  const vertices = new RegExp("\\bvertex" + vector, "gi");
  const direction = new RegExp("\\bnormal" + vector, "i");
  // Anchor solid headers so a closing label such as "endsolid solid-shell" cannot start a new group.
  const solids = Array.from(text.matchAll(/^[^\S\r\n]*solid([^\r\n]*?)(?=[\r\n]|\s+facet\s+(?:normal|outer)\b)([\s\S]*?)\bendsolid\b/gim));
  let count = 0;
  for (const [, , body] of solids) count += body.match(/\bendfacet\b/gi)?.length ?? 0;
  const position = new Float32Array(count * 9);
  const normal = new Float32Array(position.length);
  let cursor = 0;
  for (const [, label, body] of solids) {
    const start = cursor / 3;
    for (const [, face] of body.matchAll(/\bfacet\b([\s\S]*?)\bendfacet\b/gi)) {
      const n = direction.exec(face);
      const first = cursor;
      for (const vertex of face.matchAll(vertices)) {
        for (let axis = 1; axis <= 3; axis++) {
          position[cursor] = Number(vertex[axis]);
          normal[cursor++] = n ? Number(n[axis]) : 0;
        }
      }
      if (cursor !== first + 9) throw new Error("STL 面必须包含三个顶点");
      if (n && ![normal[first], normal[first + 1], normal[first + 2]].every(Number.isFinite)) throw new Error("STL 法线无效");
      if (!n) {
        fillFacetNormal(position, normal, first);
      }
    }
    groups.push({ name: label.trim(), start, count: cursor / 3 - start });
  }
  if (!cursor || cursor !== position.length) throw new Error("STL 文本中的三角形数据不完整");
  return { position, normal, groups };
}

function boundsOf(position: Float32Array): Bounds {
  const bounds: [number, number, number, number, number, number] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < position.length; i += 3) {
    for (let axis = 0; axis < 3; axis++) {
      const value = position[i + axis];
      if (!Number.isFinite(value)) throw new Error("STL 顶点坐标无效");
      bounds[axis] = Math.min(bounds[axis], value);
      bounds[axis + 3] = Math.max(bounds[axis + 3], value);
    }
  }
  return bounds;
}

/** @entry Decode STL into transferable CPU arrays. An exact binary length wins even for headers starting with solid. */
export function decodeStl(buffer: ArrayBuffer, name: string): StlDataset {
  const view = new DataView(buffer);
  const count = buffer.byteLength >= 84 ? view.getUint32(80, true) : 0;
  const prefix = new TextDecoder().decode(buffer.slice(0, 80));
  const ascii = 84 + count * 50 !== buffer.byteLength && /^\s*solid/i.test(prefix);
  const facets = ascii ? asciiFacets(new TextDecoder().decode(buffer)) : binaryFacets(view, count);
  return { format: "stl", warnings: [], sourceUnit: { label: "未知（STL 未声明单位）", mmPerUnit: null },
    parts: [{ ...facets, name, bounds: boundsOf(facets.position), index: null, faceRanges: new Uint32Array(0),
      color: [linear(185 / 255), linear(195 / 255), linear(210 / 255)] }] };
}
