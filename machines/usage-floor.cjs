#!/usr/bin/env node
/**
 * USAGE FLOOR - has the week's Claude allowance reached the part kept back for
 * emergencies?
 *
 * Used by intake-worker.cjs. account-budget.cjs asks whether the account is
 * refusing work NOW; this asks whether the door should stop BEFORE it gets there.
 *
 * Operator, 2026-12-23: "reserving tokens for emergencies ... so far every week
 * I've run out of tokens and left my Sundays without help." The account ran out
 * on Sun 11-29, Fri 12-11 and Sun 12-20, and its week resets on a Monday. So at
 * STOP_AT percent used the door starts nothing more until the week resets. What
 * is left is for live-service trouble, which comes through a person's thread and
 * not through this door.
 *
 * WHERE THE NUMBER COMES FROM. `claude -p "/usage"` prints what the usage page
 * shows ("Current week (all models): 15% used"). It runs no model and costs
 * nothing (measured on the Mac, 2026-12-23: $0, 0 turns). It is asked once an
 * hour and kept in tmp/usage-floor/. No sign-in token is opened here.
 *
 * --no-session-persistence IS LOAD-BEARING: account-budget.cjs reads any
 * assistant turn in the transcript store as proof the account is serving again,
 * and this must never write one.
 *
 * AN UNREADABLE NUMBER HOLDS NOTHING, as in account-budget.cjs. The hold ends by
 * itself: at the first reading after the reset, or when readings stop for
 * STALE_MS.
 *
 *   node machines/usage-floor.cjs             read now and report
 *   node machines/usage-floor.cjs --json      the same, machine-readable
 *   node machines/usage-floor.cjs --self-test fixed cases, starts nothing
 */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const STOP_AT = 80;
const REFRESH_MS = 60 * 60 * 1000;
const RETRY_MS = 15 * 60 * 1000;
const STALE_MS = 3 * 60 * 60 * 1000;
const ASK_TIMEOUT_MS = 45 * 1000;

/** The whole-week line only: a single model's week, or the session, is not the floor. */
function parseUsage(text) {
  const m = /Current week \(all models\):\s*(\d{1,3})% used(?:\s*·\s*resets ([^\n]+))?/i.exec(String(text || ""));
  if (!m || Number(m[1]) > 100) return null;
  return { percent: Number(m[1]), resets: m[2] ? m[2].trim() : null };
}

function decideFloor(reading, now) {
  if (!reading || typeof reading.percent !== "number" || !Number.isFinite(reading.at)) return { held: false, why: "the week's usage has not been read, and an unread number holds nothing" };
  if (now - reading.at > STALE_MS) return { held: false, why: `the week's usage was last read at ${new Date(reading.at).toISOString()}, too long ago to hold on` };
  const said = `${reading.percent}% of the week's Claude allowance is used`;
  if (reading.percent < STOP_AT) return { held: false, why: `${said}; ordinary work stops at ${STOP_AT}%` };
  return { held: true, why: `${said}. The rest is kept for emergencies, so nothing more starts until the week resets${reading.resets ? ` (${reading.resets})` : ""}` };
}

/** Ask the CLI. Never throws; { error } when it could not say. */
function askClaude(exe) {
  if (!exe) return { error: "claude was not found" };
  // From an empty place with no connectors: this repo's session hooks and the
  // owner's connectors have nothing to do with the question.
  const r = spawnSync(exe, ["-p", "/usage", "--output-format", "json", "--no-session-persistence", "--strict-mcp-config"], {
    cwd: os.tmpdir(),
    encoding: "utf8",
    timeout: ASK_TIMEOUT_MS,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (r.error) return { error: String(r.error.message || r.error).split("\n")[0] };
  let said;
  try {
    said = JSON.parse(r.stdout).result;
  } catch {
    return { error: `claude answered nothing readable (exit ${r.status})` };
  }
  return parseUsage(said) || { error: "claude named no weekly figure" };
}

/** @param o.ask  returns a reading or { error }; left out, only the kept reading is used */
function usageFloor({ root, now = Date.now(), ask = null, force = false }) {
  const dir = path.join(root, "tmp", "usage-floor");
  const file = path.join(dir, "reading.json");
  let kept = {};
  try {
    kept = JSON.parse(fs.readFileSync(file, "utf8")) || {};
  } catch {
    /* never read yet */
  }
  const due = !(now - kept.at < REFRESH_MS) && !(now - kept.triedAt < RETRY_MS);
  if (ask && (force || due)) {
    const got = ask();
    kept = got.error ? { ...kept, triedAt: now, error: got.error } : { percent: got.percent, resets: got.resets, at: now, triedAt: now };
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(kept, null, 2) + "\n");
      if (!got.error) fs.appendFileSync(path.join(dir, "history.jsonl"), JSON.stringify({ at: new Date(now).toISOString(), percent: got.percent, resets: got.resets }) + "\n");
    } catch {
      /* unkept: asked again next run */
    }
  }
  return {
    ...decideFloor(kept, now),
    percent: typeof kept.percent === "number" ? kept.percent : null,
    readAt: Number.isFinite(kept.at) ? new Date(kept.at).toISOString() : null,
    resets: kept.resets || null,
    stopAt: STOP_AT,
    error: kept.error || null,
  };
}

