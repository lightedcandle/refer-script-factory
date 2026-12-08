# Thread register — refer-script-factory

Open threads, what is shelved and why, and what closed. A thread leaves this
conversation by being ratified, closed or shelved — never by going quiet.

Shelving is an act. Each entry records **what must become true to bring it
back**. "Later" is not a revival condition.

---

## SHELVED

### The factory as a platform — database, sovereign node, HQ/outpost

**Raised** 2026-09-12 by the operator: *"I think the script factory is going to
need a database, and we might need to use the sovereign node db capabilities for
this so we can have it live and accessible on the web... tied into anyone's
claude for tracking deposits and remote management and building. akin to hq and
outpost."*

**Shelved the same day**, by him: *"lets keep this under horizon, and we'll see
what is natively happening and it will derive its needs naturally."*

**Revival condition — a second host writing to a belt.** Not size, and not the
web. The belt is 194 records / 207 KB, fully re-parsed by roughly ten machines
every five minutes; that is fine now and fine at ten thousand. What append-only
JSONL cannot survive is concurrent writers on different disks, because today the
ordering guarantee is the filesystem and nothing else. The moment a deposit
arrives from a host that is not this one, the storage question is live and
answered — and not before.

**What was derived while it was open, so it does not have to be derived again:**

- If the belt moves, it moves to an **append-only event log**, never a mutable
  `findings` table. `kind.cjs` infers kind at read time *because* nothing is ever
  edited or backfilled; an UPDATE statement silently deletes the property that
  makes the belt its own audit log.
- **The read half is already specified and is safe to ship alone.**
  `src/integrations/sovereign-node/` implements `refer-script-factory-node-read-v1`
  — six tools, read-only — and `AGENTS.md` forbids moving Node authority or
  mutation into the provider-neutral core. Remote *tracking* is that contract.
  Remote *management and building* is a different product with a different risk
  profile, and the seam between them already exists.
- **A remote deposit must arrive as DEPOSIT, never CONTRACT.** `kind.cjs` already
  refuses to infer contract-ness, and triage is a recorded act. That rule
  survives the move to a platform unchanged, and it is exactly what makes it
  safe to let a stranger's agent deposit: they can spend storage, never
  judgement.
- The never-autonomous list must be refused **server-side**. An agent that can be
  argued with must not be the thing holding that line.
- **HQ/outpost is already the shape.** P13's "one machine, many working
  directories" *is* the outpost model, and `node-to-outpost-map.json` and
  `hive-node-registry.json` are already the roster. A platform is that plus a
  network hop and an identity per outpost — nothing in the machine layer has to
  change, which is the strongest evidence the design is right.
- **Do not make the board the interaction surface.** Its value is that it is a
  pure projection of the belt. Once it holds its own state it can disagree with
  the belt, and catching exactly that is one of `manager.cjs`'s four questions.
  Actions go behind it as recorded acts that append and re-render.
- **Separate the two halves.** The factory needs a database. REFER.OS needs a
  version number — it is 86 markdown documents, and what makes it installable
  rather than read off a working tree is packaging and a resolver, not storage.
  Conflating them turns a two-month job into a two-year one.

**Not the revival condition, and confirmed so by measurement:** board staleness.
Raised the same day as *"the board is currently static and stale and has long
delays"*, with a Docker database proposed as the fix. Measured instead: a
rebuild costs **0.28 seconds** and is scheduled **hourly**, and the page already
polls `/stamp` and reloads only on a real change. Realtime is a transport
property, not a storage one, and the transport already exists. Deposited to
Telechurch's belt as **A73**, recommending `every: 5m`. A database would not
have fixed it.

---

## OPEN

### The family — PLAN-REFER-FAMILY-001, registered 2026-09-15

Operator: HQ, outposts, our own channels, one declared root. Registered in
[`docs/PLAN-REFER-FAMILY-001.md`](../../docs/PLAN-REFER-FAMILY-001.md) with
seven stages and a stage 0 (repo discipline: host-root declaration, the `Dev`
convention, a `repo-scout` machine, the physical move deferred). Nothing has
started. Stage 1 is **HQ: a home at a name** — home tier on a separate
always-on mini PC the operator is setting up (its first session: clone the
three repos, inventory the box, write its host root, report, stop); edge tier
on Cloudflare; law served, never copied. Stage 0 needs nothing decided. Six decisions are listed in the plan as the
operator's — visibility of a stranger's first deposits, deposit-only vs.
contract for known members, pricing, the family's name, which generation of
law is served, and the word that removes the Codex-era worktrees.

