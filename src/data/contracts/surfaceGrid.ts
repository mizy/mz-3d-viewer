type Axis = { degree: number; knots: number[]; periodic?: boolean };
export type GridSurface = { steps: number } & (
  | { kind: "bezier"; controls: Float64Array }
  | { kind: "nurbs"; definition: { axes: [Axis, Axis]; poles: [number, number, number][]; weights?: number[] } }
);
export type PackedGrid = {
  type: "packed";
  packet: Uint32Array<ArrayBuffer>;
  shader: string;
  offsets: Uint32Array;
};
export type SurfaceGrid = {
  type: "sampled";
  positions: Float32Array | Float64Array;
  offsets: Uint32Array;
  indices: Uint32Array;
};
