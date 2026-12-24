#!/bin/bash
# Builds what the Mac app carries: the server as one program for Apple Silicon, and the pages it gives a phone.
set -euo pipefail
cd "$(dirname "$0")/.."
bun run build
rm -rf desktop/engine
mkdir -p desktop/engine
cp -R dist desktop/engine/web
bun build --compile --minify --target="${ENGINE_TARGET:-bun-darwin-arm64}" --entry-naming '[name].[ext]' --outfile desktop/engine/ado-pocket-engine server/desktop/main.ts server/diff/worker.ts
