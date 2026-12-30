#!/bin/bash
# Builds the helper that browsers start for the extension, on a Mac: scripts/helper.sh OUT.
set -euo pipefail
out=${1:?"Usage: $0 OUT"}
mkdir -p "$(dirname "$out")"
clang -std=gnu23 -fobjc-arc -O2 -Wall -Wextra -Wno-unused-parameter -arch arm64 -mmacosx-version-min=15.0 \
  -framework AppKit "$(dirname "$0")/../native/link.m" -o "$out"
strip -x "$out"
