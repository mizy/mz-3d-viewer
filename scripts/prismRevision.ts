import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const prismDefines = {
  "import.meta.env.MZ_CAD_REVISION": JSON.stringify(["prism.wasm", "kernel.js", "step-worker.js",
    "cad-batches.js", "cad-disk-cache.js", "face-clusters.js"].reduce((hash, name) =>
      hash.update(readFileSync(new URL("../public/wasm/prism/" + name, import.meta.url))), createHash("sha256")).digest("hex"))
};
