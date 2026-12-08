import type { PrintabilityBounds, PrintabilityMesh, PrintabilityThickness, PrintabilityVec3 } from "./types";
import { triangleCountOf } from "./geometry";

const MAX_CELLS = 4_500_000;
const MAX_DIM = 180;
const INF = 1e20;

export type ThicknessPhase = Readonly<{
  phase: "voxelize" | "distance" | "thickness";
  ratio: number | null;
  label: string;
}>;

type VoxelGrid = Readonly<{
  nx: number;
  ny: number;
  nz: number;
  voxel: number;
  origin: PrintabilityVec3;
}>;

type RaySample = Readonly<{ minThicknessMm: number; position: PrintabilityVec3 }>;

function cellIndexAt(x: number, y: number, z: number, grid: VoxelGrid): number {
  const i = Math.floor((x - grid.origin.x) / grid.voxel);
  const j = Math.floor((y - grid.origin.y) / grid.voxel);
  const k = Math.floor((z - grid.origin.z) / grid.voxel);
  if (i < 0 || j < 0 || k < 0 || i >= grid.nx || j >= grid.ny || k >= grid.nz) return -1;
  return k * grid.nx * grid.ny + j * grid.nx + i;
}

function vertexOffset(mesh: PrintabilityMesh, triangle: number, corner: 0 | 1 | 2): number {
  const slot = triangle * 3 + corner;
  const index = mesh.index;
  return (index !== undefined && index !== null ? index[slot] : slot) * 3;
}

function clampIndex(value: number, size: number): number {
  return Math.min(size - 1, Math.max(0, value));
}

function resolveGrid(bounds: PrintabilityBounds, requested: number): VoxelGrid {
  let voxel = requested;
  let nx = 1;
  let ny = 1;
  let nz = 1;
  for (let guard = 0; guard < 24; guard++) {
    nx = Math.max(1, Math.ceil((bounds.size.x + voxel * 3) / voxel));
    ny = Math.max(1, Math.ceil((bounds.size.y + voxel * 3) / voxel));
    nz = Math.max(1, Math.ceil((bounds.size.z + voxel * 3) / voxel));
    if (nx <= MAX_DIM && ny <= MAX_DIM && nz <= MAX_DIM && nx * ny * nz <= MAX_CELLS) break;
    voxel *= 1.12;
  }
  const origin = {
    x: bounds.center.x - (nx * voxel) / 2,
    y: bounds.center.y - (ny * voxel) / 2,
    z: bounds.center.z - (nz * voxel) / 2
  } satisfies PrintabilityVec3;
  return { nx, ny, nz, voxel, origin };
}

function resultForEmptyGrid(
  requested: number,
  grid: VoxelGrid,
  resolutionLimited: boolean,
  note: string
): PrintabilityThickness {
  return {
    requestedVoxelSizeMm: requested,
    effectiveVoxelSizeMm: grid.voxel,
    grid: [grid.nx, grid.ny, grid.nz],
    solidCells: 0,
    minThicknessMm: null,
    position: null,
    resolutionLimited,
    atResolutionFloor: false,
    note
  };
}

/**
 * @entry Estimate minimum wall thickness from a surface voxelization, ray-parity solid fill,
 * an exact 3D Euclidean distance field and inward normal rays. Returns model-unit millimetres.
 *
 * The voxel grid is coarsened automatically when the requested size would exceed the cell cap.
 * Cancellation belongs to the caller: a web worker is terminated, the pure API is not interruptible.
 */
