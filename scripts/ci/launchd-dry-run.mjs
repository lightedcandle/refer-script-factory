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
 * Not a Mac: SKIP, exit 0. plutil and launchctl exist nowhere else, and the
 * Windows box's heartbeat is engine/install-schedule.ps1, which this does not
 * touch.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, cpSync } from "node:fs";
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

  const install = (args, env = {}) =>
    spawnSync("/bin/bash", [join(factory, "engine/install-schedule.sh"), ...args], {
      encoding: "utf8",
      timeout: 60000,
      env: { ...process.env, HOME: home, TMPDIR: base + "/", ...env },
    });

  console.log("launchd dry run\n");
  const ARGS = ["--dry-run", "--root", factory, "--report-subject", report, "--ecosystem-map", map, "--keepalive-subject", tc];
  const r = install(ARGS);
  const out = r.stdout || "";
  check("--dry-run exits 0", r.status === 0, `${r.status}\n${r.stderr}`);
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

  const noKeep = install(["--dry-run", "--root", factory, "--report-subject", report, "--ecosystem-map", map, "--keepalive-subject", join(base, "nowhere")]);
  check("no keep-alive.cjs, no watchdog agent", noKeep.status === 0 && (noKeep.stdout.match(/\(lint OK\)/g) || []).length === 4 && /keepalive: no .* - not installed/.test(noKeep.stdout), noKeep.stdout);

  // A repo without a night report has no morning report - the .ps1's rule.
  const noReport = install(["--dry-run", "--root", factory, "--report-subject", join(base, "nowhere"), "--ecosystem-map", map, "--keepalive-subject", tc]);
  check("no night-report.cjs, no night report agent", noReport.status === 0 && (noReport.stdout.match(/\(lint OK\)/g) || []).length === 4 && /nightreport: no .* - not installed/.test(noReport.stdout), noReport.stdout);

  // A missing map is warned about, not fatal: the engine ticks the primary alone.
  const noMap = install(["--dry-run", "--root", factory, "--report-subject", report, "--ecosystem-map", join(base, "no-map.json"), "--keepalive-subject", tc]);
  check("a missing ecosystem map is a warning, not a refusal", noMap.status === 0 && /WARNING: no ecosystem map/.test(noMap.stdout), noMap.stdout + noMap.stderr);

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
