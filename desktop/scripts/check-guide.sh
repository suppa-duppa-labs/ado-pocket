#!/bin/bash
# Opens, finishes and closes the guide window of native/mac.m on a Mac, unseen and without a browser: scripts/check-guide.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
frameworks=()
for name in $(sed -n 's/.*frameworks: \[\(.*\)\].*/\1/p' package.blood | tr -d '",'); do frameworks+=(-framework "$name"); done
clang -std=gnu23 -fobjc-arc -g -fsanitize=address -Wall -Wextra -Wno-unused-parameter -arch arm64 -mmacosx-version-min=15.0 \
  "${frameworks[@]}" native/guide_check.m -o "$work/guide-check"
"$work/guide-check"
