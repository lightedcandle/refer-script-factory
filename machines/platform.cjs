#!/usr/bin/env node
/**
 * PLATFORM - what the factory says to the operating system it is standing on,
 * when that operating system is not Windows.
 *
 * NOT A STATION. A library, required by the engine and by the machines that
 * touch the host (intake-worker, board-serve-check, autonomy-check,
 * screen-registry), the same way kind.cjs is required by everything that reads
 * the belt.
 *
 * WHY IT EXISTS. Until 2026-12-05 the factory had only ever run on one Windows
 * box, and every place it touched the host said so in PowerShell: where.exe to
 * find claude, Start-Process to start it, netstat | findstr for a port, schtasks
 * for the heartbeat, kiosk.ps1 for the screens. PLAN-MAC-HOST-001 moved it to a
 * Mac mini, and the Windows box stays as the rollback path - so the Windows
 * branches are not edited, not wrapped and not "unified". Each call site keeps
 * its Windows code exactly as it was and asks this file only on the other side
 * of `process.platform === "win32"`.
 *
 * ONE COPY OF THE MAC ANSWERS, for the reason kind.cjs is one copy of the
 * vocabulary: five call sites each parsing system_profiler or launchctl their
 * own way would be five behaviours inside a month.
 *
 * EVERY FUNCTION TAKES ITS PLATFORM AND ITS PROBES AS ARGUMENTS, defaulting to
 * the real ones. That is what lets the self-test below drive the darwin branches
 * on any host, Windows included, without a Mac: the platform is injected, the
 * command output is a fixture, and nothing is assumed about the machine the
 * test happens to run on.
 *
 *   node <factory>/machines/platform.cjs --self-test   drive every branch
 *   node <factory>/machines/platform.cjs --json        what this host reports
 *
 * windowsHide on every launcher, because the gate (gate-no-window.cjs) reads
 * every call in this directory, and because the rule does not care which
 * operating system a call was written for.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawn } = require("child_process");

// POSIX PATHS, ALWAYS, FOR THE MAC'S ANSWERS. Every path this file builds names
// a place on a Mac, and the self-test drives those branches on the Windows
// rollback box too - where path.join would write "\\usr\\bin\\claude" and the
// gate would go red on the one machine that has to stay green. Only the live
// self-test, which touches this host's real temp directory, uses the native
// module. Proven by the self-test itself: it re-runs every fixture with `path`
// swapped for path.win32.
const pp = path.posix;

// The one place a probe is run. Returns stdout, or throws - callers decide what
// an unreadable probe means, and none of them is allowed to read it as "empty".
const runProbe = (cmd, args, opts = {}) =>
  String(
    execFileSync(cmd, args, {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      timeout: opts.timeout || 15000,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    }),
  );

const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

// ---- commands ----------------------------------------------------------------
//
// A trigger's `run` is a string, and on Windows it is split on whitespace and
// handed to cmd.exe, which re-joins it. That stays. On a Mac there is no shell
// in the way and no reason to want one: launchd starts the engine with a PATH it
// was given, not the one a login shell builds, and a path under "Application
// Support" carries a space. So the string is tokenized the way a POSIX shell
// would quote it - single quotes literal, double quotes with backslash escapes -
// and nothing else is interpreted. No globbing, no variables, no pipes: a
// trigger that needs a pipeline needs a script.
function splitCommand(s) {
  const out = [];
  let cur = "";
  let has = false;
  let q = null;
  const str = String(s || "");
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (q === "'") {
      if (c === "'") q = null;
      else cur += c;
      continue;
    }
    if (q === '"') {
      if (c === '"') q = null;
      else if (c === "\\" && i + 1 < str.length && /["\\$`]/.test(str[i + 1])) cur += str[++i];
      else cur += c;
      continue;
    }
    if (c === "'" || c === '"') {
      q = c;
      has = true;
      continue;
    }
    if (c === "\\" && i + 1 < str.length) {
      cur += str[++i];
      has = true;
      continue;
    }
    if (/\s/.test(c)) {
      if (has) out.push(cur);
      cur = "";
      has = false;
      continue;
    }
    cur += c;
    has = true;
  }
  if (q) throw new Error(`unterminated ${q} quote in: ${str}`);
  if (has) out.push(cur);
  return out;
}

// The inverse, for building a command string another reader will split again.
// Only what needs quoting is quoted, so a plain command reads exactly as before.
const quoteArg = (a) => {
  const v = String(a);
  if (v !== "" && !/[\s'"\\$`]/.test(v)) return v;
  return `'${v.replace(/'/g, `'\\''`)}'`;
};

// WHAT TO HAND spawnSync FOR A TRIGGER'S COMMAND.
//
// win32 returns EXACTLY what engine/schedule.cjs did before this file existed:
// split on whitespace, shell on. Kept here only so the self-test can assert it
// stays that way; the engine does not even ask on Windows.
//
// Everywhere else: tokenized properly, no shell, and a bare `node` becomes the
// node that is running this - process.execPath - because launchd's PATH is not
// a login shell's and "node" there may be nothing at all, or a different node.
function spawnPlan(command, { platform = process.platform, execPath = process.execPath } = {}) {
  if (platform === "win32") {
    const [cmd, ...args] = String(command).split(/\s+/);
    return { cmd, args, shell: true };
  }
  const [cmd, ...args] = splitCommand(command);
  return { cmd: cmd === "node" ? execPath : cmd, args, shell: false };
}

// WHICH FILE A COMMAND RUNS, for the mid-edit guard. Windows keeps its regex.
// Elsewhere a path may contain spaces, so the command is tokenized first - and a
// bare path that is itself a file (the scheduler checks its own __filename) is
// taken whole rather than split at the space in "Application Support".
function scriptPathOf(command, { platform = process.platform, exists = isFile } = {}) {
  const s = String(command || "");
  if (platform === "win32") {
    const m = s.match(/(\S+\.(?:cjs|mjs|js))/);
    return m ? m[1] : null;
  }
  if (/\.(?:cjs|mjs|js)$/.test(s) && exists(s)) return s;
  let tokens;
  try {
    tokens = splitCommand(s);
  } catch {
    return null;
  }
  return tokens.find((t) => /\.(?:cjs|mjs|js)$/.test(t)) || null;
}

// ---- finding an executable without a login shell -----------------------------
//
// launchd starts jobs with PATH=/usr/bin:/bin:/usr/sbin:/sbin unless the plist
// says otherwise, and Homebrew lives in /opt/homebrew/bin on Apple Silicon. So
// PATH is read first - the plist sets it - and then the places an install puts
// things whether or not anybody told PATH: Homebrew on both architectures, and
// the per-user bins the claude installers use (~/.local/bin, ~/.claude/local).
function findExecutable(name, { platform = process.platform, env = process.env, home = os.homedir(), exists = isFile, extraDirs } = {}) {
  if (platform === "win32") return null; // Windows has its own resolution at every call site
  const extra = extraDirs || ["/opt/homebrew/bin", "/usr/local/bin", pp.join(home, ".local/bin"), pp.join(home, ".claude/local")];
  const dirs = [...String(env.PATH || "").split(":").filter(Boolean), ...extra];
  const seen = new Set();
  for (const d of dirs) {
    if (seen.has(d)) continue;
    seen.add(d);
    const p = pp.join(d, name);
    if (exists(p)) return p;
  }
  return null;
}

// ---- displays ------------------------------------------------------------------
//
// THE SAME SHAPE kiosk.ps1 -List prints - {index, x, y, width, height, primary} -
// because the board's screen buttons and screen-registry both read that shape,
// and a second numbering is the defect this factory keeps writing down.
//
// system_profiler gives no origin for a display, so x and y are LAID OUT, not
// measured: the main display at 0,0 and every other one to its right, in the
// order system_profiler lists them. Good enough to number screens and to mark
// which one a window is on in the common side-by-side desk; not a claim about
// where a screen physically sits.
function parseDisplays(doc) {
  const gpus = (doc && Array.isArray(doc.SPDisplaysDataType) && doc.SPDisplaysDataType) || [];
  const raw = [];
  for (const g of gpus) for (const d of (g && g.spdisplays_ndrvs) || []) raw.push(d);
  const dims = (d) => {
    const m = String(d._spdisplays_pixels || d.spdisplays_resolution || d._spdisplays_resolution || "").match(/(\d+)\s*x\s*(\d+)/);
    return m ? { width: Number(m[1]), height: Number(m[2]) } : { width: 0, height: 0 };
  };
  const isMain = (d) => String(d.spdisplays_main || "") === "spdisplays_yes";
  const ordered = [...raw.filter(isMain), ...raw.filter((d) => !isMain(d))];
  let x = 0;
  return ordered.map((d, i) => {
    const { width, height } = dims(d);
    const m = {
      index: i + 1,
      x,
      y: 0,
      width,
      height,
      primary: isMain(d),
      name: String(d._name || "").trim() || null,
      id: d._spdisplays_displayID != null ? String(d._spdisplays_displayID) : null,
      // AirPlay is the Mac's wireless display. It is named in the connection
      // fields when present; nothing else here is guessed from a label.
      wireless: Object.entries(d).some(([k, v]) => /connection|transport|type/i.test(k) && /airplay/i.test(String(v))),
    };
    x += width;
    return m;
  });
}

function listDisplays({ run = runProbe } = {}) {
  return parseDisplays(JSON.parse(run("/usr/sbin/system_profiler", ["SPDisplaysDataType", "-json"], { timeout: 20000 })));
}

// ---- the machine's own name ------------------------------------------------------
function computerName({ platform = process.platform, env = process.env, run = runProbe, hostname = os.hostname } = {}) {
  if (platform === "win32") return env.COMPUTERNAME || null;
  if (platform === "darwin") {
    try {
      const n = run("/usr/sbin/scutil", ["--get", "ComputerName"]).trim();
      if (n) return n;
    } catch {
      /* fall through to the hostname, which every POSIX host has */
    }
  }
  try {
    return hostname() || null;
  } catch {
    return null;
  }
}

