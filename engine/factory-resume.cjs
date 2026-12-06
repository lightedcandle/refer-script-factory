#!/usr/bin/env node
/**
 * FACTORY RESUME - leave proof, at logon, that the factory came back by itself.
 *
 * The Mac twin of E:\SovereignNode\scripts\factory-resume.ps1, which the MSI's
 * Startup folder runs at every logon (sovereign-factory-resume.cmd). Telechurch's
 * tools/factory/resume-proof.cjs reads the receipt this writes, and two stations
 * gate on it: host-restart.cjs will not schedule a restart and
 * emergency-reboot.cjs will not escalate to one until a marker proves that a
 * restart of THIS boot was survived. SovereignNode is retired and the .ps1 does
 * not run on a Mac, so until this file nothing on the Mac wrote the receipt and
 * both stations held forever (PLAN-MAC-HOST-001).
 *
 * AN ENGINE FILE, NOT A MACHINE. Like the clock it knows where it lives - it
 * resolves platform.cjs as a sibling - and it is started by launchd
 * (com.refer.factory.resume, RunAtLoad) rather than by a trigger. A trigger
 * could not do this job: the schedule is one of the things being proven.
 *
 * WHAT IT PORTS, AND THE ONE THING IT CHANGES.
 *
 *   settle    45s, as the .ps1 waits, because at logon the agents are still
 *             loading and a check made into that reports a dead factory.
 *   the app   on Windows the clock needed the Claude desktop app open, so the
 *             .ps1 relaunched it and its "verified" meant "the app is up". On a
 *             Mac the clock is launchd's and needs no app, so relaunching it is
 *             a courtesy: `open -a Claude` only if it is not running, recorded
 *             in alreadyRunning / launched exactly as the .ps1 records them.
 *   verified  THE CHANGE: on a Mac it means the FACTORY came back - the
 *             schedule agent is loaded and the board answers on 127.0.0.1 as
 *             the board (its x-living-factory header) - polled for up to two
 *             minutes, the .ps1's 24 x 5s. That is the thing a restart has to
 *             survive here.
 *   receipt   {bootedAt, ranAt, alreadyRunning, launched, verified, host}, the
 *             .ps1's fields with its meanings, as BOM-less JSON at
 *             REFER_RESUME_MARKER, and a line per run in factory-resume.log
 *             beside it. `checks` is added: what verified was made of.
 *
 * IT DOES NOT OVERWRITE PROOF WITH A LATE RUN. RunAtLoad also fires when the
 * installer (re)loads the agent mid-afternoon, and a marker written then is,
 * correctly, "run by hand" to resume-proof. Overwriting a marker that already
 * proves THIS boot with that one would flip RESUMABLE to unproven until the
 * next restart and hold both stations for no reason. So a run later than the
 * logon grace leaves an existing marker from this boot alone, and says so.
 *
 *   node <factory>/engine/factory-resume.cjs                  settle, verify, write
 *   node <factory>/engine/factory-resume.cjs --settle 0       no settle
 *   node <factory>/engine/factory-resume.cjs --dry-run        print the marker; write and launch nothing
 *   node <factory>/engine/factory-resume.cjs --self-test      every branch, on injected stand-ins
 *   --port <n>             the board's port (default 47390)
 *   --schedule-label <l>   the agent proven loaded (default com.refer.factory.schedule)
 *
 * Exit 0 when verified, 1 when not, 2 on Windows (its writer is the .ps1).
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { spawnSync } = require("child_process");

const P = require(path.join(__dirname, "../machines/platform.cjs"));

const MIN = 60 * 1000;
// resume-proof.cjs's LOGON_GRACE_MIN. A marker written later than this after
// boot is "run by hand" there, so it is the line this file uses too.
const LOGON_GRACE_MS = 15 * MIN;
const MARKER = process.env.REFER_RESUME_MARKER || path.join(os.homedir(), "dev/_mac/state/factory-resume.json");

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback;
};

// ---- the probes, each replaceable in the self-test ----------------------------

const sleepMs = (ms) => {
  if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

// ps, not pgrep: measured 2026-12-05 on the Mac mini, `pgrep -x Claude` found
// nothing while /Applications/Claude.app/Contents/MacOS/Claude was running, and
// `ps -axo ucomm=` named it. An unreadable answer reads as "not running", which
// at worst asks LaunchServices to open an app that is already open - it is
// brought forward, never started twice.
const isClaudeApp = (psOut) => String(psOut || "").split("\n").some((l) => l.trim() === "Claude");
function appRunning() {
  const r = spawnSync("/bin/ps", ["-axo", "ucomm="], { encoding: "utf8", timeout: 10000, windowsHide: true });
  return r.status === 0 && isClaudeApp(r.stdout);
}

function launchApp() {
  const r = spawnSync("/usr/bin/open", ["-a", "Claude"], { encoding: "utf8", timeout: 30000, windowsHide: true });
  return r.status === 0;
}

// The board answers AS THE BOARD: the same header board-serve-check trusts.
function boardAnswers(port, timeoutMs = 3000) {
  const script = `
    const req = require("http").get({ host: "127.0.0.1", port: ${Number(port)}, path: "/stamp", timeout: ${Number(timeoutMs)} }, (res) => {
      res.resume();
      process.exit(res.headers["x-living-factory"] === "board" ? 0 : 1);
    });
    req.on("timeout", () => { req.destroy(); process.exit(1); });
    req.on("error", () => process.exit(1));`;
  // A child, so a synchronous caller can ask an asynchronous question.
  const r = spawnSync(process.execPath, ["-e", script], { timeout: timeoutMs + 5000, windowsHide: true });
  return r.status === 0;
}

const scheduleLoaded = (label) => P.launchdJob(label).loaded === true;

// ---- the pure half ------------------------------------------------------------

/**
 * Run the resume once against the probes given. Returns the marker it would
 * write and whether to write it; touches nothing itself.
 */
