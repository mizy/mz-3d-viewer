import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeStl } from "../../src/loaders/mesh/stlParser.ts";

function binaryStl(triangles, header = "binary header") {
  const buffer = new ArrayBuffer(84 + triangles.length * 50);
  const view = new DataView(buffer);
  new TextEncoder().encodeInto(header, new Uint8Array(buffer, 0, 80));
  view.setUint32(80, triangles.length, true);
  triangles.forEach(({ normal, vertices }, i) => {
    const offset = 84 + i * 50;
    normal.forEach((value, k) => view.setFloat32(offset + k * 4, value, true));
    vertices.flat().forEach((value, k) => view.setFloat32(offset + 12 + k * 4, value, true));
  });
  return buffer;
}

const TRIANGLE = { normal: [0, 0, 1], vertices: [[0, 0, 0], [2, 0, 0], [0, 3, 0]] };

test("binary STL decodes positions, bounds and the unknown unit", () => {
  const dataset = decodeStl(binaryStl([TRIANGLE]), "plate.stl");
  const [part] = dataset.parts;
  assert.equal(dataset.format, "stl");
  assert.equal(dataset.sourceUnit.mmPerUnit, null);
  assert.equal(part.name, "plate.stl");
  assert.deepEqual(Array.from(part.position), [0, 0, 0, 2, 0, 0, 0, 3, 0]);
  assert.deepEqual(Array.from(part.bounds), [0, 0, 0, 2, 3, 0]);
});

test("an exact binary length wins over a header that starts with solid", () => {
  const dataset = decodeStl(binaryStl([TRIANGLE], "solid exported by CAD"), "cad.stl");
  assert.equal(dataset.parts[0].position.length, 9);
});

test("truncated binary data is rejected", () => {
  assert.throws(() => decodeStl(binaryStl([TRIANGLE]).slice(0, 100), "cut.stl"), /STL/);
});

test("a non-finite normal is rejected", () => {
  const bad = { ...TRIANGLE, normal: [Number.NaN, 0, 1] };
  assert.throws(() => decodeStl(binaryStl([bad]), "bad.stl"), /STL/);
});

const ASCII = ["solid tri", "facet normal 0 0 1", "outer loop", "vertex 0 0 0", "vertex 1 0 0", "vertex 0 1 0",
  "endloop", "endfacet", "endsolid tri", ""].join("\n");

function ascii(text) {
  return new TextEncoder().encode(text).buffer;
}

test("ASCII STL keeps the solid name as a group", () => {
  const [part] = decodeStl(ascii(ASCII), "tri.stl").parts;
  assert.deepEqual(Array.from(part.position), [0, 0, 0, 1, 0, 0, 0, 1, 0]);
  assert.deepEqual(part.groups, [{ name: "tri", start: 0, count: 3 }]);
});

test("ASCII STL without a facet normal derives one from the winding", () => {
  const text = ASCII.replace("facet normal 0 0 1", "facet");
  const [part] = decodeStl(ascii(text), "tri.stl").parts;
  assert.deepEqual(Array.from(part.normal.slice(0, 3)), [0, 0, 1]);
});

test("an ASCII facet with two vertices is rejected", () => {
  const text = ASCII.replace("vertex 0 1 0\n", "");
  assert.throws(() => decodeStl(ascii(text), "two.stl"), /STL/);
});