// ---- who is listening on a port ----------------------------------------------------
//
// lsof -t prints one pid per line and nothing else; exit 1 means nobody is
// listening, which is an answer, not a failure.
function parseLsofPids(text) {
  return [...new Set(String(text || "").split(/\s+/).filter((t) => /^\d+$/.test(t)).map(Number))];
}
function listeningPids(port, { run = runProbe } = {}) {
  try {
    return parseLsofPids(run("/usr/sbin/lsof", ["-nP", `-iTCP:${Number(port)}`, "-sTCP:LISTEN", "-t"]));
  } catch (err) {
    if (err && err.status === 1) return [];
    throw err;
  }
}

// ---- is a process really there? -----------------------------------------------------
//
// kill(pid, 0) succeeds on a ZOMBIE: a child that has exited but not been
// reaped by its parent. A Node parent reaps in its event loop, and a parent
// that waits with Atomics.wait has no event loop running - so a dispatched
// agent that died in its first second was reported RUNNING after twenty
// (review of PLAN-MAC-HOST-001: /usr/bin/false read as alive, ps state Z).
// `ps -o stat= -p <pid>` names the state; a leading Z is dead, whatever the
// signal says. No line at all is no process. Unreadable is null, and the
// caller keeps its own answer.
function parsePsStat(text) {
  const t = String(text || "").trim();
  if (!t) return { exists: false, zombie: false };
  return { exists: true, zombie: /^Z/.test(t) };
}
function processState(pid, { run = runProbe } = {}) {
  try {
    return parsePsStat(run("/bin/ps", ["-o", "stat=", "-p", String(Number(pid))]));
  } catch (err) {
    // ps exits 1 when the pid names no process.
    if (err && err.status === 1) return { exists: false, zombie: false };
    return null;
  }
}
function processAlive(pid, { run = runProbe, kill = process.kill } = {}) {
  try {
    kill(pid, 0);
  } catch {
    return false;
  }
  const st = processState(pid, { run });
  return st === null ? true : st.exists && !st.zombie;
}

