# Universal machines

One copy, every repo.

These are the machines of the Living Factory (`PLAN-LIVING-FACTORY-001`, registered in Telechurch at `refer.app/plan/refer.living-factory.plan.md`) that were never any one repo's. A clock, a pulse, a belt check, a provider watch — every repo that runs a factory needs all of them, and keeping a copy in each is how four copies become four behaviours.

## How a repo uses one

The repo declares **which** machines it runs and **how often**, beside its own machinery, in a `*.station.json`:

```json
{
  "id": "pulse",
  "run": "factory:pulse-check",
  "every": "1h",
  "floor": "5m",
  "why": "..."
}
```

An optional `"label"` is the name the board shows instead of the id. Use it when the id is an old code name (Telechurch's `apostle-*` stations are labelled `guide exam`, `guide review`, `guide reality`, because Apostle AI is now the Telechurch Guide). Keep the id itself unchanged: the schedule state, the report folders and every caller are keyed on it.

`factory:<name>` resolves to `<factory root>/machines/<name>.cjs`. Since the engine moved in here (2026-09-14) the root is the directory above `engine/schedule.cjs` — its own — with `REFER_FACTORY_ROOT` kept ahead of it for a second checkout. A factory that cannot be found is reported **as a missing factory**, never as a station that simply failed. Those are different problems with different fixes.

That split is deliberate and it is the same one the station files already make: **the machine is universal, the cadence is local.** A repo that wants the pulse hourly and a repo that wants it daily share the machine and disagree only in their own declaration.

## `engine/` is next door, and it is not machines

Two files live in `<factory>/engine/`, and neither is a machine:

| | |
| --- | --- |
| `schedule.cjs` | **The clock that runs the machines.** It reads every `*.trigger.json` in the subject's `tools/`, `tools/factory/` and `scripts/`, fires what is due with `cwd` set to the subject, and — on the primary tick — fans out one isolated child tick per wired repo in the ecosystem map. |
| `factory-resume.cjs` | **The Mac's resume receipt.** Run once at logon by the launchd agent `com.refer.factory.resume`: settles, opens the Claude app if it is not running, verifies the schedule agent is loaded and the board answers, and writes the marker at `REFER_RESUME_MARKER` that Telechurch's `resume-proof.cjs` gates restarts on. The twin of the retired `SovereignNode/scripts/factory-resume.ps1`. |
| `serve-tracker.cjs` | **The one board server.** One process for every repo, on port 47390; each request names its subject with `?repo=<id>`. It serves `build-tracker.cjs`'s output and the live endpoints the page polls between builds. |

The distinction is worth keeping straight, because it is what decides where a new file goes: **a machine asks what is true here, a script makes something here, an engine decides what runs here and when.** Only the third has a legitimate claim on knowing where it lives — which is why these two resolve their own siblings from `__dirname` while every machine resolves its subject from `process.cwd()`.

**What starts them depends on the host.** On Windows, the Task Scheduler task `LivingFactory-Schedule` (`engine/install-schedule.ps1`) ticks the scheduler, and `board-serve-check.cjs` keeps the board server alive. On macOS, five launchd agents do the same jobs - `com.refer.factory.schedule` every five minutes, `com.refer.factory.board` kept alive on 47390, `com.refer.factory.nightreport` at 07:00, `com.refer.factory.keepalive` (Telechurch's watchdog and its ceiling-guarded second stage) every ten minutes, `com.refer.factory.resume` at logon - rendered from `engine/launchd/` and loaded by `engine/install-schedule.sh` (`--dry-run` renders and lints without touching anything; `npm run gate:launchd` proves it). One host runs the heartbeat at a time: the schedule and keepalive agents load only with `--confirm-windows-disabled`, and only if `ssh msi` reports the Windows twins Disabled or absent (an unreachable box is warned about, and the flag stands). Without `--root`, the installer refuses to run from a linked worktree or off `main`. On a Mac where the board agent is loaded, `board-serve-check.cjs` asks launchd to restart the server rather than starting a second copy. Machine-wide state that lived under `E:/SovereignNode/state` (the reboot ledger, the resume marker) lives in `~/dev/_mac/state`, named to every agent by `REFER_REBOOT_LEDGER` and `REFER_RESUME_MARKER`. The Windows box is the rollback path: none of its code paths changed in the port.

**The same saving-is-deploying law applies to them.** The Windows task (or the launchd agent, on a Mac) reads `engine/schedule.cjs` off disk at the moment it fires, and that scheduler is what reads every machine off disk in turn; the board server is restarted from disk by `board-serve-check.cjs` the moment its file is newer than the running process. There is no build and no deploy for either. `npm run gate:machines` parses them along with the machines, and the BOM check already covers the whole repo.

## The one rule for writing a machine here

**Resolve the target repo from `process.cwd()`, never from `__dirname`.**

The clock spawns machines with `cwd` set to the consuming repo. A machine that resolves paths against its own location will read **this** repo's belt while reporting on another one — silently, with plausible numbers. That is the worst failure available to a watcher, and it is the single mistake this directory makes easy to commit.

## The belt's vocabulary lives in `kind.cjs`, and nowhere else

Every machine that reads the belt needs the same three answers: **is this record finished**, **is it only bookkeeping about another record**, and **what kind of thing is it**. Those rules were written out by hand in six files — the board, the manager, both workers, the deposit lookup and the night watch — and they drifted every single time one of them changed. The board's own comments count the drift seven times over, and the cross-source check caught the eighth.

There is one copy now. `require("./kind.cjs")`, and from a repo, resolve it the way `build-tracker.cjs` does: `REFER_FACTORY_ROOT`, then the known path, then a sibling directory, and **stop loudly** if it is missing rather than falling back to a private copy. A fallback copy is the drift, deliberately.

### Four kinds, three destinations

| Kind | Where it goes | May it be dispatched? | Does it count as open work? |
| ---- | ------------- | --------------------- | --------------------------- |
| **CONTRACT** | the belt | yes | yes — and it is the only thing that does |
| **DEPOSIT** | incoming, awaiting triage | no | no — nobody is late on it yet |
| **NOTE** | the reading area | no | no — it is read, or it is not |
| **DECISION** | incoming, marked his | never | no — counted in his column only |

Operator, 2026-09-12: *"don't put notifications on the belt, only contracts to be processed."* A note that is never read is not a failure of the factory; a contract that is never worked is. That asymmetry is why they cannot share a column.

### How kind is inferred, and why it refuses to guess

The belt is append-only. Nothing is ever edited or backfilled, so kind is worked out at read time from what is already in each record:

1. **An explicit `kind` wins** — the record's own, or one attached by a later record naming it as subject, the same later-wins mechanism that already carries `recommend` and `lesson`. A word outside the four is reported as a vocabulary fault, not guessed at, and the record falls to DEPOSIT.
2. **`triggers` is `operator`, or `operatorDecision` is set** → DECISION.
3. **The record is terminal** (`terminal:*` or `closed`) → CONTRACT. It is finished: it cannot be dispatched, cannot age, cannot inflate a count. Kind decides only which column draws it, and finished work belongs on the resolution table.
4. **Everything else** → DEPOSIT.

Rule 4 is the important one. `contract:<dim>` looks like it should mean CONTRACT and does not: the operator's own example of a notification carried `contract:mind`. `recommend` was tested as a discriminator and fails both ways — that same notification has none, and the Tailwind job he called *"a genuine contract"* has none either. So **no open record is inferred to be a contract.** Work becomes work by an act.

**NOTE is never inferred either**, for the mirror reason. Filing something as a note moves it where nothing is owed, and doing that to a real defect hides it — the first watch of the mind domain reported a `SECURITY DEFINER` function with no pinned search path inside a record whose first sentence is an announcement. That is a DEPOSIT, and triage is where somebody decides.

### Triage is a recorded act

`node <factory>/machines/triage.cjs <handle|id> --contract`, or the **ACCEPT AS WORK** button on a deposit row of the board (served by `serve-tracker.cjs`, which posts to `/triage`). Both append the same record: `subject` naming the target, `kind` set, `triggers: "terminal:triaged"`.

**`triaged` is in the NOTING family and must stay there.** A terminal record naming a subject normally *closes* it, so without that, accepting a deposit as work would file it as finished the instant somebody agreed to do it.

### A closer must name its target by id, exactly

`closedBy` is keyed on the subject string and asks for an exact match against a record id. A closer written as *"supersedes belt record `<id>`"* contains the id without equalling it and closes nothing — two findings were answered within 35 minutes and then reported as open and neglected for 26 hours because of it.

**When a record closes another, its `subject` IS the target's id.** The matcher is deliberately not made cleverer: a closure applied to the wrong record deletes real work silently, which is strictly worse than one that failed to apply. Near misses are reported by `beltIndex().orphanClosers`, and every prose-subject closer by `.proseSubjectClosers`.

### Read state is not a belt record

It lives in `.claude/agent-context/board-read.json`, keyed by record id with the time it was read. Absent means unread, so a new record is unread by default without anyone writing anything, and **read is never inferred from age**. A read receipt is evidence about *him*; the belt is evidence about the app, and mixing them puts glancing into the work ledger.

## What is here

| Machine | What it asks |
| ------- | ------------ |
| `kind.cjs` | Not a station — the belt's vocabulary and the handle numbering, required by everything that reads it. See above. |
| `account-budget.cjs` | Not a station — **will the Claude account serve a session started right now?** Read by `intake-worker.cjs` before it dispatches, so a belt slot is never spent on a run the account will refuse. Answered from the CLI's own transcripts: the newest api-error naming a limit, whether anything has succeeded since it, and whether the reset time that message names has passed. Universal, because the transcript store is per-user rather than per-repo. It **never holds on a measurement it could not read**, and the hold expires at the account's own stated reset — this door is the only thing that starts sessions here, so a hold with no expiry would wait forever for evidence only it could have produced. Deposit `the-tick-shares-a-budget-with-the-work-it-watches`. |
| `usage-floor.cjs` | Not a station — **has the week's Claude allowance reached the part kept for emergencies?** Read by `intake-worker.cjs` before it dispatches: at 80% used the door starts nothing more until the week resets, so Sunday still has help (operator, 2026-12-23). Asked once an hour with `claude -p "/usage"`, which runs no model and costs nothing; readings are kept in `tmp/usage-floor/`. An unread or old number **holds nothing**. |
| `send-policy.cjs` | Not a station — **may this job be sent out again?** Read by `intake-worker.cjs`. A job two sessions ended without closing is held and listed in `.claude/agent-context/belt-held.json`, counted by the fault and not by the day's filing. Of one fault filed on several days only the newest filing is sent (I125). When the last six sessions all ended with their jobs open, one session goes out every six hours as a proof until one closes its job. One full session at a time, twelve a day. Jobs the repo says nobody on this machine can do are held with the reason. Where the repo has `tools/factory/belt-session.cjs`, the session runs through it, in a locked box. A belt record with the job's id as `subject` and `resend: true` starts the count again. Operator, 2026-12-14. |
| `day-mode.cjs` | Not a station — what each board colour becomes in daylight, and the page script that picks day or night from sunrise and sunset in Atlanta. The board is still drawn in its night colours, and those stay the source of truth: `build-tracker.cjs` passes the finished page through `theme()`, and the board server does the same to the all-repos page and to a board asked for with `only=belt`. A colour that reads wrong in daylight is fixed in this file's `tone()`, never where it is used. A person can hold either mode from the DAY / NIGHT switch on the board; that is kept in the browser until the next sunrise or sunset. Day mode alone tints a panel by its job, from a `data-fn` attribute night ignores. |
| `platform.cjs` | Not a station — **what the factory says to a host that is not Windows.** Command tokenizing for the scheduler, finding `claude` without a login shell's PATH, displays from `system_profiler`, the listener on a port from `lsof`, the launchd agents from `launchctl print`, sleep from `pmset`, the board window, and the detached start of a dispatched agent. Every call site keeps its Windows code exactly as it was and asks this file only on the other side of `process.platform === "win32"`. Every function takes its platform and its probe output as arguments, so `--self-test` drives the Mac branches on any host, Windows included. PLAN-MAC-HOST-001. |
| `triage.cjs` | Turns a deposit into a contract, and records that somebody did. `--list` shows what is waiting. |
| `watcher.cjs` | **Zone 1, incoming.** What should be judged, in what order, by when. Publishes a standing ordered ready-list. See below. |
| `pulse-check.cjs` | Did every station that should have deposited, deposit — and is the belt still sound? Derives its expectations from the repo's own station declarations. |
| `checkout-current.cjs` | **Keeps the checkout the scheduler reads at main**, because the scheduler runs what is on disk there and a station merged after the checkout fell behind is never discovered. Fast-forwards a detached or `main` checkout without touching anybody's work: clean files take main's copy, a local edit is merged when it merges cleanly and held when it does not, the live belt is always held, untracked files are never deleted. **Refuses, exit 2, with one belt card a day**, when the checkout is parked on someone's branch, holds unpushed commits, or has a staged change main never held. Writes `.claude/agent-context/checkout-current.json`. Telechurch shelf T314. |
| `pulse-belt.cjs` | The tick, made visible: one card incoming, one on the belt, one just resolved, removed after three stages. **Universal state, not per repo** — see below. |
| `provider-watch.cjs` | The WORLD tier. Covers Docker fully; names Supabase and Cloudflare as session-only rather than omitting them, because an absent provider reads as fine and "nobody looked" is a different fact from "nothing wrong". |
| `session-belt.cjs` | Which sessions are alive in the subject repo right now, from the transcripts already on disk. Writes `<repo>/.claude/agent-context/sessions.json`; deposits nothing to the belt. See below. |
| `build-tracker.cjs` | **What does this repo's factory look like right now?** Renders the whole board for one subject — the belt by kind, the rail of declared triggers and when each last fired, the four workers' in-trays, the pulse cards, the sessions, the host block — and writes it to `<repo>/.claude/agent-context/factory-tracker.html`, plus `board-counts.json`, `handles.json` and `factory-ledger.json` beside it. Deposits nothing: it is the board, not a finding about the board. Reads the factory's own `.refer-factory/hive-node-registry.json` and `pulse-belt.jsonl` for the two universal blocks. Came home from `Telechurch-e2e-v2/tools/factory/` on 2026-09-14; before that every wired repo declared it by absolute cross-repo path. |
| `hive-book.cjs` | **Which devices use this product, what does each run, and when did each last speak?** For a repo that declares a book of its devices in `tools/factory/hive.source.json` (Telechurch, `PLAN-TELECHURCH-HIVE-001`; a repo without one is NOT APPLICABLE, exit 0). Reads the book through the product's own database function with the key from the repo's own env file, reads what is _current_ from the addresses the declaration names (never a typed number), judges each device — behind, went quiet while its screen was showing, church screen on a laptop's own panel — and writes `<repo>/.claude/agent-context/hive.json`, which the board draws at `/hive?repo=<id>` (`engine/hive-page.cjs`). **Refuses to write that file unless git ignores it**: it holds churches' devices and, later, members' phones by name, and stays on the operator's machine. **Nothing in the book is trusted**: the product's door cleans a card, but the database function behind it can be called directly by anyone holding an enrolled device's secret, so every field is made the type this machine expects or becomes its safe default (`readCard`, `readDevice`), and the page escapes everything it prints regardless — the self-test feeds both a hostile card and a tampered board file and requires harmless text. Deposits nothing and tells nobody: the hive sees and says. Plain Node, no PowerShell — it runs on the Mac. `--self-test` proves the judging; `--from-json` and `--current-json` replay a saved book. |

## The watcher, and the four zones it does not cover

`watcher.cjs` covers **incoming, and only incoming** — deposits awaiting triage and decisions held for him. The other four zones named in `watcher-has-five-zones` (the belt, the rail of rhythms, the intake doors, the closed pile) are declared in the machine and marked NOT COVERED in every report it prints, because a watcher that half-covers five zones reports confidently about places it cannot see.

It is the **judging** half of the factory, so it takes a **timestamped lock** before it reads anything — the scheduler's singleton protects the mechanical half, and two watchers reaching different conclusions about one item is a corruption rather than a delay. Timestamped and not boolean, so a crashed holder expires after 15 minutes instead of wedging judgement shut forever. Taken with exclusive create (`wx`), which is atomic, so the winner of a race is decided by the filesystem rather than by a read-then-write window.

**Five outcomes and no more.** HOLD (fresh, timer still running — *silent*, counted only), COMPLETE (real but underspecified — the gap is named), PROMOTE (true, specified, owned, timer expired), RETIRE (provably no longer live), RAISE (his by law, or the proposed action is on the never-autonomous list).

**Three rules that are easy to break and expensive to break:**

- **Re-verification runs before prioritising, on anything older than four hours**, and it is a **falsification** test rather than a confirmation one — it asks whether anything has changed that would make the record false, not whether the record can be re-proven. A waiting deposit decays; attention rises with age rather than falling.
- **An expired timer forces a decision and never a promotion.** Expiry raises the item into the front band and requires one of the five. Auto-promotion manufactures work nobody judged.
- **Priority is computed, never a field** — tier, waited as a fraction of its own timer, how many open records name it, and whether it is his, which outranks everything. A hand-set priority field becomes another blank nobody fills.

**Promotion is built and disarmed.** Without `--arm` the machine writes nothing to the belt at all; it writes `.claude/agent-context/watcher-queue.json`, a **standing** ordered list with a freshness stamp so intake can refuse a decayed judgement. `ready` is empty while disarmed and says so in words, because an empty list with no explanation reads as an empty morning. `--arm-limit N` caps how many **acceptances** are written in one run (annotations are never capped, since they accept nothing); acts are taken in queue order, so a RETIRE is never starved by a run of promotions.

## Two kinds of state, and the board draws both

Operator, 2026-09-12: *"why is the pulse repo sensitive, shouldn't it be universal, doesn't the living factory show both universal and app deposits?"*

Yes — and the first version of `pulse-belt.cjs` got this wrong by copying the belt's shape onto something that is not shaped like the belt. The distinction is worth stating once, because "the machine is universal" and "its output is universal" are different claims and only the first is true of most machines here:

| | Lives | Why |
| --- | ----- | --- |
| **App state** — findings, read receipts, baselines | `<repo>/.claude/agent-context/` | It is *about* that repo. A shared belt would merge several repos' work into one unreadable stream. |
| **Factory state** — the tick, the host block | `<factory>/.refer-factory/` | It is about the *factory*, which there is one of. Per-repo copies would be several answers to a question that has one. |

`node-heartbeat.cjs` already writes the host block to `<factory>/.refer-factory/hive-node-registry.json`, and `build-tracker.cjs` reads it back through the same discovery and cites where it read it — *"the host is part of the factory, so its state belongs on the board."* The pulse is the same kind of thing and follows the same path.

**What goes wrong if you get it backwards.** There is one scheduler and one `living-factory-pulse` routine, so one heartbeat. A per-repo pulse belt gives N beat counters for that one heartbeat — and, worse, its gap detection reports a hole in every repo the scheduler did not happen to tick that round. It announces death in a perfectly alive factory, which is the failure class this whole directory exists to remove.

**A machine writing universal state must refuse a wrong `REFER_FACTORY_ROOT` rather than fall back.** `pulse-belt.cjs` lives in the factory, so it can always find it via `__dirname` and never needs to search — the override exists only so a test can write into a fixture. A bogus override that silently fell back to the real factory would write **live** cards during a test run. That is not hypothetical: it happened once on 2026-09-12 and left two real files behind, which is why the check exists and why `pulse-belt-cycle.mjs` case J asserts it.

## The session belt: who is alive, without deposits

Operator, 2026-09-14: *"this chat needs to be on the belt, it's the timer's job to put it there (also driven by the pulse), and set the watcher to watch (also driven by the pulse). same for the spawn (subagent) - need to be placed on the belt."*

`session-belt.cjs` asks one question every beat — which sessions are alive in the subject repo, from transcripts under `~/.claude/projects` — and writes down the answer. From the machine's own header:

> Until today the board knew a session only through a deposit that NAMED it - a contract with a dispatch record. A chat working in this repo with no such deposit was invisible, and the operator's own session, the most active thing on the host, was the case in point. But a live session IS work in the system, whatever the belt has been told about it, and the belt's single structural rule already says how liveness is known: from disk, from the transcript the session was going to write anyway.

**IT DEPOSITS NOTHING.** Not to the belt, not on a gap, not ever — same rule as the pulse belt, for the same reason: at one record per beat per session the belt would be a session log inside a week. It writes one file it owns, `<repo>/.claude/agent-context/sessions.json`.

Three kinds, from where the evidence lives:

- **CHAT** — a transcript in the repo's own project directory, `~/.claude/projects/<token>/<uuid>.jsonl`.
- **SPAWN** — a transcript in one of the repo's worktree project directories, `~/.claude/projects/<token>--claude-worktrees-<name>/<uuid>.jsonl` — **or**, because a worker spawned with worktree isolation writes no transcript at all (`session-life.cjs` measured it), a worktree under `<repo>/.claude/worktrees/<name>` with a fresh write inside it, judged with the same `newestWrite` helper the belt uses for dispatched agents. Measured on the first grand run, 2026-09-14: four workers, four `SP` cards, none of them with a transcript.
- **AUTO** — a session whose title matches a routine's title in `.refer-factory/routines.json`; the factory's own hand, not a person. A routine of kind `pulse` also sets that session's `role` to `pulse`.

Two windows, both borrowed from `session-life.cjs` so this can never disagree with the check that decides whether a dispatched card stays on the belt: **ALIVE** (30m) — has this agent walked away? — and **ACTIVE** (one beat, the repo's own pulse cadence, or 5m if none is declared) — is somebody working right now?

`.refer-factory/routines.json` names the trap in its own `why`: a routine's run is stamped in its transcript exactly like a person's chat — origin human, entrypoint claude-desktop — so nothing on disk says a run was automated, and the title is the only signal. **Titles here must match the app's task titles exactly; when a routine is renamed, rename it here or its runs go back to reading as chats.**

Two readers, and only two: the board (`build-tracker.cjs`, in Telechurch) draws one card per live session from `sessions.json`, and `watcher.cjs`'s own "sessions" door reports whether the timer is still landing it — absent, unreadable, undriven, stale, or open with counts, the same evidence-door shape as the other four zones above.

## What is not here, and why

**The belt itself** (`.claude/agent-context/findings.jsonl`) stays per repo. Findings are *about* a repo; a shared belt would merge four repos' work into one unreadable stream. The board rolls them up instead.

**Station declarations** stay per repo, for the same reason cadence is local.

**Stack-specific gates** — an Angular style checker, a Supabase policy check — belong here too but only run where a repo declares them. They are universal in the sense that any repo *on that stack* wants them, which is a third thing from "universal to all repos" and from "this app only".