**Revival condition — none needed; it is open.** It leaves this register
when stage 0 closes: the root file exists on this host, the map reads
through it, and the scout's first beat deposits nothing.

### I stopped the primordial tick by adding a duty to it — 2026-09-12

**This is a discipline failure, not a missing rule, and it is recorded as one.**
`living-factory-pulse`'s own SKILL.md says the run uses one tool, that earlier
versions were given extra duties, that they needed a permission nobody was awake
to answer, and that it therefore "sat at one, silently, for five hours, and the
factory looked dead". I read that file, quoted it approvingly in my own reply,
and then added a second command to the run anyway.

What I added: `Push-Location E:\refer-script-factory; node machines\pulse-belt.cjs;
Pop-Location`, to drive the universal pulse. By hand it takes 163ms and exits 0.

**The command was never the problem — the directory crossing was.** A scheduled
run's tool approvals are scoped to its own working folder. This task's folder is
`E:/Telechurch-e2e-v2`; the command steps outside it, hit a permission prompt
with nobody to answer, and the 23:01:46 run hung at its single PowerShell call
with no activity after 23:01:57. Confirmed by reading the run's transcript: one
tool call, no return.

Because the scheduler will not overlap runs, the hung run also swallowed the
23:06 and 23:11 ticks.

Recovery so far: prompt reverted (and the revert now records this incident in the
SKILL itself, so the next session to consider adding a duty reads about both
times it failed); hung session stopped at ~23:08. **Not yet recovered:** no run
has started since 23:01 as of 23:21 — `enabled: true`, `nextRunAt` advancing
23:16 → 23:26, `lastRunAt` and `totalRuns` frozen. An explicit dispatch reported
success and produced no session, and the dispatch path warns it shows the user a
notice and starts nothing if the folder is untrusted. **Most likely a trust or
permission notice is waiting on the operator's screen.**

**The rule that did not exist, and now should:** a scheduled run can only reach
its own working folder without prompting. Anything universal it must drive in
another directory needs its own routine rooted there — which is also the right
answer for the pulse, since the pulse is factory state and has no business being
a duty of a product repo's clock.

**Revival condition — the tick beating on its own schedule again**, evidenced by
`totalRuns` increasing and `lastRunAt` advancing, not by the task merely
reporting `enabled`. Only then should the pulse get a driver, and it must be a
separate routine whose working folder is the factory.

**Closed 2026-09-13.** The condition was met overnight: `totalRuns` 254 → 350,
every five-minute run succeeding. The operator then directed the routine itself to
move to this folder, which is recorded below.

### The moved pulse routine is parked on a permission prompt — 2026-09-13

**What was done.** `living-factory-pulse` was deleted and recreated from this
folder, because no tool can change a routine's folder — it lives as `cwd` inside
the desktop app's own `scheduled-tasks.json`, which the app rewrites on every
run, so hand-editing it would race the app. Verified afterwards:
`"cwd": "E:\\refer-script-factory"`. It runs one command, `npm run pulse`.

**Telechurch lost nothing.** The Windows task `LivingFactory-Schedule` runs the
identical command the routine used to run — `node tools/factory/schedule.cjs` in
Telechurch — with 0 missed runs. Its clock had been double-driven all along.

**A claim this falsified, left for Telechurch's own process.**
`E:/Telechurch-e2e-v2/tools/factory/pulse.trigger.json` still says the tick is
`drivenBy: claude-routine:living-factory-pulse` and that it runs `npm run clock`.
Both are now false; its driver is `LivingFactory-Schedule`. Not edited from here:
Telechurch requires a ratified Execution Contract for any change.

**The blocker.** The recreated routine's runs park on their first tool call.
The run's own CLI transcript ends at `tool_use[PowerShell] npm run pulse` with no
result and no denial, under `permissionMode: default`. Two causes found:

