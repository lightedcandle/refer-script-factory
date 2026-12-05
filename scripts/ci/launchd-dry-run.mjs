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
  const map = join(base, "ecosystem-map.json");
  writeFileSync(map, JSON.stringify({ repos: [] }) + "\n");

  const install = (args, env = {}) =>
    spawnSync("/bin/bash", [join(factory, "engine/install-schedule.sh"), ...args], {
      encoding: "utf8",
      timeout: 60000,
      env: { ...process.env, HOME: home, TMPDIR: base + "/", ...env },
    });

  console.log("launchd dry run\n");
  const r = install(["--dry-run", "--root", factory, "--report-subject", report, "--ecosystem-map", map]);
  const out = r.stdout || "";
  check("--dry-run exits 0", r.status === 0, `${r.status}\n${r.stderr}`);
  check("all three agents render and lint", (out.match(/\(lint OK\)/g) || []).length === 3, out);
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
    check("PATH carries Homebrew and the per-user bin", env.PATH === `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${home}/.local/bin`, env.PATH);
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

  // A repo without a night report has no morning report - the .ps1's rule.
  const noReport = install(["--dry-run", "--root", factory, "--report-subject", join(base, "nowhere"), "--ecosystem-map", map]);
  check("no night-report.cjs, no night report agent", noReport.status === 0 && (noReport.stdout.match(/\(lint OK\)/g) || []).length === 2 && /nightreport: no .* - not installed/.test(noReport.stdout), noReport.stdout);

  // A missing map is warned about, not fatal: the engine ticks the primary alone.
  const noMap = install(["--dry-run", "--root", factory, "--report-subject", report, "--ecosystem-map", join(base, "no-map.json")]);
  check("a missing ecosystem map is a warning, not a refusal", noMap.status === 0 && /WARNING: no ecosystem map/.test(noMap.stdout), noMap.stdout + noMap.stderr);

  // The guard: a template that leaves a placeholder unrendered is refused.
  writeFileSync(join(factory, "engine/launchd/com.refer.factory.board.plist"), readFileSync(join(factory, "engine/launchd/com.refer.factory.board.plist"), "utf8").replace("<string>47390</string>", "<string>__BOGUS__</string>"));
  const bad = install(["--dry-run", "--root", factory, "--report-subject", report, "--ecosystem-map", map]);
  check("a placeholder left unrendered is refused", bad.status !== 0 && /__BOGUS__/.test(bad.stderr), bad.stderr);

  // The guard the .ps1 has: no engine, no install.
  rmSync(join(factory, "engine/schedule.cjs"));
  const noEngine = install(["--dry-run", "--root", factory, "--report-subject", report, "--ecosystem-map", map]);
  check("no engine, no install", noEngine.status === 2 && /no engine at/.test(noEngine.stderr), noEngine.stderr);

  const un = install(["--uninstall", "--dry-run", "--root", factory]);
  check("--uninstall --dry-run names the bootouts and changes nothing", un.status === 0 && (un.stdout.match(/would run: launchctl bootout/g) || []).length === 3 && !existsSync(join(home, "Library")), un.stdout + un.stderr);
} finally {
  rmSync(base, { recursive: true, force: true });
}

console.log("");
if (!failures.length) {
  console.log("PASS - the three launchd agents render, lint and carry the heartbeat's fields; --dry-run touches nothing.");
  process.exit(0);
}
console.error(`FAIL - ${failures.length}: ${failures.join(", ")}`);
process.exit(1);
