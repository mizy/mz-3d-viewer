"""Time native STEP processing from a Python environment that provides FreeCAD."""
import argparse
from collections import Counter
import hashlib
import json
import time
from pathlib import Path

import FreeCAD as App


def import_document(file_path):
    """Measure native import through document recompute, including assembly and colors."""
    import Import

    start = time.perf_counter()
    doc = App.newDocument("STEPBenchmark")
    try:
        Import.insert(str(file_path), doc.Name)
        imported = time.perf_counter()
        doc.recompute()
        ready = time.perf_counter()
        return {
            "import_ms": round((imported - start) * 1000),
            "document_ready_ms": round((ready - start) * 1000),
            "document_objects": len(doc.Objects),
        }
    finally:
        App.closeDocument(doc.Name)


def meshable_shapes(shape):
    if shape.ShapeType in ("Solid", "Shell", "Face"):
        yield shape
    elif shape.ShapeType in ("Compound", "CompSolid"):
        for child in shape.childShapes():
            yield from meshable_shapes(child)


def read_and_mesh(file_path, deflection, angular_deflection):
    """Measure native surface meshing with the same linear and angular inputs as the viewer."""
    import MeshPart
    import Part

    start = time.perf_counter()
    shape = Part.read(str(file_path))
    loaded = time.perf_counter()
    parts = list(meshable_shapes(shape))
    counts = Counter(part.ShapeType for part in parts)
    triangles = sum(
        MeshPart.meshFromShape(
            Shape=part, LinearDeflection=deflection, AngularDeflection=angular_deflection, Relative=False
        ).CountFacets
        for part in parts
    )
    ready = time.perf_counter()
    return {
        "geometry_read_ms": round((loaded - start) * 1000),
        "surface_tessellation_ms": round((ready - loaded) * 1000),
        "occt": Part.OCC_VERSION,
        "linear_deflection_mm": deflection,
        "angular_deflection_rad": angular_deflection,
        "solids": counts["Solid"],
        "standalone_shells": counts["Shell"],
        "standalone_faces": counts["Face"],
        "triangles": triangles,
    }

def read_circles(file_path):
    """Export analytic arc centers and radii in millimeters for measurement checks."""
    import Part

    shape = Part.read(str(file_path))
    circles = []
    for edge in shape.Edges:
        try:
            curve = edge.Curve
        except TypeError:
            continue
        if isinstance(curve, Part.Circle):
            center = curve.Center
            circles.append([curve.Radius, [center.x, center.y, center.z]])
    digest = hashlib.sha256()
    with file_path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return {"source_sha256": digest.hexdigest(), "circles": circles}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("step_file", type=Path)
    parser.add_argument("--mode", choices=["document", "geometry", "circles"], default="geometry")
    parser.add_argument("--deflection", type=float, default=0.2)
    parser.add_argument("--angular-deflection", type=float, default=0.5)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if not args.step_file.is_file():
        parser.error("STEP file does not exist")
    if not 0 < args.deflection < float("inf"):
        parser.error("deflection must be finite and positive")
    if not 0 < args.angular_deflection < float("inf"):
        parser.error("angular deflection must be finite and positive")

    if args.mode == "document":
        metrics = import_document(args.step_file)
    elif args.mode == "circles":
        metrics = read_circles(args.step_file)
    else:
        metrics = read_and_mesh(args.step_file, args.deflection, args.angular_deflection)
    result = json.dumps({
        "freecad": ".".join(App.Version()[:3]),
        "mode": args.mode,
        "source_bytes": args.step_file.stat().st_size,
        **metrics,
    })
    if args.output:
        args.output.write_text(result + "\n", encoding="utf-8")
    else:
        print(result, flush=True)


if __name__ == "__main__":
    main()
