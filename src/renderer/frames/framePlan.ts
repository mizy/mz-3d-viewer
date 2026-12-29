import { frameBudget, type FrameBudget, type BudgetRoute } from "./frameBudget";
import type { VolumeMethod } from "../../data";
import type { DisplayStyle } from "../geometry/appearance";

export type TransparencyMode = "weighted" | "sorted";
export type FrameOutput = "direct" | "outline" | "weighted";

export type Reconstruction = "auto" | "native" | "fsr1" | "taau";
export function isReconstruction(value: string): value is Reconstruction {
  return ["auto", "native", "fsr1", "taau"].includes(value);
}

export type FrameEffects = Readonly<{
  volume?: VolumeMethod;
  reconstruction?: Reconstruction;
  outputRatio?: number;
  sources?: "opaque" | "gaussian";
}>;

type FrameFacts = FrameEffects & Readonly<{
  style: DisplayStyle;
  route: BudgetRoute;
  pixelRatio: number;
  navigation: boolean;
  modelCount: number;
  visibleTriangles: number;
  clipped: boolean;
  outlined: boolean;
  scientific: boolean;
  transparency: TransparencyMode;
  canWeight: boolean;
}>;

export type FramePlan = Readonly<{
  batches: "solid" | "edges" | "off";
  mesh: "source" | "full" | "motion";
  batchCulling: "off" | "forced-only" | "auto";
  compareCulling: boolean;
  budget: FrameBudget;
  empty: boolean;
  volume?: VolumeMethod;
  reconstruction: Exclude<Reconstruction, "auto">;
  scale: number;
  pixelEligible: boolean;
  visibleTriangles: number;
  scientific: boolean;
  transparency: TransparencyMode;
}>;

/** @entry Plan once from scalar facts. No scene traversal, resource allocation or device queries. */
export function planFrame(facts: FrameFacts): FramePlan {
  const { style, route, outlined, clipped, navigation } = facts;
  const outputRatio = facts.outputRatio ?? facts.pixelRatio;
  const pixelEligible = facts.reconstruction !== "native" && style === "solid" &&
    !facts.scientific && !outlined && !clipped;
  const allow = navigation && pixelEligible && (route === "pixels" || route === "combined" || route === "tight") && facts.pixelRatio < outputRatio;
  const volumetric = !!facts.volume || facts.sources === "gaussian";
  const temporal = facts.reconstruction === "taau" && !volumetric;
  const budget = frameBudget({ ...facts, pixelRatio: allow ? facts.pixelRatio : outputRatio });
  const reduced = route === "geometry" || route === "combined" || route === "tight";
  const batches = style === "solid" || style === "edges" ? style : "off";
  const useMesh = style === "solid" && !outlined && !clipped;
  return {
    batches,
    mesh: useMesh ? (reduced ? "motion" : "full") : "source",
    batchCulling: batches === "off" || outlined ? "off" : reduced ? "auto" : "forced-only",
    compareCulling: navigation && reduced && facts.modelCount === 1 && style === "solid" && !outlined,
    budget,
    empty: facts.modelCount === 0 && !facts.volume && !facts.sources,
    volume: facts.volume,
    pixelEligible,
    scale: budget.pixelRatio / outputRatio,
    reconstruction: !allow ? "native" : temporal ? "taau" : "fsr1",
    visibleTriangles: facts.visibleTriangles,
    scientific: facts.scientific,
    transparency: facts.canWeight && !volumetric ? facts.transparency : "sorted"
  };
}

/** CAD membership and material visibility are final only after geometry preparation. */
export function planOutput(plan: FramePlan, outlined: boolean, compatible: () => boolean): FrameOutput {
  if (plan.transparency === "weighted" && compatible()) return "weighted";
  return outlined ? "outline" : "direct";
}
