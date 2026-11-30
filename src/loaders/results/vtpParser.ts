import { SaxesParser } from "saxes";
import type { PressureField, SurfacePart } from "../../data/arrays/surface";
import type { SurfaceDataset } from "../../data/catalog/dataset";

type ArrayRecord = { section: string; name: string; components: number; text: string; unit: string };
type Piece = { points: number; triangles: number; arrays: ArrayRecord[] };

function count(value: string | undefined, label: string): number {
  if (!value || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error(`无效的 VTP ${label}`);
  return Number(value);
}

function readArray<T extends Float64Array | Float32Array | Uint32Array>(record: ArrayRecord | undefined, size: number,
  ArrayType: { new(length: number): T }): T {
  if (!record) throw new Error("VTP 缺少必需的数据数组");
  if (size > record.text.length + 1) throw new Error(`${record.name} 数量与网格不符`);
  const values = new ArrayType(size);
  let i = 0;
  for (const token of record.text.matchAll(/\S+/g)) {
    const value = Number(token[0]);
    if (i >= size || !Number.isFinite(value) ||
        (values instanceof Uint32Array && (!Number.isInteger(value) || value < 0 || value > 0xffffffff))) {
      throw new Error(`${record.name} 含无效数值或长度不符`);
    }
    values[i++] = value;
    if (!Number.isFinite(values[i - 1])) throw new Error("坐标超出可显示范围");
  }
  if (i !== size) throw new Error(`${record.name} 数量与网格不符`);
  return values;
}

function decodePiece(piece: Piece, name: string): SurfacePart {
  const array = (section: string, key?: string) => piece.arrays.find((a) => a.section === section && (key === undefined || a.name === key));
  const coords = array("Points");
  if (coords?.components !== 3 || !piece.triangles) throw new Error("需要三维三角表面网格");
  const position = readArray(coords, piece.points * 3, Float32Array);
  const offsets = readArray(array("Polys", "offsets"), piece.triangles, Uint32Array);
  if (offsets.some((end, i) => end !== (i + 1) * 3)) throw new Error("请先将 VTP 表面三角化");
  const index = readArray(array("Polys", "connectivity"), piece.triangles * 3, Uint32Array);
  if (index.some((v) => v >= piece.points)) throw new Error("VTP 三角形引用了不存在的节点");
  const pressureSection = array("PointData") ? "PointData" : "CellData";
  const candidates = piece.arrays.filter((item) => item.section === pressureSection);
  if (candidates.length > 1) throw new Error("压力数组名称重复，请保留一个 Pressure 或 p 数组");
  const [scalar] = candidates;
  if (!scalar || scalar.components !== 1) throw new Error("需要名为 Pressure 或 p 的标量压力数组");
  const association = scalar.section === "PointData" ? "point" : "cell";
  const values = readArray(scalar, association === "point" ? piece.points : piece.triangles, Float64Array);
  let min = Infinity, max = -Infinity;
  for (const value of values) { min = Math.min(min, value); max = Math.max(max, value); }
  const bounds: [number, number, number, number, number, number] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < position.length; i++) {
    const axis = i % 3;
    bounds[axis] = Math.min(bounds[axis], position[i]);
    bounds[axis + 3] = Math.max(bounds[axis + 3], position[i]);
  }
  return { name, position, normal: null, index, bounds, faceRanges: new Uint32Array(0), color: [1, 1, 1],
    pressure: { association, unit: scalar.unit, values, range: [min, max] } };
}

/** @entry Read local ASCII VTK PolyData pieces. Each piece owns an independent point/cell numbering. */
export function parsePressureVtp(xml: string, name: string): SurfaceDataset {
  const parser = new SaxesParser();
  const stack: string[] = [];
  const parts: SurfacePart[] = [];
  let piece: Piece | null = null;
  let active: ArrayRecord | null = null;
  parser.on("doctype", () => { throw new Error("VTP 不支持 DTD"); });
  parser.on("opentag", (tag) => {
    const parent = stack.at(-1);
    stack.push(tag.name);
    const attrs = tag.attributes;
    if (stack.length === 1 && (tag.name !== "VTKFile" || attrs.type !== "PolyData")) throw new Error("需要 VTK PolyData 文件");
    if (tag.name === "AppendedData") throw new Error("请导出 ASCII 格式的 VTP");
    if (tag.name === "Piece" && parent === "PolyData") {
      if (["NumberOfVerts", "NumberOfLines", "NumberOfStrips"].some(k => count(attrs[k] ?? "0", k) !== 0)) {
        throw new Error("此版本支持仅含三角形的 VTP 表面");
      }
      piece = { points: count(attrs.NumberOfPoints, "NumberOfPoints"), triangles: count(attrs.NumberOfPolys, "NumberOfPolys"), arrays: [] };
    }
    if (tag.name !== "DataArray" || !piece || !parent) return;
    const key = attrs.Name ?? "";
    const wanted = parent === "Points" || (parent === "Polys" && ["connectivity", "offsets"].includes(key)) ||
      (["PointData", "CellData"].includes(parent) && /^(pressure|p)$/i.test(key));
    if (!wanted) return;
    if (!/^(Float(32|64)|U?Int(8|16|32|64))$/.test(attrs.type ?? "")) throw new Error("VTP 数组需要数值类型");
    if (attrs.format !== "ascii") throw new Error("请导出 ASCII 格式的 VTP");
    active = { section: parent, name: key, components: count(attrs.NumberOfComponents ?? "1", "NumberOfComponents"),
      text: "", unit: attrs.Units?.trim() || attrs.units?.trim() || "文件单位" };
    piece.arrays.push(active);
  });
  const collect = (text: string) => { if (active) active.text += text; };
  parser.on("text", collect);
  parser.on("cdata", collect);
  parser.on("closetag", (tag) => {
    if (tag.name === "DataArray") active = null;
    if (tag.name === "Piece" && piece) {
      parts.push(decodePiece(piece, `${name} · ${parts.length + 1}`));
      piece = null;
    }
    stack.pop();
  });
  parser.write(xml).close();
  const field = parts[0]?.pressure;
  if (!field) throw new Error("VTP 没有可显示的压力表面");
  let min = Infinity, max = -Infinity;
  for (const part of parts) {
    const scalar = part.pressure!;
    if (scalar.unit !== field.unit || scalar.association !== field.association) throw new Error("各 Piece 的压力单位或位置不一致");
    min = Math.min(min, scalar.range[0]); max = Math.max(max, scalar.range[1]);
  }
  const range: PressureField["range"] = [min, max];
  return { format: "vtp", sourceUnit: { label: "未知（VTP 文件坐标）", mmPerUnit: null }, warnings: [],
    parts: parts.map((part) => ({ ...part, pressure: { ...part.pressure!, range } })) };
}
