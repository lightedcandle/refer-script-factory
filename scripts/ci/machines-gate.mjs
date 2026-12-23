#!/usr/bin/env node
/**
 * THE MACHINES GATE - the only thing in this repo that checks anything.
 *
 * WHY IT HAS TO EXIST, AND WHY IT HAS TO BE RUNNABLE BY HAND.
 *
 * There is no deploy step here. The scheduler reads `machines/*.cjs` off disk at
 * the moment it fires, every five minutes, against a live board. Saving a file
 * IS deploying it. Measured 2026-09-12: a worker was midway through editing
 * `watcher.cjs` when the 12:50 tick fired, ran the half-written file, and armed
 * eight annotations onto the live belt.
 *
 * So a gate that only runs on GitHub is a gate that runs AFTER the damage. It is
 * worth having - it is what makes a pull request mean something - but it is the
 * second line, not the first. THE FIRST LINE IS THIS SCRIPT, RUN BEFORE THE SAVE
 * THAT GOES LIVE:
 *
 *   npm run gate:machines
 *
 * THREE CHECKS, each one bought by a failure that actually happened.
 *
 *   parse   `node --check` every machine. This is the one that would have caught
 *           the half-written watcher. It is cheap and it is the whole reason the
 *           file exists.
 *
 *   bom     No LITERAL U+FEFF anywhere in tracked source. Write the six-character
 *           escape instead. A literal is invisible in every editor, diff and
 *           grep - which is how one ended up inside a lock file and made it read
 *           as unreadable, evicting a live lock holder. Ten were swept out on
 *           2026-09-12; this stops the eleventh. The check is deliberately about
 *           the character and not about byte-order marks at position 0: the one
 *           that did the damage was in the middle of a regex.
 *
 *   smoke   Every machine's read-only path is RUN, against a throwaway fixture
 *           repo, and its exit code compared to what it is supposed to be. This
 *           is what catches a ReferenceError that `node --check` cannot see,
 *           because a parse check proves a file is grammatical and nothing more.
 *
 * THE SMOKE RUNS AGAINST A FIXTURE, NEVER AGAINST THIS REPO OR ANY REAL ONE.
 * Every machine resolves its subject from `process.cwd()` (P13), so the fixture
 * is just a temp directory with a belt in it. That is not only for safety - it
 * is coverage. A machine run in a repo with no belt exercises only its
 * not-applicable branch, and a check that cannot fail is worse than no check
 * because it is trusted. The fixture has records of all four kinds, so the
 * machines do real work and return a real verdict.
 *
 * EACH CASE GETS ITS OWN FIXTURE. Some machines deposit - `manager.cjs` appends
 * two records on the run below - and a shared fixture would make one case's
 * expected exit code depend on which cases ran before it.
 *
 * EXPECTED EXIT CODES ARE EXACT WHERE THE ANSWER IS A PROPERTY OF THE FIXTURE.
 * A non-zero exit is not a failure here: `pulse-check` exiting 1 on this fixture
 * is the CORRECT answer, and it turning 0 would mean something broke. Only
 * `provider-watch` gets a set rather than a number, because it asks the host
 * whether Docker is running and that is not a property of this repo.
 *
 * THE MANIFEST MUST COVER EVERY FILE IN machines/. A machine added without an
 * entry fails the gate. Otherwise the gate silently stops checking the newest
 * thing in the repo, which is the state this repo was already in.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const MACHINES = join(REPO, "machines");
// engine/ arrived 2026-09-14 with schedule.cjs and serve-tracker.cjs. They are
// not machines - one runs machines, the other serves their board - so they get
// no manifest entry and no smoke run: the scheduler cannot be ticked against a
// fixture without firing real stations, and the server does not exit. But they
// are read off disk by the Windows task at the moment it fires, exactly like a
// machine, so the check that would have caught the half-written watcher has to
// cover them too. Parsing is cheap and it is the whole of what it claims.
const ENGINE = join(REPO, "engine");
const VERBOSE = process.argv.includes("--verbose");

const failures = [];
const fail = (check, detail) => failures.push({ check, detail });
const note = (s) => VERBOSE && console.log(`      ${s}`);

// ---------------------------------------------------------------------------
// THE FIXTURE - a repo-shaped temp directory, built fresh for every case.
// ---------------------------------------------------------------------------

// Five records covering all four kinds, because the machines branch on kind and
// a belt of one shape exercises one branch. `open-deposit-one` is accepted as
// work by the last record, so the fixture has a real contract as well as a real
// untriaged deposit - which is the distinction most of these machines exist to
// make.
const BELT = [
  { id: "belt-opened", run: "2026-09-10T23:50Z", driver: "none", tier: 0, dimension: "architecture", subject: ".claude/agent-context/findings.jsonl", claim: "The belt is open.", evidence: "gate fixture", seen: false, confidence: "measured", triggers: "terminal:definition", owner: "operator" },
  { id: "open-deposit-one", run: "2026-09-11T01:00Z", driver: "I1", tier: 4, dimension: "body", subject: "src/thing.ts", claim: "A thing is wrong.", evidence: "gate fixture", seen: false, confidence: "measured", recommend: "Fix the thing.", owner: "claude" },
  { id: "open-deposit-two", run: "2026-09-11T02:00Z", driver: "I1", tier: 5, dimension: "mind", subject: "public.widgets", claim: "Another thing is wrong.", evidence: "gate fixture", seen: false, confidence: "measured", owner: "claude" },
  { id: "his-decision", run: "2026-09-11T03:00Z", driver: "I1", tier: 1, dimension: "architecture", subject: "direction", claim: "A taste call.", evidence: "gate fixture", seen: false, confidence: "measured", triggers: "operator", owner: "operator" },
  { id: "accept-open-deposit-one", run: "2026-09-11T04:00Z", driver: "I1", tier: 4, dimension: "body", subject: "open-deposit-one", claim: "Accepted as work.", evidence: "gate fixture", seen: false, confidence: "measured", kind: "CONTRACT", triggers: "terminal:triaged", owner: "claude" },
];

// One trigger declaration, so the machines that read a repo's cadence have
// something to read. Its `run` names a machine by the `factory:` form the
// discovery path resolves, because a declaration naming a path would not test
// the resolution.
const TRIGGER = { id: "pulse", run: "factory:pulse-check", every: "1h", floor: "5m", why: "gate fixture" };

function buildFixture() {
  const root = mkdtempSync(join(tmpdir(), "machines-gate-"));
  mkdirSync(join(root, ".claude/agent-context"), { recursive: true });
  mkdirSync(join(root, "tools/factory"), { recursive: true });
  writeFileSync(join(root, ".claude/agent-context/findings.jsonl"), BELT.map((r) => JSON.stringify(r)).join("\n") + "\n");
  writeFileSync(join(root, "tools/factory/pulse.trigger.json"), JSON.stringify(TRIGGER, null, 2) + "\n");
  return root;
}

// ---------------------------------------------------------------------------
// THE MANIFEST - every file in machines/, and what running it proves.
// ---------------------------------------------------------------------------
//
//   args   the read-only invocation. [] means the file is a library: it is
//          `require`d, which proves it loads and its top level does not throw -
//          unless `run` says otherwise.
//   run    true when [] means "run it with no arguments" rather than "it is a
//          library". Without this the two are indistinguishable in the manifest,
//          and a machine whose read-only form takes no flags would be proved
//          only to LOAD, which for build-tracker is nearly nothing: loading it
//          is the part that cannot fail interestingly.
//   exit   what that invocation returns against the fixture above. A number, or
//          a set with a reason when the answer is not a property of this repo.
//   writes true when the run appends to the fixture belt. Recorded so nobody
//          ever points the smoke at a real repo believing it to be inert.
//   expect (stdout, root) => boolean. The exit code says a machine finished; this
//          says it finished having done the thing it claims to do. It is given
//          the fixture root so a machine whose product is a FILE can be checked
//          on the file rather than on what it printed about the file.
//   none   a reason this machine has no path that can be run here. It still gets
//          parsed and BOM-checked; it just cannot be exercised.
//   setup  (root) => void. Adds to THIS case's fixture before the run, for a
//          machine whose read-only path is only reachable when something else
//          is on disk. Per case and never in buildFixture, because every other
//          machine's expected exit code is a property of the fixture as it is.

// The belt as buildFixture wrote it, read back. A machine that claims a dry run
// is checked on the file, not on the word DRY in what it printed.
const beltUntouched = (root) =>
  readFileSync(join(root, ".claude/agent-context/findings.jsonl"), "utf8") === BELT.map((r) => JSON.stringify(r)).join("\n") + "\n";

const MANIFEST = {
  // The subject is the HOST's transcript store, not the fixture - the account is
  // per-user, so there is nothing repo-shaped to point it at. --self-test and not
  // --json because --json proves only that the reader returns: on a runner with
  // no ~/.claude/projects it takes the unobservable branch and exits 0 whatever
  // the verdict logic does. The self-test drives every branch of that logic on
  // fixed instants AND ends by calling the same live reader. It opens transcripts
  // read-only and writes nothing anywhere.
  "account-budget.cjs": {
    args: ["--self-test"],
    exit: 0,
    why: "every branch of the starved/serving verdict, the three limit wordings and the reset-stamp arithmetic in two zones, on fixed instants - the answer is a property of the code, not of the account",
    expect: (out) => out.includes("account-budget self-test: all passed"),
  },
  // --self-test: the bare run asks the claude CLI, which a runner does not have.
  "usage-floor.cjs": {
    args: ["--self-test"],
    exit: 0,
    why: "the usage line as the Mac printed it, both sides of the floor, a stale and a missing reading, and the hourly ask with a stand-in for claude",
    expect: (out) => out.includes("usage-floor self-test: all passed"),
  },
  "autonomy-check.cjs": { args: ["--json"], exit: 1, why: "eight conditions, and a fixture meets one - exit 1 is the honest answer" },
  "board-see.cjs": { none: "drives a real browser against a served board; needs puppeteer and a listening server, neither of which exists in a fixture" },
  "board-serve-check.cjs": { none: "its whole purpose is to REVIVE a dead server - it spawns a long-lived process, so there is no read-only form of it" },
  // NOT read-only, and the fixture is the only reason that is acceptable. It
  // writes the board and four small state files into the subject's
  // .claude/agent-context. `writes` above says "appends to the fixture belt";
  // this one does not touch the belt, it writes beside it, and the exit code is
  // not what is being proved here. THE BOARD IS: a builder that exits 0 having
  // rendered nothing, or having rendered the wrong repo, is exactly the failure
  // the move could introduce and is invisible in a status code. So `expect`
  // opens the file and looks for the subject's own identity in it - the board
  // stamps `data-scope="<repo basename>"` on its scope chart - which is a
  // string only a board built FOR this fixture can carry.
  "build-tracker.cjs": {
    args: [],
    run: true,
    exit: 0,
    why: "renders the whole board from the fixture's belt, schedule and trigger declarations; five records of all four kinds is a real build, not a not-applicable branch",
    expect: (out, root) => {
      const board = join(root, ".claude/agent-context/factory-tracker.html");
      const html = readFileSync(board, "utf8");
      return html.includes(`data-scope="${basename(root)}"`);
    },
  },
  "composition-watch.cjs": { args: ["--dry", "--json"], exit: 0, why: "no src/app in the fixture, so it reports NOT APPLICABLE and exits clean - which is the behaviour P13 requires of a machine whose subject is absent" },
  "deposit.cjs": { args: ["--open"], exit: 0, why: "three open records, listed by handle" },
  // --dry is the machine's own flag: it builds the whole record, prints it and
  // exits before the append. But the dry branch sits AFTER the session proof, so
  // on the bare fixture this would only ever reach the refusal (exit 1) and the
  // record would never be built. `setup` gives the case one empty worktree
  // folder to resolve, which is the weakest evidence session-life accepts and
  // enough to get past it. `expect` then reads the belt back, because "nothing
  // written" is the claim and the exit code does not carry it.
  "dispatch-stamp.cjs": {
    args: ["--subject", "open-deposit-one", "--session", "gate-fixture-worker", "--via", "spawn", "--dry"],
    setup: (root) => mkdirSync(join(root, ".claude/worktrees/gate-fixture-worker"), { recursive: true }),
    exit: 0,
    why: "proves the session from disk, composes the stamp for a real fixture deposit at the SPAWN door, and under --dry appends nothing",
    expect: (out, root) => {
      const rec = JSON.parse(out.slice(out.indexOf("{")));
      return rec.subject === "open-deposit-one" && rec.dispatch.via === "spawn" && rec.dispatch.session === "gate-fixture-worker" && !("kind" in rec) && beltUntouched(root);
    },
  },
  "exit-worker.cjs": { args: ["--dry", "--json"], exit: 0, why: "nothing is held by a live session, so nothing was abandoned" },
  // ITS SUBJECT IS THIS REPO, NOT THE FIXTURE. It reads engine/ and machines/
  // from beside itself, plus tools/factory under cwd - and the fixture's
  // tools/factory holds one .json, so every launcher it examines is the
  // factory's own. Exit 0 is therefore exact and it is a property of this repo's
  // source: a launcher added here without windowsHide turns this case red, which
  // is the rule finally running where a pull request can see it. It appends to
  // the cwd belt ONLY when it finds an offender, so the passing run writes
  // nothing and the failing one writes to a temp directory.
  "gate-no-window.cjs": {
    args: ["--json"],
    exit: 0,
    why: "every process launcher in engine/ and machines/ carries windowsHide: true",
    // Zero offenders out of zero launchers is the check that cannot fail.
    expect: (out, root) => {
      const r = JSON.parse(out);
      return r.launchers > 0 && r.offenders.length === 0 && r.deposited === 0 && beltUntouched(root);
    },
  },
  // Its subject is a product's book of devices in that product's database, and
  // "current" read off the network - neither exists for the fixture. So it is
  // proved on its own: every judgement (behind, went quiet, laptop panel, never
  // checked in, unreadable release feed, Store copy) on fixed instants, then the
  // run itself on throwaway repos with the book read from a file - not
  // applicable, REFUSED while git does not ignore the output, --dry writing
  // nothing, the written file, and exit 2 with no key. No network, no database.
  "hive-book.cjs": {
    args: ["--self-test"],
    exit: 0,
    why: "every judgement of a device on fixed instants, and the run's own refusals on throwaway repos - the answer is a property of the code, not of any church's computer",
    expect: (out) => out.includes("hive-book self-test: all passed"),
  },
  "checkout-current.cjs": { args: ["--dry"], exit: 1, why: "the fixture is not a git checkout, and a machine that moves checkouts must say it cannot rather than report one current. --dry writes nothing either way; its moves and refusals are proven on a scratch repo with an origin (Telechurch shelf T314)" },
  "day-mode.cjs": { args: [], exit: 0, why: "library - what each board colour becomes in daylight, and the script that picks the mode from the sun" },
  "intake-worker.cjs": { args: ["--dry", "--json"], exit: 0, why: "drains the watcher's ready-list. --dry because --json alone still writes a report and would still dispatch if a fixture ever carried an auto mode file; the fixture has no ready-list, so it reports the list ABSENT and exits 0 - an empty morning is healthy" },
  "kind.cjs": { args: [], exit: 0, why: "library - the belt's vocabulary, required by everything that reads it" },
  "manager.cjs": { args: ["--json"], exit: 1, writes: true, why: "finds work nobody is carrying. HAS NO READ-ONLY FLAG: this run appends two records, which is safe only because the fixture is a temp directory" },
  "monitor-snapshot.cjs": {
    args: ["--self-test"],
    exit: 0,
    why: "every count the phone monitor shows (open, building, stuck, done, merged, live, the six stations, the lights) from fixed records on a fixed instant, Atlanta midnight in winter and summer, no machine path in the result - then the live reader against the fixture, which must not throw. Writes nothing; --push is never run here",
    expect: (out) => out.includes("monitor-snapshot self-test: all passed"),
  },
  "mind-watch.cjs": { args: ["--dry", "--json"], exit: 1, why: "no database credentials, and it refuses to report a condition as met because it could not check" },
  "night-watch.cjs": { args: ["--json"], exit: 2, why: "no baseline was ever marked. Exit 2 and not 1: never-ran and ran-and-found-nothing are different facts" },
  "provider-watch.cjs": { args: ["--json"], exit: [0, 1], why: "asks the host whether Docker is running, which is not a property of this repo. Both codes are correct; crashing is not, so the run must still emit JSON carrying docker.reachable", expect: (out) => "reachable" in (JSON.parse(out).docker || {}) },
  // THE MAC'S ANSWERS, DRIVEN ON ANY HOST. Every darwin branch takes its
  // platform and its probe output as arguments, so the self-test runs them on
  // Windows too - which is the point: the rollback box proves the Mac code the
  // same way the Mac does. The one live spawn it makes is skipped on win32 and
  // says so, because a detached child there would get a console.
  "platform.cjs": {
    args: ["--self-test"],
    exit: 0,
    why: "every darwin branch - command tokenizing, executable lookup, system_profiler, lsof, launchctl, pmset, the board window and the detached dispatch start - on injected platforms and fixture output; the answer is a property of the code, not of the host",
    expect: (out) => out.includes("platform self-test: all passed"),
  },
  // Where autonomy-check reads "a restart is survivable" from. Its subject is
  // the ecosystem map and other repos' belt folders, never the fixture, so it is
  // proved on its own temp repos: own record, the declaring repo's record, a
  // record from another machine, from an earlier boot, inactive and absent repos.
  "restart-record.cjs": {
    args: ["--self-test"],
    exit: 0,
    why: "every branch of where the restart record is found and whether it is evidence here - other host, earlier boot, no host, no boot, no map, inactive repo, declared-but-never-run - on temp repos and fixed instants",
    expect: (out) => out.includes("restart-record self-test: all passed"),
  },
  "pulse-belt.cjs": { args: ["--list"], exit: 0, why: "--list derives the cycle and writes nothing. On a fixture with no pulse-belt.jsonl this is the first-run path: one card, two empty stages, and NOT reported as a gap, because never-run and stopped are different facts" },
  "pulse-check.cjs": { args: ["--json"], exit: 1, why: "the fixture's trigger has never run and two records name nothing to trigger - both are real faults and it must say so" },
  // ITS SUBJECT IS THE HOST'S SCREENS, NOT THE FIXTURE - only the store and the
  // belt it writes to are under cwd. So nothing it finds is a property of this
  // repo: a desk with a paired receiver reports one sink, a runner with no
  // powershell.exe reports every probe under readFailures, and both are exit 0
  // by the machine's own contract. What IS a property of the fixture is what
  // --dry promises, and `expect` reads it off disk: no screens.json beside the
  // belt, and the belt as it was - which matters on exactly the desk where a
  // sink is seen for the first time and a non-dry run would deposit.
  "screen-registry.cjs": {
    args: ["--dry", "--json"],
    exit: 0,
    why: "probes the host's displays and wireless sinks, composes the whole report for the fixture repo, and under --dry writes neither the store nor the belt. Exit 0 whatever the host has: no wireless display is an ordinary state, and an unreadable probe is reported, not thrown",
    expect: (out, root) => {
      const r = JSON.parse(out);
      return r.repo === basename(root) && Array.isArray(r.readFailures) && typeof r.counts.screens === "number" && r.deposited === 0 && !existsSync(join(root, ".claude/agent-context/screens.json")) && beltUntouched(root);
    },
  },
  "session-belt.cjs": { args: ["--dry", "--json"], exit: 0, why: "lists the sessions alive in the fixture repo from their transcripts and writes nothing under --dry; a fixture has no transcript directory of its own, so the list is empty and the exit is clean - an empty repo is healthy" },
  "send-policy.cjs": {
    // Drives the twice rule, the one-fault key and the proof seat; reads no belt.
    args: ["--self-test"],
    exit: 0,
    expect: (out) => out.includes("send-policy: self-test passed"),
  },
  "session-life.cjs": { args: [], exit: 0, why: "library - the one definition of whether a dispatched agent is still alive" },
  "triage.cjs": { args: ["--list"], exit: 0, why: "lists what is awaiting judgement" },
  "triggers.cjs": { args: [], exit: 0, why: "library - where trigger declarations live and what the schedule state is called" },
  "watcher.cjs": { args: ["--dry", "--json"], exit: 0, why: "judges all five zones and, without --arm, writes nothing to the belt at all" },
};

// ---------------------------------------------------------------------------
// CHECK 1 - every machine parses.
// ---------------------------------------------------------------------------

function checkParse(files, engineFiles) {
  console.log("  parse");
  for (const f of files) {
    const r = spawnSync(process.execPath, ["--check", join(MACHINES, f)], { encoding: "utf8" });
    if (r.status !== 0) fail("parse", `${f}\n${(r.stderr || "").trim()}`);
    else note(`ok  ${f}`);
  }
  for (const f of engineFiles) {
    const r = spawnSync(process.execPath, ["--check", join(ENGINE, f)], { encoding: "utf8" });
    if (r.status !== 0) fail("parse", `engine/${f}\n${(r.stderr || "").trim()}`);
    else note(`ok  engine/${f}`);
  }
}

// ---------------------------------------------------------------------------
// CHECK 2 - no literal U+FEFF in tracked source.
// ---------------------------------------------------------------------------

// BUILT, not written as a literal and not written as an escape either.
//
// This line carried the defect it exists to find. It was authored as the
// six-character escape - the form this check tells everyone else to use - and
// it reached disk as the LITERAL character. Twice: the second time inside this
// very comment, while explaining the first.
//
// So the escape is the right thing to write in a machine, and it is NOT
// reliably typeable. The channel that writes the file may normalise the escape
// back into the character, and the character is invisible, so nothing looks
// wrong at any point. (This comment therefore does not spell the escape out.
// Doing so is what broke it the second time.)
//
// String.fromCharCode cannot be normalised into anything. Every other file in
// this repo can use the escape and be checked by this one; the file doing the
// checking must not have to trust that its own spelling survived.
const ZWNBSP = new RegExp(String.fromCharCode(0xfeff));
const BINARY = /\.(png|jpe?g|gif|webp|ico|svg|pdf|zip|gz|woff2?|ttf|eot|mp4|webm|vsix|exe|dll|node)$/i;

// PARSED means something reads this file with a parser or a regex, so a stray
// U+FEFF changes what it means. Those FAIL.
//
// Everything else is prose. A U+FEFF at the front of a markdown file is inert -
// nothing parses it - and failing the build over one would buy an ignore-list,
// which is how a gate rots. Those are REPORTED instead, never suppressed: 86
// vendored law documents under unscripted-laws/ carry five of them, and the
// difference between "none" and "five that do no harm" is a fact worth keeping
// visible rather than a number to hide.
const PARSED = /\.(cjs|mjs|js|jsx|ts|tsx|json|jsonl|mts|cts)$/i;

// TRACKED **AND** UNTRACKED-NOT-IGNORED, and the second half is not a nicety.
//
// The first version of this scanned `git ls-files` alone, and so it did not scan
// itself: this file was untracked while it was being written, carried a literal
// U+FEFF on the line above, and the gate reported PASS. It only caught it at the
// moment of `git add`.
//
// That is the wrong scope for THIS repo specifically. There is no build step -
// the scheduler reads machines/*.cjs off disk when it fires - so a new machine
// is LIVE while it is still untracked. A check that waits for `git add` is
// blind to the file most likely to be wrong, which is the one just written.
function scannableFiles() {
  const r = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: REPO, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) {
    // Failing open here would be the worse error: a gate that reports green
    // because it could not get the list is exactly the shape this repo is
    // trying to remove.
    fail("bom", `git ls-files failed, so the file list is unknown: ${(r.stderr || "").trim()}`);
    return [];
  }
  return r.stdout.split("\0").filter(Boolean);
}

function checkNoBom() {
  console.log("  bom");
  let scanned = 0;
  const prose = [];
  for (const rel of scannableFiles()) {
    if (BINARY.test(rel)) continue;
    const abs = join(REPO, rel);
    let st;
    try {
      st = statSync(abs);
    } catch {
      continue; // a submodule gitlink, or a file removed in the working tree
    }
    if (!st.isFile() || st.size > 8 * 1024 * 1024) continue;
    const buf = readFileSync(abs);
    if (buf.includes(0)) continue; // binary by content, whatever the extension says
    const text = buf.toString("utf8");
    scanned++;
    if (!ZWNBSP.test(text)) continue;
    // Name the line, because the character is invisible and "somewhere in this
    // file" is not an actionable report for something you cannot see.
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (!ZWNBSP.test(lines[i])) continue;
      const at = `${rel}:${i + 1}:${lines[i].search(ZWNBSP) + 1}`;
      if (PARSED.test(rel)) fail("bom", `${at} literal U+FEFF in a parsed file - write the six-character escape instead`);
      else prose.push(at);
    }
  }
  note(`scanned ${scanned} tracked text files`);
  if (prose.length) {
    console.log(`      ${prose.length} literal U+FEFF in prose, not failed (nothing parses these):`);
    for (const p of prose) console.log(`        ${p}`);
  }
}

// ---------------------------------------------------------------------------
// CHECK 3 - every machine's read-only path runs, and returns what it should.
// ---------------------------------------------------------------------------

function checkSmoke(files) {
  console.log("  smoke");

  // Coverage first. A machine with no entry is not skipped quietly; it fails.
  for (const f of files) if (!MANIFEST[f]) fail("smoke", `${f} has no manifest entry. Declare its read-only invocation, or record why it has none.`);
  for (const f of Object.keys(MANIFEST)) if (!files.includes(f)) fail("smoke", `manifest names ${f}, which is not in machines/`);

  for (const f of files) {
    const m = MANIFEST[f];
    if (!m) continue;
    if (m.none) {
      note(`-   ${f} - no runnable path: ${m.none}`);
      continue;
    }

    const root = buildFixture();
    try {
      if (m.setup) m.setup(root);
      // A library is proved by loading it. `require` and not `import`, because
      // these are .cjs and loading them is exactly what a machine does.
      const argv = m.args.length || m.run ? [join(MACHINES, f), ...m.args] : ["-e", `require(${JSON.stringify(join(MACHINES, f))})`];
      const r = spawnSync(process.execPath, argv, {
        cwd: root,
        encoding: "utf8",
        timeout: 120000,
        env: { ...process.env, REFER_FACTORY_ROOT: REPO },
      });

      const label = `${f} ${m.args.join(" ")}`.trim();

      if (r.error) {
        fail("smoke", `${label} could not be run: ${r.error.message}`);
        continue;
      }

      // A stack trace means it threw, whatever the exit code says. This is the
      // check that separates "exited 1 because it found something" from
      // "exited 1 because it fell over", and those are not the same fact.
      const stderr = (r.stderr || "").trim();
      if (/\n\s+at [\w.<>[\]]+ \(/.test(stderr)) {
        fail("smoke", `${label} threw:\n${stderr.split("\n").slice(0, 12).join("\n")}`);
        continue;
      }

      const want = Array.isArray(m.exit) ? m.exit : [m.exit];
      if (!want.includes(r.status)) {
        fail("smoke", `${label} exited ${r.status}, expected ${want.join(" or ")} (${m.why})${stderr ? `\n  stderr: ${stderr.slice(0, 400)}` : ""}`);
        continue;
      }

      if (m.expect) {
        try {
          if (!m.expect(r.stdout, root)) {
            fail("smoke", `${label} exited ${r.status} but its output did not carry what it promises (${m.why})`);
            continue;
          }
        } catch (e) {
          fail("smoke", `${label} exited ${r.status} but its output could not be read: ${e.message}`);
          continue;
        }
      }

      note(`ok  ${label} -> ${r.status}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
}

// ---------------------------------------------------------------------------

const files = readdirSync(MACHINES).filter((f) => f.endsWith(".cjs")).sort();
let engineFiles = [];
try {
  engineFiles = readdirSync(ENGINE).filter((f) => f.endsWith(".cjs")).sort();
} catch {
  /* no engine/ in this checkout: the machines are still the whole of it */
}
console.log(`machines gate - ${files.length} machines in ${MACHINES}, ${engineFiles.length} engine file(s) in ${ENGINE}\n`);

checkParse(files, engineFiles);
// The BOM check already walks every tracked and untracked-not-ignored file in
// the repo, so engine/ is covered by construction rather than by a second pass.
checkNoBom();
checkSmoke(files);

console.log("");
if (!failures.length) {
  console.log(`PASS - ${files.length} machines and ${engineFiles.length} engine file(s) parse, no literal U+FEFF in any parsed file, every declared read-only path returned what it should.`);
  process.exit(0);
}

const byCheck = {};
for (const f of failures) (byCheck[f.check] ||= []).push(f.detail);
for (const [check, details] of Object.entries(byCheck)) {
  console.error(`FAIL ${check} - ${details.length}`);
  for (const d of details) console.error(`  - ${d}`);
}
console.error(`\nFAIL - ${failures.length} problem(s).`);
process.exit(1);
