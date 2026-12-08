/** Pure printability data. Nothing in this module touches the DOM, WebGPU or three.js. */

export type PrintabilityVec3 = Readonly<{ x: number; y: number; z: number }>;

export type PrintabilityBounds = Readonly<{
  min: PrintabilityVec3;
  max: PrintabilityVec3;
  size: PrintabilityVec3;
  center: PrintabilityVec3;
}>;

export type PrintabilityMaterialId = "PLA" | "PETG" | "ABS";

export type PrintabilitySeverity = "red" | "yellow" | "green";

/** A merged, world-space triangle mesh: `positions` are XYZ floats, `index` points at vertices. */
export type PrintabilityMesh = Readonly<{
  positions: Float32Array;
  /** Absent means the positions are already a triangle soup. */
  index?: Uint32Array | null;
}>;

export type PrintabilityParams = Readonly<{
  /** Nozzle diameter in mm. */
  nozzleMm: number;
  /** Layer height in mm. */
  layerHeightMm: number;
  material: PrintabilityMaterialId;
  /** Infill ratio, 0..1. */
  infill: number;
  /** Requested voxel edge in mm. May be raised automatically to bound runtime. */
  voxelSizeMm: number;
  /** Downward face angle from horizontal, in degrees. */
  overhangAngleDeg: number;
}>;

export type PrintabilitySource = Readonly<{
  name: string;
  format: string;
  /** 3MF assemblies keep every object here; analysis always uses the merged mesh. */
  objectCount: number;
  /** Null when the file declared no unit; coordinates are then treated as millimetres. */
  mmPerUnit: number | null;
}>;

export type PrintabilityInput = Readonly<{
  mesh: PrintabilityMesh;
  params?: Partial<PrintabilityParams>;
  source?: Partial<PrintabilitySource>;
}>;

export type PrintabilityMaterial = Readonly<{
  id: PrintabilityMaterialId;
  label: string;
  densityGPerCm3: number;
}>;

export type PrintabilityOrientationId = "up" | "down" | "x+" | "x-" | "y+" | "y-";

export type PrintabilityOrientationOption = Readonly<{
  id: PrintabilityOrientationId;
  label: string;
  up: PrintabilityVec3;
  overhangAreaMm2: number;
  overhangRatio: number;
  heightMm: number;
  footprintMm: readonly [number, number];
  fitsBuildVolume: boolean;
  /** Lower is better: overhang share dominates, height breaks ties. */
  score: number;
  recommended: boolean;
}>;

export type PrintabilityOverhang = Readonly<{
  thresholdDeg: number;
  overhangAreaMm2: number;
  overhangRatio: number;
  bedContactAreaMm2: number;
}>;

export type PrintabilityThickness = Readonly<{
  requestedVoxelSizeMm: number;
  effectiveVoxelSizeMm: number;
  grid: readonly [number, number, number];
  solidCells: number;
  minThicknessMm: number | null;
  position: PrintabilityVec3 | null;
  /** True when the voxel grid was coarsened to keep runtime bounded. */
  resolutionLimited: boolean;
  /** True when the thinnest wall is at/below the voxel resolution floor. */
  atResolutionFloor: boolean;
  note: string;
}>;

export type PrintabilityMeshHealth = Readonly<{
  weldedVertices: number;
  boundaryEdges: number;
  nonManifoldEdges: number;
  degenerateTriangles: number;
  isClosed: boolean;
  isManifold: boolean;
}>;

export type PrintabilityEstimate = Readonly<{
  material: PrintabilityMaterialId;
  densityGPerCm3: number;
  infill: number;
  shellThicknessMm: number;
  materialVolumeMm3: number;
  weightGrams: number;
  printTimeMinutes: number;
  layerCount: number;
  effectiveFlowMm3PerS: number;
  note: string;
}>;

export type PrintabilityIssue = Readonly<{
  code: string;
  severity: PrintabilitySeverity;
  title: string;
  detail: string;
  value?: number;
  threshold?: number;
  unit?: string;
}>;

export type PrintabilityReport = Readonly<{
  tool: "mz-3d-viewer-printability";
  version: string;
  generatedAt: string;
  source: PrintabilitySource & { triangleCount: number };
  params: PrintabilityParams;
  printer: Readonly<{ name: string; buildVolumeMm: PrintabilityVec3 }>;
  bounds: PrintabilityBounds;
  volumeMm3: number;
  surfaceAreaMm2: number;
  overhang: PrintabilityOverhang;
  thickness: PrintabilityThickness;
  minFeature: Readonly<{
    minDimensionMm: number;
    thresholdMm: number;
    tooThin: boolean;
  }>;
  meshHealth: PrintabilityMeshHealth;
  estimate: PrintabilityEstimate;
  orientation: Readonly<{
    recommended: PrintabilityOrientationId;
    recommendationLabel: string;
    options: readonly PrintabilityOrientationOption[];
    caveat: string;
  }>;
  issues: readonly PrintabilityIssue[];
  suggestions: readonly string[];
  grade: PrintabilitySeverity;
  units: Readonly<{ mmPerUnit: number | null; note: string }>;
}>;

export type PrintabilityPhase = "geometry" | "voxelize" | "distance" | "thickness";

export type PrintabilityProgress = Readonly<{
  phase: PrintabilityPhase;
  /** Null while a phase is alive but cannot be measured (for example the EDT pass). */
  ratio: number | null;
  label: string;
}>;

export type PrintabilityOptions = Readonly<{
  onProgress?: (progress: PrintabilityProgress) => void;
}>;