export function estimatePrintabilityThickness(
  mesh: PrintabilityMesh,
  bounds: PrintabilityBounds,
  requestedVoxelSizeMm: number,
  onPhase?: (phase: ThicknessPhase) => void
): PrintabilityThickness {
  const requested = Math.min(Math.max(requestedVoxelSizeMm, 0.2), 5);
  const grid = resolveGrid(bounds, requested);
  const resolutionLimited = grid.voxel > requested * 1.001;
  const cellCount = grid.nx * grid.ny * grid.nz;
  const occupied = new Uint8Array(cellCount);

  if (triangleCountOf(mesh) === 0) {
    return resultForEmptyGrid(requested, grid, resolutionLimited, "空网格，无法估计壁厚");
  }

  onPhase?.({ phase: "voxelize", ratio: 0, label: "体素化表面…" });
  rasterizeSurface(mesh, grid, occupied);
  onPhase?.({ phase: "voxelize", ratio: 0.6, label: "填充实体内部…" });
  const parityCovered = fillByParity(mesh, grid, occupied);
  onPhase?.({ phase: "voxelize", ratio: 1, label: "体素化完成" });

  let solidCells = 0;
  for (let cell = 0; cell < cellCount; cell++) if (occupied[cell] !== 0) solidCells++;
  if (solidCells === 0) {
    return resultForEmptyGrid(requested, grid, resolutionLimited,
      "模型在体素分辨率下没有占用单元，可能过薄或网格未闭合");
  }

  onPhase?.({ phase: "distance", ratio: null, label: "计算欧氏距离场…" });
  const field = new Float64Array(cellCount);
  for (let cell = 0; cell < cellCount; cell++) field[cell] = occupied[cell] !== 0 ? INF : 0;
  edt3d(field, grid.nx, grid.ny, grid.nz);

  onPhase?.({ phase: "thickness", ratio: null, label: "沿法线采样壁厚…" });
  const sampled = sampleThicknessRays(mesh, bounds, grid, field, occupied);
  if (sampled === null) {
    return resultForEmptyGrid(requested, grid, resolutionLimited,
      "未找到可用的法线射线采样，网格可能过薄、朝向不一致或拓扑开放");
  }

  const atResolutionFloor = sampled.minThicknessMm <= grid.voxel * 1.2 + 1e-6;
  const notes = [
    `体素 ${grid.voxel.toFixed(2)}mm + 欧氏距离场 + 面法线射线局部厚度；量化误差约 ±${grid.voxel.toFixed(2)}mm`,
    "封闭内腔按空腔处理；仅适合闭合网格，开放壳体的壁厚仅供参考"
  ];
  if (resolutionLimited) notes.push(`为控制耗时，体素已从 ${requested.toFixed(2)}mm 自动放大到 ${grid.voxel.toFixed(2)}mm`);
  if (!parityCovered) notes.push("射线填充跳过（投影单元过多），壁厚基于表面体素估计，精度下降");
  if (atResolutionFloor) notes.push("最薄处已达体素分辨率下限，真实厚度可能更薄");

  return {
    requestedVoxelSizeMm: requested,
    effectiveVoxelSizeMm: grid.voxel,
    grid: [grid.nx, grid.ny, grid.nz],
    solidCells,
    minThicknessMm: sampled.minThicknessMm,
    position: sampled.position,
    resolutionLimited,
    atResolutionFloor,
    note: notes.join("；")
  };
}

/** Marks only the solid side of the surface; air-side cells must stay empty. */
function rasterizeSurface(mesh: PrintabilityMesh, grid: VoxelGrid, occupied: Uint8Array): void {
  const { nx, ny, nz, voxel, origin } = grid;
  const p = mesh.positions;
  const threshold = voxel * 0.87;
  const insideTolerance = voxel * 0.05;

  for (let t = 0; t < triangleCountOf(mesh); t++) {
    const a = vertexOffset(mesh, t, 0);
    const b = vertexOffset(mesh, t, 1);
    const c = vertexOffset(mesh, t, 2);
    const ax = p[a];
    const ay = p[a + 1];
    const az = p[a + 2];
    const bx = p[b];
    const by = p[b + 1];
    const bz = p[b + 2];
    const cx = p[c];
    const cy = p[c + 1];
    const cz = p[c + 2];
    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const acx = cx - ax;
    const acy = cy - ay;
    const acz = cz - az;
    let nx3 = aby * acz - abz * acy;
    let ny3 = abz * acx - abx * acz;
    let nz3 = abx * acy - aby * acx;
    const length = Math.hypot(nx3, ny3, nz3);
    if (length < 1e-12) continue;
    nx3 /= length;
    ny3 /= length;
    nz3 /= length;

    const i0 = clampIndex(Math.floor((Math.min(ax, bx, cx) - threshold - origin.x) / voxel), nx);
    const i1 = clampIndex(Math.ceil((Math.max(ax, bx, cx) + threshold - origin.x) / voxel), nx);
    const j0 = clampIndex(Math.floor((Math.min(ay, by, cy) - threshold - origin.y) / voxel), ny);
    const j1 = clampIndex(Math.ceil((Math.max(ay, by, cy) + threshold - origin.y) / voxel), ny);
    const k0 = clampIndex(Math.floor((Math.min(az, bz, cz) - threshold - origin.z) / voxel), nz);
    const k1 = clampIndex(Math.ceil((Math.max(az, bz, cz) + threshold - origin.z) / voxel), nz);

    for (let k = k0; k <= k1; k++) {
      const pz = origin.z + (k + 0.5) * voxel;
      for (let j = j0; j <= j1; j++) {
        const py = origin.y + (j + 0.5) * voxel;
        let index = k * nx * ny + j * nx + i0;
        for (let i = i0; i <= i1; i++, index++) {
          const px = origin.x + (i + 0.5) * voxel;
          const signed = (px - ax) * nx3 + (py - ay) * ny3 + (pz - az) * nz3;
          if (signed > insideTolerance) continue;
          if (pointDistanceSq(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz) <= threshold * threshold) {
            occupied[index] = 1;
          }
        }
      }
    }
  }
}

