// Included by the pinned occt-import-js bridge after GetImportParams.
// The normal upstream exports are kept available for geometry comparisons.
#include <cstdint>
#include <vector>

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
            faces.push_back (triangleOffset);
            faces.push_back (indices.size () / 3 - 1);
        }
    });

    using emscripten::val;
    val result = val::object ();
    result.set ("name", mesh.GetName ());
    result.set ("position", CopyToJS (positions));
    result.set ("normal", normals.size () == positions.size () ? CopyToJS (normals) : val::null ());
    result.set ("index", CopyToJS (indices));
    result.set ("faceRanges", CopyToJS (faces));
    Color color;
    if (mesh.GetColor (color)) {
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
    ImporterPtr importer;
    if (format == "step") importer = std::make_shared<ImporterStep> (true);
    else if (format == "iges") importer = std::make_shared<ImporterIges> ();
    else if (format == "brep") importer = std::make_shared<ImporterBrep> ();
    else return result;

    const std::size_t bytes = buffer["length"].as<std::size_t> ();
    ImportParams params = GetImportParams (options);
    params.meshPartsSeparately = format == "step" && bytes >= 64 * 1024 * 1024 &&
        params.linearDeflectionType == ImportParams::LinearDeflectionType::AbsoluteValue;
    onPhase (std::string ("transfer"));
    {
        std::vector<std::uint8_t> file (bytes);
        val (emscripten::typed_memory_view (file.size (), file.data ())).call<void> ("set", buffer);
        if (importer->LoadFile (file, params) != Importer::Result::Success) return result;
    }

    onPhase (std::string ("mesh"));
    val meshes = val::array ();
    const val onMesh = params.meshPartsSeparately ? options["onMesh"] : val::undefined ();
    const bool stream = params.meshPartsSeparately && onMesh.typeOf ().as<std::string> () == "function";
    unsigned int index = 0;
    EnumerateNodeMeshes (importer->GetRootNode (), [&] (const Mesh& mesh) {
        val output = WriteViewerMesh (mesh);
        if (stream) onMesh (output);
        else meshes.set (index++, output);
    });
    result.set ("success", true);
    result.set ("meshes", meshes);
    return result;
}
