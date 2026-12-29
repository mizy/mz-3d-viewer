/** Motion targets are soft. Small parts and the projected error limit take priority. */
export const pageTriangles = 262144;
export const minPageTriangles = 4096;

export function allocateTriangles(counts: readonly number[], target: number): number[] {
  let fixed = 0, variable = 0;
  for (const n of counts) {
    if (!Number.isSafeInteger(n) || n <= 0) throw new RangeError("Invalid page size");
    if (n < minPageTriangles) fixed += n;
    else variable += n;
  }
  const ratio = Math.max(0, Math.min(1, (target - fixed) / Math.max(variable, 1)));
  return counts.map(n => n < minPageTriangles ? n : Math.max(1, Math.floor(n * ratio)));
}
