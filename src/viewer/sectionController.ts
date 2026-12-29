import * as THREE from "three/webgpu";
import type { FaceSection, SectionAxis, SectionCut, SectionMode } from "../data";
import { faceSectionFromHit, orientedSectionPlane, sectionDepth, type SurfaceHit } from "../renderer";
import type { ModelHandle } from "./modelHandle";

type SectionHost = {
  active(): ModelHandle | null;
  volumeBounds(): THREE.Box3 | null;
  find(id: string): ModelHandle | null;
  activate(id: string): void;
  clearHover(): void;
  invalidate(): void;
  changed(): void;
};

/** Axis cuts follow the scene, while each model retains its own face plane. */
export class SectionController {
  private sectionPresentation: SectionMode = "clip";
  private cutList: readonly SectionCut[] = [];
  private readonly faceSections = new WeakMap<ModelHandle, FaceSection>();

  constructor(private readonly clippingGroup: THREE.ClippingGroup, private readonly host: SectionHost) {}

  setSections(cuts: readonly SectionCut[]): void {
    this.host.clearHover();
    this.cutList = cuts;
    this.applySection();
    this.host.changed();
  }

  get sections(): readonly SectionCut[] { return this.cutList; }

  get sectionMode(): SectionMode { return this.sectionPresentation; }

  sectionTravel(axis: SectionAxis | "face"): number {
    const box = this.host.active()?.box ?? this.host.volumeBounds();
    if (!box || box.isEmpty()) return 0;
    if (axis !== "face") return box.max[axis] - box.min[axis];
    const plane = this.clippingGroup.clippingPlanes[0];
    return this.faceSection?.enabled && plane ? sectionDepth(plane, box) : 0;
  }

  /** @entry Change the presentation of the active clipping planes. */
  setSectionMode(mode: SectionMode): void {
    if (this.sectionPresentation === mode) return;
    this.sectionPresentation = mode;
    this.host.invalidate();
    this.host.changed();
  }

  get faceSection(): FaceSection | null {
    const handle = this.host.active();
    return handle ? this.faceSections.get(handle) ?? null : null;
  }

  setFaceSection(section: FaceSection | null): void {
    const handle = this.host.active();
    if (!handle) return;
    if (section && handle.parts[section.part]) this.faceSections.set(handle, section);
    else this.faceSections.delete(handle);
    this.host.clearHover();
    this.applySection();
    this.host.changed();
  }

  /** @entry Place a section on a CAD face and activate its owning model. */
  placeFaceSection(hit: SurfaceHit | null, apply = (face: FaceSection) => this.setFaceSection(face)): boolean {
    if (!hit) return false;
    const model = this.host.find(hit.modelId);
    if (!model || model.loading || model.parts[hit.partIndex]?.mesh !== hit.mesh) return false;
    const section = faceSectionFromHit(hit);
    if (!section) return false;
    this.host.activate(model.id);
    apply(section);
    return true;
  }

  applySection(): void {
    this.host.invalidate();
    const handle = this.host.active();
    const box = handle?.box ?? this.host.volumeBounds();
    if (!box || box.isEmpty()) {
      this.clippingGroup.clippingPlanes = [];
      return;
    }
    const face = this.faceSection;
    const mesh = face && handle?.parts[face.part]?.mesh;
    if (face?.enabled && mesh) {
      this.clippingGroup.clippingPlanes = [orientedSectionPlane(face, mesh, box)];
      return;
    }
    this.clippingGroup.clippingPlanes = this.cutList.map(({ axis, ratio, reversed }) => {
      const offset = THREE.MathUtils.lerp(box.min[axis], box.max[axis], ratio);
      const normal = new THREE.Vector3();
      normal[axis] = reversed ? 1 : -1;
      return new THREE.Plane(normal, -normal[axis] * offset);
    });
  }
}
