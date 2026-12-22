#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/../.."
root="$PWD"
build="$root/studio/build"
pnpm --filter @fliwright/cli... build
xcodebuild -quiet -project studio/macos/Studio.xcodeproj -scheme Studio -configuration Release \
  -onlyUsePackageVersionsFromResolvedFile -skipPackagePluginValidation \
  -destination 'platform=macOS,arch=arm64' -derivedDataPath "$build/DerivedData" ARCHS=arm64 build
stage=$(mktemp -d /tmp/studio-build.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
app="$stage/Studio.app"
ditto "$build/DerivedData/Build/Products/Release/Studio.app" "$app"
resources="$app/Contents/Resources"
pnpm --filter @fliwright/cli deploy --prod --legacy "$stage/cli"
# Legacy deploy updates the workspace dependency status to production-only.
pnpm install --offline --frozen-lockfile
node "$root/studio/scripts/stage-server.mjs" "$stage/cli" "$resources/server"
xcrun strip -u -r "$app/Contents/MacOS/Studio"
codesign --force --sign - "$app"
codesign --verify --strict --deep "$app"
env -i PATH='' "$(node -p 'process.execPath')" "$root/studio/scripts/smoke-server.mjs" "$app"
release="$build/Release/Studio.app"
archive="Studio-macOS-arm64.zip"
ditto -c -k --keepParent "$app" "$stage/$archive"
unzip -tq "$stage/$archive"
mkdir -p "$build/Release"
rm -rf "$release"
mv "$app" "$release"
mv -f "$stage/$archive" "$build/$archive"
echo "Built $release and $build/$archive"
