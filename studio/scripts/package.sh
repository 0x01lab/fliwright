#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/../.."
root="$PWD"
runtime="${STUDIO_NODE:-$(node -p 'process.execPath')}"
license="${STUDIO_NODE_LICENSE:-$(dirname "$runtime")/../LICENSE}"
host="$root/packages/fliwright-studio-host"
build="$root/studio/build"
expected=$(node -p "require('./harness/stack/framework.json').nativeProjects['studio/macos'].validatedToolchain.bundledNode")
codesign --verify --strict "$runtime"
if [[ $("$runtime" -p 'process.versions.node') != "$expected" || $("$runtime" -p 'process.arch') != arm64 || ! -s "$license" ]]; then
  echo "Expected macOS arm64 Node $expected with LICENSE. Set STUDIO_NODE and STUDIO_NODE_LICENSE." >&2
  exit 1
fi
if otool -L "$runtime" | tail -n +2 | grep -Ev '^[[:space:]]+(/System/Library/|/usr/lib/)' ; then
  echo "Node requires non-system libraries" >&2
  exit 1
fi
node -e 'const manifest = require("./packages/fliwright-studio-host/package.json");
  if (Object.keys({...manifest.dependencies, ...manifest.peerDependencies, ...manifest.optionalDependencies}).length)
    throw Error("Add the approved production dependencies to Studio packaging first");'

xcodebuild -quiet -project studio/macos/Studio.xcodeproj -scheme Studio -configuration Release \
  -destination 'platform=macOS,arch=arm64' -derivedDataPath "$build/DerivedData" ARCHS=arm64 build
stage=$(mktemp -d /tmp/studio-build.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
app="$stage/Studio.app"
ditto "$build/DerivedData/Build/Products/Release/Studio.app" "$app"
resources="$app/Contents/Resources"
mkdir -p "$app/Contents/Helpers" "$resources/host"
cp "$runtime" "$app/Contents/Helpers/node"
cp "$license" "$resources/Node-LICENSE"
cp "$host/package.json" "$resources/host/"
pnpm --filter @fliwright/studio-host exec tsc --outDir "$resources/host/dist" --declaration false
codesign --force --sign - "$app"
codesign --verify --strict --deep "$app"
env -i PATH='' "$app/Contents/Helpers/node" "$root/studio/scripts/smoke-host.mjs" "$app"
rm -rf "$build/Studio.app"
mv "$app" "$build/Studio.app"
echo "Built $build/Studio.app"
