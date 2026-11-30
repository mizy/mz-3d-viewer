import type { Stage } from "../viewer/stage";
import { pressureDescriptor } from "../data/catalog/fields";
import { probePressure } from "../postprocessing/fields/pressure";

type Input = Record<string, unknown>;
type Tool = {
  name: string;
  description: string;
  inputSchema: object;
  annotations: { readOnlyHint: true; untrustedContentHint: true };
  execute: (input: Input) => string;
};
type ToolContext = { registerTool(tool: Tool, options: { signal: AbortSignal }): Promise<void> };

/** @entry Expose bounded read-only queries on the open dataset when the browser offers WebMCP. */
export async function registerModelTools(stage: Stage): Promise<void> {
  const context = (document as Document & { modelContext?: ToolContext }).modelContext;
  if (!context?.registerTool) return;
  const owner = new AbortController();
  const annotations = { readOnlyHint: true, untrustedContentHint: true } as const;
  const nonnegative = { type: "integer", minimum: 0 };
  try {
    await context.registerTool({
      name: "mz_model_info", annotations,
      description: "Read the active model, source unit, pressure range and up to 100 part names. Use nextOffset to page.",
      inputSchema: { type: "object", properties: { offset: nonnegative }, additionalProperties: false },
      execute({ offset = 0 }) {
        if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) throw Error("Invalid offset");
        const model = stage.active;
        if (!model) return JSON.stringify({ model: null });
        const { data } = model;
        const field = pressureDescriptor(data);
        return JSON.stringify({ id: model.id, name: model.name, format: data.format, loading: model.loading,
          sourceUnit: data.sourceUnit, partCount: data.parts.length, triangles: model.stats.triangles,
          pressure: field ? { range: field.range, unit: field.unit, association: field.association } : null,
          parts: data.parts.slice(offset, offset + 100).map((part, i) => ({ id: offset + i, name: part.name })),
          nextOffset: offset + 100 < data.parts.length ? offset + 100 : null });
      }
    }, { signal: owner.signal });
    await context.registerTool({
      name: "mz_probe_pressure", annotations,
      description: "Read pressure on a source triangle at a part-local point on its surface. Use the active model ID from mz_model_info.",
      inputSchema: { type: "object", required: ["modelId", "part", "triangle", "point"], additionalProperties: false,
        properties: { modelId: { type: "string" }, part: nonnegative, triangle: nonnegative,
          point: { type: "array", minItems: 3, maxItems: 3, items: { type: "number" } } } },
      execute({ modelId, part, triangle, point }) {
        const model = stage.active;
        if (!model || model.id !== modelId) throw Error("Active model changed");
        if (typeof part !== "number" || !Number.isSafeInteger(part) || typeof triangle !== "number" ||
          !Number.isSafeInteger(triangle) || !Array.isArray(point) || point.length !== 3 || !point.every(Number.isFinite)) {
          throw Error("Invalid pressure sample");
        }
        const surface = model.data.parts[part];
        if (!surface?.pressure) throw Error("Part has no pressure field");
        const value = probePressure(surface, triangle, [point[0], point[1], point[2]], true);
        if (value === null) throw Error("Triangle or point is outside the pressure surface");
        return JSON.stringify({ value, unit: surface.pressure.unit, association: surface.pressure.association });
      }
    }, { signal: owner.signal });
  } catch (error) {
    owner.abort();
    console.warn("WebMCP model tools unavailable", error);
  }
}
