/**
 * Classic worker that runs the OpenCascade wasm build (occt-import-js) off the main thread.
 *
 * Protocol (structured clone, typed arrays transferred):
 *   in : { format: "step" | "iges" | "brep", file: File, params: object }
 *   out: { type: "progress", stage: "read" | "download" | "transfer" | "tessellate" | "assemble",
 *          ratio: number | null, label: string }
 *        { type: "log", text: string }
 *        { type: "error", error: string }
 *        { type: "chunk" | "done", batches, meshes: [{ name, position: Float32Array,
 *          normal: Float32Array|null, index: Uint16Array|Uint32Array|null, color: [r,g,b],
 *          faceRanges: Uint32Array, bounds: number[] }] }
 * A streamed import transfers its buffers in ordered chunks and ends with an empty done message.
 *
 * The engine exposes boundaries for conversion and tessellation. Each phase runs synchronously
 * inside Wasm. The mesh callback can post finished geometry before control returns to this worker.
 *
 * This file is intentionally plain JS in public/: it uses importScripts, which module
 * workers cannot, and living in public/ keeps dev and build behaviour identical.
 */

/* global occtimportjs */

const DEFAULT_CAD_COLOR = [0.1412632911, 0.1412632911, 0.1412632911]; // linear sRGB #696969
let enginePromise = null;
let diskCache = null;
const reportedLogs = [];
let continueAfterCacheMiss = null;

function post(message, transfer) {
  if (message.type === "log") reportedLogs.push(message.text);
  if (transfer === undefined) {
    self.postMessage(message);
    return;
  }
  self.postMessage(message, transfer);
}

function progress(stage, ratio, label) {
  post({ type: "progress", stage, ratio, label });
}

function megabytes(bytes) {
  return (bytes / 1024 / 1024).toFixed(1) + "MB";
}

/**
 * Observe download progress as the compiler consumes the response. Hosts serving a
 * generic binary content type can still supply bytes to the same Emscripten glue.
 */
async function fetchEngineOptions() {
  const url = new URL("occt-import-js.wasm", self.location.href).href;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("HTTP " + response.status);
  }
  const total = Number(response.headers.get("content-length") || 0);
  if (!response.body || typeof TransformStream !== "function") {
    const buffer = await response.arrayBuffer();
    progress("download", 1, "加载 OpenCascade 引擎 " + megabytes(buffer.byteLength));
    return { mode: "buffer", module: { wasmBinary: buffer } };
  }
  const contentType = response.headers.get("content-type");
  let received = 0;
  let nextProgressAt = 0;
  const body = response.body.pipeThrough(new TransformStream({
    transform(bytes, controller) {
      received += bytes.byteLength;
      // Stream every chunk to Wasm, but avoid flooding the UI on fast local reads.
      const now = performance.now();
      if (now >= nextProgressAt) {
        nextProgressAt = now + 50;
        const size = megabytes(received) + (total > 0 ? " / " + megabytes(total) : "");
        progress("download", total > 0 ? Math.min(received / total, 0.99) : null, "加载 OpenCascade 引擎 " + size);
      }
      controller.enqueue(bytes);
    },
    flush() {
      progress("download", 1, "加载 OpenCascade 引擎 " + megabytes(received));
    }
  }));
  if (contentType === "application/wasm" && typeof WebAssembly.compileStreaming === "function") {
    const compiled = await WebAssembly.compileStreaming(new Response(body, { headers: { "Content-Type": contentType } }));
    return { mode: "stream", module: {
      instantiateWasm(imports, receive) {
        const instance = new WebAssembly.Instance(compiled, imports);
        receive(instance, compiled);
        return instance.exports;
      }
    } };
  }
  return { mode: "buffer", module: { wasmBinary: await new Response(body).arrayBuffer() } };
}

function loadEngine() {
  if (enginePromise !== null) {
    return enginePromise;
  }
  progress("download", null, "加载 OpenCascade 引擎…");
  importScripts("occt-import-js.js");
  const logs = [];
  const options = {
    mainScriptUrlOrBlob: new URL("occt-import-js.js", self.location.href).href,
    locateFile: (fileName) => new URL(fileName, self.location.href).href,
    print: () => {},
    printErr: (text) => {
      logs.push(String(text));
      if (logs.length > 40) {
        logs.shift();
      }
    }
  };
  enginePromise = fetchEngineOptions()
    .then(async ({ mode, module }) => ({ engine: await occtimportjs({ ...options, ...module }), logs, mode }))
    .catch(async () => ({ engine: await occtimportjs(options), logs, mode: "glue" }));
  return enginePromise;
}