1. **Tool approvals are stored on the task, and deleting the task discarded
   them.** A routine recreated to change one property starts with no approvals
   at all. That is the whole reason today's first run hung.
2. **The allow rule written to fix it is not being applied.**
   `.claude/settings.json` allows exactly `PowerShell(npm run pulse)`, which is
   exactly what the run issues, and a run started after the file existed still
   parked. `~/.claude.json` holds two entries for this folder that disagree:
   `E:\refer-script-factory` has trust accepted, `E:/refer-script-factory` does
   not. Project permission rules are not honoured from an untrusted folder, so if
   the scheduled run resolves the forward-slash key the rule is ignored. Strongly
   supported, not proven. The identical split exists for `alliance-hub`.

Not fixed by hand, on purpose: accepting trust is a security boundary the
operator clicks through, and `~/.claude.json` is rewritten live by the app.

**The rule that did not exist, and now does:** never delete and recreate a
scheduled task to change one of its properties. Its stored approvals go with it,
silently, and the replacement's first run waits for an answer nobody is there to
give.

**Revival condition — two consecutive routine runs that finish without
parking**, each either writing a card or reporting "already beat this stage".
Not one card, and not a run reporting `succeeded`.

The condition used to be "a routine run that writes a card", and it was met on
2026-09-14 without closing anything, which is why it was rewritten. The operator
approved the parked run; it executed and wrote seq 3 at 01:40:05 with
`drivenFrom: refer-script-factory`. The very next run, at 01:42, parked the same
way. Its CLI transcript ends at `tool_use[PowerShell] npm run pulse` with no
result. The approval covered one run and was not stored, and
`E:/refer-script-factory` still reads `hasTrustDialogAccepted: false`. One card
proved the machine and the folder; it did not prove the tick.

What would close it: approving a parked run with "always allow", which stores
the approval on the task, or accepting trust for `E:/refer-script-factory`, which
lets the committed allow rule apply. Both are the operator's to click.

**Superseded 2026-09-14 — the routine no longer has a job.** Operator: *"make
sure it's triggered by the pulse itself, not something else."* The pulse is the
Windows task's `schedule.cjs`, and since telechurch-e2e #521 it writes the pulse
card in the same breath as its own stamp — child process, ten-second ceiling,
own try/catch, no say in the exit code. Proven: beats 4, 5, 6 at 10:30:02,
10:35:02, 10:40:02, each writing its card the same second, drawn on the board in
three states. So `npm run pulse` from a Claude routine is a second, slower hand
on a bell that already rings itself, and the permission prompt it parks on is
moot. Closed by pausing the routine rather than deleting it — a paused routine
keeps its approvals and its history, which is the lesson this thread wrote.

The stale-claim paragraph above is also closed: `pulse.trigger.json` now names
`windows-task:LivingFactory-Schedule`. And the "Telechurch requires a ratified
Execution Contract" caution was reading the pre-09-11 rule; Telechurch's
`AGENTS.md` line 488 says an explicit operator instruction in the live thread is
the ratification signal, which every change there today had.

### A paused Telechurch copy of the original tick is standing by — 2026-09-14

The operator asked for the original tick to be duplicated and paused in
Telechurch. `living-factory-pulse-telechurch` runs `npm run clock` in
`E:\Telechurch-e2e-v2`, every 5 minutes, and is **paused**. Both facts were
verified in the app's own records, not taken from the tool's reply:
`"cwd": "E:\\Telechurch-e2e-v2"` and `"enabled": false`.

It was created with no schedule first and given its schedule and its pause in a
single update, so it never had a window in which it could fire.

Resuming it would drive Telechurch's clock twice, alongside
`LivingFactory-Schedule`. That is harmless and is how the clock ran for months.
Like any new routine it starts with no stored approvals, so its first run after
resuming may ask once. Telechurch's trust entries are accepted under all three
spellings of its path, so it will not hit the trust split that blocks the
factory routine.

It does not fix the stale claim above: Telechurch's `pulse.trigger.json` names
`living-factory-pulse` as its driver, and this copy has a different id.

**Revival condition** — nothing needs to become true for it to exist. It exists
to be resumed if the factory routine has to be abandoned. If the factory routine
passes its own revival condition above, delete this copy rather than leaving a
second switch for the same clock.

