#!/bin/sh
# Edit our upstream patches as git commits, then write them back to patches/.
#
#   scripts/edit-patches.sh start    # .patch-work/ = upstream + one commit per patch (subject = file name)
#   cd .patch-work && edit files, then either:
#     git commit -am "008-web-something"                 # new patch
#     git commit -a --fixup=<sha> && GIT_SEQUENCE_EDITOR=: git rebase -q -i --autosquash upstream   # change a patch
#   scripts/edit-patches.sh finish   # rewrite patches/*.patch from the commits, check they apply, delete .patch-work/
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$ROOT/.patch-work"

fresh_upstream() { # $1 = target dir: upstream at the pinned commit, without the big vendored externals/
  mkdir -p "$1"
  git -C "$ROOT/upstream" archive HEAD -- . ':!externals' | tar -x -C "$1"
}

case "${1:-}" in
start)
  [ ! -e "$WORK" ] || { echo "$WORK already exists: finish or delete it first"; exit 1; }
  fresh_upstream "$WORK"
  cd "$WORK"
  git init -q -b main
  git add -A && git -c user.name=upstream -c user.email=upstream@localhost commit -qm upstream
  git tag upstream
  for p in "$ROOT"/patches/*.patch; do
    [ -e "$p" ] || continue
    patch -s -p1 --forward --batch < "$p"
    git add -A && git commit -qm "$(basename "$p" .patch)"
  done
  echo "Ready: edit files in .patch-work/ and commit (see the header of this script)."
  git log --oneline upstream..
  ;;
finish)
  [ -d "$WORK" ] || { echo "nothing to finish: run start first"; exit 1; }
  cd "$WORK"
  [ -z "$(git status --porcelain)" ] || { echo "uncommitted changes in .patch-work/: commit them first"; exit 1; }
  OUT="$(mktemp -d)"
  for c in $(git rev-list --reverse upstream..HEAD); do
    name="$(git log -1 --format=%s "$c")"
    case "$name" in [0-9][0-9][0-9]-*) ;; *) echo "commit $c: subject must look like NNN-name, got '$name'"; exit 1;; esac
    git diff --no-color "$c^" "$c" > "$OUT/$name.patch" # plain diff: no hash, date or author, stable across rebuilds
  done
  # self-check: the new set must apply cleanly to a fresh upstream
  CHECK="$(mktemp -d)"; fresh_upstream "$CHECK"
  sh "$ROOT/scripts/apply-patches.sh" "$OUT" "$CHECK" > /dev/null || { echo "patches do not apply cleanly, kept $WORK"; exit 1; }
  rm -rf "$CHECK" "$ROOT"/patches/*.patch
  mv "$OUT"/*.patch "$ROOT/patches/"; rmdir "$OUT"
  rm -rf "$WORK"
  echo "patches/ updated:"; ls "$ROOT/patches"
  ;;
*)
  sed -n '2,9p' "$0"; exit 1 ;;
esac
