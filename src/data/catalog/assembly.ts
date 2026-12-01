import type { AssemblyEntry, SurfacePart } from "../arrays/surface";

export type PartItem = { kind: "part"; index: number; name: string };
export type AssemblyItem = {
  kind: "assembly"; key: string; path: readonly number[]; name: string;
  children: (AssemblyItem | PartItem)[]; members: number[];
};

export function inAssembly(part: SurfacePart | undefined, path: readonly number[]): boolean {
  return path.every((id, depth) => part?.assemblyPath?.[depth]?.id === id);
}

/** @entry Index newly delivered occurrences by their source IDs. Part indices stay in pick order. */
export class AssemblyTree {
  readonly roots: (AssemblyItem | PartItem)[] = [];
  private readonly groups = new Map<string, AssemblyItem>();
  private count = 0;

  append(parts: readonly SurfacePart[]): void {
    for (; this.count < parts.length; this.count++) {
      const part = parts[this.count];
      let children = this.roots;
      let key = "";
      const path: number[] = [];
      for (const entry of part.assemblyPath ?? []) {
        path.push(entry.id);
        key += "/" + entry.id;
        let group = this.groups.get(key);
        if (!group) {
          group = { kind: "assembly", key, path: [...path], name: entryName(entry), members: [], children: [] };
          this.groups.set(key, group);
          children.push(group);
        }
        group.members.push(this.count);
        children = group.children;
      }
      children.push({ kind: "part", index: this.count, name: part.name || `部件 ${this.count + 1}` });
    }
  }
}

function entryName(entry: AssemblyEntry): string {
  return entry.name || `组件 ${entry.id}`;
}
