/**
 * Keep ANGLE and WebGPU on the same software driver in headless Chrome.
 * MZ_SWIFTSHADER=1 reproduces this CI setup locally without touching the user's profile.
 */
const software = process.env.MZ_SWIFTSHADER === "1";
const gpu = ["--enable-unsafe-webgpu"];
if (software) {
  gpu.push("--use-webgpu-adapter=swiftshader", "--use-angle=swiftshader", "--enable-unsafe-swiftshader");
} else if (process.platform === "darwin") {
  gpu.push("--use-angle=metal");
} else if (process.platform === "linux") {
  gpu.push("--enable-features=Vulkan", "--use-angle=vulkan", "--disable-vulkan-surface");
}

export const chromeGpuArgs = process.env.CI || software ? gpu : [];
export const packageGpuArgs = gpu;
