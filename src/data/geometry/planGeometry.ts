import type { GeometryInput, GeometryPlan } from "../contracts/geometryCluster";

/** @entry Decide from validated input metadata only. Never scan or detach borrowed arrays. */
export function planGeometry(input: GeometryInput): GeometryPlan {
  if (input.kind === "cluster") return { kind: "reuse", cluster: input.cluster };

  const { part, sourcePart, maxTriangles } = input;
  if (part.prism !== undefined || part.sources !== undefined) throw new TypeError("Expected unclustered mesh");
  if (!Number.isSafeInteger(sourcePart) || sourcePart < 0 ||
      !Number.isSafeInteger(maxTriangles) || maxTriangles < 1) throw new RangeError("Invalid geometry request");
  const triangleCount = part.index ? part.index.length / 3 : part.position.length / 9;
  if (!Number.isInteger(triangleCount) || triangleCount < 1) throw new RangeError("Expected complete triangles");
  if (triangleCount > maxTriangles) return { kind: "build", request: input };
  return {
    kind: "reuse",
    cluster: { ...part, sources: [{ sourcePart, firstTriangle: 0, triangleCount }] }
  };
}