// ---- launchd ---------------------------------------------------------------------
//
// The Mac twin of the Windows task. `launchctl print gui/<uid>/<label>` exits
// non-zero when the job is not loaded; when it is, the first `state =` line is
// the job's own (nested blocks carry their own `state = active` further down,
// which is why the FIRST match is taken), and `last exit code` reads either a
// number - optionally followed by ": <strerror>" - or "(never exited)".
const LAUNCHD = {
  schedule: "com.refer.factory.schedule",
  board: "com.refer.factory.board",
  nightreport: "com.refer.factory.nightreport",
};

function parseLaunchctlPrint(text) {
  const t = String(text || "");
  const first = (re) => {
    const m = t.match(re);
    return m ? m[1].trim() : null;
  };
  const exitRaw = first(/^\s*last exit code = (.+)$/m);
  const lastExit = exitRaw == null ? null : /never exited/i.test(exitRaw) ? "never" : /^-?\d+/.test(exitRaw) ? Number(exitRaw.match(/^-?\d+/)[0]) : exitRaw;
  const runs = first(/^\s*runs = (\d+)$/m);
  const pid = first(/^\s*pid = (\d+)$/m);
  return {
    state: first(/^\s*state = (.+)$/m),
    lastExit,
    lastSignal: first(/^\s*last terminating signal = (.+)$/m),
    runs: runs == null ? null : Number(runs),
    pid: pid == null ? null : Number(pid),
    program: first(/^\s*program = (.+)$/m),
  };
}

function launchdJob(label, { uid = process.getuid ? process.getuid() : null, run = runProbe } = {}) {
  let out;
  try {
    out = run("/bin/launchctl", ["print", `gui/${uid}/${label}`]);
  } catch (err) {
    // Not loaded is the ordinary "absent". Anything else is unreadable, and an
    // unreadable job is never reported as a healthy one.
    const said = `${(err && err.stdout) || ""}${(err && err.stderr) || ""}`;
    if (/could not find service|bad request/i.test(said) || (err && err.status === 113)) return { label, loaded: false };
    return { label, loaded: false, unreadable: String((err && err.message) || err).split("\n")[0] };
  }
  return { label, loaded: true, ...parseLaunchctlPrint(out) };
}

// IS THIS EXIT A HEALTHY ONE FOR THE SCHEDULER? schedule.cjs exits 1 when any
// trigger it fired faulted - a STATION's fault, already on the board - and 0
// otherwise. Anything else (a crash, a missing node, launchd's 78 for a bad
// plist, 126/127 for an unrunnable program) is the heartbeat itself failing.
const schedulerExitHealthy = (lastExit) => lastExit === "never" || lastExit === 0 || lastExit === 1 || lastExit === null;

