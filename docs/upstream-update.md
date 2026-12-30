# Updating upstream (ctr-native)

`upstream/` is pinned to one ctr-native commit; our changes to it live in `patches/`. Upstream moves fast
(mostly refactors of `game/`: decompiler names, register pins, file splits), so update often and in small steps.

What to expect, from the four updates of December 2026: 47 commits broke 4 patches (8 hunks to redo), 31 commits
2 hunks (plus 1 applied in the wrong place), then 7 and 16 commits none. None brought a new audit site. The last one
is the warning: **patches that all apply do not replace reading the upstream diff** (step 3).

Never run `git submodule update --remote`: it moves the pin without this procedure.

## 1. See what breaks

```sh
git -C upstream fetch origin
scripts/upstream-check.sh            # or: scripts/upstream-check.sh <upstream commit>
```

It prints one line per upstream commit with the patches that no longer apply there, then the lines
matching the `docs/online-audit.md` searches that appeared or disappeared (content only).

Its `ok` means that `patch` found a place for every hunk, with its default fuzz. The build uses `--fuzz=0` and is
stricter: only `scripts/edit-patches.sh` (step 2) tells whether a hunk has to be redone.

Pick the steps from that list:
- the last commit where everything still applies is a free step: move there first, build, test (step 2);
- then go to the target and fix the patches. Split the rest further only if many patches break at
  different commits, or if a step fails at runtime and you need to bisect.

## 2. Move the pin, fix the patches

```sh
git -C upstream checkout <commit>
scripts/edit-patches.sh start        # .patch-work/ = upstream + one commit per patch; lists *.rej
```

For each `.rej` (a hunk upstream moved or renamed around), find the new code and redo the change by hand
in `.patch-work/`, then commit it as a fixup of the patch that owns it:

```sh
cd .patch-work
git commit -a --fixup=<commit of NNN-name>     # one per patch
GIT_SEQUENCE_EDITOR=: git rebase -q -i --autosquash upstream
find . -name '*.rej' -not -path './.git/*' -delete
cd .. && scripts/edit-patches.sh finish        # refuses while a .rej is left; checks the set applies
```

Typical cases:
- variable renamed by upstream (`psVar9` → `clockDriver`): the rejected hunk shows the old name.
  **A hunk can also apply cleanly and still use an old name**: grep `.patch-work/` for the old names
  of the rejected hunks before building. The compiler catches it anyway (`use of undeclared identifier`).
- function moved to another file (`RenderBucket_QueueExecute.c` → `RenderBucket_NativeQueue.c`,
  `226_00_DrawLevelOvr1P.c` → `RenderLevel/DrawLevel_NativeScratch.c`): grep for a distinctive line
  of the hunk (comment, constant) in `.patch-work/game`.
- a hunk whose context lost a line (a removed barrier macro): redo the same one-line change.
- **patch 008's comment-only hunks in `game/UI/UI_RenderFrame.c` fail**: they guard the Wumpa / jump meter block
  that `src/web_online.c` (`WebNet_HudSimulationForOthers`) mirrors for the other online humans. Report upstream's
  change into that function, then move the comments. The build applies patches with `--fuzz=0`, so this never
  passes silently.
- **a hunk can apply in the wrong place without any error**: `start` lists every hunk applied with fuzz
  (`FUZZY hunk in …`); open each one and check it sits where the change belongs. Example:
  upstream re-indented the bot rank block of `BOTS_ThTick_Drive`, and the `CTR_BOT_RANK` line of patch 011
  applied with fuzz 2, 188 lines up, after an unrelated block with the same context. The compiler only caught
  it because the variable is not in scope there; a misplaced hook that compiles would be silent.

Keep the rules of `CLAUDE.md`: hooks only (one-word macro or `#ifdef CTR_WEB`), never copy a function.

## 3. Read the diff, audit (silent breakage)

A failing patch is loud. Upstream code that changes behaviour, or that assumes "1 player = humans" or "driver 0 = me",
is not. First read what changed, old pin to new:

```sh
git -C upstream log --oneline <old>..<new>
git -C upstream diff <old> <new> -- platform include CMakeLists.txt     # behaviour: read all of it
git -C upstream diff <old> <new> -- game                                # skim the renames, stop on real changes
```

Look for: window, cursor, keyboard and pad handling (the page does that here), new developer keys, and every upstream
**bug fix**, asking what the bug did online. `ca5d8570c` applied without a hunk to redo, and its diff showed two things
no patch or test reported:
- `Platform_UpdateCursorVisibility` now always hides the cursor: the page has to override it (`web/src/style.css`);
- a snowball fix revealed that pool items keep the bytes of earlier races, which differ per client: a desync risk that
  was there from the start (`WebNet_ClearFreeItems`, `src/web_online.c`).

Then the second half of `scripts/upstream-check.sh` lists new lines matching the audit searches: classify each one as
in `docs/online-audit.md` (SIM-LOCAL first) and fix it with a hook. Renames and moved lines (same code) need nothing.
Update the "Last recheck" line of `docs/online-audit.md`; if a function it names was renamed or moved, fix the name.

## 4. Build and test

```sh
docker build --target native -t ctr:native .             # native build with our patches + ctest (5 tests)
scripts/test-all.sh                                      # every web and server test, logs in out/all/
```

Not in `test-all.sh`, worth a run after an update:

```sh
CHROME_GL=gl scripts/smoke-web.sh 30                     # Mesa instead of SwiftShader
```

To rerun one test, see the lines of `scripts/test-all.sh`. 
`[test] debug keys off OK` in `out/web.log` matters too: upstream may add developer keys outside `CTR_INTERNAL`
(rerun the "Local input outside the pads" search of `docs/online-audit.md`).

Look at a screenshot (`out/web-NN.png`), not only the logs. If a check fails, compare with the old pin
(check out the old commit and the committed `patches/`, run the same test) before blaming the update. In the
network logs, `[test] traces identical: OK` and no `DESYNC` are what matter: upstream refactors are meant to keep
behaviour, and a desync is the first sign they did not (or that a hook was lost).

## 5. Commit

One commit per step: the submodule pointer + `patches/` (+ audit doc). Message like
`Upstream: update to <short sha> (<n> commits)`, listing the patches that changed and why.
