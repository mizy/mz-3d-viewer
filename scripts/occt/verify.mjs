/** Compare CAD output at identical tessellation settings, optionally against a previous viewer engine. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import initStock from "occt-import-js";

const args = process.argv.slice(2);
const option = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const sample = (file) => new URL(`../../samples/${file}`, import.meta.url).pathname;
const paths = args.filter((arg) => !arg.startsWith("--"));
const files = paths.length ? paths : [sample("step/cube-10x10.stp"), sample("step/conical-surface.step"),
  sample("step-sample.stp"), sample("iges/cube-10x10.igs"), sample("brep/as1_pe_203.brep")];
const directory = option("engine") ??
  new URL("../../public/wasm/occt", import.meta.url).pathname;
const referenceDirectory = option("reference-engine");
const profile = args.includes("--profile");
const temp = await mkdtemp(join(tmpdir(), "mz-test-occt-"));

function formatOf(path) {
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  if (extension === "stp" || extension === "step") return "step";
  if (extension === "igs" || extension === "iges") return "iges";
  if (extension === "brep") return "brep";
  throw new Error(`Unsupported input ${path}`);
}

function compareStock(stock, optimized) {
  assert.equal(optimized.meshes.length, stock.meshes.length);
  for (const [index, mesh] of stock.meshes.entries()) {
    const result = optimized.meshes[index];
    assert.equal(result.name, mesh.name);
    assert.deepEqual(result.color, mesh.color);
    assert.deepEqual(result.position, Float32Array.from(mesh.attributes.position.array));
    assert.deepEqual(result.normal, mesh.attributes.normal ? Float32Array.from(mesh.attributes.normal.array) : null);
    assert.deepEqual(result.index, Uint32Array.from(mesh.index.array));
    const faces = mesh.brep_faces.filter(({ first, last }) => first <= last).flatMap(({ first, last }) => [first, last]);
    assert.deepEqual(result.faceRanges, Uint32Array.from(faces));
  }
}

function compareViewer(reference, candidate) {
  assert.equal(candidate.success, reference.success);
  if (!reference.success) return;
  assert.equal(candidate.meshes.length, reference.meshes.length);
  const bytes = (array) => Buffer.from(array.buffer, array.byteOffset, array.byteLength);
  for (const [index, expected] of reference.meshes.entries()) {
    const actual = candidate.meshes[index];
    assert.equal(actual.name, expected.name, `mesh ${index} name`);
    assert.deepEqual(actual.assemblyPath, expected.assemblyPath, `mesh ${index} assembly path`);
    assert.deepEqual(actual.color, expected.color, `mesh ${index} color`);
    for (const field of ["position", "normal", "index", "faceRanges", "colors"]) {
      const actualArray = actual[field];
      const expectedArray = expected[field];
      if (actualArray == null || expectedArray == null) assert.equal(actualArray, expectedArray, `mesh ${index} ${field}`);
      else {
        assert.equal(actualArray.constructor, expectedArray.constructor, `mesh ${index} ${field} type`);
        assert(bytes(actualArray).equals(bytes(expectedArray)), `mesh ${index} ${field} bytes`);
      }
    }
  }
}

async function loadEngine(directory, name) {
  const cjs = join(temp, `${name}.cjs`);
  await writeFile(cjs, await readFile(join(directory, "occt-import-js.js")));
  const init = createRequire(import.meta.url)(cjs);
  return init({ wasmBinary: await readFile(join(directory, "occt-import-js.wasm")) });
}

function runViewer(engine, format, input, params, name) {
  global.gc?.();
  const start = performance.now();
  let transferMs = 0;
  const streamed = [];
  const stream = name === "candidate" && args.includes("--stream");
  const options = { ...params };
  if (stream) options.onMesh = (mesh) => streamed.push(mesh);
  if (profile) options.profile = true;
  const result = engine.ReadViewerFile(format, input, options, (phase) => {
    if (phase === "mesh") {
      transferMs = Math.round(performance.now() - start);
      console.log(`  ${name} ${format} conversion ${transferMs} ms`);
    }
  });
  const totalMs = Math.round(performance.now() - start);
  if (stream) {
    assert(streamed.length > 0 && result.meshes.length === 0, "each mesh was delivered through the streaming callback");
    result.meshes = streamed;
  }
  const triangles = result.meshes?.reduce((sum, mesh) => sum + mesh.index.length / 3, 0) ?? 0;
  if (!referenceDirectory || !args.includes("--allow-empty")) {
    assert(result.success);
    assert(triangles > 0, "the engine produced renderable surfaces");
  }
  if (profile && name === "candidate" && result.success) {
    assert(Number.isFinite(result.profile?.loadDocumentMs) && Number.isFinite(result.profile?.nativeTessellationMs),
      "the candidate engine reports native import phases");
  }
  console.log({ engine: name, totalMs, transferMs, meshMs: totalMs - transferMs, parts: result.meshes?.length ?? 0, triangles });
  if (result.profile) console.log(result.profile);
  return result;
}

function verifyStepTokens(stock, candidate, cube, params) {
  // Exercise delimiter rewind without exceeding the stock scanner's fixed token buffer.
  const name = `O''Brien (left), ${"model ".repeat(1300)}`;
  const text = cube.toString("utf8")
    .replaceAll(/(#\d+)=/g, "$1 \t=")
    .replaceAll("'Cube 10x10'", `'${name}' \r\n`);
  const input = Buffer.from(text);
  const original = stock.ReadFile("step", input, params);
  const result = candidate.ReadViewerFile("step", input, params, () => {});
  assert(original.success && result.success);
  assert(result.meshes.some((mesh) => mesh.index.length > 0));
  compareStock(original, result);
  const longInput = Buffer.from(text.replaceAll(name, name.repeat(4)));
  const longer = candidate.ReadViewerFile("step", longInput, params, () => {});
  assert(longer.success && longer.meshes.length === result.meshes.length);
  for (const [index, mesh] of longer.meshes.entries()) {
    assert.deepEqual(mesh.position, result.meshes[index].position);
    assert.deepEqual(mesh.index, result.meshes[index].index);
  }
  console.log("✓ STEP token rules preserve spaced assignments and escaped quotes, and scan larger quoted values");
}

try {
  const optimized = await loadEngine(directory, "candidate");
  const reference = referenceDirectory ? await loadEngine(referenceDirectory, "reference") : null;
  const stock = reference || args.includes("--optimized-only") ? null : await initStock();
  for (const file of files) {
    const input = await readFile(file);
    const format = formatOf(file);
    const params = { linearDeflectionType: "absolute_value", linearDeflection: 0.2, angularDeflection: 0.5 };
    if (format !== "brep") params.linearUnit = "millimeter";
    console.log({ file: file.split("/").at(-1), inputMiB: (input.byteLength / 2 ** 20).toFixed(2) });
    const previous = reference ? runViewer(reference, format, input, params, "reference") : null;
    const result = runViewer(optimized, format, input, params, "candidate");
    if (previous) {
      compareViewer(previous, result);
      console.log("✓ identical viewer mesh names, assembly paths, solid and face colors, positions, normals, indices and face ranges");
    }
    if (stock) {
      const referenceStart = performance.now();
      const reference = stock.ReadFile(format, input, params);
      const stockMs = Math.round(performance.now() - referenceStart);
      assert(reference.success);
      compareStock(reference, result);
      console.log(`✓ stock ${stockMs} ms, same mesh names, colors, float buffers, index sequences and face spans`);
    }
  }
  if (stock && paths.length === 0) {
    const cube = await readFile(sample("step/cube-10x10.stp"));
    for (const options of [null, undefined]) {
      const defaults = optimized.ReadViewerFile("step", cube, options, () => {});
      assert(defaults.success && defaults.profile === undefined);
      compareStock(stock.ReadFile("step", cube, options), defaults);
    }
    const padded = Buffer.concat([cube, Buffer.alloc(64 * 2 ** 20, 32)]);
    const params = { linearUnit: "millimeter", linearDeflectionType: "absolute_value", linearDeflection: 0.2, angularDeflection: 0.5 };
    const partitioned = optimized.ReadViewerFile("step", padded, params, () => {});
    assert(partitioned.success);
    compareStock(stock.ReadFile("step", cube, params), partitioned);
    console.log("✓ large-file per-part path preserves the fixture's geometry and CAD faces");
    verifyStepTokens(stock, optimized, cube, params);
  }
} finally {
  await rm(temp, { recursive: true, force: true });
}