self.onmessage = async (event) => {
  if (event.data.type === "cache-miss") {
    continueAfterCacheMiss?.();
    continueAfterCacheMiss = null;
    return;
  }
  const { format, file, buffer: legacyBuffer, params, forViewer, streamParts } = event.data;
  const marks = event.data.profile === true ? {} : null;
  const started = marks ? performance.now() : 0;
  progress("read", null, "读取文件…");
  const input = file ? file.arrayBuffer() : Promise.resolve(legacyBuffer);
  const fileBytes = marks ? input.then(bytes => {
    marks.fileReadMs = performance.now() - started;
    return bytes;
  }) : input;
  let buffer;
  let engine;
  let logs;
  try {
    if (forViewer && format === "step" && file?.size >= 16 * 1024 * 1024 && self.crypto?.subtle) {
      const bytes = await fileBytes;
      const lookupStart = marks ? performance.now() : 0;
      const fingerprint = await checkSessionCache(bytes);
      if (marks) marks.fingerprintAndSessionMs = performance.now() - lookupStart;
      if (fingerprint && event.data.cacheRevision) {
        const diskStart = marks ? performance.now() : 0;
        try {
          importScripts("cad-disk-cache.js");
          const key = JSON.stringify([1, event.data.cacheRevision, fingerprint, params, !!streamParts]);
          diskCache = await self.openCadDiskCache(key);
          const cached = await diskCache.restore();
          if (cached) {
            if (marks) {
              marks.diskRestoreMs = performance.now() - diskStart;
              post({ type: "load-profile", worker: marks });
            }
            progress("read", 1, "从磁盘缓存恢复网格");
            for (const text of cached.logs) post({ type: "log", text });
            for (const message of cached.messages) publishMeshes(message);
            return;
          }
        } catch { /* Missing storage or an invalid entry is a regular cache miss. */ }
        if (marks) marks.diskRestoreMs = performance.now() - diskStart;
      }
    }
    const engineStart = marks ? performance.now() : 0;
    const loading = loadEngine();
    const engineReady = marks ? loading.then(loaded => {
      marks.engineReadyMs = performance.now() - engineStart;
      marks.engineLoadMode = loaded.mode;
      return loaded;
    }) : loading;
    const [data, loaded] = await Promise.all([fileBytes, engineReady]);
    buffer = data;
    engine = loaded.engine;
    logs = loaded.logs;
  } catch (error) {
    post({ type: "error", error: "文件或 CAD 引擎加载失败：" + describe(error) });
    return;
  }

  let result;
  try {
    const importStart = marks ? performance.now() : 0;
    const bytes = new Uint8Array(buffer);
    if (typeof engine.ReadViewerFile === "function") {
      const stream = streamParts ? createMeshStream() : null;
      if (stream) params.onMesh = stream.append;
      if (marks) params.profile = true;
      result = engine.ReadViewerFile(format, bytes, params, (phase) => {
        if (phase === "transfer") progress("transfer", null, "OpenCascade 转换 CAD 实体");
        else progress("tessellate", null, "OpenCascade 生成三角网格");
      });
      if (result.success) stream?.flush();
      if (Number.isFinite(result.meshingMs)) post({ type: "timings", meshingMs: result.meshingMs, heapBytes: result.heapBytes, meshThreadCount: result.meshThreadCount });
    } else {
      progress("tessellate", null, "OpenCascade 解析和细分");
      result = engine.ReadFile(format, bytes, params);
    }
    if (marks) marks.engineCallMs = performance.now() - importStart;
  } catch (error) {
    post({ type: "error", error: "CAD 解析失败：" + describe(error) });
    return;
  }

  if (!result || result.success !== true) {
    post({ type: "error", error: "CAD 解析失败：引擎返回 success=false" });
    return;
  }

  for (const text of logs) {
    post({ type: "log", text });
  }

  try {
    const finalStart = marks ? performance.now() : 0;
    const final = prepareMeshes(result.meshes, forViewer, "done");
    remember(final);
    if (marks) marks.finalAssemblyMs = performance.now() - finalStart;
    const commitStart = marks ? performance.now() : 0;
    try { await diskCache?.commit(reportedLogs); } catch { /* Quota and write failures do not affect the import. */ }
    if (marks) {
      marks.cacheCommitMs = performance.now() - commitStart;
      post({ type: "load-profile", worker: marks, native: result.profile });
    }
    publishMeshes(final);
  } catch (error) {
    post({ type: "error", error: "CAD 网格整理失败：" + describe(error) });
  }
};

async function checkSessionCache(bytes) {
  let digest;
  try {
    digest = await crypto.subtle.digest("SHA-256", bytes);
  } catch {
    return;
  }
  const fingerprint = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  // The main thread answers a miss. On a hit it terminates this worker, releasing the input.
  await new Promise((resolve) => {
    continueAfterCacheMiss = resolve;
    post({ type: "fingerprint", fingerprint });
  });
  return fingerprint;
}

