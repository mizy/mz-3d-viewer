/** Transfer once from the generator. The viewport borrows both immutable representations. */
export type VolumeField = Readonly<{
  size: number;
  /** Linear RGB times extinction, extinction, each scaled by 255 / 64. */
  voxels: Uint8Array<ArrayBuffer>;
  /** Three vec4s per kernel: center/sigma, unit tangent/axial sigma, linear RGB/extinction. */
  kernels: Float32Array<ArrayBuffer>;
}>;

export type VolumeResult = { ok: true; field: VolumeField } | { ok: false; error: string };
export type VolumeMethod = "gaussian" | "ray-marching";
