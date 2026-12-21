# Updating upstream (ctr-native)

`upstream/` is pinned to one ctr-native commit; our changes to it live in `patches/`. Upstream moves fast
(mostly refactors of `game/`: decompiler names, register pins, file splits), so update often and in small
steps. Written from the first real update (2026-12-15: `8701b4e89` → `654b71bd6`, 47 commits, 4 patches
broken, 8 hunks to redo, no new audit site). Second one: 2026-12-18, `654b71bd6` → `3e2c68d27`, 31 commits in three
tested steps, 2 hunks to redo, 1 misplaced by fuzz, no new audit site. Third: 2026-12-21, `3e2c68d27` → `abdb2a06b`,
7 commits in one step, nothing to redo.

Never run `git submodule update --remote`: it moves the pin without this procedure.

## 1. See what breaks

```sh
git -C upstream fetch origin
scripts/upstream-check.sh            # or: scripts/upstream-check.sh <upstream commit>
```

It prints one line per upstream commit with the patches that no longer apply there, then the lines
matching the `docs/online-audit.md` searches that appeared or disappeared (content only).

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

What the first update needed (typical cases):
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
  (`FUZZY hunk in …`); open each one and check it sits where the change belongs. Second update (2026-12-18):
  upstream re-indented the bot rank block of `BOTS_ThTick_Drive`, and the `CTR_BOT_RANK` line of patch 011
  applied with fuzz 2, 188 lines up, after an unrelated block with the same context. The compiler only caught
  it because the variable is not in scope there; a misplaced hook that compiles would be silent.

Keep the rules of `CLAUDE.md`: hooks only (one-word macro or `#ifdef CTR_WEB`), never copy a function.

## 3. Audit (silent breakage)

A failing patch is loud; new upstream code that assumes "1 player = humans" or "driver 0 = me" is not.
The second half of `scripts/upstream-check.sh` lists new lines matching the audit searches: classify
each one as in `docs/online-audit.md` (SIM-LOCAL first) and fix it with a hook. Renames and moved
lines (same code) need nothing. Add a "Rechecked on <date> against `<sha>`" line to `docs/online-audit.md`.

Line numbers in `docs/online-audit.md` are those of the audited commit: they drift, the function names
are what to search for.

## 4. Build and test

Delete the old logs first: a failed build stops `smoke-web.sh` with an error, but `out/*.log` from the
previous run are still there and look green.

```sh
rm -f out/web.log out/net.log
docker build --target native -t ctr:native .     # upstream alone: native build + ctest (5 tests)
scripts/smoke-web.sh 40                          # solo: lobby → race → [test] lines in out/web.log
CHARACTER=15 TRACK=12 scripts/smoke-web.sh 30    # Oxide on Polar Pass (memory)
CHROME_GL=gl scripts/smoke-web.sh 30             # Mesa instead of SwiftShader
TEST=net-web scripts/smoke-web.sh 40             # 2 players: traces identical, menu, hidden tab, disconnect, bot, quit
TEST=net-web HUMANS=8 TRACK=12 scripts/smoke-web.sh 40   # 8 humans, 7 extra models on Polar Pass
TEST=net-web FINISH=1 scripts/smoke-web.sh 60    # end of race, back to the room, second race
TEST=net-web FINISH=gone scripts/smoke-web.sh 60
TEST=net-web FINISH=timeout scripts/smoke-web.sh 60
docker run -d --name ctr-web-srv --network ctrnet -e TRUSTED_PROXIES=172.16.0.0/12 ctr:web   # no test mode
docker run --rm --network ctrnet -v "$PWD/tests:/t:ro" node:22-alpine node /t/server-web.mjs ws://ctr-web-srv:8080
TEST=net-web LATENCY=50 scripts/smoke-web.sh 40  # with network latency (see the numbers in CLAUDE.md)
```

`[test] debug keys off` in `out/web.log` matters too: upstream may add developer keys outside `CTR_INTERNAL`
(rerun the "Local input outside the pads" search of `docs/online-audit.md`).

Look at a screenshot (`out/web-NN.png`), not only the logs. If a check fails, compare with the old pin
(check out the old commit and the committed `patches/`, run the same test) before blaming the update. The
hidden-tab check (≥ 80 % of the visible frame rate) used to fail now and then at 23–24 frames/s: that was
Nagle's algorithm on the server sockets (fixed with `TCP_NODELAY`), not machine load. In the network logs, `[test] traces
identical` and no `DESYNC` are what matter: upstream refactors are meant to keep behaviour, and a desync
is the first sign they did not (or that a hook was lost).

## 5. Commit

One commit per step: the submodule pointer + `patches/` (+ audit doc). Message like
`Upstream: update to <short sha> (<n> commits)`, listing the patches that changed and why.