/** Fills the solid interior with ray parity along +X, row by row. */
function fillByParity(mesh: PrintabilityMesh, grid: VoxelGrid, occupied: Uint8Array): boolean {
  const { ny, nz, voxel, origin } = grid;
  const p = mesh.positions;
  const rows: Array<number[] | undefined> = new Array<number[] | undefined>(ny * nz);
  const projectedLimit = 12_000_000;
  let projectedCells = 0;

  for (let t = 0; t < triangleCountOf(mesh); t++) {
    const a = vertexOffset(mesh, t, 0);
    const b = vertexOffset(mesh, t, 1);
    const c = vertexOffset(mesh, t, 2);
    const j0 = clampIndex(Math.floor((Math.min(p[a + 1], p[b + 1], p[c + 1]) - origin.y) / voxel), ny);
    const j1 = clampIndex(Math.ceil((Math.max(p[a + 1], p[b + 1], p[c + 1]) - origin.y) / voxel), ny);
    const k0 = clampIndex(Math.floor((Math.min(p[a + 2], p[b + 2], p[c + 2]) - origin.z) / voxel), nz);
    const k1 = clampIndex(Math.ceil((Math.max(p[a + 2], p[b + 2], p[c + 2]) - origin.z) / voxel), nz);
    projectedCells += (j1 - j0 + 1) * (k1 - k0 + 1);
    if (projectedCells > projectedLimit) return false;
    for (let k = k0; k <= k1; k++) {
      for (let j = j0; j <= j1; j++) {
        const rowIndex = k * ny + j;
        const row = rows[rowIndex] ?? [];
        row.push(t);
        rows[rowIndex] = row;
      }
    }
  }

  const crossings: number[] = [];
  for (let k = 0; k < nz; k++) {
    const z = origin.z + (k + 0.5) * voxel;
    for (let j = 0; j < ny; j++) {
      const row = rows[k * ny + j];
      if (row === undefined) continue;
      const y = origin.y + (j + 0.5) * voxel;
      crossings.length = 0;
      collectRowCrossings(mesh, row, y, z, crossings);
      fillRowSpan(grid, occupied, k, j, crossings);
    }
  }
  return true;
}

function collectRowCrossings(mesh: PrintabilityMesh, row: readonly number[], y: number, z: number, out: number[]): void {
  const p = mesh.positions;
  for (const t of row) {
    const a = vertexOffset(mesh, t, 0);
    const b = vertexOffset(mesh, t, 1);
    const c = vertexOffset(mesh, t, 2);
    const x1 = p[a];
    const y1 = p[a + 1];
    const z1 = p[a + 2];
    const x2 = p[b];
    const y2 = p[b + 1];
    const z2 = p[b + 2];
    const x3 = p[c];
    const y3 = p[c + 1];
    const z3 = p[c + 2];
    const denom = (z2 - z3) * (y1 - y3) + (y3 - y2) * (z1 - z3);
    if (Math.abs(denom) < 1e-12) continue;
    const wa = ((z2 - z3) * (y - y3) + (y3 - y2) * (z - z3)) / denom;
    const wb = ((z3 - z1) * (y - y3) + (y1 - y3) * (z - z3)) / denom;
    const wc = 1 - wa - wb;
    if (wa < -1e-9 || wb < -1e-9 || wc < -1e-9) continue;
    out.push(wa * x1 + wb * x2 + wc * x3);
  }
  out.sort((m, n) => m - n);
  let write = 0;
  for (let read = 0; read < out.length; read++) {
    if (write === 0 || Math.abs(out[read] - out[write - 1]) > 1e-7) out[write++] = out[read];
  }
  out.length = write;
}