// THE HEARTBEAT'S VERDICT ON A MAC, for autonomy-check's eighth condition.
// Healthy needs all three: loaded, a healthy last exit, and a box that never
// sleeps. `scheduler` is the healthy word or null; `state` says which of the
// three failed, in words a person can act on.
function scheduleAgentVerdict(job, sleep) {
  const note = job && job.loaded ? `last exit ${job.lastExit}, runs ${job.runs == null ? "?" : job.runs}, pmset sleep ${sleep == null ? "?" : sleep}` : null;
  if (!job || job.unreadable) return { scheduler: null, state: `unreadable (${(job && job.unreadable) || "no answer"})`, note };
  if (!job.loaded) return { scheduler: null, state: "absent", note };
  if (!schedulerExitHealthy(job.lastExit)) return { scheduler: null, state: `loaded, but its last run exited ${job.lastExit}`, note };
  if (sleep !== 0)
    return {
      scheduler: null,
      state: sleep == null ? "loaded, but pmset could not say whether the Mac sleeps" : `loaded, but the Mac sleeps after ${sleep} minute(s) idle (pmset sleep ${sleep}; it must be 0 - sudo pmset -a sleep 0)`,
      note,
    };
  return { scheduler: job.state || "loaded", state: job.state || "loaded", note };
}

function kickstart(label, { uid = process.getuid ? process.getuid() : null, run = runProbe, kill = true } = {}) {
  return run("/bin/launchctl", ["kickstart", ...(kill ? ["-k"] : []), `gui/${uid}/${label}`]);
}

// ---- sleep ---------------------------------------------------------------------------
//
// `pmset -g` prints the settings in use. The line that matters is `sleep N`,
// minutes until system sleep, 0 meaning never - a tick that cannot fire while
// the box sleeps is the Windows "wake timers" caveat in a new costume. It may
// carry a note ("sleep prevented by ..."): an assertion that holds the machine
// awake only while some app is running is not a setting, so only the number
// counts. Anchored at the line start so displaysleep and disksleep never match.
function parsePmsetSleep(text) {
  const m = String(text || "").match(/^\s*sleep\s+(\d+)/m);
  return m ? Number(m[1]) : null;
}
function systemSleepMinutes({ run = runProbe } = {}) {
  return parsePmsetSleep(run("/usr/bin/pmset", ["-g"]));
}

// ---- opening the board on a screen -----------------------------------------------------
//
// Chrome as an app window when it is installed - the closest thing to the
// Windows kiosk window - and the default browser when it is not. Neither can be
// aimed at a numbered screen from out here; macOS reopens a window where that
// app last put it, which is the behaviour a person rearranging a desk expects.
const CHROME_APPS = (home) => ["/Applications/Google Chrome.app", pp.join(home, "Applications/Google Chrome.app")];
function chromeInstalled({ home = os.homedir(), exists = (p) => fs.existsSync(p) } = {}) {
  return CHROME_APPS(home).some(exists);
}
function boardOpenCommand(url, { chrome = chromeInstalled() } = {}) {
  return chrome ? { cmd: "/usr/bin/open", args: ["-na", "Google Chrome", "--args", `--app=${url}`] } : { cmd: "/usr/bin/open", args: [url] };
}
function openBoard(url, { chrome } = {}) {
  const { cmd, args } = boardOpenCommand(url, chrome === undefined ? {} : { chrome });
  const child = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => {});
  child.unref();
  return { cmd, args };
}

// ---- starting a long-lived process that outlives this one -------------------------------
//
// THE MAC HALF OF THE DISPATCH, and it is short because nothing here needs the
// four lessons the Windows half learned. There is no console to inherit or to
// be handed, no cmd.exe to cut a line at its first newline, and no
// Start-Process to re-join an argv with spaces: spawn() with an argv array
// passes every element to execve() exactly as it is.
//
// detached puts the child in its own session (setsid), so it survives this
// process AND the launchd job that started this process - launchd kills the
// job's process group when the job exits, and a detached child is not in it.
// Its stdout and stderr go to two files opened here and closed here once the
// child has its own copies, and its pid goes to the pid file the Windows
// launcher writes, so everything downstream - the survival check, claims,
// session-life - reads one shape whichever host started the agent.
//
// An 'error' listener is attached before anything else can happen: a spawn of
// a missing executable reports ENOENT as an event, and an unheard event throws
// out of the tick.
function startDetached({ exe, argv = [], cwd, logPath, errPath, pidPath, env = process.env, spawnImpl = spawn, fsImpl = fs }) {
  let out = null;
  let err = null;
  try {
    out = fsImpl.openSync(logPath, "w");
    err = fsImpl.openSync(errPath, "w");
    let failure = null;
    const child = spawnImpl(exe, argv, { cwd, env, detached: true, stdio: ["ignore", out, err], windowsHide: true });
    child.on("error", (e) => {
      failure = e;
    });
    const pid = child.pid || null;
    if (pid) {
      fsImpl.writeFileSync(pidPath, `${pid}\n`, "ascii");
      child.unref();
    }
    return { pid, error: pid ? null : failure ? failure.message : `could not start ${exe}` };
  } catch (e) {
    return { pid: null, error: String(e.message || e).split("\n")[0] };
  } finally {
    for (const fd of [out, err]) {
      if (fd == null) continue;
      try {
        fsImpl.closeSync(fd);
      } catch {
        /* already closed */
      }
    }
  }
}

