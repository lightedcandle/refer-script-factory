/**
 * WHERE THE TRIGGER DECLARATIONS ARE, AND WHAT THE SCHEDULE STATE IS CALLED.
 *
 * UNIVERSAL. Reads the repo it is given, never its own directory.
 *
 * Operator, 2026-09-12: "Let's redefine Station to be Trigger... Clock should
 * not be used, it means just the current time or some other time to be defined.
 * Schedule means the time that has been set."
 *
 * Four machines discovered declaration files independently, each with the
 * suffix written out by hand, and three of them also read the schedule state
 * with its key written out by hand. A rename against that arrangement is four
 * chances to miss one - and a machine that finds NO triggers does not crash, it
 * cheerfully reports that everything is fine, which is the failure shape this
 * whole factory exists to remove. One reader, so the suffix and the key exist
 * once.
 *
 * BOTH NAMES ARE ACCEPTED FOR ONE RELEASE. The rename cannot land everywhere at
 * once: the Windows task that ticks the factory runs in a checkout that advances
 * on its own schedule, so for a while some trees carry `*.station.json` and
 * `clock-state.json` and others carry the new names. Drop the legacy entries
 * once no tree has them.
 */
const fs = require("fs");
const path = require("path");

const SUFFIXES = [".trigger.json", ".station.json"];
const SEARCH = ["tools", "tools/factory", "scripts", "machines"];
const STATE_FILES = ["schedule-state.json", "clock-state.json"];

// THE BOM STRIP IS LOAD-BEARING, AND THIS FILE IS THE WORST PLACE TO OMIT IT.
//
// Measured 2026-09-12: a declaration written by PowerShell 5.1 - whose
// `Out-File -Encoding utf8` writes a byte-order mark BY DEFAULT, so this is the
// ordinary way to make one on this machine - begins with U+FEFF. JSON.parse
// rejects it, the catch below returns the fallback, and the trigger becomes
// INVISIBLE. Not broken, not reported: absent. The scheduler will not run that
// station, the pulse will not expect it, and the board will not draw a row for
// it, all without a single error anywhere.
//
// That is the exact failure this file's own header was written about - four
// machines discovering declarations independently, and "a machine that finds NO
// triggers does not crash, it cheerfully reports that everything is fine". Every
// other reader in this factory already strips it. This one, the single discovery
// point for every declaration in the repo, did not.
//
// Found by accident: a fixture whose trigger was written with Out-File reported
// the default cadence instead of the declared one, and said so out loud only
// because stageLength() names where it read the number from.
function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return fallback;
  }
}

/** Every trigger declared in this repo. */
function discoverTriggers(root) {
  const found = [];
  const seen = new Set();
  for (const rel of SEARCH) {
    const dir = path.join(root, rel);
    if (!fs.existsSync(dir)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const f of entries) {
      const suffix = SUFFIXES.find((s) => f.endsWith(s));
      if (!suffix) continue;
      const d = readJson(path.join(dir, f), null);
      if (!d || !d.id) continue;
      // A tree caught mid-rename can hold both names for one trigger. Counting
      // it twice would quietly double every total computed from this list.
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      // A rhythm that declares `drivenBy` instead of `run` is EXTERNALLY DRIVEN:
      // discovered and drawn like every other one, never fired by this repo's
      // scheduler. The primordial tick is the case that forced it - it runs the
      // scheduler, so the scheduler cannot run it without recursing, and until it
      // had a declaration the rail had to borrow another trigger's row to draw it.
      // One registration pattern rather than two.
      found.push({
        ...d,
        kind: d.kind || (d.drivenBy ? "external" : "schedule"),
        external: !!d.drivenBy,
        legacyName: suffix === ".station.json",
      });
    }
  }
  return found;
}

/**
 * The schedule state, normalised. Returns { triggers: {...} } whichever file
 * and whichever key is on disk, so no caller has to know the rename happened.
 */
function readScheduleState(ctxDir) {
  for (const name of STATE_FILES) {
    const s = readJson(path.join(ctxDir, name), null);
    if (!s) continue;
    return { triggers: s.triggers || s.stations || {}, updatedAt: s.updatedAt || null, from: name };
  }
  return { triggers: {}, updatedAt: null, from: null };
}