### There are two REFER.OS installers and they disagree

Found 2026-09-12 while planning the installed runtime
([`docs/PLAN-REFER-FACTORY-INSTALLED-RUNTIME-001.md`](../../docs/PLAN-REFER-FACTORY-INSTALLED-RUNTIME-001.md),
draft, not ratified). **The premise of that work moved:** REFER.OS is not
unpackaged waiting to be made installable. It is already packaged upstream —
`E:/refer.os/REFER.OS/manifests/release.manifest.json` declares
`release_id: refer-os-1.0.0` with a bundle, a content-hashed distribution
manifest, evidence and a licence. Verified by reading the manifest.

Meanwhile this repo carries its own older installer in `src/updates/**`, and the
two do not agree. Each of the following was verified here, not taken on report:

- **`src/updates` stamps REFER.OS with this repo's version.** `updateSync.ts:168`
  passes `packagedVersion(extensionRoot)` from this `package.json`, so REFER.OS
  installs as `0.0.1` against upstream's `1.0.0`. This is exactly the conflation
  the shelved platform thread warns turns a two-month job into a two-year one,
  and it was already committed in code while that warning was being written.
- **Its verification is a gate that only looks like one.** `applyReferUpdate`
  guards with `if (artifact.sha256 && …)` and `createPackagedLawManifest` sets no
  `sha256` on any artifact, so every law file installs unverified.
- **One filename, two different documents.** Vendored `refer.library.md` is
  265,765 bytes of generated concatenation ("Refer Library"); live is 2,029 bytes
  ("Reference Intelligence Doctrine"). The copy path targets
  `REFER.OS/<fileName>`, so applying the packaged manifest overwrites live
  doctrine. Vendored corpus is 86 files, live is 118.
- **`.refer/source.json` has two schemas and two owners.** The file carries the v2
  absorption shape; `scripts/reference/universal-source-sync.mjs` expects a
  `sources[]` array. `node scripts/reference/universal-source-sync.mjs check`
  exits **1** on a healthy tree — *"source record is missing or has no sources
  array"*. Permanently red, so it reports nothing.

**Not dangerous today, and that is the only reason it is shelved rather than
fixed now:** nothing calls `src/updates/**`. Only `updateSync.test.ts` imports it;
the VS Code adapter that invoked it was retired the same day. The README
previously suggested wiring it to the CLI as "a small job" — that line has been
corrected, because following it would have armed all three defects at once.

**Revival condition — anything that would give `src/updates/**` a caller.** Not a
date. The moment someone wants update-checking back, this must be answered first,
and the answer is probably to delete this installer and consume upstream's rather
than repair a second one.

Reported by a planning subagent and independently verified here; two figures it
supplied are *not* verified and should not be relied on without checking: that
upstream's declared source set is 26 paths rather than the corpus, and that
`attach`/`refresh`/`prove` cannot target a live consumer because the fixture
selector is frozen.

### The seven machines still in the product repo

Recorded in full at [`docs/seven-machines-pending-move.md`](../../docs/seven-machines-pending-move.md).
Nothing moved on 2026-09-12 and that was deliberate. Blocked on the same
decision as the shelved thread above — whether the factory becomes an installed,
versioned runtime — because `schedule.cjs` is an engine rather than a machine,
and moving an engine is a decision about where authority over cadence lives.

