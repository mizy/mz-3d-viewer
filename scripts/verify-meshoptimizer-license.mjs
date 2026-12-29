import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

/** Both builds bundle meshoptimizer, so ship the notice from the installed version. */
export async function verifyMeshoptimizerLicense(root, output) {
  const notice = await readFile(path.join(output, "licenses", "meshoptimizer.txt"), "utf8");
  const source = await readFile(path.join(root, "node_modules", "meshoptimizer", "LICENSE.md"), "utf8");
  assert.equal(notice.replaceAll("\r\n", "\n"), source.replaceAll("\r\n", "\n"),
    "Refresh public/licenses/meshoptimizer.txt from node_modules/meshoptimizer/LICENSE.md");
}
