#include "step-product-id.hxx"

// Included in importer-xcaf.cpp after the XCAF product-name helpers.
// Index the placed XCAF components independently of mesh delivery order. Reused definitions
// have a distinct label tag under each parent; coincident occurrences retain component order.
struct AssemblyContext {
    bool enabled;
    bool step;
    AssemblyPath ancestors;

    bool Includes (const TDF_Label& label) const
    {
        return !step || label.IsAttribute (ViewerStepProductId ());
    }

    bool HasAssembly (const TDF_Label& definition, const Handle (XCAFDoc_ShapeTool)& tool) const
    {
        TDF_LabelSequence children;
        if (!tool->GetComponents (definition, children)) return false;
        for (int i = 1; i <= children.Length (); ++i) if (Includes (children.Value (i))) return true;
        return false;
    }

    AssemblyContext ForChildren (const TDF_Label& label, const Handle (XCAFDoc_ShapeTool)& tool) const
    {
        AssemblyContext child = *this;
        TDF_Label definition;
        if (!tool->GetReferredShape (label, definition)) definition = label;
        if (enabled && Includes (label) && (!ancestors.empty () || HasAssembly (definition, tool))) {
            child.ancestors.emplace_back (label.Tag (), GetLabelName (label, tool));
        }
        return child;
    }
};

class AssemblyPaths
{
public:
    AssemblyPaths (const TDF_Label& root, const Handle (XCAFDoc_ShapeTool)& tool, const AssemblyContext& context) : shapeTool (tool), context (context)
    {
        if (!context.enabled) return;
        TDF_Label definition = Definition (root);
        if (context.ancestors.empty () && !context.HasAssembly (definition, tool)) return;
        AssemblyPath path = context.ancestors;
        std::vector<TDF_Label> parents;
        Visit (root, TopLoc_Location (), path, parents);
    }

    void Attach (const TopoDS_Shape& shape, Mesh& mesh)
    {
        Matches* match = byShape.ChangeSeek (shape);
        if (match != nullptr && match->next < match->leaves.size ()) {
            mesh.assemblyPath = leaves[match->leaves[match->next++]];
        }
    }

    struct LooseFaces { TopoDS_Shape shape; std::size_t leaf; };
    std::vector<LooseFaces> looseFaces;
    std::vector<AssemblyPath> leaves;

private:
    struct Matches { std::vector<std::size_t> leaves; std::size_t next = 0; };
    NCollection_DataMap<TopoDS_Shape, Matches, TopTools_ShapeMapHasher> byShape;
    const Handle (XCAFDoc_ShapeTool)& shapeTool;
    const AssemblyContext& context;

    TDF_Label Definition (const TDF_Label& occurrence) const
    {
        TDF_Label definition;
        return shapeTool->GetReferredShape (occurrence, definition) ? definition : occurrence;
    }

    void Visit (const TDF_Label& occurrence, const TopLoc_Location& parent, AssemblyPath& path,
                std::vector<TDF_Label>& parents)
    {
        const TDF_Label definition = Definition (occurrence);
        if (std::find (parents.begin (), parents.end (), definition) != parents.end ()) return;
        const bool included = context.Includes (occurrence);
        if (included) {
            std::string name = GetLabelName (definition, shapeTool);
            if (name.empty ()) name = GetLabelNameNoRef (occurrence);
            path.emplace_back (occurrence.Tag (), name);
        }
        TDF_LabelSequence children;
        if (shapeTool->GetComponents (definition, children) && !children.IsEmpty ()) {
            const TopLoc_Location location = parent * shapeTool->GetLocation (occurrence);
            parents.push_back (definition);
            for (int i = 1; i <= children.Length (); ++i) Visit (children.Value (i), location, path, parents);
            parents.pop_back ();
        } else {
            const TopoDS_Shape local = shapeTool->GetShape (occurrence);
            if (!local.IsNull ()) IndexLeaf (local.Moved (parent, Standard_False), path);
        }
        if (included) path.pop_back ();
    }

    void IndexLeaf (const TopoDS_Shape& shape, const AssemblyPath& path)
    {
        const std::size_t leaf = leaves.size ();
        leaves.push_back (path);
        auto add = [&](TopExp_Explorer ex) {
            for (; ex.More (); ex.Next ()) {
                const TopoDS_Shape& key = ex.Current ();
                if (!byShape.IsBound (key)) byShape.Bind (key, Matches ());
                byShape.ChangeFind (key).leaves.push_back (leaf);
            }
        };
        add (TopExp_Explorer (shape, TopAbs_SOLID));
        add (TopExp_Explorer (shape, TopAbs_SHELL, TopAbs_SOLID));
        if (TopExp_Explorer (shape, TopAbs_FACE, TopAbs_SHELL).More ()) looseFaces.push_back ({shape, leaf});
    }
};