**Advanced 2026-09-14, not closed.** The engine now takes a subject: `schedule.cjs
--root <repo>`, and the primary tick fans out one child tick per wired repo in
the ecosystem map (telechurch-e2e #525). The board's builder and server take
the subject too, so one server serves one board per repo and this repo is the
default. This repo declares six rhythms in `scripts/` and is ticked; its
`build-tracker.trigger.json` calls the builder **by absolute path into
Telechurch** — honest about the crossing rather than pretending the builder is
local. That absolute path is the live marker of this thread: the engine, the
builder and the server still live in the product repo and are reached across
it. The move is still the decision above. What changed is that the factory no
longer *needs* the move to observe itself, which lowers the pressure and
should not be mistaken for the move having happened.

**Same day, later: eleven repos.** The operator's "grand run" meant wire every
repo at once. `scripts/wire-repo.mjs` writes the seven declarations, an empty
belt and the ignore block idempotently; run against nine repos, landed in each
by a worker under that repo's own law. The 19:35 beat fanned out to all eleven
wired repos in 45 seconds, serial, Telechurch first and omb-puppet last — a
cost that grows with the count and is worth watching against the five-minute
beat. `?repo=__all` is a served display page, one tile per repo, filled live
from each repo's own endpoints (telechurch-e2e #533). The engine still lives in
Telechurch and reaches every repo across it; the pressure on the move is lower
again, and the marker is the same absolute path in every repo's
`build-tracker.trigger.json`.

**Closed 2026-09-15, 00:10.** Operator: *"Ok i'm ready, lets get it done."*
Plan registered on main first (`docs/PLAN-LIVING-FACTORY-ENGINE-HOME-001.md`),
then landed in this order so the beat never stopped: factory #10 (`engine/`
schedule + serve-tracker, `machines/build-tracker.cjs`, keeper and
`wire-repo.mjs` repointed, gate manifest, `engine/install-schedule.ps1`);
Windows task repointed at 00:02 by re-running that installer; 00:05 beat proven
from the new path with the keeper cutting the server over to `engine/`;
telechurch-e2e #535 merged and its checkout advanced only after that proof,
deleting the old engine; eleven declarations turned into `factory:build-tracker`
(e2e-bridge #4, e2e-governance #5, jamaicaeats #3, medialab #3, omb-puppet #3,
sovereign-node #5, Dueprocess and Developer local, alliance-hub on its session
branch, this repo and Telechurch in their PRs). The 00:10 beat — first with the
old files gone — returned 0 and fanned out to all ten repos in six seconds.
`clock.cjs` retired. Telechurch keeps `gate-style-coverage`, `node-heartbeat`,
`host-restart`, `night-report`: its own tooling on the shared clock. The marker
is gone: no declaration anywhere names a path into another repo.

**And then the primary moved, 01:37 the same night.** Operator: *"make the
factory the primary subject."* One parameter — the installer's default subject
is now the factory root — re-run once. The pulse card's `drivenFrom` reads
`refer-script-factory`; Telechurch is a child like the other ten. Nothing in a
product repo is load-bearing for the factory's heartbeat any more. The two
paused standby routines were re-described to match: the factory one is the true
standby for the whole beat (still blocked on the trust split recorded above);
the Telechurch one is a child tick for Telechurch's stations only, because a
second primary would write pulse cards twice.

**Left honest, not hidden:** the task's return code is any station's fault —
`autonomy` (5/8), `pulse-check` in every belt-less repo ("never deposited to"),
`manager` when something is unacted-on — so the beat read 1 at 00:05 and 0 at
00:10 with nothing about the engine differing. It read 1 at 23:50 under the old
engine for the same reason. A beat's health is its stamp, not its exit code.

### Factory host scripts were living in SovereignNode, unmerged and untracked — 2026-09-15

Found while repointing the task: the installer that owns `LivingFactory-Schedule`
(`scripts/install-factory-schedule.ps1`) sat only on SovereignNode's
`recovery/PLAN-NODE-DETACHED-WORK-RECOVERY-AND-CLEAN-001--codex--I9` branch,
never on main; `factory-board-host.ps1`, `install-factory-board-autostart.ps1`,
`factory-resume.ps1`, `install-factory-resume-autostart.ps1` and all seven
trigger declarations are **untracked** in that checkout. The Startup-folder
launcher `sovereign-factory-board.cmd` ran the board host on port 4399 against
Telechurch's copy of the server — it would have opened a kiosk on a dead port at
the next logon.

Ported home as siblings of what they install: `engine/install-schedule.ps1`,
`engine/board-host.ps1` (47390, factory server), `engine/install-board-autostart.ps1`
(rewrites the launcher). `factory-resume.ps1` is host-level (Docker, browsers)
and not the factory's; it stays where it is. SovereignNode's on-disk declaration
was repointed in place because the engine reads the disk and the file is
untracked there — its main carries the same change via sovereign-node #5.

**Revival condition — the SovereignNode copies are deleted.** They are stale
the moment this lands, and a stale installer re-run would point the task back at
a file that no longer exists (its own guard would refuse, which is the one
mercy). They are untracked files and a recovery branch this session did not
author, so deleting them is the operator's act, not a PR.