function resume({ now, uptimeS, settleMs, waitMs = 2 * MIN, pollMs = 5000, port, label, host, existing, probes }) {
  const bootMs = now() - uptimeS * 1000;
  probes.sleep(settleMs);

  const alreadyRunning = probes.appRunning();
  let launched = false;
  if (!alreadyRunning) launched = probes.launchApp();

  // Polled, as the .ps1 polls for the app: an agent still loading at the
  // first look is not a factory that failed to come back.
  let checks = { scheduleLoaded: false, boardAnswers: false };
  const deadline = now() + waitMs;
  for (;;) {
    checks = { scheduleLoaded: probes.scheduleLoaded(label), boardAnswers: probes.boardAnswers(port) };
    if ((checks.scheduleLoaded && checks.boardAnswers) || now() >= deadline) break;
    probes.sleep(pollMs);
  }
  const verified = checks.scheduleLoaded && checks.boardAnswers;
  const ranAtMs = now();
  const marker = {
    bootedAt: new Date(bootMs).toISOString(),
    ranAt: new Date(ranAtMs).toISOString(),
    alreadyRunning,
    launched,
    verified,
    host,
    checks: { ...checks, schedule: label, board: `127.0.0.1:${port}` },
  };

  // The late-run rule from the header.
  let write = true;
  let why = "written";
  if (ranAtMs - bootMs > LOGON_GRACE_MS && existing) {
    const eb = Date.parse(existing.bootedAt);
    if (Number.isFinite(eb) && Math.abs(eb - bootMs) < 5 * MIN) {
      write = false;
      why = `kept the marker already written for this boot - this run is ${Math.round((ranAtMs - bootMs) / MIN)}m after boot, past the ${LOGON_GRACE_MS / MIN}m logon grace, so it is not a logon and must not replace one`;
    }
  }
  return { marker, write, why };
}

