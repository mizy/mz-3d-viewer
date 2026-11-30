"""Add an optional four-thread OCCT meshing experiment to a prepared upstream tree."""
import sys
from pathlib import Path

root = Path(sys.argv[1])
source = root / "occt-import-js/src"
utils = source / "importer-utils.cpp"
text = utils.read_text()
needle = "    BRepMesh_IncrementalMesh mesh (shape, linDeflection, Standard_False, angDeflection);"
assert text.count(needle) == 1
utils.write_text('#include <emscripten.h>\n'
                 'double viewerMeshingMs = 0;\nbool viewerParallelMesh = false;\n' +
                 text.replace(needle, """    const double started = emscripten_get_now();
    BRepMesh_IncrementalMesh mesh (shape, linDeflection, Standard_False, angDeflection, viewerParallelMesh);
    viewerMeshingMs += emscripten_get_now() - started;"""))
bridge = source / "viewer-export.hpp"
text = bridge.read_text()
bridge.write_text('#include <emscripten/heap.h>\n#include <OSD_ThreadPool.hxx>\nextern double viewerMeshingMs;\nextern bool viewerParallelMesh;\n' + text.replace(
    'ImportParams params = GetImportParams (options);', '''OSD_ThreadPool::DefaultPool(4);
    viewerMeshingMs = 0;
    viewerParallelMesh = options["parallelMeshing"].isTrue();
    ImportParams params = GetImportParams (options);''').replace(
    'result.set ("success", true);', 'result.set ("meshingMs", viewerMeshingMs);\n    result.set ("heapBytes", static_cast<double>(emscripten_get_heap_size()));\n    result.set ("success", true);'))
# Count the threads that actually reach the face mesher, once per thread per import.
faces = root / "occt/src/BRepMesh/BRepMesh_FaceDiscret.cxx"
face_call = "    aMeshingAlgo->Perform(aDFace, myParameters, theRange);"
assert faces.read_text().count(face_call) == 1
faces.write_text("""#include <atomic>
static std::atomic<unsigned> importGeneration{0}, meshingThreads{0};
void beginMeshProfile() { ++importGeneration; meshingThreads = 0; }
unsigned meshThreadCount() { return meshingThreads.load(); }
static void recordMeshThread() {
    static thread_local unsigned generation = 0;
    const unsigned current = importGeneration.load(std::memory_order_relaxed);
    if (current != generation) { generation = current; ++meshingThreads; }
}
""" + faces.read_text().replace(face_call, "    recordMeshThread();\n" + face_call))
bridge.write_text("void beginMeshProfile();\nunsigned meshThreadCount();\n" + bridge.read_text().replace(
    "    viewerMeshingMs = 0;", "    beginMeshProfile();\n    viewerMeshingMs = 0;").replace(
    '    result.set ("meshingMs",', '    result.set ("meshThreadCount", meshThreadCount());\n    result.set ("meshingMs",'))
with (root / "CMakeLists.txt").open("a") as output:
    output.write("""
target_compile_options(OcctImportJS PRIVATE -pthread)
target_link_options(OcctImportJS PRIVATE -pthread -sPTHREAD_POOL_SIZE=3)
""")
