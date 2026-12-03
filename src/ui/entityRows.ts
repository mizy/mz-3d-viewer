import { AssemblyTree, type AssemblyItem, type PartItem } from "../data/catalog/assembly";
import type { ModelHandle, Stage } from "../viewer/stage";
import type { MenuItem, PresentMenu } from "./contextMenu";

type Item = AssemblyItem | PartItem;
type LevelView = { depth: number; matches: Set<Item>; includeAll: boolean; expandToFork: boolean };

type Row = {
  item: HTMLLIElement; header: HTMLDivElement; label: HTMLButtonElement;
  text: HTMLSpanElement; occurrence: HTMLElement; eye: HTMLButtonElement;
  children?: HTMLUListElement; fit?: HTMLButtonElement;
};

function singlePart(item: Item): PartItem | undefined {
  if (item.kind === "part") return item;
  const only = item.children[0];
  return item.children.length === 1 && only.kind === "part" ? only : undefined;
}

function key(item: Item): string {
  return item.kind === "assembly" ? item.key : String(item.index);
}

/** Maintain disclosure state and reuse the buttons for individual occurrences across filters and streamed appends. */
export class EntityRows {
  private readonly tree = new AssemblyTree();
  private readonly rows = new Map<string, Row>();
  private readonly expanded = new Map<string, boolean>();
  private filter = "";
  private readonly foldedMatches = new Set<string>();
  private selected: number | null = null;

  constructor(readonly model: ModelHandle, private readonly stage: Stage,
    private readonly actions: { menu: PresentMenu; renderTree(): void; refresh(): void; multiSelect(): boolean }) {}

  render(list: HTMLElement, query: string): boolean {
    this.tree.append(this.model.data.parts);
    const selected = this.model.selectedPart;
    const reveal = selected !== null && selected !== this.selected;
    if (query !== this.filter) { this.filter = query; this.foldedMatches.clear(); }
    if (reveal) {
      let parent = "";
      for (const entry of this.model.data.parts[selected]?.assemblyPath ?? []) {
        parent += "/" + entry.id;
        this.expanded.set(parent, true);
      }
    }
    this.selected = selected;
    const matches = new Set<Item>();
    const hasMatch = (item: Item): boolean => {
      const own = item.name.toLocaleLowerCase().includes(query);
      let below = false;
      if (item.kind === "assembly") for (const child of item.children) below = hasMatch(child) || below;
      if (own || below) matches.add(item);
      return own || below;
    };
    if (query) for (const item of this.tree.roots) hasMatch(item);
    this.renderLevel(list, this.tree.roots, { depth: 0, matches, includeAll: false, expandToFork: true });
    if (reveal) this.rows.get(String(selected))?.header.scrollIntoView({ block: "nearest" });
    return !query ? this.tree.roots.length > 0 : matches.size > 0;
  }

  private renderLevel(list: HTMLElement, items: Item[], { depth, matches, includeAll, expandToFork }: LevelView): void {
    const query = this.filter;
    let position = 0;
    const names = new Set<string>(), repeated = new Set<string>();
    for (const item of items) {
      if (names.has(item.name)) repeated.add(item.name);
      names.add(item.name);
    }
    for (const item of items) {
      if (query && !includeAll && !matches.has(item)) continue;
      const part = singlePart(item);
      const rowKey = part ? String(part.index) : key(item);
      let row = this.rows.get(rowKey);
      if (!row) {
        row = this.createRow(item, part);
        this.rows.set(rowKey, row);
      }
      const cursor = list.children[position++] ?? null;
      if (row.item !== cursor) list.insertBefore(row.item, cursor);
      const { label, eye, header } = row;
      const ordinal = repeated.has(item.name) ? `#${item.kind === "assembly" ? item.path.at(-1) : item.index + 1}` : "";
      const name = ordinal ? item.name + " " + ordinal : item.name;
      label.title = name;
      row.text.textContent = item.name;
      row.occurrence.textContent = ordinal;
      if (row.fit) row.fit.setAttribute("aria-label", `定位 ${name}`);
      header.style.setProperty("--depth", String(depth));
      const visible = this.visible(item, part);
      eye.textContent = visible === "mixed" ? "◐" : visible ? "◉" : "◎";
      eye.title = `${visible === true ? "隐藏" : "显示"} ${name}`;
      eye.setAttribute("aria-label", eye.title);
      eye.setAttribute("aria-pressed", String(visible));
      header.classList.toggle("muted", visible === false);
      const selected = part ? this.model.selectedParts.has(part.index)
        : item.kind === "assembly" && item.members.every(index => this.model.selectedParts.has(index));
      header.classList.toggle("selected", selected);
      if (part) {
        label.setAttribute("aria-pressed", String(selected));
      } else if (item.kind === "assembly") {
        const defaultOpen = expandToFork || (item.children.length === 1 && item.children[0].kind === "assembly");
        const open = query ? !this.foldedMatches.has(item.key) : this.expanded.get(item.key) ?? defaultOpen;
        label.setAttribute("aria-expanded", String(open));
        const children = row.children!;
        children.hidden = !open;
        if (open) this.renderLevel(children, item.children, {
          depth: depth + 1, matches, includeAll: includeAll || item.name.toLocaleLowerCase().includes(query),
          expandToFork: expandToFork && item.children.length === 1
        });
      }
    }
    while (list.children.length > position) list.lastElementChild!.remove();
  }