### `board-serve-check.cjs` passes silently in every repo but Telechurch

A universal machine with a product-shaped path baked in:

```js
const SERVER = path.join(ROOT, "tools/factory/serve-tracker.cjs");
```

`ROOT` is correctly `process.cwd()`, so P13 is satisfied — but
`tools/factory/serve-tracker.cjs` only exists in Telechurch. Verified by reading
the code rather than trusting the note in `docs/seven-machines-pending-move.md`:
when the file is absent the machine prints *"no server script … nothing to keep
alive"* and calls **`process.exit(0)`**.

So in every consuming repo that is not Telechurch, the board's keeper reports
healthy while checking nothing. That is the failure shape `triggers.cjs` names in
its own header as the one *"this whole factory exists to remove"* — not broken,
not reported: absent.

**Not fixed here on purpose.** It is a live machine, saving is deploying, and
tacking a behaviour change onto a cleanup pass is how the 12:50 incident
happened. It also needs a decision this pass should not make: whether the right
answer is factory-root discovery for the server script, or distinguishing *"this
repo declares a board server and it is missing"* (a fault) from *"this repo has
no board server"* (fine). Those are different machines.

**Revival condition — none needed; it is ready to do now**, in its own commit,
with `npm run gate:machines` before the save and a check that Telechurch's board
keeper still works after. Related: [[seven-machines-pending-move]], whose
`serve-tracker.cjs` section already says this line must change in the same commit
that moves the file. The file has not moved, and the defect is live regardless.