function fillRowSpan(grid: VoxelGrid, occupied: Uint8Array, k: number, j: number, crossings: readonly number[]): void {
  const strideZ = grid.nx * grid.ny;
  for (let pair = 0; pair + 1 < crossings.length; pair += 2) {
    const i0 = Math.max(0, Math.floor((crossings[pair] - grid.origin.x) / grid.voxel) + 1);
    const i1 = Math.min(grid.nx - 1, Math.ceil((crossings[pair + 1] - grid.origin.x) / grid.voxel) - 1);
    if (i1 < i0) continue;
    let index = k * strideZ + j * grid.nx + i0;
    for (let i = i0; i <= i1; i++, index++) occupied[index] = 1;
  }
}

/** Samples inward face normals with the distance field as a thin-region guard. */
function sampleThicknessRays(
  mesh: PrintabilityMesh,
  bounds: PrintabilityBounds,
  grid: VoxelGrid,
  field: Float64Array,
  occupied: Uint8Array
): RaySample | null {
  const triangleCount = triangleCountOf(mesh);
  const maxExtent = Math.max(bounds.size.x, bounds.size.y, bounds.size.z, grid.voxel);
  const step = grid.voxel * 0.5;
  const maxSteps = Math.min(700, Math.ceil((maxExtent * 1.5) / step) + 4);
  const sampleStride = Math.max(1, Math.ceil(triangleCount / 50_000));
  let minThicknessMm = Infinity;
  let position: PrintabilityVec3 | null = null;

  for (let t = 0; t < triangleCount; t += sampleStride) {
    const ray = inwardRay(mesh, t);
    if (ray === null) continue;
    const start = findSolidStart(ray, grid, occupied);
    if (start === null) continue;
    const exit = marchToExit(ray, start.offset, start.index, grid, occupied, field, step, maxSteps);
    if (exit === null) continue;
    const thickness = thicknessFromRay(start.offset, exit.distance, exit.maxDistanceSquared, grid.voxel);
    if (thickness < minThicknessMm) {
      minThicknessMm = thickness;
      position = {
        x: ray.x + ray.dx * (thickness / 2),
        y: ray.y + ray.dy * (thickness / 2),
        z: ray.z + ray.dz * (thickness / 2)
      };
    }
  }
  return Number.isFinite(minThicknessMm) && position !== null ? { minThicknessMm, position } : null;
}

type InwardRay = Readonly<{ x: number; y: number; z: number; dx: number; dy: number; dz: number }>;

function inwardRay(mesh: PrintabilityMesh, triangle: number): InwardRay | null {
  const p = mesh.positions;
  const a = vertexOffset(mesh, triangle, 0);
  const b = vertexOffset(mesh, triangle, 1);
  const c = vertexOffset(mesh, triangle, 2);
  const abx = p[b] - p[a];
  const aby = p[b + 1] - p[a + 1];
  const abz = p[b + 2] - p[a + 2];
  const acx = p[c] - p[a];
  const acy = p[c + 1] - p[a + 1];
  const acz = p[c + 2] - p[a + 2];
  let nx = aby * acz - abz * acy;
  let ny = abz * acx - abx * acz;
  let nz = abx * acy - aby * acx;
  const length = Math.hypot(nx, ny, nz);
  if (length < 1e-12) return null;
  nx /= length;
  ny /= length;
  nz /= length;
  return {
    x: (p[a] + p[b] + p[c]) / 3,
    y: (p[a + 1] + p[b + 1] + p[c + 1]) / 3,
    z: (p[a + 2] + p[b + 2] + p[c + 2]) / 3,
    dx: -nx,
    dy: -ny,
    dz: -nz
  };
}

