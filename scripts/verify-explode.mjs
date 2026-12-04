/** Same-file CAD explosion, with comparison to the original radial layout. */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { planExplodeLayout } from "../src/data/arrays/explodeLayout.ts";
import { openTool } from "./viewerUi.mjs";

const models = process.argv.slice(2).filter(arg => arg.startsWith("--model=")).map(arg => arg.slice(8));
const url = process.argv.find(arg => arg.startsWith("--url="))?.slice(6) ?? "http://localhost:8899/";
const rows = [[0, 0, 0, 1, 1, 1], [2, 0, 0, 3, 1, 1], [0, 2, 0, 1, 3, 1], [2, 2, 0, 3, 3, 1]];
const regular = planExplodeLayout(rows, [0, 0, 0, 3, 3, 1]);
assert.equal(regular.anchor, null);
assert.equal(regular.offsets[0][0], regular.offsets[2][0], "a repeated column stays aligned");
assert.equal(regular.offsets[0][1], regular.offsets[1][1], "a repeated row stays aligned");

const frame = [0, 0, 0, 10, 8, 2];
const cover = [0, 0, 1.8, 10, 8, 2.2];
const layered = planExplodeLayout([frame, cover], [0, 0, 0, 10, 8, 2.2]);
assert.equal(layered.anchor, 0);
assert.deepEqual(layered.offsets[0], [0, 0, 0]);
assert(layered.offsets[1][2] > .2, "a thin cover clears the fixed frame along its stack axis");
console.log("✓ fixed frame, normal cover travel, and aligned arrays");

if (models.length) {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    for (const file of models) {
      const page = await browser.newPage({ viewport: { width: 1295, height: 888 }, reducedMotion: "reduce" });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      page.on("response", response => { if (response.status() >= 400) errors.push(response.url()); });
      await page.goto(url);
      await page.waitForFunction(() => navigator.serviceWorker.controller && window.__mzViewer?.cadEngine().status === "ready");
      const connection = await page.context().newCDPSession(page);
      await connection.send("Network.clearBrowserCache");
      await page.context().setOffline(true);
      await page.reload();
      await page.waitForFunction(() => window.__mzViewer?.backend === "webgpu");
      await page.locator("#fileInput").setInputFiles(file);
      await page.waitForFunction(() => window.__mzViewer.stage.active?.parts.length >= 2 &&
        !window.__mzViewer.stage.active.loading && document.querySelector("#progressWrap").hidden, null, { timeout: 120_000 });
      await page.evaluate(() => {
        const { stage } = window.__mzViewer;
        const model = stage.active;
        const points = new model.box.min.constructor();
        const box = model.box.clone();
        const snapshots = model.parts.map(part => ({
          matrix: part.mesh.matrix.toArray(),
          data: part.mesh.geometry.getAttribute("position").array,
          auto: part.mesh.matrixAutoUpdate,
          legacy: points.copy(part.offset).add(part.mesh.position).applyMatrix4(part.mesh.parent.matrixWorld)
            .sub(part.mesh.position.clone().applyMatrix4(part.mesh.parent.matrixWorld)).toArray()
        }));
        function pairs(boxes) {
          const hits = new Set();
          for (let i = 0; i < boxes.length; i++) for (let j = 0; j < i; j++) {
            const a = boxes[i], b = boxes[j];
            if ([0, 1, 2].every(axis => a[axis + 3] > b[axis] + 1e-4 && b[axis + 3] > a[axis] + 1e-4)) {
              hits.add(i * boxes.length + j);
            }
          }
          return hits;
        }
        window.explodeCheck = {
          snapshots, pairs, assembled: pairs(model.parts.map(part => part.bounds)),
          legacyCount: pairs(model.parts.map((part, index) => part.bounds.map((value, axis) => value + snapshots[index].legacy[axis % 3]))).size,
          boxes() {
            model.root.updateWorldMatrix(true, true);
            return model.parts.map(({ mesh }) => {
              box.setFromObject(mesh);
              return [...box.min.toArray(), ...box.max.toArray()];
            });
          }
        };
        stage.selectPart(0);
        stage.setExplode(1, false);
        stage.setExplode(0, false);
        if (stage.explodePlanning || model.explode !== 0) throw Error("cancel did not restore the assembly");
      });
      await openTool(page, "#explodeBtn", "click");
      const range = page.locator("#explodeRange");
      const snapshots = [];
      for (const amount of [25, 100, 200]) {
        await range.fill(String(amount));
        await page.waitForFunction(ratio => window.__mzViewer.stage.active.explode === ratio, amount / 100);
        snapshots.push(await page.evaluate(() => {
          const { stage } = window.__mzViewer;
          const { snapshots, pairs, assembled, legacyCount, boxes } = window.explodeCheck;
          const hits = pairs(boxes());
          return { parts: snapshots.length, legacyCount, overlaps: hits.size,
            introduced: [...hits].filter(pair => !assembled.has(pair)).length,
            moved: stage.active.parts.filter((part, i) => part.mesh.matrix.toArray().some((v, k) => v !== snapshots[i].matrix[k])).length,
            selected: stage.active.selectedPart };
        }));
      }
      await page.locator("#assembleBtn").click();
      assert(await page.evaluate(() => window.__mzViewer.stage.active.parts.every((part, i) => {
        const previous = window.explodeCheck.snapshots[i];
        return part.mesh.matrix.toArray().every((value, k) => value === previous.matrix[k]) &&
          part.mesh.matrixAutoUpdate === previous.auto && part.mesh.geometry.getAttribute("position").array === previous.data;
      })), "zero restores exact source transforms and arrays");
      for (const state of snapshots) {
        assert.equal(state.introduced, 0, "the path adds no new bounding-box overlaps");
        assert.equal(state.selected, 0, "selection survives the transform");
        assert.equal(state.moved, state.parts - 1, "all movable components spread around the anchor");
      }
      assert(snapshots[1].overlaps < snapshots[1].legacyCount, "100% removes overlaps compared with radial spread");
      assert.deepEqual(errors, []);
      console.log(file.split("/").at(-1), snapshots);
      await page.close();
    }
  } finally { await browser.close(); }
}
