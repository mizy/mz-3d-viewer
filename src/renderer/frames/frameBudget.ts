export type BudgetRoute = "full" | "geometry" | "pixels" | "combined" | "tight";
export type FrameBudget = Readonly<{
  route: BudgetRoute;
  cpuMs: number;
  gpuMs: number;
  pixelRatio: number;
  triangles: number;
  pageErrorPx: number;
  residentBytes: number;
  uploadBytes: number;
}>;

export type FrameLoad = Readonly<{
  visibleTriangles: number;
  geometryEligible: boolean;
  pixelEligible?: boolean;
  trackedPages?: number;
  visiblePages?: number;
  residentBytes: number;
  uploadedBytes: number;
  deferred: boolean;
  preparing: boolean;
}>;

export type BudgetSample = Readonly<{
  elapsed: number;
  cpuMs: number;
  gpuMs?: number;
  drawCalls: number;
  load?: FrameLoad;
}>;

const targetMs = 1000 / 60;
const motionTriangles = 1_000_000;
const MiB = 2 ** 20;

/** Freeze the scale within a trial. Cost is approximately proportional to pixel count. */
export function budgetPixelRatio(full: number, route: BudgetRoute, gpuBaseline?: number): number {
  if (route === "tight") {
    const prior = budgetPixelRatio(full, "combined", gpuBaseline);
    return Math.min(prior, Math.max(full * 0.5, prior * 0.75));
  }
  if (route !== "pixels" && route !== "combined") return full;
  if (gpuBaseline && gpuBaseline > targetMs) {
    const eighths = Math.floor(8 * Math.sqrt(targetMs / gpuBaseline));
    return full * Math.min(7, Math.max(4, eighths)) / 8;
  }
  return Math.min(1, full * 0.75);
}

/** Only the final pressure level can relax the overview beyond 3 px. Always respect the plan cap. */
export function pageErrorLimit(cap: number, spanNdc: number, tight = false): number {
  const overview = tight ? 4.5 : 3;
  const scale = Number.isFinite(spanNdc) ? Math.max(1, spanNdc / 2.2) : 1;
  return Math.min(cap, overview * scale);
}

/** @entry Keep the index allocation stable. Only the GPU's screen error changes with pressure. */
export function frameBudget(input: {
  route: BudgetRoute; pixelRatio: number; navigation: boolean; visibleTriangles: number;
}): FrameBudget {
  const { route, pixelRatio, navigation, visibleTriangles } = input;
  const geometry = route === "geometry" || route === "combined" || route === "tight";
  const pressure = Math.max(1, visibleTriangles / (3 * motionTriangles));
  return {
    route, cpuMs: targetMs, gpuMs: targetMs, pixelRatio, triangles: motionTriangles,
    pageErrorPx: route === "tight" ? 12 : geometry ? Math.min(8, 3 * Math.sqrt(pressure)) : 3,
    residentBytes: 1536 * MiB,
    uploadBytes: navigation ? (route === "full" ? 64 : 16) * MiB : Infinity
  };
}

export function overBudget(elapsed: number, cpuMs: number, gpuMs: number | undefined): boolean {
  return elapsed > targetMs * 1.5 || cpuMs > targetMs || (gpuMs ?? 0) > targetMs;
}

/** Escalate only after a measured win and a fresh over-budget streak at that level. */
export function nextRoute(route: BudgetRoute, sample: BudgetSample): BudgetRoute {
  if (route === "full") return chooseRoute(sample);
  if (!sample.load?.pixelEligible || chooseRoute(sample) === "full") return route;
  if (route === "geometry") return "combined";
  return route === "combined" ? "tight" : route;
}

/** A measured CPU submission bottleneck cannot be fixed by lowering the backing resolution. */
export function chooseRoute({ load, drawCalls, cpuMs, gpuMs }: BudgetSample): BudgetRoute {
  if (cpuMs > targetMs && cpuMs >= (gpuMs ?? 0) && drawCalls >= 128) return "full";
  if (load?.geometryEligible && load.visibleTriangles >= 100_000) return "geometry";
  return load?.pixelEligible === false ? "full" : "pixels";
}