function findSolidStart(ray: InwardRay, grid: VoxelGrid, occupied: Uint8Array): { offset: number; index: number } | null {
  for (const offset of [0.5 * grid.voxel, grid.voxel, 1.5 * grid.voxel, 2 * grid.voxel]) {
    const index = cellIndexAt(ray.x + ray.dx * offset, ray.y + ray.dy * offset, ray.z + ray.dz * offset, grid);
    if (index >= 0 && occupied[index] !== 0) return { offset, index };
  }
  return null;
}

function marchToExit(
  ray: InwardRay,
  startOffset: number,
  startIndex: number,
  grid: VoxelGrid,
  occupied: Uint8Array,
  field: Float64Array,
  step: number,
  maxSteps: number
): { distance: number; maxDistanceSquared: number } | null {
  let traveled = 0;
  let maxDistanceSquared = field[startIndex];
  for (let s = 0; s < maxSteps; s++) {
    traveled += step;
    const offset = startOffset + traveled;
    const index = cellIndexAt(ray.x + ray.dx * offset, ray.y + ray.dy * offset, ray.z + ray.dz * offset, grid);
    if (index < 0 || occupied[index] === 0) return { distance: traveled, maxDistanceSquared };
    maxDistanceSquared = Math.max(maxDistanceSquared, field[index]);
  }
  return null;
}

function thicknessFromRay(
  startOffset: number,
  traveled: number,
  maxDistanceSquared: number,
  voxel: number
): number {
  const rayThickness = Math.max(voxel * 0.5, startOffset + traveled - voxel * 0.25);
  const fieldThickness = Math.max(voxel * 0.5, 2 * Math.sqrt(maxDistanceSquared) * voxel);
  return rayThickness <= voxel * 3 ? Math.min(rayThickness, fieldThickness) : rayThickness;
}

function edt3d(field: Float64Array, nx: number, ny: number, nz: number): void {
  const maxN = Math.max(nx, ny, nz);
  const source = new Float64Array(maxN);
  const result = new Float64Array(maxN);
  const parabola = new Int32Array(maxN);
  const boundary = new Float64Array(maxN + 1);
  const strideZ = nx * ny;

  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      const base = z * strideZ + y * nx;
      for (let x = 0; x < nx; x++) source[x] = field[base + x];
      edt1d(source, nx, result, parabola, boundary);
      for (let x = 0; x < nx; x++) field[base + x] = result[x];
    }
  }
  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      const base = z * strideZ + x;
      for (let y = 0; y < ny; y++) source[y] = field[base + y * nx];
      edt1d(source, ny, result, parabola, boundary);
      for (let y = 0; y < ny; y++) field[base + y * nx] = result[y];
    }
  }
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const base = y * nx + x;
      for (let z = 0; z < nz; z++) source[z] = field[base + z * strideZ];
      edt1d(source, nz, result, parabola, boundary);
      for (let z = 0; z < nz; z++) field[base + z * strideZ] = result[z];
    }
  }
}

/** Felzenszwalb & Huttenlocher 1D squared distance transform. */
function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  if (n <= 0) return;
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const delta = q - v[k];
    d[q] = delta * delta + f[v[k]];
  }
}

function pointDistanceSq(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  const apx = px - ax;
  const apy = py - ay;
  const apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return apx * apx + apy * apy + apz * apz;

  const bpx = px - bx;
  const bpy = py - by;
  const bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return bpx * bpx + bpy * bpy + bpz * bpz;

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const w = d1 / (d1 - d3);
    return (px - (ax + w * abx)) ** 2 + (py - (ay + w * aby)) ** 2 + (pz - (az + w * abz)) ** 2;
  }

  const cpx = px - cx;
  const cpy = py - cy;
  const cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return cpx * cpx + cpy * cpy + cpz * cpz;

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return (px - (ax + w * acx)) ** 2 + (py - (ay + w * acy)) ** 2 + (pz - (az + w * acz)) ** 2;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return (px - (bx + w * (cx - bx))) ** 2 + (py - (by + w * (cy - by))) ** 2 + (pz - (bz + w * (cz - bz))) ** 2;
  }

  const denom = 1 / (va + vb + vc);
  const w1 = vb * denom;
  const w2 = vc * denom;
  return (px - (ax + abx * w1 + acx * w2)) ** 2 +
    (py - (ay + aby * w1 + acy * w2)) ** 2 +
    (pz - (az + abz * w1 + acz * w2)) ** 2;
}
