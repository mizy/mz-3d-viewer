#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd "$(dirname "$0")" && pwd)
target_dir=${1:?Usage: bash build.sh OUTPUT_DIRECTORY}
upstream_commit=c2148e54b456b571238d35cac037d304053d64b2
occt_commit=d2abb6d844231cb8f29be6894440874a4700e4a5
build_dir=$(mktemp -d)
trap 'rm -rf "$build_dir"' EXIT

if ! emcc --version | sed -n '1p' | rg -q ' 3\.1\.69 '; then
  printf '%s\n' 'Activate Emscripten 3.1.69 before running this script.' >&2
  exit 1
fi

# Apple ships a variant with incompatible C++ scanner method signatures. Use the
# upstream release, or an existing upstream binary supplied by the builder.
if [[ -z ${OCCT_FLEX:-} ]]; then
  mkdir -p "$build_dir/flex"
  curl -fsSL https://github.com/westes/flex/releases/download/v2.6.4/flex-2.6.4.tar.gz \
    | tar -xz -C "$build_dir/flex" --strip-components=1
  (cd "$build_dir/flex" && ./configure --disable-nls && make -j "${OCCT_BUILD_JOBS:-8}")
  export OCCT_FLEX="$build_dir/flex/src/flex"
fi

curl -fsSL "https://codeload.github.com/kovacsv/occt-import-js/tar.gz/$upstream_commit" \
  | tar -xz -C "$build_dir" --strip-components=1
mkdir -p "$build_dir/occt"
curl -fsSL "https://codeload.github.com/Open-Cascade-SAS/OCCT/tar.gz/$occt_commit" \
  | tar -xz -C "$build_dir/occt" --strip-components=1
python3 "$script_dir/prepare.py" "$build_dir"
emcmake cmake -S "$build_dir" -B "$build_dir/build" -G Ninja \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_POLICY_VERSION_MINIMUM=3.6
cmake --build "$build_dir/build" --parallel "${OCCT_BUILD_JOBS:-8}"

mkdir -p "$target_dir"
cp "$build_dir/build/Release/occt-import-js.js" "$build_dir/build/Release/occt-import-js.wasm" "$target_dir/"
