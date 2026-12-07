/**
 * Chrome flags for WebGPU in CI. Locally the user's own GPU and Chrome profile are used, so the
 * list stays empty unless CI is set. Linux runners need Mesa's software Vulkan adapter.
 */
const ci = ["--enable-unsafe-webgpu"];
if (process.platform === "linux") ci.push("--enable-features=Vulkan", "--use-angle=vulkan", "--disable-vulkan-surface");
if (process.platform === "darwin") ci.push("--use-angle=metal");

export const chromeGpuArgs = process.env.CI ? ci : [];
