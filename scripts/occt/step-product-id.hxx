// The STEP reader marks product definitions and occurrence labels while resolving their names.
// XCAF also creates assembly labels for geometric compounds that carry no STEP product relationship.
#pragma once
#include <Standard_GUID.hxx>

inline const Standard_GUID& ViewerStepProductId ()
{
    static const Standard_GUID id ("e7b92634-b8d0-4e99-8db1-6be5dc587ef2");
    return id;
}