  private visible(item: Item, part?: PartItem): boolean | "mixed" {
    if (!this.model.root.visible) return false;
    if (part) return this.model.parts[part.index].mesh.visible;
    if (item.kind !== "assembly") return false;
    let count = 0;
    for (const i of item.members) if (this.model.parts[i].mesh.visible) count++;
    return count === item.members.length || (count > 0 && "mixed");
  }

  private createRow(item: Item, part?: PartItem): Row {
    const element = document.createElement("li");
    const header = document.createElement("div");
    header.className = "entity-row";
    const label = document.createElement("button"), eye = document.createElement("button");
    label.type = eye.type = "button";
    label.className = part ? "entity-name" : "entity-branch";
    eye.className = "icon-btn";
    const text = document.createElement("span"), occurrence = document.createElement("small");
    label.append(text, occurrence);
    header.append(label, eye);
    element.append(header);
    const row: Row = { item: element, header, label, text, occurrence, eye };
    if (part) {
      label.dataset.part = String(part.index);
      label.onclick = event => {
        this.stage.selectPart(part.index, this.isAdditive(event));
        this.actions.refresh();
      };
      const fit = document.createElement("button");
      fit.type = "button";
      fit.className = "icon-btn";
      fit.textContent = "⤢";
      fit.setAttribute("aria-label", `定位 ${item.name}`);
      fit.onclick = () => { this.stage.selectPart(part.index); this.stage.fitToPart(part.index); this.actions.refresh(); };
      header.append(fit);
      row.fit = fit;
    } else if (item.kind === "assembly") {
      row.children = document.createElement("ul");
      element.append(row.children);
      label.onclick = event => {
        if (this.isAdditive(event)) {
          this.stage.togglePartSelection(item.members);
          this.actions.refresh();
          return;
        }
        const open = label.getAttribute("aria-expanded") !== "true";
        if (!this.filter) this.expanded.set(item.key, open);
        else if (open) this.foldedMatches.delete(item.key);
        else this.foldedMatches.add(item.key);
        this.actions.renderTree();
      };
    }
    const setVisible = (visible: boolean) => {
      if (this.stage.active !== this.model) return;
      if (part) this.stage.setPartVisible(part.index, visible);
      else if (item.kind === "assembly") this.stage.setAssemblyVisible(item.path, visible);
      this.actions.refresh();
    };
    eye.onclick = () => setVisible(this.visible(item, part) !== true);
    header.oncontextmenu = event => {
      event.preventDefault();
      const state = this.visible(item, part), suffix = part ? "此部件" : "此装配";
      const items: MenuItem[] = [];
      if (state !== false) items.push({ label: "隐藏" + suffix, run: () => setVisible(false) });
      if (state !== true) items.push({ label: "显示" + suffix, run: () => setVisible(true) });
      const bounds = label.getBoundingClientRect();
      const keyboard = event.clientX === 0 && event.clientY === 0;
      this.actions.menu({ x: keyboard ? bounds.left : event.clientX, y: keyboard ? bounds.bottom : event.clientY,
        title: label.title, items, origin: label });
    };
    return row;
  }
  private isAdditive(event: MouseEvent): boolean {
    return this.actions.multiSelect() || event.shiftKey || event.metaKey || event.ctrlKey;
  }
}
