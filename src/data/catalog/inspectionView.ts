import type { Point3 } from "../arrays/surface";
import { MAX_EXPLODE } from "../arrays/explodeLayout";

export type SectionMode = "clip" | "outline" | "fill";
export type SectionAxis = "x" | "y" | "z";
export type SectionCut = { axis: SectionAxis; ratio: number; reversed: boolean };
export type FaceSection = {
  part: number; point: Point3; normal: Point3; offset: number; reversed: boolean; enabled: boolean;
};

export type InspectionDisplay = {
  visible: boolean; hidden: number[]; ghosted: number[]; selected: number[];
  explode: number | null;
  sectionMode?: SectionMode;
  cuts: SectionCut[]; faceSection: FaceSection | null;
};

export type InspectionView = InspectionDisplay & {
  camera: {
    projection: "perspective" | "orthographic"; controller: "orbit" | "arcball" | "trackball";
    position: Point3; up: Point3; target: Point3; rotation: readonly [number, number, number, number];
    zoom: number; near: number; far: number;
  };
};

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object";
const number = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const index = (value: unknown): value is number => number(value) && Number.isSafeInteger(value) && value >= 0;
const tuple = (value: unknown, size: number): value is number[] =>
  Array.isArray(value) && value.length === size && value.every(number);
const indices = (value: unknown): value is number[] => Array.isArray(value) && value.every(index);

function isCamera(value: unknown): boolean {
  if (!object(value)) return false;
  return (value.projection === "perspective" || value.projection === "orthographic") &&
    (value.controller === "orbit" || value.controller === "arcball" || value.controller === "trackball") &&
    tuple(value.position, 3) && tuple(value.up, 3) && tuple(value.target, 3) && tuple(value.rotation, 4) &&
    Math.hypot(...value.rotation) > 0 && number(value.zoom) && value.zoom > 0 &&
    number(value.near) && value.near >= 0 && number(value.far) && value.far > value.near &&
    (value.projection === "orthographic" || value.near > 0);
}

function isCut(value: unknown): boolean {
  return object(value) && (value.axis === "x" || value.axis === "y" || value.axis === "z") &&
    number(value.ratio) && value.ratio >= 0 && value.ratio <= 1 && typeof value.reversed === "boolean";
}

function isFaceSection(value: unknown): boolean {
  return object(value) && index(value.part) && tuple(value.point, 3) && tuple(value.normal, 3) &&
    Math.hypot(...value.normal) > 0 && number(value.offset) && Math.abs(value.offset) <= 1 &&
    typeof value.reversed === "boolean" && typeof value.enabled === "boolean";
}

/** @entry Validate versioned local inspection state before restoring it. */
export function isInspectionView(value: unknown): value is InspectionView {
  return object(value) && isCamera(value.camera) && typeof value.visible === "boolean" &&
    indices(value.hidden) && indices(value.ghosted) && indices(value.selected) &&
    (value.explode === null || (number(value.explode) && value.explode >= 0 && value.explode <= MAX_EXPLODE)) &&
    (value.sectionMode === undefined || value.sectionMode === "clip" || value.sectionMode === "outline" || value.sectionMode === "fill") &&
    Array.isArray(value.cuts) && value.cuts.length <= 3 && value.cuts.every(isCut) &&
    (value.faceSection === null || isFaceSection(value.faceSection));
}