**Closed 2026-09-15 with the move (factory #10).** The server is now a sibling
— `path.resolve(__dirname, "../engine/serve-tracker.cjs")` — so every repo's
keeper checks the same file, reads the factory's `board-port.txt`, and spawns
with the factory as cwd. The absent-file branch is a fault (exit 2), not a pass.
Proven live at 00:05: Telechurch's keeper found the new file newer than the
running server, replaced it, deposited once (`board-server-down-2026-09-15`),
and the factory's port file appeared. The 00:10 beat found it healthy for the
right reason.

### Two Telechurch files still say the board is on 4399 — 2026-09-13

The board moved to 47390 on 2026-09-13 (PR #4 here). The 09-11 decision to move
it had been written into `serve-tracker.cjs` as the default and never ran,
because `board-port.txt` said 4399 and the keeper passed the file's port through
on every revive — the file resurrected the port the code had abandoned. Deleting
the file and letting the machine revive was the whole move.

Two references in `E:/Telechurch-e2e-v2` still carry the old port and were
**not edited**, because that tree was on a detached HEAD with five modified and
two untracked files this session did not author:

- `.claude/launch.json` — the `factory-tracker` entry passes `--port 4399`
  explicitly. Anyone who starts the board from that launch config forces it
  back onto 4399, and `ngserve-benchmark.cjs` defaults to the same port. Fix:
  drop the `--port` argument so the server's default rules, set `port` to
  47390.
- `tools/factory/serve-tracker.cjs:13` — the usage example in the header
  still reads `[--port 4399]`. Fix: 47390.

**Closed 2026-09-13, same night.** A later thread (the scheduler's grid fix and
the live rail) needed a Telechurch branch anyway; opened via `branch:start` from
`origin/main`, which the detached HEAD already pointed at, touching none of the
foreign files. The two edits rode in that PR: `launch.json` passes no port so the
server's default rules, the usage line says 47390. The tree was returned to
detached-at-`origin/main`, advanced.

### App material still in the provider-neutral repo

`alliance-android-sms-bridge/` (25 files, a Java/Gradle Android app) and
`The Alliance Story/` (9 files, branding and narrative) are Alliance product
material sitting in the repo whose own README Scope Guard forbids exactly that.
The operator ruled on 2026-09-12: **move both to `alliance-hub`.**

**Blocked on one word, not on a decision.** `alliance-hub/AGENTS.md` permits
pushing git branches only when the operator explicitly says *"push all"*. A local
commit in a worktree would not be enough: this repo's submodule pointer would
then name a commit that exists on no remote, and every clone would break on
`git submodule update`. So the move lands as one cross-repo act or not at all.

**Revival condition — the operator says "push all" for alliance-hub.** At that
point: worktree off alliance-hub `main` (never the checked-out branch, which
carries a concurrent codex lane), copy both directories, commit, push, bump the
submodule pointer here, then `git rm -r` the originals in the same commit as the
bump so the two repos are never both authoritative.

### The submodule points at a feature branch, not at main

`alliance-hub` is checked out on `codex/tier-columns-responsive-fix`. The gitlink
was `cc18f49` while the worktree sat at `ff254a3` — 19 commits of real product
work ahead — so `git status` was permanently dirty on ` M alliance-hub`.

**The pointer is now committed at `ff254a3`, and that was not deliberate.** This
entry previously said the bump was being left alone on purpose; a blanket
`git add -A` in the retirement commit staged it anyway. Recording the slip rather
than quietly rewriting the entry, because the entry was the thing that was
supposed to stop it.

Not reverted, on the merits rather than to excuse it: `ff254a3` is pushed and
reachable on the remote, so clones resolve it, and putting the gitlink back would
restore the permanent dirty line without making anything truer. What is still
wrong is what was wrong before — **this repo is pinned to the head of somebody's
in-flight feature branch, not to `alliance-hub` main.** The submodule working
directory was not touched: still on `codex/tier-columns-responsive-fix`, still
clean, the concurrent lane undisturbed.

**Revival condition — that codex lane merges to `alliance-hub` main.** Then the
pointer goes to main's head and stays there, and a submodule pinned to anything
other than main becomes the reportable anomaly it should always have been.

### A heartbeat is being written into a tracked registry

`.refer-factory/hive-node-registry.json` is rewritten by heartbeats — on
2026-09-12 the only delta across a full working session was `updated_at`,
`last_seen_at`, `next_due_at` and `current_interval_label`. It is tracked, so the
tree is permanently dirty and ` M` on it means nothing.

This is the same defect `.gitignore` already names for the pulse belt — *"a
heartbeat is not a registry, and dirty has to mean something"* — but the fix
cannot be the same one. The pulse belt is heartbeat all the way through and was
simply ignored. This file is a genuine registry (roles, account scope, transport,
datasets, ratification evidence) **with** heartbeat fields embedded in it.
Ignoring it would lose the registry; tracking it keeps the noise.

**Revival condition — none needed; it is a bounded split anyone can do.** Move
the heartbeat fields to a sibling `.refer-factory/hive-node-heartbeat.json`,
ignore that, and leave the registry tracked and quiet. Left undone here only
because it edits a file a live machine writes on a timer, and that wants its own
pass rather than being tacked onto a cleanup.

### The factory moved to the Mac mini - what is still open - 2026-12-05

**What happened.** Operator, 2026-12-05: make the Mac mini the main machine.
The clock moved from the MSI to the Mac that evening, about 8:02 PM Eastern
(PLAN-MAC-HOST-001: #52 the factory runs on macOS, #53 the autonomy check reads
the restart record where it is written, #54 the board window at logon). On the
Mac it is five launchd jobs, `com.refer.factory.{schedule,board,nightreport,keepalive,resume}`,
installed by `engine/install-schedule.sh`; logs in `~/Library/Logs/refer-factory`;
the map of repos is `~/dev/_mac/ecosystem-map.json`. On the MSI the
`LivingFactory-*` tasks are Disabled and Claude is removed. A real restart was
survived on 2026-12-05 at 8:25 PM (schedule and board back, resume marker
verified).

**Going back** is `engine/install-schedule.sh --uninstall`, then
`touch ~/dev/_mac/state/factory-stopped`, then re-enabling the MSI's tasks.
Never both clocks at once.

**Open, each with what would close it:**

1. **`scripts/intake.trigger.json` is deleted in the Mac's working tree and the
   deletion is not committed.** It was deleted the same way on the MSI before
   the move, so the move carried it across; who removed it and why is not
   recorded anywhere. With it gone the clock never runs the intake worker, so
   work marked Go on the board is collected by nothing. `intake-mode.json` does
   not exist, which the worker reads as Manual, so restoring the trigger would
   prepare briefs and start no agent. **Closes when** somebody either restores
   it (`git restore scripts/intake.trigger.json`) or commits the deletion with
   the reason. Not restored by the session that found it, because an unexplained
   deletion on a shared tree is somebody's work until shown otherwise.
2. **The board window at logon (#54) has not been seen at a real login.** The
   Mac has not restarted since 2026-12-05, a day before #54 merged. **Closes
   at** the next Mac restart: the board opens in its own window without anyone
   asking. The same restart closes two Telechurch threads (its shelf T427,
   Docker answering before the first pull request is checked; and T436, the
   live-updates node coming back by itself).
3. **A staged belt stops a checkout following main.** The move copied the
   MSI's `.claude/agent-context` into the Mac's Telechurch checkout and left it
   staged; `checkout-current` rightly refused for a day and the factory ran
   nothing merged in that time. Fixed 2026-12-06 and proven by a later run
   moving the checkout unaided. The rule is written in Telechurch's
   `traps-and-fixtures.md`; **here it closes when** `install-schedule.sh` (or the
   next host-move checklist) runs `machines/checkout-current.cjs --root <repo> --dry`
   for every repo on the map and refuses to finish on a refusal.
   **The factory's own checkout had the same trap**, found 2026-12-07: its
   `factory-ledger.json` and `findings.jsonl` were staged, so `checkout-current`
   refused every tick and the checkout sat 2 commits behind (#56 not on disk).
   Unstaged that evening (`git restore --staged`, content kept on disk);
   `--dry` then read "would move fdbdc003 -> ee24e166". The refusal cards it
   deposited meanwhile are the only factory deposits since 2026-10-10.
4. **Small, recorded so nobody rediscovers them:** on the MSI `E:\e2e-bridge`
   would not move into `E:\_retired-2026-12-06\` (access denied, holder
   unknown) and is still in place; Claude in Chrome for this account is
   installed only in the MSI's Chrome, so browser work "in Chrome" drives the
   MSI; `~/.zprofile` on the Mac was not changed, so tools find Java themselves.

The beat's return code is still any station's fault, so a beat's health is its
stamp, not its exit code - but the standing fault that kept it at 1 is closed,
below.

**Closed 2026-12-07 - "no new work items for eight weeks" was a false alarm.**
The 2026-12-05 reboot proof read pulse FAULT in five repos ("last deposit
1357h ago" in this one, "never" in e2e-bridge, refer.os, jamaicaeats, MediaLab)
as intake gone silent. Nothing had stopped: those repos declare only universal
machines, which write to the belt never (pulse-check, autonomy-check,
build-tracker, session-belt) or only on a finding (manager, watcher,
checkout-current). `pulse-check` judged belt silence against its slowest
trigger of any kind - its own comment said "depositing" - and `autonomy`
`cycle-turns` wanted a deposit inside 36h. Fixed in `triggers.cjs`
(`depositPromise`, `lateTriggers`): only a trigger that promises a deposit on
every run is held to the belt; where none does, liveness is read from the
triggers' own runs, so a stopped schedule still faults (proven: 72h-stale copy
-> FAULT, 3/8). Telechurch is judged exactly as before. Where work does exist it
was flowing: Telechurch's `intake` ran every 20 min and its belt took 1,340
deposits in November.

**Also from the 2026-12-05 reboot proof, closed:** "A restart is survivable"
reading NOT was #53 (`restart-record.cjs`), merged 15 minutes after the proof
was written; the scheduled run reads it met in every repo since. Run by hand it
still says "no ecosystem map was found" unless `REFER_ECOSYSTEM_MAP` is set, as
every launchd job sets it. And `~/dev/_mac/state/factory-reboots.json` not
existing is correct: it is the ceiling on restarts the factory itself orders
(`reboot-ledger.cjs`, written only by `host-restart` / `emergency-reboot`
before they act), not a log of boots; the 8:25 PM restart was a person's.

**On item 1:** the factory's `intake-worker.json` was last written
2026-09-22T00:35Z, so the factory's own intake trigger stopped that night - the
night of the dispatcher collision Telechurch's `CLAUDE.md` records - not in
October. Its incoming had nothing waiting and it ran in Manual, so nothing was
lost by its absence. Still unexplained who removed it; the closing condition
stands.
