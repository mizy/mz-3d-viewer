#pragma once

#include <chrono>
#ifdef __EMSCRIPTEN__
#include <emscripten/heap.h>
#endif

struct ViewerProfile {
    double inputCopyMs = 0;
    double stepReadMs = 0;
    double cadTransferMs = 0;
    double loadDocumentMs = 0;
    double meshLoopMs = 0;
    double nativeTessellationMs = 0;
    double meshExportMs = 0;
    double chunkCallbackMs = 0;
    double heapAfterCopy = 0;
    double heapAfterRead = 0;
    double heapAfterTransfer = 0;
    double heapAfterMesh = 0;
};

inline double ViewerNowMs ()
{
    using namespace std::chrono;
    return duration<double, std::milli> (steady_clock::now ().time_since_epoch ()).count ();
}

inline double ViewerHeapBytes ()
{
#ifdef __EMSCRIPTEN__
    return static_cast<double> (emscripten_get_heap_size ());
#else
    return 0;
#endif
}
