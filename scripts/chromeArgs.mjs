/**
 * Keep ANGLE and WebGPU on the same software driver in headless Linux Chrome.
 * Mixing Mesa presentation with Dawn SwiftShader can return black canvas PNGs.
 * MZ_SWIFTSHADER=1 reproduces this CI setup locally without touching the user's profile.
 */
const software = process.env.MZ_SWIFTSHADER === "1" || (process.env.CI && process.platform === "linux");
const gpu = ["--enable-unsafe-webgpu"];
if (software) {
  gpu.push("--use-webgpu-adapter=swiftshader", "--use-angle=swiftshader", "--enable-unsafe-swiftshader");
} else if (process.platform === "darwin") {
  gpu.push("--use-angle=metal");
}

export const chromeGpuArgs = process.env.CI || software ? gpu : [];
export const packageGpuArgs = gpu;
