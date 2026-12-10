#!/bin/sh
# Apply patches/*.patch (alphabetical order) to a copy of upstream. Fails on the first patch that no longer applies.
set -eu
PATCH_DIR="$1"; TARGET="$2"
for p in "$PATCH_DIR"/*.patch; do
  [ -e "$p" ] || exit 0
  echo "patch: $(basename "$p")"
  patch -d "$TARGET" -p1 --forward --batch < "$p"
done