/**
 * THE BOARD WINDOW AT LOGON - the Mac half of the MSI's sovereign-factory-board.cmd,
 * which opened the board in its own window at every logon (board-host.ps1 -Keep,
 * on monitor 2). The Mac had the server back at logon but no window: the operator,
 * 2026-12-06, "I remember on msi it opened in its own window". This run is the one
 * thing that already happens once per logon and already knows the board answers,
 * so it opens the window here rather than in a sixth agent.
 *
 * What changes from the MSI, and why: one window, opened once. The Mac mini has
 * one screen, not a spare monitor, so a fullscreen board kept on top would cover
 * the work - it is a normal window (platform.cjs openBoard: Chrome --app) that
 * the operator can move or close, and closing it is respected until next logon.
 *
 * Only at a logon (inside the logon grace), only when the board answered, never
 * in a dry run, and off when REFER_BOARD_WINDOW=0.
 */
function boardWindowDecision({ boardAnswers, sinceBootMs, dry, env = {} }) {
  if (dry) return { open: false, why: "dry run" };
  if (env.REFER_BOARD_WINDOW === "0") return { open: false, why: "REFER_BOARD_WINDOW=0" };
  if (!boardAnswers) return { open: false, why: "the board did not answer, so there is nothing to show" };
  if (sinceBootMs > LOGON_GRACE_MS) return { open: false, why: `not a logon (${Math.round(sinceBootMs / MIN)}m after boot) - the window opens at logon only` };
  return { open: true, why: "logon, and the board answers" };
}

function readMarker(p) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}

module.exports = { resume, readMarker, isClaudeApp, boardWindowDecision, LOGON_GRACE_MS };

// ---------------------------------------------------------------------------

