"""Wire the Viewer export into the pinned upstream bridge and select speed optimization."""
import os
import shutil
import subprocess
import sys
from pathlib import Path

upstream = Path(sys.argv[1])
source = upstream / "occt-import-js" / "src"
shutil.copyfile(Path(__file__).with_name("step-product-id.hxx"), upstream / "occt/src/STEPCAFControl/step-product-id.hxx")
for header_name in ("viewer-export.hpp", "assembly-paths.hpp", "step-product-id.hxx"):
    shutil.copyfile(Path(__file__).with_name(header_name), source / header_name)


def replace(path, before, after):
    text = path.read_text()
    if text.count(before) != 1:
        raise ValueError(f"Unexpected upstream source in {path}: {before}")
    path.write_text(text.replace(before, after))


bridge = source / "js-interface.cpp"
declaration = "emscripten::val ReadStepFile ("
replace(bridge, declaration, '#include "viewer-export.hpp"\n\n' + declaration)
binding = "EMSCRIPTEN_BINDINGS (occtimportjs)\n{"
replace(bridge, binding, binding + '\n    emscripten::function ("ReadViewerFile", &ReadViewerFile);')

header = source / "importer-step.hpp"
replace(header, "ImporterStep ();", "explicit ImporterStep (bool viewer = false);")
replace(header, "private:\n", "private:\n    bool viewer;\n")
step = source / "importer-step.cpp"
replace(step, "ImporterStep::ImporterStep () :\n    ImporterXcaf ()",
        "ImporterStep::ImporterStep (bool viewer) :\n    ImporterXcaf (), viewer (viewer)")
replace(step, "    stepCafReader.SetNameMode (true);", """    stepCafReader.SetNameMode (true);
    if (viewer) {
        // The viewer consumes geometry, occurrence names and surface colors.
        stepCafReader.SetLayerMode (false);
        stepCafReader.SetPropsMode (false);
        stepCafReader.SetGDTMode (false);
        stepCafReader.SetMatMode (false);
        stepCafReader.SetViewMode (false);
    }""")

for name in ("importer.hpp", "importer-xcaf.cpp"):
    path = source / name
    path.write_text(path.read_text())  # Normalize the upstream CRLF before applying the patch.
for name in ("large-step.patch", "assembly-labels.patch", "step-lexer.patch", "planar-pcurve.patch", "surface-colors.patch", "assembly-tree.patch"):
    patch = Path(__file__).resolve().with_name(name)
    subprocess.run(["patch", "--batch", "-p1", "-i", str(patch)], cwd=upstream, check=True)

# The upstream scanner uses interactive character reads and variable trailing context.
# The patched rules rewind the same delimiters and support Flex's faster full tables.
subprocess.run([os.environ.get("OCCT_FLEX", "flex"), "-L", "-Cfe", "-Pstep", "-o", "lex.step.cxx", "step.lex"],
               cwd=upstream / "occt" / "src" / "StepFile", check=True)

replace(upstream / "CMakeLists.txt", "$<$<CONFIG:Release>:-Oz>", "$<$<CONFIG:Release>:-O2>")
replace(upstream / "CMakeLists.txt", "-sALLOW_MEMORY_GROWTH=1 --no-heap-copy",
        "-sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=4GB --no-heap-copy")