module.exports = {
  splitCommand,
  quoteArg,
  spawnPlan,
  scriptPathOf,
  findExecutable,
  parseDisplays,
  listDisplays,
  computerName,
  parseLsofPids,
  listeningPids,
  LAUNCHD,
  parseLaunchctlPrint,
  launchdJob,
  schedulerExitHealthy,
  scheduleAgentVerdict,
  kickstart,
  parsePmsetSleep,
  systemSleepMinutes,
  chromeInstalled,
  boardOpenCommand,
  openBoard,
  startDetached,
  parsePsStat,
  processState,
  processAlive,
};

// ---------------------------------------------------------------------------

if (require.main === module) {
  const argv = process.argv.slice(2);

  if (argv.includes("--self-test")) {
    let failed = 0;
    let skipped = 0;
    const check = (name, got, want) => {
      const ok = JSON.stringify(got) === JSON.stringify(want);
      if (!ok) failed++;
      console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `  ->  ${JSON.stringify(got)} (wanted ${JSON.stringify(want)})`}`);
    };
    const fakeRun = (map) => (cmd, args) => {
      const key = [cmd, ...args].join(" ");
      if (!(key in map)) throw Object.assign(new Error(`unexpected probe: ${key}`), { status: 99 });
      const v = map[key];
      if (v instanceof Error) throw v;
      return v;
    };

    // commands
    check("a plain command splits on spaces", splitCommand("node a.cjs --dry"), ["node", "a.cjs", "--dry"]);
    check("single quotes keep a path with a space whole", splitCommand("node '/Users/x/Application Support/m.cjs' --arm"), ["node", "/Users/x/Application Support/m.cjs", "--arm"]);
    check("double quotes keep a path with a space whole", splitCommand('node "/a b/m.cjs"'), ["node", "/a b/m.cjs"]);
    check("an escaped quote inside double quotes survives", splitCommand('echo "say \\"hi\\""'), ["echo", 'say "hi"']);
    check("an empty quoted argument is still an argument", splitCommand("x '' y"), ["x", "", "y"]);
    check("runs of whitespace are one separator", splitCommand("  a \t b  "), ["a", "b"]);
    let threw = false;
    try {
      splitCommand("node 'unterminated");
    } catch {
      threw = true;
    }
    check("an unterminated quote is refused, not guessed", threw, true);
    check("quoteArg leaves a plain word alone", quoteArg("/opt/homebrew/bin/node"), "/opt/homebrew/bin/node");
    check("quoteArg round-trips a path with a space and a quote", splitCommand(`node ${quoteArg("/a b/it's.cjs")}`), ["node", "/a b/it's.cjs"]);

    check(
      "win32 plan is the old behaviour exactly: whitespace split, shell on",
      spawnPlan("node E:/refer-script-factory/machines/watcher.cjs --arm", { platform: "win32", execPath: "C:/node.exe" }),
      { cmd: "node", args: ["E:/refer-script-factory/machines/watcher.cjs", "--arm"], shell: true },
    );
    check(
      "darwin plan resolves bare node to the running node and turns the shell off",
      spawnPlan("node '/Users/me/dev/f s/machines/watcher.cjs' --arm", { platform: "darwin", execPath: "/opt/homebrew/bin/node" }),
      { cmd: "/opt/homebrew/bin/node", args: ["/Users/me/dev/f s/machines/watcher.cjs", "--arm"], shell: false },
    );
    check("darwin plan leaves any other program as named", spawnPlan("npm run x", { platform: "darwin", execPath: "/n" }).cmd, "npm");

    check("win32 script lookup keeps its regex", scriptPathOf("node E:/x/watcher.cjs --arm", { platform: "win32" }), "E:/x/watcher.cjs");
    check("darwin script lookup reads a quoted path with a space", scriptPathOf("node '/a b/watcher.cjs' --arm", { platform: "darwin", exists: () => false }), "/a b/watcher.cjs");
    check("darwin script lookup takes a bare existing file whole", scriptPathOf("/Users/x/Application Support/schedule.cjs", { platform: "darwin", exists: () => true }), "/Users/x/Application Support/schedule.cjs");
    check("darwin script lookup with no script says so", scriptPathOf("npm run x", { platform: "darwin", exists: () => false }), null);

    // executables
    const have = new Set(["/opt/homebrew/bin/claude", "/home/u/.local/bin/claude", "/usr/bin/claude"]);
    check(
      "PATH wins when it names the program",
      findExecutable("claude", { platform: "darwin", env: { PATH: "/usr/bin:/bin" }, home: "/home/u", exists: (p) => have.has(p) }),
      "/usr/bin/claude",
    );
    check(
      "launchd's bare PATH still finds Homebrew",
      findExecutable("claude", { platform: "darwin", env: { PATH: "/bin" }, home: "/home/u", exists: (p) => have.has(p) }),
      "/opt/homebrew/bin/claude",
    );
    check(
      "and the per-user bin after it",
      findExecutable("claude", { platform: "darwin", env: {}, home: "/home/u", exists: (p) => p === "/home/u/.local/bin/claude" }),
      "/home/u/.local/bin/claude",
    );
    check("nothing anywhere is null, not a guess", findExecutable("claude", { platform: "darwin", env: { PATH: "/bin" }, home: "/h", exists: () => false }), null);
    check("win32 is never answered here", findExecutable("claude", { platform: "win32", env: { PATH: "/bin" }, exists: () => true }), null);

    // displays
    const SP = {
      SPDisplaysDataType: [
        {
          _name: "Apple M6",
          spdisplays_ndrvs: [
            { _name: "Side TV", _spdisplays_displayID: "4", _spdisplays_pixels: "1280 x 720", spdisplays_main: "spdisplays_no" },
            { _name: "FullHD TV", _spdisplays_displayID: "3", _spdisplays_pixels: "1920 x 1080", spdisplays_main: "spdisplays_yes" },
            { _name: "Lounge", _spdisplays_displayID: "9", spdisplays_resolution: "1366 x 768 @ 60.00Hz", spdisplays_connection_type: "spdisplays_airplay" },
          ],
        },
      ],
    };
    const ds = parseDisplays(SP);
    check("the main display is screen 1, wherever it is listed", ds.map((d) => [d.index, d.name, d.primary]), [
      [1, "FullHD TV", true],
      [2, "Side TV", false],
      [3, "Lounge", false],
    ]);
    check("screens are laid out left to right from the main one", ds.map((d) => [d.x, d.y, d.width, d.height]), [
      [0, 0, 1920, 1080],
      [1920, 0, 1280, 720],
      [3200, 0, 1366, 768],
    ]);
    check("AirPlay is wireless and a cable is not", ds.map((d) => d.wireless), [false, false, true]);
    check("no displays at all is an empty list, not a throw", parseDisplays({}), []);
    check(
      "listDisplays reads system_profiler",
      listDisplays({ run: fakeRun({ "/usr/sbin/system_profiler SPDisplaysDataType -json": JSON.stringify(SP) }) }).length,
      3,
    );

    // the machine's name
    check("win32 keeps COMPUTERNAME", computerName({ platform: "win32", env: { COMPUTERNAME: "DESK" } }), "DESK");
    check("darwin asks scutil", computerName({ platform: "darwin", run: fakeRun({ "/usr/sbin/scutil --get ComputerName": "Mac mini\n" }), hostname: () => "h" }), "Mac mini");
    check(
      "darwin falls back to the hostname when scutil cannot answer",
      computerName({ platform: "darwin", run: fakeRun({ "/usr/sbin/scutil --get ComputerName": new Error("no") }), hostname: () => "mini.lan" }),
      "mini.lan",
    );

    // ports
    check("lsof pids are read one per line, deduplicated", parseLsofPids("123\n456\n123\n"), [123, 456]);
    check(
      "nobody listening is an empty list",
      listeningPids(47390, { run: fakeRun({ "/usr/sbin/lsof -nP -iTCP:47390 -sTCP:LISTEN -t": Object.assign(new Error("exit 1"), { status: 1 }) }) }),
      [],
    );
    check("somebody listening is their pid", listeningPids(47390, { run: fakeRun({ "/usr/sbin/lsof -nP -iTCP:47390 -sTCP:LISTEN -t": "8123\n" }) }), [8123]);

    // launchd
    const PRINT_RUNNING = [
      "gui/501/com.refer.factory.board = {",
      "\tactive count = 1",
      "\tpath = /Users/u/Library/LaunchAgents/com.refer.factory.board.plist",
      "\tstate = running",
      "\tprogram = /opt/homebrew/bin/node",
      "\truns = 3",
      "\tpid = 9167",
      "\tlast exit code = (never exited)",
      "\tendpoints = {",
      "\t\tstate = active",
      "\t}",
      "}",
    ].join("\n");
    const PRINT_EXITED = PRINT_RUNNING.replace("state = running", "state = not running").replace("\tpid = 9167\n", "").replace("(never exited)", "1: Operation not permitted");
    check("a running job reads its own state, not a nested one", parseLaunchctlPrint(PRINT_RUNNING).state, "running");
    check("never exited reads as never", parseLaunchctlPrint(PRINT_RUNNING).lastExit, "never");
    check("an exit with a reason reads as its number", parseLaunchctlPrint(PRINT_EXITED).lastExit, 1);
    check("runs and pid are numbers", [parseLaunchctlPrint(PRINT_RUNNING).runs, parseLaunchctlPrint(PRINT_RUNNING).pid], [3, 9167]);
    check(
      "a loaded job is loaded",
      launchdJob("com.refer.factory.board", { uid: 501, run: fakeRun({ "/bin/launchctl print gui/501/com.refer.factory.board": PRINT_RUNNING }) }).loaded,
      true,
    );
    const notThere = Object.assign(new Error("exit 113"), { status: 113, stderr: 'Bad request.\nCould not find service "x" in domain for user gui: 501\n' });
    check("an absent job is absent, not unreadable", launchdJob("x", { uid: 501, run: fakeRun({ "/bin/launchctl print gui/501/x": notThere }) }), { label: "x", loaded: false });
    const broken = Object.assign(new Error("spawn /bin/launchctl EACCES"), { status: null });
    check("an unreadable job is never loaded", launchdJob("x", { uid: 501, run: fakeRun({ "/bin/launchctl print gui/501/x": broken }) }).loaded, false);
    check("and says it was unreadable", !!launchdJob("x", { uid: 501, run: fakeRun({ "/bin/launchctl print gui/501/x": broken }) }).unreadable, true);
    check("a station fault (exit 1) is a healthy scheduler", schedulerExitHealthy(1), true);
    check("a crash is not", schedulerExitHealthy(78), false);

    // the heartbeat's verdict
    const loadedJob = { label: "s", loaded: true, state: "not running", lastExit: 0, runs: 12 };
    check("loaded, exit 0, sleep 0 is healthy", scheduleAgentVerdict(loadedJob, 0).scheduler, "not running");
    check("not loaded is absent", scheduleAgentVerdict({ label: "s", loaded: false }, 0), { scheduler: null, state: "absent", note: null });
    check("a crashed last run is not healthy", scheduleAgentVerdict({ ...loadedJob, lastExit: 78 }, 0).scheduler, null);
    check("a Mac that sleeps cannot keep the schedule", /sleeps after 10 minute/.test(scheduleAgentVerdict(loadedJob, 10).state), true);
    check("an unreadable pmset is not read as never sleeping", scheduleAgentVerdict(loadedJob, null).scheduler, null);
    check("an unreadable job is never healthy", scheduleAgentVerdict({ label: "s", loaded: false, unreadable: "EACCES" }, 0).scheduler, null);

    // sleep
    const PMSET = "System-wide power settings:\nCurrently in use:\n standby              0\n Sleep On Power Button 1\n disksleep            10\n sleep                1 (sleep prevented by powerd)\n displaysleep         10\n";
    check("sleep is read from its own line, not displaysleep or disksleep", parsePmsetSleep(PMSET), 1);
    check("sleep 0 is never", parsePmsetSleep(PMSET.replace("sleep                1 (sleep prevented by powerd)", "sleep                0")), 0);
    check("no sleep line is unknown, not never", parsePmsetSleep("nothing here"), null);

    // zombies
    check("a running process is alive", parsePsStat("S+\n"), { exists: true, zombie: false });
    check("a zombie is not", parsePsStat("Z\n"), { exists: true, zombie: true });
    check("no ps line is no process", parsePsStat(""), { exists: false, zombie: false });
    check("a signal that succeeds on a zombie is overruled by ps", processAlive(77, { kill: () => true, run: fakeRun({ "/bin/ps -o stat= -p 77": "Z+\n" }) }), false);
    check("a live process stays alive", processAlive(78, { kill: () => true, run: fakeRun({ "/bin/ps -o stat= -p 78": "Ss\n" }) }), true);
    check("a failed signal is dead without asking ps", processAlive(79, { kill: () => { throw new Error("ESRCH"); }, run: fakeRun({}) }), false);
    check("an unreadable ps keeps the signal's answer", processAlive(80, { kill: () => true, run: fakeRun({ "/bin/ps -o stat= -p 80": Object.assign(new Error("EACCES"), { status: null }) }) }), true);

    // the board window
    check("Chrome installed opens an app window", boardOpenCommand("http://127.0.0.1:47390", { chrome: true }), {
      cmd: "/usr/bin/open",
      args: ["-na", "Google Chrome", "--args", "--app=http://127.0.0.1:47390"],
    });
    check("no Chrome opens the default browser", boardOpenCommand("http://127.0.0.1:47390", { chrome: false }), { cmd: "/usr/bin/open", args: ["http://127.0.0.1:47390"] });
    check("Chrome is found in either Applications folder", chromeInstalled({ home: "/h", exists: (p) => p === "/h/Applications/Google Chrome.app" }), true);

    // the detached start, against a fake spawn: the pid file is written and both fds closed
    {
      const opened = [];
      const closed = [];
      const written = {};
      const fakeFs = {
        openSync: (p) => (opened.push(p), opened.length + 100),
        closeSync: (fd) => closed.push(fd),
        writeFileSync: (p, v) => (written[p] = v),
      };
      let seen = null;
      const fakeSpawn = (exe, args, opts) => {
        seen = { exe, args, detached: opts.detached, stdio: opts.stdio, cwd: opts.cwd };
        return { pid: 4242, on() {}, unref() {} };
      };
      const r = startDetached({ exe: "/opt/homebrew/bin/claude", argv: ["-p", "x y"], cwd: "/repo", logPath: "/l", errPath: "/e", pidPath: "/p", spawnImpl: fakeSpawn, fsImpl: fakeFs });
      check("startDetached returns the pid", r, { pid: 4242, error: null });
      check("and writes it where the Windows launcher writes it", written["/p"], "4242\n");
      check("argv travels as an array, one element each", seen.args, ["-p", "x y"]);
      check("detached, in the subject repo, stdout and stderr to their own files", [seen.detached, seen.cwd, seen.stdio], [true, "/repo", ["ignore", 101, 102]]);
      check("and both files are closed in this process", closed, [101, 102]);
      const none = startDetached({ exe: "/nope", argv: [], cwd: "/", logPath: "/l", errPath: "/e", pidPath: "/p2", spawnImpl: () => ({ pid: undefined, on() {}, unref() {} }), fsImpl: fakeFs });
      check("no pid is a failure with a reason, and no pid file", [none.pid, !!none.error, "/p2" in written], [null, true, false]);
    }

    // ...and once for real, where a real detached child cannot open a window.
    if (process.env.REFER_PLATFORM_AS_WIN32_PATH) {
      // The path.win32 re-run proves the fixtures; the live start belongs to
      // the native run, and with Windows paths it would scatter files here.
      console.log("  SKIP  the live detached start - this is the path.win32 fixture re-run");
    } else if (process.platform === "win32") {
      skipped++;
      console.log("  SKIP  the live detached start - it is the darwin dispatch path, and a detached child on Windows gets a console");
    } else {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "platform-self-test-"));
      const p = (n) => path.join(dir, n);
      const r = startDetached({
        exe: process.execPath,
        argv: ["-e", "console.log(process.argv[1]); console.error('to stderr')", "one argument with spaces"],
        cwd: dir,
        logPath: p("out.log"),
        errPath: p("err.log"),
        pidPath: p("x.pid"),
      });
      const deadline = Date.now() + 10000;
      const alive = (pid) => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      };
      while (r.pid && alive(r.pid) && processAlive(r.pid) && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      check("a real detached node started and wrote its pid file", fs.existsSync(p("x.pid")) && Number(fs.readFileSync(p("x.pid"), "utf8").trim()) === r.pid, true);
      check("an argument with spaces arrived as one argument", fs.readFileSync(p("out.log"), "utf8").trim(), "one argument with spaces");
      check("stderr went to its own file", fs.readFileSync(p("err.log"), "utf8").trim(), "to stderr");
      // A child that exits at once must read as dead even while this process
      // is blocked in Atomics.wait and cannot reap it.
      const quick = startDetached({ exe: "/usr/bin/false", argv: [], cwd: dir, logPath: p("q.log"), errPath: p("q.err"), pidPath: p("q.pid") });
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
      check("a child that exited at once is dead, not a zombie read as alive", processAlive(quick.pid), false);
      const missing = startDetached({ exe: p("no-such-program"), argv: [], cwd: dir, logPath: p("o2"), errPath: p("e2"), pidPath: p("y.pid") });
      check("a missing program is a failure with a reason and does not throw", [missing.pid, !!missing.error, fs.existsSync(p("y.pid"))], [null, true, false]);
      fs.rmSync(dir, { recursive: true, force: true });
    }

    // THE SAME FIXTURES WITH WINDOWS PATH SEMANTICS. The rollback box runs this
    // self-test in its gate, so every fixture above is run again in a child in
    // which require("path") IS path.win32 - the module the Windows box would
    // hand this file. Skipped inside that child, which is the run being proven.
    if (!process.env.REFER_PLATFORM_AS_WIN32_PATH) {
      const wrapper =
        "const M=require('module');const o=M._load;" +
        "M._load=function(r,...a){return (r==='path'||r==='node:path')?o.call(this,'path',...a).win32:o.call(this,r,...a)};" +
        `process.argv=[process.argv[0],${JSON.stringify(__filename)},'--self-test'];M._load(${JSON.stringify(__filename)},null,true);`;
      const { spawnSync } = require("child_process");
      const w = spawnSync(process.execPath, ["-e", wrapper], { encoding: "utf8", timeout: 60000, env: { ...process.env, REFER_PLATFORM_AS_WIN32_PATH: "1" }, windowsHide: true });
      const said = String(w.stdout || "");
      const won = w.status === 0 && /platform self-test: all passed/.test(said) && /ok +path is path\.win32 in this run/.test(said);
      if (!won) console.log(`      path.win32 re-run said: ${said.split("\n").filter((l) => /FAIL/.test(l)).join(" | ") || `exit ${w.status} ${String(w.stderr || "").slice(0, 400)}`}`);
      check("every fixture passes again with path as path.win32, as on the Windows box", won, true);
    } else {
      console.log(`  ${path.sep === "\\" && path.join("a", "b") === "a\\b" ? "ok  " : "FAIL"} path is path.win32 in this run`);
    }

    const tail = skipped ? ` (${skipped} NOT DRIVEN - see SKIP above)` : "";
    console.log(failed ? `\nplatform self-test: ${failed} FAILED${tail}` : `\nplatform self-test: all passed${tail}`);
    process.exit(failed ? 1 : 0);
  }

  if (argv.includes("--json")) {
    const report = { platform: process.platform, computerName: computerName() };
    if (process.platform === "darwin") {
      const safe = (fn) => {
        try {
          return fn();
        } catch (err) {
          return { unreadable: String(err.message || err).split("\n")[0] };
        }
      };
      report.claude = findExecutable("claude");
      report.displays = safe(() => listDisplays());
      report.sleepMinutes = safe(() => systemSleepMinutes());
      report.launchd = Object.fromEntries(Object.entries(LAUNCHD).map(([k, label]) => [k, safe(() => launchdJob(label))]));
      report.chrome = chromeInstalled();
    }
    console.log(JSON.stringify(report, null, 2));
    process.exit(0);
  }

  console.log("platform: a library. --self-test drives every branch; --json reports this host.");
  process.exit(0);
}
