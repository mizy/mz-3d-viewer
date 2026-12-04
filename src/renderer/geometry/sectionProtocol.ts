export type CutPlane = readonly [number, number, number, number];

export type SectionMesh = Readonly<{
  id: number;
  positions: Float32Array<ArrayBuffer>;
  indices: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer> | null;
  closed?: boolean;
}>;

export type SectionPart = Readonly<{
  id: number;
  matrix: readonly number[];
  planes: readonly number[];
  fill: boolean;
  measure: boolean;
  tolerance: number;
}>;

/** Transferred input arrays belong to the worker until the section session is closed. */
export type SectionRequest = { id: number; meshes: SectionMesh[]; parts: SectionPart[]; planes: CutPlane[]; discard: number[] } | { cancel: number };
export type SectionMeasurements = { area: number; contourLength: number };

export type SectionResult = {
  id: number;
  fill: Float32Array<ArrayBuffer>;
  lines: Float32Array<ArrayBuffer>;
  ids: Uint32Array<ArrayBuffer>;
  ends: Uint32Array<ArrayBuffer>;
  measurements: SectionMeasurements;
};
export type SectionResponse = ({ ok: true } & SectionResult) | { ok: false; id: number; error: string };
