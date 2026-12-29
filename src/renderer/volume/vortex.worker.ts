import type { VolumeResult } from "../../data";

const pi = Math.PI,
  sin = Math.sin,
  cos = Math.cos,
  exp = Math.exp;
type Path = (t: number) => number[];
const kernels: number[] = [],
  N = 128,
  vox = new Float32Array(N ** 3 * 4),
  byte = new Uint8Array(vox.length);
function strand(path: Path, { n, sigma, strength, color }: { n: number; sigma: number; strength: number; color: number[] }) {
  for (let i = 0; i < n; i++) {
    const p = path(i / n),
      before = path((i - 0.5) / n),
      d = path((i + 0.5) / n).map((v, j) => v - before[j]),
      u = d.map(v => v / Math.hypot(...d)),
      l = Math.max(sigma, Math.hypot(...d) * 1.4);
    const k = (strength * Math.hypot(...d)) / (2.5066 * l);
    kernels.push(...p, sigma, ...u, l, ...color, k);
    deposit({ p, u, sigma, l, k, color });
  }
}

type Kernel = { p: number[]; u: number[]; sigma: number; l: number; k: number; color: number[] };
function deposit({ p, u, sigma, l, k, color }: Kernel) {
  const m = p.map((x) => ((x + 1) * N) / 2 - 0.5),
    r = u.map(
      (x) =>
        ((3.2 * N) / 2) *
        Math.sqrt(sigma ** 2 + (l * l - sigma ** 2) * x * x),
    ),
    lo = m.map((x, i) => Math.max(0, Math.floor(x - r[i]))),
    hi = m.map((x, i) => Math.min(N - 1, Math.ceil(x + r[i])));
  const a = -0.5 / sigma ** 2,
    b = -0.5 / l ** 2 - a;
  for (let z = lo[2]; z <= hi[2]; z++)
    for (let y = lo[1]; y <= hi[1]; y++)
      for (let x = lo[0]; x <= hi[0]; x++) {
        const X = ((x - m[0]) * 2) / N,
          Y = ((y - m[1]) * 2) / N,
          Z = ((z - m[2]) * 2) / N,
          t = X * u[0] + Y * u[1] + Z * u[2];
        const e = a * (X * X + Y * Y + Z * Z) + b * t * t;
        if (e < -5.12) continue;
        const v = k * exp(e),
          j = 4 * (x + N * (y + N * z));
        for (let h = 0; h < 3; h++) vox[j + h] += v * color[h];
        vox[j + 3] += v;
      }
}
function generate() {
  for (let j = 0; j < 4; j++) {
    const path = (h: number, offset = 0, phase = 0) => {
      const a = h * 2 * pi,
        b = 3 * a + j * 1.4 + phase,
        q =
          0.49 + 0.06 * cos(j * 1.2) + 0.045 * sin(4 * a + j) + offset * cos(b);
      return [
        q * cos(a) + 0.082 * sin(j * 2),
        q * sin(a) + 0.06 * cos(j * 1.4),
        0.66 - 0.44 * j + 0.09 * sin(2 * a + j) + offset * sin(b),
      ];
    };
    strand((t) => path(t), { n: 92, sigma: 0.075, strength: 2.1, color: [0.09, 0.34, 1] });
    strand((t) => path(t), { n: 112, sigma: 0.038, strength: 6.8, color: [0.02, 1, 0.86] });
    strand((t) => path(t), { n: 144, sigma: 0.015, strength: 38, color: [1, 0.63, 0.12] });
    for (let h = 0; h < 3; h++)
      strand(
        (t) => path(t, 0.077 + 0.014 * h, h * 2.094),
        { n: 140, sigma: 0.012, strength: 6, color: h === 0 ? [1, 0.31, 0.07] : [0.12, 0.82, 1] },
      );
  }
  for (let j = 0; j < 5; j++)
    strand(
      (t) => {
        const a = t * 8 + j * 1.2566,
          q = 0.62 + 0.05 * sin(t * 19 + j);
        return [q * cos(a), q * sin(a), 0.85 - 1.7 * t];
      },
      { n: 145, sigma: 0.013, strength: 3.3, color: [0.14, 0.58, 1] },
    );
  for (let i = 0; i < byte.length; i++)
    byte[i] = Math.min(255, Math.round((vox[i] * 255) / 64));
}
/** @entry Both the comparison page and the WebGPU viewer use the same synthetic field. */
try {
  generate();
  const packed = new Float32Array(kernels);
  self.postMessage({ ok: true, field: { size: N, voxels: byte, kernels: packed } } satisfies VolumeResult,
    { transfer: [byte.buffer, packed.buffer] });
} catch (error) {
  self.postMessage({ ok: false, error: String(error) } satisfies VolumeResult);
}
self.close();