if (require.main === module) {
  if (argv.includes("--self-test")) {
    let failed = 0;
    const check = (name, got, want) => {
      const ok = JSON.stringify(got) === JSON.stringify(want);
      if (!ok) failed++;
      console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `  ->  ${JSON.stringify(got)} (wanted ${JSON.stringify(want)})`}`);
    };
    const BOOT = Date.parse("2026-12-05T08:00:00Z");
    // A clock that sleeping advances, so the poll and the deadline are real.
    const run = ({ minutesAfterBoot = 1, app = true, launches = true, loadedAfter = 0, boardAfter = 0, existing = null, settleMs = 45000 }) => {
      let t = BOOT + minutesAfterBoot * MIN;
      const start = t;
      const calls = { launch: 0 };
      const r = resume({
        now: () => t,
        uptimeS: (t - BOOT) / 1000,
        settleMs,
        port: 47390,
        label: "com.refer.factory.schedule",
        host: "mini",
        existing,
        probes: {
          sleep: (ms) => (t += ms),
          appRunning: () => app,
          launchApp: () => (calls.launch++, launches),
          scheduleLoaded: () => t - start >= loadedAfter,
          boardAnswers: () => t - start >= boardAfter,
        },
      });
      return { ...r, calls };
    };

    const ok = run({});
    check("the marker carries the .ps1's fields, and what verified was made of", Object.keys(ok.marker), ["bootedAt", "ranAt", "alreadyRunning", "launched", "verified", "host", "checks"]);
    check("bootedAt is the boot, from the uptime", ok.marker.bootedAt, "2026-12-05T08:00:00.000Z");
    check("ranAt is after the 45s settle", ok.marker.ranAt, "2026-12-05T08:01:45.000Z");
    check("schedule loaded and board answering is verified", ok.marker.verified, true);
    check("an app already running is recorded and not relaunched", [ok.marker.alreadyRunning, ok.marker.launched, ok.calls.launch], [true, false, 0]);
    const off = run({ app: false });
    check("an app not running is opened, and that is recorded", [off.marker.alreadyRunning, off.marker.launched, off.calls.launch], [false, true, 1]);
    check("a failed open is recorded as not launched, and does not decide verified", [run({ app: false, launches: false }).marker.launched, run({ app: false, launches: false }).marker.verified], [false, true]);
    check("a board that comes up inside the wait still verifies", run({ boardAfter: 60000 }).marker.verified, true);
    const noSched = run({ loadedAfter: 10 * MIN });
    check("a schedule agent that never loads is not verified", [noSched.marker.verified, noSched.marker.checks.scheduleLoaded], [false, false]);
    check("and the wait is bounded, not forever", Date.parse(noSched.marker.ranAt) - BOOT <= MIN + 45000 + 2 * MIN + 5000, true);
    check("a board that never answers is not verified", run({ boardAfter: 10 * MIN }).marker.verified, false);
    check("a logon run is written", ok.write, true);
    const proof = { bootedAt: "2026-12-05T08:00:00.000Z", ranAt: "2026-12-05T08:01:45.000Z", verified: true };
    check("a late run does not replace this boot's marker", run({ minutesAfterBoot: 200, existing: proof }).write, false);
    check("a late run does replace a previous boot's marker", run({ minutesAfterBoot: 200, existing: { ...proof, bootedAt: "2026-12-01T08:00:00.000Z" } }).write, true);
    check("a late run with no marker at all writes one", run({ minutesAfterBoot: 200 }).write, true);
    check("the app is found by its exact process name", isClaudeApp("launchd\nClaude Helper\nClaude\nclaude\n"), true);
    check("a helper or the CLI is not the app", isClaudeApp("Claude Helper (GPU)\nclaude\n"), false);
    check("the live ps answer is a boolean", typeof appRunning(), "boolean");
    check("--settle 0 runs at once", run({ settleMs: 0 }).marker.ranAt, "2026-12-05T08:01:00.000Z");

    // The board window at logon.
    const bw = (o) => boardWindowDecision({ boardAnswers: true, sinceBootMs: 2 * MIN, dry: false, env: {}, ...o }).open;
    check("a logon with the board answering opens the window", bw({}), true);
    check("a board that does not answer opens nothing", bw({ boardAnswers: false }), false);
    check("a run past the logon grace (an installer reload) opens nothing", bw({ sinceBootMs: 200 * MIN }), false);
    check("a dry run opens nothing", bw({ dry: true }), false);
    check("REFER_BOARD_WINDOW=0 turns it off", bw({ env: { REFER_BOARD_WINDOW: "0" } }), false);

    // The receipt, judged by resume-proof's own rules (resume-proof.cjs judge):
    // same boot within 5 minutes, ran within the logon grace, verified === true.
    const accepts = (m, bootMs) => {
      const mb = Date.parse(m.bootedAt);
      const mr = Date.parse(m.ranAt);
      return Math.abs(mb - bootMs) < 5 * MIN && mr - mb < LOGON_GRACE_MS && m.verified === true;
    };
    check("a logon run is accepted by resume-proof's rules", accepts(ok.marker, BOOT), true);
    check("a late run is not, and is not meant to be", accepts(run({ minutesAfterBoot: 200 }).marker, BOOT), false);

    // The real board probe, against a stand-in that is and one that is not the board.
    const servers = [];
    const serve = (header) =>
      new Promise((res) => {
        const s = http.createServer((q, r) => {
          r.writeHead(200, header ? { "x-living-factory": "board" } : {});
          r.end("0");
        });
        servers.push(s);
        s.listen(0, "127.0.0.1", () => res(s.address().port));
      });
    (async () => {
      const board = await serve(true);
      const other = await serve(false);
      // The probe is a child process, so the event loop here must stay free to answer it.
      const ask = (port) =>
        new Promise((res) => {
          const { spawn } = require("child_process");
          const c = spawn(process.execPath, [__filename, "--probe-board", String(port)], { stdio: "ignore", windowsHide: true });
          c.on("exit", (code) => res(code === 0));
        });
      check("the board probe answers yes for the board", await ask(board), true);
      check("and no for something else on the port", await ask(other), false);
      for (const s of servers) s.close();
      const free = await serve(true);
      servers[servers.length - 1].close();
      await new Promise((r) => setTimeout(r, 100));
      check("and no for nothing listening", await ask(free), false);
      console.log(failed ? `\nfactory-resume self-test: ${failed} FAILED` : "\nfactory-resume self-test: all passed");
      process.exit(failed ? 1 : 0);
    })();
    return;
  }

  // Internal: the board probe on its own, so the self-test can drive the real one.
  if (argv[0] === "--probe-board") process.exit(boardAnswers(Number(argv[1])) ? 0 : 1);

  if (process.platform === "win32") {
    console.error("factory-resume: on Windows the resume is E:\\SovereignNode\\scripts\\factory-resume.ps1, run from the Startup folder. This file is the Mac's.");
    process.exit(2);
  }

  const DRY = argv.includes("--dry-run");
  const settleS = Number(opt("--settle", "45"));
  const port = Number(opt("--port", "47390"));
  const label = opt("--schedule-label", P.LAUNCHD.schedule);
  const logPath = path.join(path.dirname(MARKER), "factory-resume.log");
  const log = (msg) => {
    if (DRY) return;
    try {
      fs.mkdirSync(path.dirname(logPath), { recursive: true });
      fs.appendFileSync(logPath, `${new Date().toISOString()}  ${msg}\n`, "utf8");
    } catch {
      /* the marker is the proof; the log is only its diary */
    }
  };

  const uptimeS = os.uptime();
  log(`resume start (booted ${new Date(Date.now() - uptimeS * 1000).toISOString()})${DRY ? " DRY" : ""}`);
  const { marker, write, why } = resume({
    now: Date.now,
    uptimeS,
    settleMs: Math.max(0, settleS) * 1000,
    port,
    label,
    host: P.computerName(),
    existing: readMarker(MARKER),
    probes: {
      sleep: sleepMs,
      appRunning,
      // A dry run never opens anything.
      launchApp: DRY ? () => false : launchApp,
      scheduleLoaded: () => scheduleLoaded(label),
      boardAnswers,
    },
  });
  log(`verified: ${marker.verified} (schedule ${marker.checks.scheduleLoaded ? "loaded" : "NOT loaded"}, board ${marker.checks.boardAnswers ? "answers" : "does NOT answer"}); app ${marker.alreadyRunning ? "already running" : marker.launched ? "launched" : "not launched"}`);

  const bw = boardWindowDecision({ boardAnswers: marker.checks.boardAnswers, sinceBootMs: Date.parse(marker.ranAt) - Date.parse(marker.bootedAt), dry: DRY, env: process.env });
  if (bw.open) {
    try {
      P.openBoard(`http://127.0.0.1:${port}`);
      log("board window opened");
    } catch (err) {
      // The window is a courtesy; it never decides verified.
      log(`board window NOT opened: ${err.message}`);
    }
  } else {
    log(`board window not opened: ${bw.why}`);
  }

  if (DRY) {
    console.log(JSON.stringify({ marker, wouldWrite: write, why, boardWindow: bw, to: MARKER }, null, 2));
  } else if (write) {
    fs.mkdirSync(path.dirname(MARKER), { recursive: true });
    // writeFileSync with a string writes UTF-8 with no BOM - the trap the .ps1
    // had to route around with WriteAllText.
    fs.writeFileSync(MARKER, JSON.stringify(marker, null, 2) + "\n", "utf8");
    log(`marker written: ${MARKER}`);
    console.log(`factory-resume: ${marker.verified ? "VERIFIED" : "NOT VERIFIED"} - marker written to ${MARKER}`);
  } else {
    log(why);
    console.log(`factory-resume: ${marker.verified ? "VERIFIED" : "NOT VERIFIED"} - ${why}`);
  }
  process.exit(marker.verified ? 0 : 1);
}