module.exports = { usageFloor, askClaude, parseUsage, decideFloor, STOP_AT };

if (require.main === module) {
  if (process.argv.includes("--self-test")) {
    let failed = 0;
    const check = (name, got, want) => {
      const ok = JSON.stringify(got) === JSON.stringify(want);
      if (!ok) failed++;
      console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `  ->  ${JSON.stringify(got)} (wanted ${JSON.stringify(want)})`}`);
    };
    const NOW = Date.parse("2026-12-23T13:00:00Z");
    // The Mac's own words, 2026-12-23.
    const SAID =
      "Current week (all models): 15% used · resets Dec 28 at 2pm (America/New_York)\nCurrent week (Fable): 3% used · resets Dec 28 at 2pm (America/New_York)";
    check("the whole-week line is read", parseUsage(SAID), { percent: 15, resets: "Dec 28 at 2pm (America/New_York)" });
    check("one model's week alone is not the floor", parseUsage("Current week (Fable): 93% used · resets Dec 28 at 2pm"), null);
    check("a run with no plan figures reads as unread", parseUsage("Estimated cost:        $0.0000"), null);
    check("a line with no reset still counts", parseUsage("Current week (all models): 81% used"), { percent: 81, resets: null });
    const at = (percent, ago = 0) => decideFloor({ percent, at: NOW - ago }, NOW).held;
    check("79% is open", at(79), false);
    check("80% is held", at(80), true);
    check("an old reading holds nothing", at(95, STALE_MS + 1), false);
    check("no reading holds nothing", decideFloor({}, NOW).held, false);

    const root = fs.mkdtempSync(path.join(os.tmpdir(), "usage-floor-"));
    let asked = 0;
    const say = (v) => () => (asked++, v);
    const run = (min, v) => usageFloor({ root, now: NOW + min * 60000, ask: v && say(v) });
    check("a first run asks, and holds at 85%", [run(0, { percent: 85, resets: null }).held, asked], [true, 1]);
    check("five minutes later it does not ask again", [run(5, { percent: 1 }).held, asked], [true, 1]);
    check("a dry run reads what is kept and never asks", [run(70, null).held, asked], [true, 1]);
    check("a failed reading keeps the last one", [run(70, { error: "x" }).held, asked], [true, 2]);
    check("and waits before trying again", [run(75, { percent: 1 }).held, asked], [true, 2]);
    check("the first reading after the reset opens the door", [run(90, { percent: 0, resets: null }).held, asked], [false, 3]);
    check("only real readings are in the history", fs.readFileSync(path.join(root, "tmp/usage-floor/history.jsonl"), "utf8").trim().split("\n").length, 2);
    fs.rmSync(root, { recursive: true, force: true });
    check("a missing claude is an error, not a crash", askClaude(null), { error: "claude was not found" });

    console.log(failed ? `\nusage-floor self-test: ${failed} FAILED` : "\nusage-floor self-test: all passed");
    process.exit(failed ? 1 : 0);
  }
  const v = usageFloor({ root: process.cwd(), ask: () => askClaude(require("./platform.cjs").findExecutable("claude")), force: true });
  console.log(process.argv.includes("--json") ? JSON.stringify(v, null, 2) : `usage-floor: ${v.held ? "HELD" : "OPEN"}  ${v.why}${v.error ? `  (last try: ${v.error})` : ""}`);
}
