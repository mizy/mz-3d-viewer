import assert from "node:assert/strict";
import { chromium } from "playwright";
import { chromeGpuArgs } from "./chromeArgs.mjs";

const url = process.argv[2] ?? "http://localhost:8901/";
const browser = await chromium.launch({
  channel: "chrome",
  args: chromeGpuArgs,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 920 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(12000);
  page.on("requestfailed", (r) => errors.push(r.url()));
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push(r.url());
  });
  const capture = async (name) => {
    if (process.env.VOLUME_SHOTS)
      await page.screenshot({
        path: process.env.VOLUME_SHOTS + "/" + name + ".png",
        fullPage: true,
      });
  };
  await page.goto(url);
  await page.waitForSelector("#dropHint a");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await capture("home");
  const open = async () => {
    await page.click("#dropHint a");
    await page.waitForFunction(() =>
      document.querySelector("#count")?.textContent.includes("核"),
    );
    await page.waitForFunction(() =>
      document.querySelector("#stage").textContent.includes("外部"),
    );
  };
  await open();
  await page.click("#play");
  await page.waitForFunction(
    () => Number(document.querySelector("#seek").value) > 0.15,
  );
  await page.locator("#seek").fill("13.6");
  await page.waitForFunction(() =>
    document.querySelector("#stage").textContent.includes("穿入"),
  );
  await capture("volume");
  assert.equal(await page.inputValue("#seek"), "13.6");
  assert.deepEqual(
    await page.evaluate(() =>
      ["ray", "splat"].map((id) =>
        document.getElementById(id).getContext("webgl2").getError(),
      ),
    ),
    [0, 0],
  );
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.clearBrowserCache");
  await page.context().setOffline(true);
  await page.click("a.mono");
  await page.waitForSelector("#pressureDemoBtn");
  await page.waitForFunction(
    () => document.querySelector("#backendBadge")?.textContent === "WebGPU",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await open();
  await page.click('[data-t="7"]');
  await page.locator("#density").fill("145");
  await page.waitForFunction(() =>
    document.querySelector("#stage").textContent.includes("靠近"),
  );
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 390);
  await capture("mobile");
  await page.context().setOffline(false);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "gpu", { value: undefined }),
  );
  await page.goto(url);
  await page.click("#webgpuUnavailable a");
  await page.waitForFunction(() =>
    document.querySelector("#count")?.textContent.includes("核"),
  );
  assert.deepEqual(errors, []);
  console.log("Volume comparison and offline navigation passed");
} finally {
  await browser.close();
}
