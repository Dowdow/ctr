#!/bin/sh
# Before updating upstream: which of our patches break, and at which upstream commit; did the audit searches change.
#   scripts/upstream-check.sh [target]     # target defaults to origin/master (run `git -C upstream fetch` first)
# Prints one line per upstream commit between our pin and the target with the patches that no longer apply there
# (pick a step where the list is still empty, or a few patches to fix at once), then the lines matching the
# docs/online-audit.md searches that are new / gone between the pin and the target (content only, line numbers ignored).
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
UP="$ROOT/upstream"
TARGET="${1:-origin/master}"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

echo "== patches failing per upstream commit ($(git -C "$UP" rev-list --count HEAD.."$TARGET") commits)"
for c in $(git -C "$UP" rev-list --reverse HEAD.."$TARGET"); do
  rm -rf "$TMP/tree"; mkdir "$TMP/tree"
  git -C "$UP" archive "$c" -- . ':!externals' | tar -x -C "$TMP/tree"
  fails=""
  for p in "$ROOT"/patches/*.patch; do # applied in order, as the build does: later patches see earlier ones
    patch -s -p1 --forward --batch --no-backup-if-mismatch -d "$TMP/tree" < "$p" > /dev/null 2>&1 || fails="$fails $(basename "$p" | cut -c1-3)"
  done
  echo "$(git -C "$UP" log -1 --format='%h %ad %s' --date=short "$c" | cut -c1-80) :${fails:- ok}"
done

# Keep this pattern in sync with the "Searched:" line of docs/online-audit.md
PATTERN='numPlyrCurrGame|numPlyrNextGame|drivers\[0\]|threadBuckets\[PLAYER\]|DYNAMIC_PLAYER|gamepad\[0\]|AnyPlayerTap|buttonTapPerPlayer|pushBuffer\[|cameraDC\['
hits() { # $1 = commit: matching lines (content only) outside menus (230), adventure hub (232), cutscenes (233)
  rm -rf "$TMP/h"; mkdir "$TMP/h"
  git -C "$UP" archive "$1" game | tar -x -C "$TMP/h"
  (cd "$TMP/h" && grep -rHE "$PATTERN" --include='*.c' --include='*.h' game || true) |
    grep -vE '^game/(230|232|233)/' | sed -E 's/^[^:]*:[[:space:]]*//' | sort
}
hits HEAD > "$TMP/old"; hits "$TARGET" > "$TMP/new"
echo "== audit search hits: $(wc -l < "$TMP/old") at the pin, $(wc -l < "$TMP/new") at $TARGET"
echo "-- new (classify them in docs/online-audit.md):"; comm -13 "$TMP/old" "$TMP/new"
echo "-- gone:"; comm -23 "$TMP/old" "$TMP/new"