// Each batch is transferred once. The first drawable batch can reach WebGPU
// while OCCT is still synchronously tessellating later parts on this worker.
function createMeshStream() {
  let pending = [];
  let indices = 0;
  let sent = 0;
  function flush() {
    if (!pending.length) return;
    const chunk = prepareMeshes(pending, true, "chunk");
    remember(chunk);
    publishMeshes(chunk);
    sent += indices;
    pending = [];
    indices = 0;
  }
  return {
    append(raw) {
      pending.push(raw);
      indices += raw.index.length;
      if ((sent === 0 && indices && (indices >= 3000 || pending.length >= 16)) ||
          pending.length >= 128 || indices >= 600000) flush();
    },
    flush
  };
}

function prepareMeshes(rawMeshes, forViewer, type = "done") {
  const meshes = [];
  const total = rawMeshes.length;
  let processed = 0;
  for (const raw of rawMeshes) {
    rawMeshes[processed] = null;
    processed += 1;
    if (type === "done" && processed % 50 === 0) {
      progress("assemble", total === 0 ? null : processed / total, "整理网格 " + processed + " / " + total);
    }
    const position = raw.position ?? raw.attributes.position.array;
    if (position.length === 0) {
      continue;
    }
    const positionArray = toFloat32(position);
    const normal = raw.normal ?? raw.attributes?.normal?.array;
    const normalArray = normal === undefined ? null : toFloat32(normal);
    const indices = raw.index?.array ?? raw.index;
    // Use WebGPU's compact 16-bit index format when every vertex fits.
    const indexArray = indices == null ? null : toIndices(indices, positionArray.length / 3);
    const faceRanges = raw.faceRanges ?? legacyFaceRanges(raw.brep_faces ?? []);

    meshes.push({
      name: String(raw.name || "face"),
      assemblyPath: raw.assemblyPath,
      position: positionArray,
      normal: normalArray,
      index: indexArray,
      faceRanges,
      bounds: meshBounds(positionArray),
      // OCCT supplies linear RGB. A missing style uses engineering gray; black is a valid source color.
      color: raw.color ?? DEFAULT_CAD_COLOR,
      colors: raw.colors ?? legacyColors(raw, positionArray.length, indexArray)
    });
  }

  let batches = [];
  if (meshes.length > 0 && meshes.length < total) {
    post({ type: "log", text: `${total - meshes.length} 个 CAD 网格没有可显示的三角形` });
  }
  const minimumParts = type === "chunk" ? 2 : 64;
  if (forViewer && meshes.length >= minimumParts) {
    try {
      if (!self.packCadBatches) importScripts("cad-batches.js");
      batches = self.packCadBatches(meshes, minimumParts);
    } catch (error) {
      post({ type: "log", text: "使用逐部件渲染：" + describe(error) });
    }
  }
  return { type, meshes, batches };
}

function remember(message) {
  try { diskCache?.append(message); } catch { diskCache?.abandon(); }
}

function publishMeshes(message) {
  const { meshes, batches } = message;
  const transfer = new Set();
  for (const { position, normal, index, faceRanges, colors } of meshes) {
    transfer.add(position.buffer);
    transfer.add(faceRanges.buffer);
    if (colors) transfer.add(colors.buffer);
    if (normal !== null) transfer.add(normal.buffer);
    if (index !== null) transfer.add(index.buffer);
  }
  for (const { index } of batches) transfer.add(index.buffer);
  post(message, [...transfer]);
}

function legacyColors(raw, length, index) {
  if (!index || !raw.brep_faces?.some(face => face.color)) return undefined;
  const colors = new Float32Array(length);
  const base = raw.color ?? DEFAULT_CAD_COLOR;
  for (let i = 0; i < length; i += 3) colors.set(base, i);
  for (const { first, last, color } of raw.brep_faces) {
    if (color) for (let i = first * 3; i < (last + 1) * 3; i++) colors.set(color, index[i] * 3);
  }
  return colors;
}

function legacyFaceRanges(faces) {
  const ranges = new Uint32Array(faces.length * 2);
  for (let i = 0; i < faces.length; i++) {
    ranges[i * 2] = faces[i].first;
    ranges[i * 2 + 1] = faces[i].last < 0 ? 0xffffffff : faces[i].last;
  }
  return ranges;
}

function meshBounds(positions) {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity;
  let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); z0 = Math.min(z0, z);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y); z1 = Math.max(z1, z);
  }
  return [x0, y0, z0, x1, y1, z1];
}

function toFloat32(source) {
  return source instanceof Float32Array ? source : Float32Array.from(source);
}

function toIndices(source, vertexCount) {
  if (vertexCount <= 65536) return new Uint16Array(source);
  return source instanceof Uint32Array ? source : new Uint32Array(source);
}

function describe(error) {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
