# Prism Geometry in the web viewer

The PWA uses the Prism Geometry WebAssembly kernel for STEP and IGES. Parsing and tessellation run locally in CPU workers. WebGPU renders the result. Standalone ASCII and little-endian binary BREP subsets are normalized in the worker. Inputs are limited to 32 MiB, with a 96 MiB normalized output limit. Verify the assumed millimetre scale before measuring. IGES support is partial and skipped entities appear in the completion warning. Inspect warnings before relying on dimensions or completeness.

The PWA entry in src/main.ts selects public/wasm/prism. The outer worker translates face index spans, units, colors and occurrence paths for the viewer. It transfers batches and waits for acknowledgement. The kernel owns the temporary STEP index. Terminating the worker cancels the operation and the host retries index cleanup. Mesh caching is limited to inputs up to 32 MiB. Large inputs still need memory for the displayed scene. The SDK copies the same files to dist-lib/prism and shares the same cache revision.

## Updating the kernel

In the Prism Geometry source checkout with the matching wasm-bindgen CLI and playground build dependencies installed, run these commands with VIEWER pointing at this repository.

```sh
export RUSTFLAGS="--remap-path-prefix=$HOME=/home/build"
cargo build --release --target wasm32-unknown-unknown --no-default-features --locked
wasm-bindgen --target web --out-dir target/mz/pkg target/wasm32-unknown-unknown/release/prism_geometry.wasm
node tools/build_viewer_kernel.mjs "$VIEWER/public/wasm/prism"
```

Commit kernel.js and prism.wasm together. In this checkout run pnpm typecheck, pnpm build, node scripts/verify-site.mjs and node scripts/verify-entities.mjs. Test an uncached STEP while offline and check that dist/wasm contains only Prism.