// ---- WHAT A TRIGGER PROMISES THE BELT ---------------------------------------
//
// pulse-check and autonomy-check both ask "is the belt still being written to?"
// and judged it against EVERY declared trigger. That is only a fair question of
// a trigger that writes on every run. Most of the universal machines never
// write to the belt at all, and the rest write only when they find something
// wrong - so in a quiet repo, a belt with nothing new on it is the healthy
// answer, not a stalled one.
//
// Measured 2026-12-05, on the Mac: e2e-bridge, refer.os, jamaicaeats and
// MediaLab declare only universal machines, have never had a deposit, and the
// pulse called each of them FAULT "never deposited to" every hour; the factory
// itself had one deposit, from 2026-10-10, and read "1357h ago". That fault
// set the schedule's exit code on alternate ticks and held two autonomy
// conditions shut - all over silence that meant nothing was wrong. It had been
// on the register since 2026-09-15 ("left honest, not hidden").
//
// So each trigger has a promise:
//   every-run   a run that deposits nothing is itself the fault. Its silence
//               is judged against its interval, as before.
//   on-finding  writes only when it finds something. Silence is not news.
//   never       does not write to the belt at all.
// A declaration may state it (`"deposits": "on-finding"`). Otherwise a
// universal machine's promise comes from the table below, and ANYTHING ELSE
// IS TREATED AS every-run - an unknown still counts as expected, so a repo's
// own station is held to its interval exactly as it was.
//
// What replaces the silence test where nothing promises a deposit is the other
// half of liveness: every trigger RAN inside its own interval (lateTriggers).
// A repo whose triggers run and find nothing is quiet; one whose triggers stop
// is late. That keeps "silence is not health" - it just asks the silence that
// can actually speak.
const PROMISES = ["every-run", "on-finding", "never"];
const MACHINE_PROMISE = {
  "pulse-check": "never", // writes pulse.json, never the belt (see its header)
  "autonomy-check": "never", // writes autonomy.json
  "build-tracker": "never", // writes the board
  "session-belt": "never", // writes sessions.json
  manager: "on-finding", // a card only when the board shows something unacted-on
  watcher: "on-finding", // an annotation only when a verdict moved
  "checkout-current": "on-finding", // a card only when it refuses
  "intake-worker": "on-finding", // a record only when it dispatches
};

/** "every-run" | "on-finding" | "never" for one discovered trigger. */
function depositPromise(t) {
  if (t && PROMISES.includes(t.deposits)) return t.deposits;
  if (t && t.external) return "never"; // the tick itself writes the pulse card, not the belt
  const m = /^factory:([\w.-]+)$/.exec(String((t && t.run) || ""));
  if (m && MACHINE_PROMISE[m[1]]) return MACHINE_PROMISE[m[1]];
  return "every-run";
}

/**
 * Triggers that have not run inside twice their declared interval, read from
 * the schedule state. One definition, used by autonomy-check condition 1 and by
 * pulse-check where nothing promises a deposit.
 */
function lateTriggers(triggers, scheduleTriggers, now = Date.now()) {
  const durMs = (spec) => {
    const m = String(spec || "").match(/^(\d+(?:\.\d+)?)\s*([smhd])$/i);
    return m ? Number(m[1]) * { s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[m[2].toLowerCase()] : null;
  };
  return triggers
    .map((s) => {
      const st = (scheduleTriggers || {})[s.id] || {};
      const every = durMs(s.every);
      if (!every) return { id: s.id, bad: true, note: "no readable interval" };
      if (!st.lastRunAt) return { id: s.id, bad: true, note: "never run" };
      const over = now - st.lastRunAt > every * 2;
      return { id: s.id, bad: over, note: over ? `last run ${Math.round((now - st.lastRunAt) / 36e5)}h ago, every ${s.every}` : null };
    })
    .filter((x) => x.bad);
}

module.exports = { discoverTriggers, readScheduleState, depositPromise, lateTriggers, MACHINE_PROMISE, SUFFIXES, STATE_FILES };
