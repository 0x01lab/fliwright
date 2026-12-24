#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
pnpm --filter @fliwright/cli... build
stage=$(mktemp -d /tmp/fw-distribution.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
pnpm --filter @fliwright/cli deploy --prod --legacy "$stage/cli"
pnpm install --offline --frozen-lockfile
node studio/scripts/stage-server.mjs "$stage/cli" "$stage/FliwrightServer"
env -i PATH='' "$(node -p 'process.execPath')" studio/scripts/check-runtime.mjs "$stage/FliwrightServer"
mkdir -p build
(cd "$stage" && zip -qr FliwrightServer.zip FliwrightServer)
unzip -tq "$stage/FliwrightServer.zip"
mv "$stage/FliwrightServer.zip" build/FliwrightServer.zip
echo "Built $PWD/build/FliwrightServer.zip"
