import { isInspectionView, type InspectionView } from "../catalog/inspectionView";
import { fingerprintFile } from "./fileFingerprint";

export type SavedInspectionView = { id: string; name: string; fingerprint: string; view: InspectionView };
const prefix = "mz-3d-viewer.inspection-views.v1:";

function isSavedView(value: unknown): value is SavedInspectionView {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.id === "string" && typeof entry.name === "string" &&
    typeof entry.fingerprint === "string" && isInspectionView(entry.view);
}

/** @entry Inspection views store scene state only. File bytes are borrowed for identity verification. */
export async function fingerprintInspectionFiles(files: readonly File[]): Promise<string> {
  const digests: string[] = [];
  for (const file of files) {
    digests.push(await fingerprintFile(file));
  }
  return digests.join(":");
}

export function readInspectionViews(source: string): SavedInspectionView[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(prefix + source) ?? "[]");
    return Array.isArray(value) ? value.filter(isSavedView) : [];
  } catch {
    return [];
  }
}

export function saveInspectionView(source: string, entry: SavedInspectionView): boolean {
  return writeInspectionViews(source, [...readInspectionViews(source).filter(view => view.id !== entry.id), entry]);
}

export function removeInspectionView(source: string, id: string): boolean {
  return writeInspectionViews(source, readInspectionViews(source).filter(view => view.id !== id));
}

function writeInspectionViews(source: string, views: SavedInspectionView[]): boolean {
  try {
    if (views.length) localStorage.setItem(prefix + source, JSON.stringify(views));
    else localStorage.removeItem(prefix + source);
    return true;
  } catch {
    return false;
  }
}
