// Included by the pinned occt-import-js bridge after GetImportParams.
// The normal upstream exports are kept available for geometry comparisons.
#include <cstdint>
#include <vector>
#include "viewer-profile.hpp"

template <typename T>
static emscripten::val CopyToJS (const std::vector<T>& values)
{
    // Copy before returning: the vector lives on the Wasm heap and will be freed.
    return emscripten::val (emscripten::typed_memory_view (values.size (), values.data ()))
        .call<emscripten::val> ("slice");
}

static emscripten::val WriteViewerMesh (const Mesh& mesh)
{
    std::vector<float> positions;
    std::vector<float> normals;
    std::vector<std::uint32_t> indices;
    std::vector<std::uint32_t> faces;
    Color color;
    const bool hasColor = mesh.GetColor (color);
    std::vector<float> vertexColors;
    // The bridge writes separate vertices for each CAD face. Allocate vertex colors
    // only for meshes with an override; positions, triangles and face IDs stay intact.
    const Color neutral (0.1412632911, 0.1412632911, 0.1412632911); // linear sRGB #696969
    const Color base = hasColor ? color : neutral;
    mesh.EnumerateFaces ([&] (const Face& face) {
        const std::uint32_t vertexOffset = positions.size () / 3;
        const std::uint32_t triangleOffset = indices.size () / 3;
        face.EnumerateVertices ([&] (double x, double y, double z) {
            positions.push_back (static_cast<float> (x));
            positions.push_back (static_cast<float> (y));
            positions.push_back (static_cast<float> (z));
        });
        face.EnumerateNormals ([&] (double x, double y, double z) {
            normals.push_back (static_cast<float> (x));
            normals.push_back (static_cast<float> (y));
            normals.push_back (static_cast<float> (z));
        });
        face.EnumerateTriangles ([&] (int a, int b, int c) {
            indices.push_back (vertexOffset + a);
            indices.push_back (vertexOffset + b);
            indices.push_back (vertexOffset + c);
        });
        if (indices.size () / 3 > triangleOffset) {
            Color faceColor;
            if (!face.GetColor (faceColor)) faceColor = base;
            if (!vertexColors.empty () || faceColor.r != base.r || faceColor.g != base.g || faceColor.b != base.b) {
                while (vertexColors.size () < vertexOffset * 3) {
                    vertexColors.insert (vertexColors.end (), {float(base.r), float(base.g), float(base.b)});
                }
                while (vertexColors.size () < positions.size ()) {
                    vertexColors.insert (vertexColors.end (), {float(faceColor.r), float(faceColor.g), float(faceColor.b)});
                }
            }
            faces.push_back (triangleOffset);
            faces.push_back (indices.size () / 3 - 1);
        }
    });

    using emscripten::val;
    val result = val::object ();
    result.set ("name", mesh.GetName ());
    if (!mesh.assemblyPath.empty ()) {
        val path = val::array ();
        unsigned int i = 0;
        for (const auto& group : mesh.assemblyPath) {
            val entry = val::object ();
            entry.set ("id", group.first);
            entry.set ("name", group.second);
            path.set (i++, entry);
        }
        result.set ("assemblyPath", path);
    }
    result.set ("position", CopyToJS (positions));
    result.set ("normal", normals.size () == positions.size () ? CopyToJS (normals) : val::null ());
    result.set ("index", CopyToJS (indices));
    result.set ("faceRanges", CopyToJS (faces));
    if (!vertexColors.empty ()) {
        while (vertexColors.size () < positions.size ()) {
            vertexColors.insert (vertexColors.end (), {float(base.r), float(base.g), float(base.b)});
        }
        result.set ("colors", CopyToJS (vertexColors));
    }
    if (hasColor) {
        val rgb = val::array ();
        rgb.set (0, color.r);
        rgb.set (1, color.g);
        rgb.set (2, color.b);
        result.set ("color", rgb);
    }
    return result;
}

static emscripten::val ReadViewerFile (const std::string& format, const emscripten::val& buffer,
    const emscripten::val& options, const emscripten::val& onPhase)
{
    using emscripten::val;
    val result = val::object ();
    result.set ("success", false);
    ViewerProfile timings;
    const bool recordProfile = !options.isUndefined () && !options.isNull () && options["profile"].isTrue ();
    ViewerProfile* profile = recordProfile ? &timings : nullptr;
    ImporterPtr importer;
    if (format == "step") importer = std::make_shared<ImporterStep> (true, profile);
    else if (format == "iges") importer = std::make_shared<ImporterIges> ();
    else if (format == "brep") importer = std::make_shared<ImporterBrep> ();
    else return result;

    const std::size_t bytes = buffer["length"].as<std::size_t> ();
    ImportParams params = GetImportParams (options);
    params.profile = profile;
    params.exportAssemblyPaths = true;
    params.stepProducts = format == "step";
    params.meshPartsSeparately = format == "step" && bytes >= 64 * 1024 * 1024 &&
        params.linearDeflectionType == ImportParams::LinearDeflectionType::AbsoluteValue;
    onPhase (std::string ("transfer"));
    {
        const double copyStart = profile ? ViewerNowMs () : 0;
        std::vector<std::uint8_t> file (bytes);
        val (emscripten::typed_memory_view (file.size (), file.data ())).call<void> ("set", buffer);
        if (profile) {
            profile->inputCopyMs = ViewerNowMs () - copyStart;
            profile->heapAfterCopy = ViewerHeapBytes ();
        }
        const double loadStart = profile ? ViewerNowMs () : 0;
        if (importer->LoadFile (file, params) != Importer::Result::Success) return result;
        if (profile) profile->loadDocumentMs = ViewerNowMs () - loadStart;
    }

    onPhase (std::string ("mesh"));
    val meshes = val::array ();
    const val onMesh = params.meshPartsSeparately ? options["onMesh"] : val::undefined ();
    const bool stream = params.meshPartsSeparately && onMesh.typeOf ().as<std::string> () == "function";
    unsigned int index = 0;
    const double meshStart = profile ? ViewerNowMs () : 0;
    EnumerateNodeMeshes (importer->GetRootNode (), [&] (const Mesh& mesh) {
        const double exportStart = profile ? ViewerNowMs () : 0;
        val output = WriteViewerMesh (mesh);
        if (profile) profile->meshExportMs += ViewerNowMs () - exportStart;
        if (stream) {
            const double chunkStart = profile ? ViewerNowMs () : 0;
            onMesh (output);
            if (profile) profile->chunkCallbackMs += ViewerNowMs () - chunkStart;
        } else meshes.set (index++, output);
    });
    if (profile) {
        val data = val::object ();
        data.set ("inputCopyMs", profile->inputCopyMs);
        data.set ("stepReadMs", profile->stepReadMs);
        data.set ("cadTransferMs", profile->cadTransferMs);
        data.set ("loadDocumentMs", profile->loadDocumentMs);
        data.set ("meshLoopMs", ViewerNowMs () - meshStart);
        data.set ("nativeTessellationMs", profile->nativeTessellationMs);
        data.set ("meshExportMs", profile->meshExportMs);
        data.set ("chunkCallbackMs", profile->chunkCallbackMs);
        data.set ("heapAfterCopy", profile->heapAfterCopy);
        data.set ("heapAfterRead", profile->heapAfterRead);
        data.set ("heapAfterTransfer", profile->heapAfterTransfer);
        data.set ("heapAfterMesh", ViewerHeapBytes ());
        result.set ("profile", data);
    }
    result.set ("success", true);
    result.set ("meshes", meshes);
    return result;
}
