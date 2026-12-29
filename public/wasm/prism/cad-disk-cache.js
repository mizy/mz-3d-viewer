/* global self */
// Classic STEP worker only. Keep one complete result per viewer scope. A replacement becomes
// visible on WritableFileStream.close(); cancellation or a failed write retains the prior entry.
self.openCadDiskCache = async function (key) {
  const limit = 96 * 1024 * 1024;
  const root = await navigator.storage.getDirectory();
  const scope = encodeURIComponent(new URL(".", self.location.href).pathname);
  const directory = await root.getDirectoryHandle("mz-step-" + scope, { create: true });
  const file = await directory.getFileHandle("latest.bin", { create: true });
  const chunks = [];
  const blobs = [];
  const lengths = [];
  let bytes = 0;
  let eligible = true;
  const types = { Float32Array, Uint16Array, Uint32Array, BigUint64Array };

  async function restore() {
    const source = await file.getFile();
    if (source.size < 36 || source.size > limit) return null;
    const n = new DataView(await source.slice(0, 4).arrayBuffer()).getUint32(0, true);
    if (n > source.size - 36) return null;
    const header = JSON.parse(await source.slice(4, 4 + n).text());
    if (header.key !== key) return null;
    const payload = await source.slice(0, -32).arrayBuffer();
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", payload));
    const expected = new Uint8Array(await source.slice(-32).arrayBuffer());
    if (!hash.every((byte, i) => byte === expected[i])) return null;
    let offset = 4 + n;
    const buffers = header.lengths.map(length => {
      if (!Number.isSafeInteger(length) || length < 0 || offset + length > payload.byteLength) throw Error("invalid cache block");
      const block = payload.slice(offset, offset + length);
      offset += length;
      return block;
    });
    if (offset !== payload.byteLength) return null;
    // Restore shared positions and normals across packed batches and individual parts.
    const messages = JSON.parse(header.chunks, (_, value) => {
      if (!value?.view) return value;
      const [type, id, start, count] = value.view;
      if (!Object.hasOwn(types, type) || !buffers[id]) throw Error("invalid cached view");
      return new types[type](buffers[id], start, count);
    });
    return { messages, logs: header.logs };
  }

  function append(message) {
    if (!eligible) return;
    const ids = new Map();
    const buffers = [];
    const encoded = JSON.stringify(message, (_, value) => {
      if (!ArrayBuffer.isView(value)) return value;
      let id = ids.get(value.buffer);
      if (id === undefined) {
        id = lengths.length;
        ids.set(value.buffer, id);
        bytes += value.buffer.byteLength;
        if (bytes > limit) throw RangeError("cache size limit");
        buffers.push(value.buffer);
        lengths.push(value.buffer.byteLength);
      }
      return { view: [value.constructor.name, id, value.byteOffset, value.length] };
    });
    blobs.push(new Blob(buffers));
    chunks.push(encoded);
  }

  function abandon() {
    eligible = false;
    blobs.length = lengths.length = chunks.length = 0;
  }

  async function commit(logs) {
    if (!eligible) return;
    const header = new TextEncoder().encode(JSON.stringify({ key, chunks: "[" + chunks.join(",") + "]", lengths, logs }));
    if (bytes + header.length + 36 > limit) return;
    const prefix = new DataView(new ArrayBuffer(4));
    prefix.setUint32(0, header.length, true);
    const content = new Blob([prefix, header, ...blobs]);
    const hash = await crypto.subtle.digest("SHA-256", await content.arrayBuffer());
    const stream = await file.createWritable();
    try {
      await stream.write(new Blob([content, hash]));
      await stream.close();
    } catch (error) {
      await stream.abort().catch(() => {});
      throw error;
    }
  }

  return { restore, append, abandon, commit };
};
