#!/usr/bin/env node
/**
 * DO THE MAC'S LAUNCHD AGENTS RENDER INTO SOMETHING launchd WOULD LOAD?
 *
 *   npm run gate:launchd
 *
 * PLAN-MAC-HOST-001, 2026-12-05. engine/install-schedule.sh fills the templates
 * in engine/launchd/ and loads them. Loading is the operator's act and is never
 * done here; what CAN be proven without him is everything before it - that each
 * template renders with no placeholder left, that plutil accepts the result,
 * that the heartbeat's fields are the ones the Windows task has (five minutes,
 * working directory = the primary subject, the environment the machines need),
 * and that --dry-run writes nothing at all.
 *
 * HOME is a temp directory for every run, so even a broken --dry-run could only
 * ever write into a fixture - the same reason the machines gate never points a
 * smoke run at a real repo. The factory is copied to a path WITH A SPACE in it,
 * because launchd's ProgramArguments are the first place on a Mac where a
 * factory under "Application Support" would split.
 *
 * NOTHING HERE REACHES launchd OR THE WINDOWS BOX. `ssh` and `launchctl` are
 * stand-ins on the front of PATH for every run: the ssh stand-in answers as the
 * Windows box would (Disabled, Running, absent, unreachable), and the launchctl
 * stand-in records each call. The dry runs must never call it. The functions
 * the real install uses to wait out a bootout and retry a bootstrap
 * (engine/install-schedule.lib.sh) are driven against it directly, because the
 * installer itself is only ever run with --dry-run.
 *
 * Not a Mac: SKIP, exit 0. plutil and launchctl exist nowhere else, and the
 * Windows box's heartbeat is engine/install-schedule.ps1, which this does not
 * touch.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, cpSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

if (process.platform !== "darwin") {
  console.log(`launchd dry run - SKIP: this is ${process.platform}; the launchd agents are the Mac's heartbeat and only a Mac has plutil`);
  process.exit(0);
}

const failures = [];
const check = (name, ok, got) => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}`);
  if (!ok) {
    failures.push(name);
    if (got !== undefined) console.log(`         got: ${String(got).slice(0, 600)}`);
  }
};

const base = mkdtempSync(join(tmpdir(), "launchd-dry-"));
try {
  const home = join(base, "home");
  mkdirSync(home, { recursive: true });
  // The factory, with a space in its path: engine/ is all the installer reads.
  const factory = join(base, "fac tory");
  mkdirSync(factory, { recursive: true });
  cpSync(join(REPO, "engine"), join(factory, "engine"), { recursive: true });
  const report = join(base, "report subject");
  mkdirSync(join(report, "tools/factory"), { recursive: true });
  writeFileSync(join(report, "tools/factory/night-report.cjs"), "// fixture\n");
  // The watchdog's repo: keep-alive.cjs, and an emergency-reboot.cjs that
  // answers the ceiling question the way the real one does. Its answer is
  // rewritten below to prove the installer arms the second stage only on six
  // hours or more.
  const tc = join(base, "tele church");
  mkdirSync(join(tc, "tools/factory"), { recursive: true });
  writeFileSync(join(tc, "tools/factory/keep-alive.cjs"), "// fixture\n");
  const ceiling = (said, code = 0) => writeFileSync(join(tc, "tools/factory/emergency-reboot.cjs"), `if (process.argv.includes("--prove-ceiling")) { console.log(${JSON.stringify(said)}); process.exit(${code}); }\n`);
  ceiling("CEILING-OK 6h - fixture");
  const map = join(base, "ecosystem-map.json");
  writeFileSync(map, JSON.stringify({ repos: [] }) + "\n");

  // The stand-ins. STUB_SSH picks the Windows box's answer; every call to
  // either is appended to a log in STUB_LOG so a test can say what was asked.
  const stubs = join(base, "stub bin");
  mkdirSync(stubs, { recursive: true });
  const stubLog = join(base, "stub-calls");
  mkdirSync(stubLog, { recursive: true });
  writeFileSync(
    join(stubs, "ssh"),
    `#!/bin/sh
printf '%s\\n' "$*" >> "$STUB_LOG/ssh"
case "\${STUB_SSH:-unset}" in
  disabled) printf '"\\\\%s","N/A","Disabled"\\r\\n' LivingFactory-Task; exit 0 ;;
  running) printf '"\\\\%s","12/5/2026 6:30:00 PM","Running"\\r\\n' LivingFactory-Task; exit 0 ;;
  absent) echo "ERROR: The system cannot find the file specified." >&2; exit 1 ;;
  unreachable) echo "ssh: connect to host msi port 22: Operation timed out" >&2; exit 255 ;;
  *) echo "stub ssh: STUB_SSH not set - a test reached ssh without choosing an answer" >&2; exit 255 ;;
esac
`,
  );
  writeFileSync(
    join(stubs, "launchctl"),
    `#!/bin/sh
printf '%s\\n' "$*" >> "$STUB_LOG/launchctl"
case "$1" in
  print)
    n=$(cat "$STUB_LOG/print.left" 2>/dev/null || echo 0)
    if [ "$n" -gt 0 ]; then echo $((n - 1)) > "$STUB_LOG/print.left"; echo "state = running"; exit 0; fi
    echo "Could not find service" >&2; exit 113 ;;
  bootstrap)
    n=$(cat "$STUB_LOG/boot.fail" 2>/dev/null || echo 0)
    if [ "$n" -gt 0 ]; then echo $((n - 1)) > "$STUB_LOG/boot.fail"; echo "Bootstrap failed: 5: Input/output error" >&2; exit 5; fi
    exit 0 ;;
esac
exit 0
`,
  );
  chmodSync(join(stubs, "ssh"), 0o755);
  chmodSync(join(stubs, "launchctl"), 0o755);
  const calls = (tool) => (existsSync(join(stubLog, tool)) ? readFileSync(join(stubLog, tool), "utf8").trim().split("\n").filter(Boolean) : []);
  const resetStubs = () => {
    rmSync(stubLog, { recursive: true, force: true });
    mkdirSync(stubLog, { recursive: true });
  };
  const stubEnv = (env) => ({ ...process.env, HOME: home, TMPDIR: base + "/", PATH: `${stubs}:${process.env.PATH}`, STUB_LOG: stubLog, STUB_SSH: "disabled", ...env });

  const install = (args, env = {}, script = join(factory, "engine/install-schedule.sh")) => {
    resetStubs();
    return spawnSync("/bin/bash", [script, ...args], { encoding: "utf8", timeout: 60000, env: stubEnv(env) });
  };

  console.log("launchd dry run\n");
  const ARGS = ["--dry-run", "--root", factory, "--report-subject", report, "--ecosystem-map", map, "--keepalive-subject", tc, "--confirm-windows-disabled"];
  const r = install(ARGS);
  const out = r.stdout || "";
  check("--dry-run exits 0", r.status === 0, `${r.status}\n${r.stderr}`);
  check("the dry run never called launchctl", calls("launchctl").length === 0, calls("launchctl").join(" | "));
  check(
    "with --confirm-windows-disabled it asks the Windows box about both twins, read-only, in batch mode",
    JSON.stringify(calls("ssh")) ===
      JSON.stringify([
        "-o BatchMode=yes -o ConnectTimeout=5 msi schtasks /query /tn LivingFactory-Schedule /fo csv /nh",
        "-o BatchMode=yes -o ConnectTimeout=5 msi schtasks /query /tn LivingFactory-KeepAlive /fo csv /nh",
      ]),
    calls("ssh").join(" | "),
  );
  check("and takes both over when the Windows box reports them Disabled", /schedule: msi reports LivingFactory-Schedule Disabled/.test(out) && /keepalive: msi reports LivingFactory-KeepAlive Disabled/.test(out), out);
  check("all five agents render and lint", (out.match(/\(lint OK\)/g) || []).length === 5, out);
  check("the machine-wide state folder is made, under ~/dev/_mac, not SovereignNode", out.includes(`would run: mkdir -p ${home}/Library/LaunchAgents ${home}/Library/Logs/refer-factory ${home}/dev/_mac/state`), out);
  check("no placeholder survives rendering", !/__[A-Z_]+__/.test(out.split("DRY RUN")[1] || out), out);
  check("launchctl is only ever named, never run", /would run: launchctl bootstrap gui\/\d+ /.test(out));
  check("nothing was written under the fixture HOME", !existsSync(join(home, "Library")), readdirSync(home).join(","));

  // The rendered heartbeat, parsed by plutil rather than by a regex.
  const plistOf = (label) => {
    const m = out.match(new RegExp(`---- [^\\n]*${label.replace(/\./g, "\\.")}\\.plist \\(lint OK\\) ----\\n([\\s\\S]*?)\\n---- end ${label.replace(/\./g, "\\.")} ----`));
    if (!m) return null;
    const p = spawnSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", "-"], { input: m[1], encoding: "utf8" });
    return p.status === 0 ? JSON.parse(p.stdout) : null;
  };
  const sched = plistOf("com.refer.factory.schedule");
  check("the schedule plist parses", !!sched);
  if (sched) {
    check("it runs the engine with node, the path with a space as ONE argument", sched.ProgramArguments.length === 2 && sched.ProgramArguments[1] === `${factory}/engine/schedule.cjs`, JSON.stringify(sched.ProgramArguments));
    check("every five minutes, and once at load", sched.StartInterval === 300 && sched.RunAtLoad === true);
    check("its working directory is the primary subject, which defaults to the factory", sched.WorkingDirectory === factory, sched.WorkingDirectory);
    check("detached agents outlive the tick", sched.AbandonProcessGroup === true);
    const env = sched.EnvironmentVariables || {};
    check("PATH carries Homebrew, the sbin folders and the per-user bin", env.PATH === `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${home}/.local/bin`, env.PATH);
    check(
      "the reboot ledger and the resume marker live in ~/dev/_mac/state",
      env.REFER_REBOOT_LEDGER === `${home}/dev/_mac/state/factory-reboots.json` && env.REFER_RESUME_MARKER === `${home}/dev/_mac/state/factory-resume.json`,
      JSON.stringify(env),
    );
    check("TC_WALK_BUILDER_HOME sits beside the other Telechurch homes", env.TC_WALK_BUILDER_HOME === `${home}/dev/Telechurch-walk-builder`, env.TC_WALK_BUILDER_HOME);
    check("the ecosystem map is the one given", env.REFER_ECOSYSTEM_MAP === map, env.REFER_ECOSYSTEM_MAP);
    check("REFER_FACTORY_ROOT is the factory", env.REFER_FACTORY_ROOT === factory, env.REFER_FACTORY_ROOT);
    check("REFER_OS_ROOT and REFER_UNIVERSAL_ROOT are ~/dev/refer.os", env.REFER_OS_ROOT === `${home}/dev/refer.os` && env.REFER_UNIVERSAL_ROOT === `${home}/dev/refer.os`);
    check("the Telechurch worktree homes sit beside it in ~/dev", env.TC_PR_CHECK_HOME === `${home}/dev/Telechurch-pr-check` && env.TC_WALK_NIGHTLY_HOME === `${home}/dev/Telechurch-walk-nightly`);
    check("logs go to ~/Library/Logs/refer-factory", sched.StandardOutPath === `${home}/Library/Logs/refer-factory/schedule.log`, sched.StandardOutPath);
  }
  const board = plistOf("com.refer.factory.board");
  check("the board is kept alive on 47390, from the factory", !!board && board.KeepAlive === true && board.ProgramArguments.slice(1).join(" ") === `${factory}/engine/serve-tracker.cjs --port 47390` && board.WorkingDirectory === factory, board && JSON.stringify(board.ProgramArguments));
  const night = plistOf("com.refer.factory.nightreport");
  check(
    "the night report runs the report subject's own script at 07:00, in that repo",
    !!night && night.StartCalendarInterval.Hour === 7 && night.StartCalendarInterval.Minute === 0 && night.ProgramArguments[1] === `${report}/tools/factory/night-report.cjs` && night.WorkingDirectory === report,
    night && JSON.stringify(night),
  );

  // Every agent gets the same environment, so a station sees one world whichever job ran it.
  const envs = ["com.refer.factory.schedule", "com.refer.factory.board", "com.refer.factory.nightreport", "com.refer.factory.keepalive", "com.refer.factory.resume"].map((l) => JSON.stringify((plistOf(l) || {}).EnvironmentVariables || null));
  check("all five agents carry one identical environment", envs.every((e) => e !== "null" && e === envs[0]), envs.join("\n"));

  const rs = plistOf("com.refer.factory.resume");
  check(
    "the resume writer runs once at load and never on an interval, from the factory",
    !!rs && rs.RunAtLoad === true && rs.StartInterval === undefined && rs.StartCalendarInterval === undefined && rs.KeepAlive === undefined && rs.ProgramArguments[1] === `${factory}/engine/factory-resume.cjs` && rs.WorkingDirectory === factory,
    rs && JSON.stringify(rs),
  );

  const ka = plistOf("com.refer.factory.keepalive");
  const nodeQ = `'${(sched && sched.ProgramArguments[0]) || ""}'`;
  check(
    "the watchdog runs both stages in order with ';', in the Telechurch repo, every ten minutes, not at load",
    !!ka &&
      ka.ProgramArguments[0] === "/bin/sh" &&
      ka.ProgramArguments[1] === "-c" &&
      ka.ProgramArguments[2] === `${nodeQ} tools/factory/keep-alive.cjs --act; ${nodeQ} tools/factory/emergency-reboot.cjs --act` &&
      ka.WorkingDirectory === tc &&
      ka.StartInterval === 600 &&
      ka.RunAtLoad === false,
    ka && JSON.stringify({ args: ka.ProgramArguments, wd: ka.WorkingDirectory }),
  );
  check("and says the second stage is armed, with the ceiling that armed it", /keepalive: second stage ARMED - ceiling 6h/.test(out), out);

  // The .ps1's ceiling rule: under six hours, or no answer, and the second stage is withheld.
  for (const [said, code, label] of [
    ["CEILING-OK 2h - fixture", 0, "a two-hour ceiling"],
    ["usage: emergency-reboot.cjs [--act]", 1, "a station that does not know the question"],
  ]) {
    ceiling(said, code);
    const w = install(ARGS);
    const m = (w.stdout || "").match(/<string>-c<\/string>\s*<string>([^<]*)<\/string>/);
    check(
      `${label} installs the first stage alone, and shouts`,
      w.status === 0 && !!m && m[1] === `${nodeQ} tools/factory/keep-alive.cjs --act` && /REFUSED TO ARM THE SECOND STAGE/.test(w.stdout),
      (m && m[1]) || w.stdout + w.stderr,
    );
  }
  ceiling("CEILING-OK 6h - fixture");

  const noKeep = install(["--dry-run", "--root", factory, "--report-subject", report, "--ecosystem-map", map, "--keepalive-subject", join(base, "nowhere"), "--confirm-windows-disabled"]);
  check("no keep-alive.cjs, no watchdog agent", noKeep.status === 0 && (noKeep.stdout.match(/\(lint OK\)/g) || []).length === 4 && /keepalive: no .* - not installed/.test(noKeep.stdout), noKeep.stdout);

  // A repo without a night report has no morning report - the .ps1's rule.
  const noReport = install(["--dry-run", "--root", factory, "--report-subject", join(base, "nowhere"), "--ecosystem-map", map, "--keepalive-subject", tc, "--confirm-windows-disabled"]);
  check("no night-report.cjs, no night report agent", noReport.status === 0 && (noReport.stdout.match(/\(lint OK\)/g) || []).length === 4 && /nightreport: no .* - not installed/.test(noReport.stdout), noReport.stdout);

  // A missing map is warned about, not fatal: the engine ticks the primary alone.
  const noMap = install(["--dry-run", "--root", factory, "--report-subject", report, "--ecosystem-map", join(base, "no-map.json"), "--keepalive-subject", tc, "--confirm-windows-disabled"]);
  check("a missing ecosystem map is a warning, not a refusal", noMap.status === 0 && /WARNING: no ecosystem map/.test(noMap.stdout), noMap.stdout + noMap.stderr);

  // ONE ACTIVE HOST AT A TIME.
  const bootstraps = (o) => (o.match(/would run: launchctl bootstrap \S+ \S+/g) || []).map((l) => l.replace(/.*\/(com\.refer\.factory\.\w+)\.plist$/, "$1"));
  const NOFLAG = ARGS.filter((a) => a !== "--confirm-windows-disabled");
  const nf = install(NOFLAG, { STUB_SSH: "" });
  check(
    "without --confirm-windows-disabled the heartbeat and the watchdog are rendered, linted and NOT loaded",
    (nf.stdout.match(/\(lint OK\)/g) || []).length === 5 &&
      JSON.stringify(bootstraps(nf.stdout)) === JSON.stringify(["com.refer.factory.board", "com.refer.factory.nightreport", "com.refer.factory.resume"]) &&
      /schedule: REFUSED TO LOAD/.test(nf.stdout) &&
      /keepalive: REFUSED TO LOAD/.test(nf.stdout),
    nf.stdout,
  );
  check("and the installer exits non-zero (3) after the others, naming both", nf.status === 3 && /NOT LOADED - one active host at a time:\n {2}com\.refer\.factory\.schedule[^\n]*\n {2}com\.refer\.factory\.keepalive/.test(nf.stdout), `${nf.status}\n${nf.stdout.slice(-600)}`);
  check("and the Windows box is never asked without the flag", calls("ssh").length === 0, calls("ssh").join(" | "));

  const running = install(ARGS, { STUB_SSH: "running" });
  check(
    "with the flag, a Windows twin that is still Running refuses the load anyway",
    running.status === 3 && /schedule: REFUSED TO LOAD - msi reports LivingFactory-Schedule as Running, not Disabled/.test(running.stdout) && !bootstraps(running.stdout).includes("com.refer.factory.schedule"),
    `${running.status}\n${running.stdout.slice(-900)}`,
  );
  const absent = install(ARGS, { STUB_SSH: "absent" });
  check("a Windows box with no such task lets the Mac take it over", absent.status === 0 && /msi has no LivingFactory-Schedule task/.test(absent.stdout) && bootstraps(absent.stdout).length === 5, `${absent.status}\n${absent.stdout.slice(-600)}`);
  const away = install(ARGS, { STUB_SSH: "unreachable" });
  check(
    "an unreachable Windows box is warned about and the flag is taken as the operator's word",
    away.status === 0 && /WARNING: com\.refer\.factory\.schedule: could not ask msi about LivingFactory-Schedule/.test(away.stdout) && bootstraps(away.stdout).length === 5,
    `${away.status}\n${away.stdout.slice(-600)}`,
  );
  const other = install([...ARGS, "--windows-host", "rollback-box"]);
  check("--windows-host names the box that is asked", calls("ssh").every((c) => c.includes(" rollback-box schtasks ")) && calls("ssh").length === 2 && other.status === 0, calls("ssh").join(" | "));

  // WHICH FACTORY. Without --root the installer must sit in the main checkout
  // on main - never a linked worktree, never a feature branch.
  const git = (cwd, ...a) => spawnSync("git", ["-c", "user.name=gate", "-c", "user.email=gate@invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...a], { cwd, encoding: "utf8" });
  const gitFac = join(base, "git fac");
  mkdirSync(gitFac, { recursive: true });
  cpSync(join(factory, "engine"), join(gitFac, "engine"), { recursive: true });
  git(gitFac, "init", "-q", "-b", "main");
  git(gitFac, "add", "-A");
  const made = git(gitFac, "commit", "-q", "-m", "fixture");
  const wt = join(base, "linked wt");
  git(gitFac, "worktree", "add", "-q", "-b", "side", wt);
  if (made.status !== 0 || !existsSync(join(wt, "engine/install-schedule.sh"))) {
    check("the git fixture for the factory-root guard was built", false, made.stderr);
  } else {
    const ROOTLESS = ["--dry-run", "--report-subject", report, "--ecosystem-map", map, "--keepalive-subject", tc, "--confirm-windows-disabled"];
    const onMain = install(ROOTLESS, {}, join(gitFac, "engine/install-schedule.sh"));
    check("from the main checkout on main, no --root is needed", onMain.status === 0 && onMain.stdout.includes(`factory         ${gitFac}`), `${onMain.status}\n${onMain.stderr}`);
    const fromWt = install(ROOTLESS, {}, join(wt, "engine/install-schedule.sh"));
    check("from a linked worktree it refuses", fromWt.status === 2 && /REFUSED - .* is a linked worktree of /.test(fromWt.stderr) && !/lint OK/.test(fromWt.stdout), `${fromWt.status}\n${fromWt.stderr}`);
    const named = install([...ROOTLESS, "--root", wt], {}, join(wt, "engine/install-schedule.sh"));
    check("unless the factory is named with --root", named.status === 0 && named.stdout.includes(`factory         ${wt}`), `${named.status}\n${named.stderr}`);
    git(gitFac, "checkout", "-q", "-b", "feature");
    const offMain = install(ROOTLESS, {}, join(gitFac, "engine/install-schedule.sh"));
    check("from a branch that is not main it refuses", offMain.status === 2 && /REFUSED - .* is on feature, not main/.test(offMain.stderr), `${offMain.status}\n${offMain.stderr}`);
    git(gitFac, "checkout", "-q", "--detach");
    const detached = install(ROOTLESS, {}, join(gitFac, "engine/install-schedule.sh"));
    check("and from a detached HEAD", detached.status === 2 && /on a detached HEAD, not main/.test(detached.stderr), `${detached.status}\n${detached.stderr}`);
    const unin = install(["--uninstall", "--dry-run"], {}, join(wt, "engine/install-schedule.sh"));
    check("--uninstall needs no factory, so it is not refused", unin.status === 0, `${unin.status}\n${unin.stderr}`);
  }

  // THE REAL PATH'S TIMING, against the launchctl stand-in. launchd tears a
  // job down after bootout returns; a bootstrap in that window fails with 5.
  const lib = (body, env = {}) => {
    resetStubs();
    for (const [k, v] of Object.entries(env)) writeFileSync(join(stubLog, k), String(v));
    return spawnSync("/bin/bash", ["-c", `set -euo pipefail; . ${JSON.stringify(join(REPO, "engine/install-schedule.lib.sh"))}; ${body}`], {
      encoding: "utf8",
      timeout: 60000,
      env: stubEnv({ LAUNCHD_POLL_S: "0.01", LAUNCHD_RETRY_S: "0" }),
    });
  };
  const slow = lib(`if launchd_wait_gone gui/501/x; then echo GONE; else echo STILL; fi`, { "print.left": 6 });
  check("after bootout it polls until the job is really gone", slow.stdout.trim() === "GONE" && calls("launchctl").filter((c) => c.startsWith("print")).length === 7, `${slow.stdout}${slow.stderr} ${calls("launchctl").length} calls`);
  const stuck = lib(`if launchd_wait_gone gui/501/x; then echo GONE; else echo STILL; fi`, { "print.left": 1000 });
  check("and gives up after its twenty polls, saying the job is still there", stuck.stdout.trim() === "STILL" && calls("launchctl").filter((c) => c.startsWith("print")).length === 21, `${stuck.stdout}${stuck.stderr} ${calls("launchctl").length}`);
  const flaky = lib(`if launchd_bootstrap gui/501 /x.plist gui/501/x; then echo LOADED; else echo FAILED; fi`, { "boot.fail": 2 });
  check("a bootstrap that fails with error 5 twice is retried and loads on the third", /LOADED$/.test(flaky.stdout.trim()) && calls("launchctl").filter((c) => c.startsWith("bootstrap")).length === 3 && /attempt 2 of 3: Bootstrap failed: 5/.test(flaky.stdout), flaky.stdout + flaky.stderr);
  const dead = lib(`if launchd_bootstrap gui/501 /x.plist gui/501/x; then echo LOADED; else echo "FAILED $LAUNCHD_LAST_ERROR"; fi`, { "boot.fail": 9 });
  check("three failures are reported, not retried forever, and not fatal under set -e", /FAILED attempt 3 of 3: Bootstrap failed: 5/.test(dead.stdout) && calls("launchctl").filter((c) => c.startsWith("bootstrap")).length === 3, dead.stdout + dead.stderr);

  // The Windows answer, parsed: every row must say Disabled.
  const state = (mode) => spawnSync("/bin/bash", ["-c", `. ${JSON.stringify(join(REPO, "engine/install-schedule.lib.sh"))}; windows_task_state msi LivingFactory-Schedule`], { encoding: "utf8", env: stubEnv({ STUB_SSH: mode }) }).stdout.trim();
  check("the Windows answer reads Disabled, Running, absent and unreachable apart", JSON.stringify(["disabled", "running", "absent", "unreachable"].map((m) => state(m).split("\t")[0])) === JSON.stringify(["disabled", "enabled", "absent", "unreachable"]), ["disabled", "running", "absent", "unreachable"].map(state).join(" | "));

  // The guard: a template that leaves a placeholder unrendered is refused.
  writeFileSync(join(factory, "engine/launchd/com.refer.factory.board.plist"), readFileSync(join(factory, "engine/launchd/com.refer.factory.board.plist"), "utf8").replace("<string>47390</string>", "<string>__BOGUS__</string>"));
  const bad = install(ARGS);
  check("a placeholder left unrendered is refused", bad.status !== 0 && /__BOGUS__/.test(bad.stderr), bad.stderr);

  // No resume writer, no install: the agent would fail at every logon and hold
  // both restart stations forever, which is the state it exists to end.
  const writer = join(factory, "engine/factory-resume.cjs");
  const kept = readFileSync(writer);
  rmSync(writer);
  const noWriter = install(ARGS);
  check("no resume writer, no install", noWriter.status === 2 && /no resume writer at/.test(noWriter.stderr), noWriter.stderr);
  writeFileSync(writer, kept);

  // The guard the .ps1 has: no engine, no install.
  rmSync(join(factory, "engine/schedule.cjs"));
  const noEngine = install(ARGS);
  check("no engine, no install", noEngine.status === 2 && /no engine at/.test(noEngine.stderr), noEngine.stderr);

  const un = install(["--uninstall", "--dry-run", "--root", factory]);
  check("--uninstall --dry-run names the bootouts and changes nothing", un.status === 0 && (un.stdout.match(/would run: launchctl bootout/g) || []).length === 5 && !existsSync(join(home, "Library")), un.stdout + un.stderr);
} finally {
  rmSync(base, { recursive: true, force: true });
}

// The resume writer's own self-test - every branch on stand-ins, the board
// probe against real loopback servers - because the agent above is only as
// good as the receipt it writes.
{
  const st = spawnSync(process.execPath, [join(REPO, "engine/factory-resume.cjs"), "--self-test"], { encoding: "utf8", timeout: 60000 });
  check("engine/factory-resume.cjs --self-test passes", st.status === 0 && /factory-resume self-test: all passed/.test(st.stdout), (st.stdout || "") + (st.stderr || ""));
}

console.log("");
if (!failures.length) {
  console.log("PASS - the five launchd agents render, lint and carry the heartbeat's fields; --dry-run touches nothing.");
  process.exit(0);
}
console.error(`FAIL - ${failures.length}: ${failures.join(", ")}`);
process.exit(1);
