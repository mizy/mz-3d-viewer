import type { ModelFormat } from "../../data";

const EXTENSION_TO_FORMAT: Record<string, ModelFormat> = {
  vtp: "vtp",
  stl: "stl",
  obj: "obj",
  gltf: "gltf",
  glb: "gltf",
  "3mf": "3mf",
  step: "step",
  stp: "step",
  iges: "iges",
  igs: "iges",
  brp: "brep",
  bbrep: "brep",
  binbrep: "brep",
  brep: "brep"
};

export const ACCEPTED_EXTENSIONS = Object.keys(EXTENSION_TO_FORMAT).map((ext) => `.${ext}`);

export function detectFormat(fileName: string): ModelFormat | null {
  const dot = fileName.lastIndexOf(".");
  if (dot < 0) {
    return null;
  }
  const ext = fileName.slice(dot + 1).toLowerCase();
  return EXTENSION_TO_FORMAT[ext] ?? null;
}

/** Files the user drops that we know how to open. Companions (.mtl, textures, .bin) are not primaries. */
export function primaryFiles(files: File[]): File[] {
  return files.filter((file) => detectFormat(file.name) !== null);
}
