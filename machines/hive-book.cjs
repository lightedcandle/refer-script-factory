#!/usr/bin/env node
/**
 * THE HIVE BOOK - which devices use this product, and what is each running?
 *
 * UNIVERSAL MACHINE. Runs against the repo it is invoked in (process.cwd()).
 *
 * Telechurch PLAN-TELECHURCH-HIVE-001 step 2. Operator, 2026-12-06: "build a
 * telechurch hive ... a way for me to have information on all devicess
 * connected to the telechurch or used on telechurch from the companions to
 * the mobile devices for keeping data for troubleshooting etc and version
 * tracking across apps. we can even setup a screen on the script factory to
 * keep track of all the devices in the hive."
 *
 * The morning that asked for it: a church's screen opened on the laptop
 * instead of the HDMI TV, and nobody could see from outside which displays
 * that computer had or which version of the program it ran.
 *
 * WHAT IT DOES. A product keeps a book of its devices in its own database:
 * each device checks in through the product's own door and the database keeps
 * its card and how the card changed. This machine reads that book, reads what
 * "current" means from where the product publishes it, judges each device,
 * and writes ONE file the board's Hive screen draws:
 *
 *     <repo>/.claude/agent-context/hive.json
 *
 * THE REPO SAYS WHERE ITS BOOK IS, in `tools/factory/hive.source.json`:
 *
 *     {
 *       "book":    { "rpc": "hive_book", "urlEnv": ["SUPABASE_URL"], "keyEnv": ["SUPABASE_SERVICE_ROLE_KEY"] },
 *       "current": { "web":     { "url": "https://.../version.json" },
 *                    "program": { "url": "https://.../latest.yml" } },
 *       "silentAfter": "45m", "silentUntil": "6h"
 *     }
 *
 * A repo with no such file has no hive: this reports NOT APPLICABLE and exits
 * 0, which is the behaviour P13 requires of a machine whose subject is absent.
 *
 * "CURRENT" IS READ, NEVER TYPED. The published web build comes from the
 * product's own version file and the current program from its own release
 * feed, fetched each run. When one cannot be read, a device's version reads
 * UNKNOWN - never "current", and never against a number written down here.
 *
 * WHAT IS RED.
 *   behind        the device runs an older program than the release feed names
 *   went quiet    its last word said a screen was showing, and nothing has been
 *                 heard for longer than silentAfter (a showing screen says
 *                 "still here" every twenty minutes). After silentUntil it is
 *                 read as switched off, which is ordinary, and is not red.
 *   laptop panel  the church screen is open on the computer's own built-in
 *                 panel instead of a TV
 * A device that was enrolled and has never checked in is NOT red: it is
 * running a program from before the check-in existed.
 *
 * IT DEPOSITS NOTHING, and it tells nobody. The hive sees and says; a red row
 * is on the operator's own screen and nowhere else. It never writes to the
 * product, and it reads nothing from any live-updates channel: a card is what
 * the device itself said through the product's door, proven with its secret.
 *
 * THE FILE HOLDS OTHER PEOPLE'S DEVICES (and, later, members' phones by
 * name), so it must never be committed. This machine refuses to write it
 * unless git ignores the path, and says so.
 *
 *   node <factory>/machines/hive-book.cjs              read, judge, write hive.json
 *   node <factory>/machines/hive-book.cjs --json       machine-readable
 *   node <factory>/machines/hive-book.cjs --dry        compute, write nothing
 *   node <factory>/machines/hive-book.cjs --from-json <file>   the book from a file (a proof, never the schedule)
 *   node <factory>/machines/hive-book.cjs --current-json <file> "current" from a file (a proof)
 *   node <factory>/machines/hive-book.cjs --out <file>         write somewhere else (a proof)
 *   node <factory>/machines/hive-book.cjs --self-test  every judgement on fixed instants
 *
 * Exit 0: read and written, or not applicable, or the book's door is not in
 * the database yet (a waiting state, said in the file). Exit 2: no key, or
 * the output path is not ignored by git. Exit 1: the read or the write failed.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

// A byte-order mark, built from its code point so no escape and no literal sits
// in this file (the gate forbids the literal in any parsed file).
const BOM_RE = new RegExp("^" + String.fromCharCode(0xfeff));

const MS = { s: 1e3, m: 6e4, h: 36e5, d: 864e5 };
const durMs = (spec, fallback) => {
  const m = String(spec || "").match(/^(\d+(?:\.\d+)?)\s*([smhd])$/i);
  return m ? Number(m[1]) * MS[m[2].toLowerCase()] : fallback;
};

// ---------------------------------------------------------------------------
// judging - pure, so --self-test and the gate can drive every branch
// ---------------------------------------------------------------------------

/** "1.17.3" against "1.17.10": -1, 0, 1; null when either is not a version. */
function compareVersions(a, b) {
  const parts = (v) => {
    const m = String(v == null ? "" : v).trim().match(/^v?(\d+(?:\.\d+)*)/i);
    return m ? m[1].split(".").map(Number) : null;
  };
  const x = parts(a);
  const y = parts(b);
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

// ---------------------------------------------------------------------------
// reading - NOTHING IN THE BOOK IS TRUSTED
//
// The website's door rebuilds a card from known fields, but that is the door's
// promise, not the book's: the database function behind it can be called
// directly with the public key by anyone who holds an enrolled computer's
// secret, and the database checks only "an object under 8 KB". So a card is a
// stranger's text until it has passed through readCard, and a device through
// readDevice. The rule for every field: it is the type this machine expects,
// or it is the safe default. Nothing is converted with String(): a value that
// is not already text is not made into text, it is dropped.
//
// Found by review on 2026-12-06: a display's width holding markup reached the
// board's page as markup. And by the test written for it: a null in a card's
// display list stopped this machine, which would have stopped the Hive screen
// for every church at once.
// ---------------------------------------------------------------------------

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
// Control characters, built from their numbers so no literal one sits in this file.
const CTRL_RE = new RegExp("[" + String.fromCharCode(0) + "-" + String.fromCharCode(31) + String.fromCharCode(127) + "]", "g");
/** Text, or nothing. Cut to `max`, control characters out. */
const text = (v, max) => {
  if (typeof v !== "string") return null;
  const s = v.replace(CTRL_RE, " ").trim().slice(0, max);
  return s || null;
};
/** A whole number in a range, or nothing. */
const whole = (v, min, max) => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : null);
/** A display's width or height in pixels: a real number a screen can have, else 0. */
const pixels = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100000 ? Math.trunc(v) : 0);
/** A moment, as one fixed spelling, or nothing. */
const moment = (v) => {
  if (typeof v !== "string" || v.length > 40) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};
/** A version as a release names it: letters, digits, dots, plus and minus. */
const VERSION_RE = /^[0-9A-Za-z.+-]{1,32}$/;
const version = (v) => (typeof v === "string" && VERSION_RE.test(v) ? v : null);
const KINDS = ["computer", "stick", "screen", "phone", "node"];
/** The door's own words for why a card was sent (functions/api/companion-check-in.ts). */
const REASONS = ["start", "displays", "screen", "update", "error", "online", "still-here"];

/** A card as the book holds it -> a card this machine can use, or null if it is not a card. */
function readCard(raw) {
  if (!isObj(raw)) return null;
  const displays = (Array.isArray(raw.displays) ? raw.displays : [])
    .filter(isObj)
    .slice(0, 8)
    .map((d, i) => ({
      index: whole(d.index, 0, 63) ?? i,
      label: text(d.label, 80) || "",
      width: pixels(d.width),
      height: pixels(d.height),
      primary: d.primary === true,
      internal: d.internal === true,
    }));
  const s = isObj(raw.screen) ? raw.screen : {};
  const open = s.open === true;
  const u = isObj(raw.update) ? raw.update : {};
  const waiting = u.waiting === true;
  const e = isObj(raw.error) ? raw.error : {};
  const errorText = text(e.text, 300);
  return {
    program: version(raw.program),
    channel: raw.channel === "store" ? "store" : "direct",
    os: text(raw.os, 120),
    name: text(raw.name, 120),
    displays,
    screen: {
      open,
      display: open ? whole(s.display, 0, 63) : null,
      label: open ? text(s.label, 80) : null,
      internal: open && typeof s.internal === "boolean" ? s.internal : null,
      fullScreen: open && s.fullScreen === true,
    },
    update: { waiting, version: waiting ? version(u.version) : null },
    error: errorText ? { text: errorText, at: moment(e.at) } : null,
  };
}

/** A device as the book holds it -> one this machine can judge, or null if it is not a device. */
function readDevice(raw) {
  if (!isObj(raw)) return null;
  return {
    id: text(raw.id, 64),
    church: text(raw.church, 120) || "(no church)",
    kind: KINDS.includes(raw.kind) ? raw.kind : "device",
    label: text(raw.label, 120),
    screen: text(raw.screen, 120),
    card: readCard(raw.card),
    card_at: moment(raw.card_at),
    checked_in_at: moment(raw.checked_in_at),
    asked_at: moment(raw.asked_at),
    enrolled_at: moment(raw.enrolled_at),
    history: (Array.isArray(raw.history) ? raw.history : [])
      .filter(isObj)
      .slice(0, 50)
      .map((h) => ({ at: moment(h.at), reason: REASONS.includes(h.reason) ? h.reason : null, card: readCard(h.card) })),
  };
}

// A display with no name of its own (a Mac mini's monitor says "") is called by
// its place - "display 1" - so two unnamed ones can still be told apart.
const displayName = (d) => (d && d.internal === true ? "built-in panel" : (d && typeof d.label === "string" && d.label) || (d && Number.isInteger(d.index) ? `display ${d.index + 1}` : "display"));

/**
 * One device of the book -> one row of the Hive screen.
 *   device   { id, church, kind, label, screen, card, card_at, checked_in_at, asked_at, enrolled_at, history }
 *   current  { program: { ok, version }, web: { ok, appVersion, buildStamp } }
 *   opts     { now, silentAfterMs, silentUntilMs }
 */
function judgeDevice(device, current, opts) {
  // Read first: from here down every field is the type its name says, or its
  // safe default (readDevice, readCard). Reading twice changes nothing.
  const d = readDevice(device) || readDevice({});
  const card = d.card;
  const now = opts.now;
  const reds = [];
  const notes = [];

  // ---- version, against what the product itself publishes
  const have = card ? card.program : null;
  const want = current && current.program && current.program.ok === true ? version(current.program.version) : null;
  let versionState = "unknown";
  // "never" is "no version to show": no card yet, or a card whose version is
  // not a version. The page says "not reported" for both.
  if (!card || !have) versionState = "never";
  else if (card.channel === "store") versionState = "store";
  else if (have && want) {
    const c = compareVersions(have, want);
    versionState = c == null ? "unknown" : c < 0 ? "behind" : c > 0 ? "ahead" : "current";
  }
  if (versionState === "behind") reds.push(`behind: runs ${have}, current is ${want}`);
  if (versionState === "store") notes.push("Microsoft Store copy: the Store keeps it current");
  if (versionState === "ahead") notes.push(`runs ${have}, newer than the released ${want}`);
  if (versionState === "unknown") notes.push("the current release could not be read, so this version is not judged");
  if (card && !have) notes.push("its card gives no version this screen can read");

  // ---- displays, and where the church screen is
  const displays = card ? card.displays : [];
  const scr = card ? card.screen : null;
  const showing = !!(scr && scr.open === true);
  // One fact, read once: the display the card names, as its own display list
  // describes it. The card's own word for it is the fallback only when the
  // list does not hold that display - so the name on the row and the red
  // "laptop's own panel" can never disagree.
  const on = showing ? displays.find((x) => x.index === scr.display) || { internal: scr.internal, label: scr.label } : null;
  const onInternal = !!(on && on.internal === true);
  const screenOn = on ? displayName(on) : null;
  if (onInternal) {
    const tv = displays.filter((x) => !x.internal).map(displayName);
    reds.push(
      tv.length
        ? `church screen is on the laptop's own panel, with ${tv.join(" and ")} attached`
        : "church screen is on the laptop's own panel, and no TV is attached",
    );
  }

  // ---- last seen, and silence
  const seenAt = d.checked_in_at ? Date.parse(d.checked_in_at) : null;
  const quietMs = seenAt != null && Number.isFinite(seenAt) ? now - seenAt : null;
  let presence = "never";
  if (quietMs != null) {
    if (!showing) presence = "idle"; // nothing showing: it speaks only when something changes
    else if (quietMs <= opts.silentAfterMs) presence = "showing";
    else if (quietMs <= opts.silentUntilMs) presence = "quiet";
    else presence = "off";
  }
  if (presence === "quiet") reds.push("went quiet while its screen was showing");
  if (presence === "never") notes.push("has not checked in yet: its program is from before the check-in");

  // d.history is already read (readDevice): each line's card is a clean card or null.
  const history = d.history.map((h) => {
    const hc = h.card;
    const hd = hc ? hc.displays : [];
    const hs = hc && hc.screen.open ? displayName(hd.find((x) => x.index === hc.screen.display) || { internal: hc.screen.internal, label: hc.screen.label }) : null;
    return {
      at: h.at,
      reason: h.reason,
      program: hc ? hc.program : null,
      displays: hd.map(displayName),
      screenOn: hs,
      error: hc && hc.error ? hc.error.text : null,
    };
  });

  return {
    id: d.id,
    church: d.church,
    kind: d.kind,
    name: (card && card.name) || d.label || "(unnamed)",
    screenName: d.screen,
    os: card ? card.os : null,
    version: { have, current: want, state: versionState },
    update: card && card.update.waiting ? { waiting: true, version: card.update.version } : { waiting: false, version: null },
    displays: displays.map((x) => ({ name: displayName(x), width: x.width, height: x.height, primary: x.primary, internal: x.internal })),
    screenOn,
    fullScreen: showing ? scr.fullScreen === true : null,
    presence,
    seenAt: d.checked_in_at || null,
    changedAt: d.card_at || null,
    enrolledAt: d.enrolled_at || null,
    error: card && card.error && card.error.text ? { text: card.error.text, at: card.error.at || null } : null,
    reds,
    notes,
    red: reds.length > 0,
    history,
  };
}

/** The whole board file from a book and what is current. */
function judgeBook(book, current, opts) {
  // A row of the book that is not a device (a string, a null) is not judged at all.
  const devices = (Array.isArray(book) ? book : []).filter(isObj).map((d) => judgeDevice(d, current, opts));
  // Trouble first, then by church, then by name: the row he is looking for is at the top.
  devices.sort((a, b) => Number(b.red) - Number(a.red) || a.church.localeCompare(b.church) || a.name.localeCompare(b.name));
  return {
    devices,
    counts: {
      devices: devices.length,
      churches: new Set(devices.map((d) => d.church)).size,
      red: devices.filter((d) => d.red).length,
      neverCheckedIn: devices.filter((d) => d.presence === "never").length,
    },
  };
}

/** `version: 1.17.3` out of an electron-builder latest.yml. No YAML parser: one line is wanted. */
function versionFromYaml(text) {
  const m = String(text || "").match(/^version:\s*['"]?([0-9][0-9A-Za-z.+-]*)['"]?\s*$/m);
  return m ? m[1] : null;
}

module.exports = { compareVersions, readCard, readDevice, judgeDevice, judgeBook, versionFromYaml, durMs };

// ---------------------------------------------------------------------------
// self-test
// ---------------------------------------------------------------------------

function selfTest() {
  const assert = require("assert");
  const now = Date.parse("2026-12-06T16:00:00.000Z");
  const opts = { now, silentAfterMs: 45 * MS.m, silentUntilMs: 6 * MS.h };
  const current = { program: { ok: true, version: "1.17.3" }, web: { ok: true, appVersion: "V7.0.4", buildStamp: "20261206182029-d620d552" } };
  const panel = { index: 0, label: "", width: 1920, height: 1080, primary: true, internal: true };
  const tv = { index: 1, label: "FullHD TV", width: 1920, height: 1080, primary: false, internal: false };
  const card = (over = {}) => ({
    v: 1,
    program: "1.17.3",
    channel: "direct",
    os: "Windows 11 Home (10.0.26100)",
    name: "NB-LAPTOP",
    displays: [panel, tv],
    screen: { open: true, display: 1, label: "FullHD TV", internal: false, fullScreen: true },
    update: { waiting: false, version: null },
    error: null,
    ...over,
  });
  const dev = (c, minutesAgo, over = {}) => ({
    id: "d1",
    church: "New Beginning",
    kind: "computer",
    label: "NB-LAPTOP",
    card: c,
    card_at: new Date(now - 60 * MS.m).toISOString(),
    checked_in_at: minutesAgo == null ? null : new Date(now - minutesAgo * MS.m).toISOString(),
    history: [],
    ...over,
  });

  assert.strictEqual(compareVersions("1.17.2", "1.17.3"), -1);
  assert.strictEqual(compareVersions("1.17.10", "1.17.9"), 1, "numbers, not text");
  assert.strictEqual(compareVersions("v1.17.3", "1.17.3"), 0);
  assert.strictEqual(compareVersions("1.17", "1.17.0"), 0);
  assert.strictEqual(compareVersions("", "1.17.3"), null);
  assert.strictEqual(versionFromYaml("version: 1.17.3\nfiles:\n  - url: x\n"), "1.17.3");
  assert.strictEqual(versionFromYaml("files: []\n"), null);
  assert.strictEqual(durMs("45m"), 45 * MS.m);

  // Healthy: current, on the TV, heard five minutes ago.
  let r = judgeDevice(dev(card(), 5), current, opts);
  assert.strictEqual(r.red, false, "a healthy computer is not red");
  assert.strictEqual(r.version.state, "current");
  assert.strictEqual(r.screenOn, "FullHD TV");
  assert.strictEqual(r.presence, "showing");

  // New Beginning's morning: 1.17.2, two displays, the screen on the built-in panel.
  r = judgeDevice(dev(card({ program: "1.17.2", screen: { open: true, display: 0, label: "", internal: true, fullScreen: false } }), 5), current, opts);
  assert.strictEqual(r.red, true);
  assert.strictEqual(r.version.state, "behind");
  assert.strictEqual(r.screenOn, "built-in panel");
  assert.deepStrictEqual(r.displays.map((x) => x.name), ["built-in panel", "FullHD TV"]);
  assert.ok(r.reds.some((x) => /behind: runs 1\.17\.2, current is 1\.17\.3/.test(x)));
  assert.ok(r.reds.some((x) => /laptop's own panel, with FullHD TV attached/.test(x)));

  // The TV unplugged, the screen left on the panel.
  r = judgeDevice(dev(card({ displays: [panel], screen: { open: true, display: 0, label: "", internal: true, fullScreen: false } }), 5), current, opts);
  assert.ok(r.reds.some((x) => /no TV is attached/.test(x)));

  // A card whose own word disagrees with its display list (found 2026-12-06 on
  // a hand-made fixture): the list wins, so the row's name and its red agree.
  r = judgeDevice(dev(card({ displays: [panel], screen: { open: true, display: 0, label: "", internal: false, fullScreen: true } }), 5), current, opts);
  assert.strictEqual(r.screenOn, "built-in panel");
  assert.ok(r.reds.some((x) => /laptop's own panel/.test(x)), "the display list decides, not the card's second word");

  // Silence: showing + 50 minutes is red; showing + 7 hours is switched off; closed + 50 minutes is idle.
  r = judgeDevice(dev(card(), 50), current, opts);
  assert.strictEqual(r.presence, "quiet");
  assert.ok(r.red && r.reds.some((x) => /went quiet/.test(x)));
  r = judgeDevice(dev(card(), 7 * 60), current, opts);
  assert.strictEqual(r.presence, "off");
  assert.strictEqual(r.red, false, "switched off is ordinary");
  r = judgeDevice(dev(card({ screen: { open: false, display: null, label: null, internal: null, fullScreen: false } }), 50), current, opts);
  assert.strictEqual(r.presence, "idle");
  assert.strictEqual(r.red, false);
  assert.strictEqual(r.screenOn, null);

  // Enrolled, never checked in: not red, and says why.
  r = judgeDevice(dev(null, null), current, opts);
  assert.strictEqual(r.presence, "never");
  assert.strictEqual(r.version.state, "never");
  assert.strictEqual(r.red, false);
  assert.ok(r.notes.some((x) => /has not checked in yet/.test(x)));

  // The release feed could not be read: unknown, never "current", never red for version.
  r = judgeDevice(dev(card({ program: "1.0.0" }), 5), { program: { ok: false, version: null }, web: { ok: false } }, opts);
  assert.strictEqual(r.version.state, "unknown");
  assert.strictEqual(r.red, false, "an unreadable feed must not make a device behind");
  assert.ok(r.notes.some((x) => /could not be read/.test(x)));

  // The Store copy is not judged against our own feed; a development copy ahead of it is not red.
  r = judgeDevice(dev(card({ program: "1.17.1", channel: "store" }), 5), current, opts);
  assert.strictEqual(r.version.state, "store");
  assert.strictEqual(r.red, false);
  r = judgeDevice(dev(card({ program: "1.18.0" }), 5), current, opts);
  assert.strictEqual(r.version.state, "ahead");
  assert.strictEqual(r.red, false);

  // History: the earlier state stays readable with its time.
  r = judgeDevice(
    dev(card({ displays: [panel], screen: { open: true, display: 0, label: "", internal: true, fullScreen: false } }), 5, {
      history: [
        { at: "2026-12-06T15:40:00.000Z", reason: "displays", card: card({ displays: [panel], screen: { open: true, display: 0, label: "", internal: true, fullScreen: false } }) },
        { at: "2026-12-06T15:33:00.000Z", reason: "start", card: card() },
      ],
    }),
    current,
    opts,
  );
  assert.strictEqual(r.history.length, 2);
  assert.deepStrictEqual(r.history[1], { at: "2026-12-06T15:33:00.000Z", reason: "start", program: "1.17.3", displays: ["built-in panel", "FullHD TV"], screenOn: "FullHD TV", error: null });
  assert.deepStrictEqual(r.history[0].displays, ["built-in panel"]);

  // The board file: trouble first, counts honest.
  const b = judgeBook(
    [dev(card(), 5, { id: "ok", church: "Alpha" }), dev(card({ program: "1.17.2" }), 5, { id: "behind", church: "Zion" }), dev(null, null, { id: "never", church: "Beta" })],
    current,
    opts,
  );
  assert.deepStrictEqual(b.devices.map((x) => x.id), ["behind", "ok", "never"]);
  assert.deepStrictEqual(b.counts, { devices: 3, churches: 3, red: 1, neverCheckedIn: 1 });
  assert.deepStrictEqual(judgeBook(null, current, opts).counts, { devices: 0, churches: 0, red: 0, neverCheckedIn: 0 });

  // ---- A HOSTILE CARD (review finding, 2026-12-06). The website's door cleans
  // a card, but the database function behind it can be called directly with
  // the public key by anyone holding an enrolled computer's secret, and the
  // database only checks "an object under 8 KB". So the door's cleaning is not
  // a guarantee here: every field of a card is a stranger's until this machine
  // has made it the type it expects, and the page escapes what it is given
  // whatever this machine did. A card with markup in a display's width ran on
  // the board before this test existed.
  {
    const { renderHivePage } = require("../engine/hive-page.cjs");
    const IMG = (n) => `<img src=x onerror=alert(${n})>`;
    const TAG = (n) => `"><script>alert(${n})</script>`;
    const ATTR = (n) => `' onmouseover='alert(${n})`;
    const allHostile = () => ({
      v: IMG(1),
      program: IMG(2),
      channel: TAG(3),
      os: TAG(4),
      name: IMG(5),
      displays: [
        { index: IMG(6), label: TAG(7), width: IMG(8), height: IMG(9), x: IMG(10), y: IMG(11), primary: IMG(12), internal: IMG(13) },
        { index: 1, label: ATTR(14), width: TAG(15), height: ATTR(16), primary: "yes", internal: 0 },
        IMG(17),
        null,
        7,
      ],
      screen: { open: true, display: IMG(18), label: IMG(19), internal: IMG(20), fullScreen: IMG(21) },
      update: { waiting: true, version: IMG(22) },
      error: { text: TAG(23), at: IMG(24) },
    });
    const hostile = [
      // Every field a string of markup.
      {
        id: IMG(25),
        church: IMG(26),
        kind: IMG(27),
        label: IMG(28),
        screen: TAG(29),
        card: allHostile(),
        card_at: IMG(30),
        checked_in_at: new Date(now - 5 * MS.m).toISOString(),
        asked_at: IMG(31),
        enrolled_at: IMG(32),
        history: [{ at: IMG(33), reason: IMG(34), card: allHostile() }, { at: "2026-12-06T15:33:00.000Z", reason: ATTR(35), card: { ...allHostile(), program: "1.17.2" } }, IMG(36), null],
      },
      // The right keys holding the wrong kinds of thing.
      {
        id: "wrong-kinds",
        church: { toString: IMG(37) },
        kind: ["computer"],
        label: 42,
        screen: { name: IMG(38) },
        card: { program: { v: IMG(39) }, os: [IMG(40)], name: 7, displays: IMG(41), screen: [IMG(42)], update: IMG(43), error: IMG(44), channel: 1 },
        card_at: 12,
        checked_in_at: { at: IMG(45) },
        enrolled_at: [],
        history: IMG(46),
      },
      // A width that is a number, but not one a screen can have.
      { id: "odd-numbers", church: "Odd", kind: "computer", card: { program: "1.17.3", displays: [{ index: -3, label: "TV", width: 1e99, height: -5, primary: 1, internal: "true" }, { index: 2.5, width: 1920.7, height: "1080" }], screen: { open: "true", display: 0 } }, checked_in_at: new Date(now).toISOString(), history: [] },
      // Not a card at all.
      { id: "array-card", church: "Arr", kind: "computer", card: [IMG(47)], history: [] },
      { id: "string-card", church: "Str", kind: "computer", card: IMG(48), history: [] },
      IMG(49),
      null,
    ];
    const wrong = [];
    const unsafe = (html, where) => {
      if (/<img/i.test(html)) wrong.push(`${where}: an <img> reached the page`);
      const scripts = (html.match(/<script/gi) || []).length;
      if (scripts !== 1) wrong.push(`${where}: ${scripts} <script> tags on the page, its own is 1`);
      if (html.includes(`"><script>`)) wrong.push(`${where}: a quote-breaking tag reached the page`);
      if (html.includes(`' onmouseover='`)) wrong.push(`${where}: an attribute-breaking quote reached the page`);
    };

    // (a) through the machine, as the board file is really made: judged, written as JSON, read back, drawn.
    let judged = null;
    let html = "";
    try {
      judged = JSON.parse(JSON.stringify(judgeBook(hostile, current, opts)));
      html = renderHivePage({ repoId: "telechurch", repoName: "Telechurch", now, hive: { at: new Date(now).toISOString(), ready: true, current, silentAfter: "45m", silentUntil: "6h", source: "a proof", ...judged } });
    } catch (e) {
      wrong.push(`a hostile card took the machine or the page down: ${e && e.message}`);
    }
    if (judged) {
      unsafe(html, "judged book");
      for (const row of judged.devices) {
        for (const key of ["church", "kind", "name"]) if (typeof row[key] !== "string") wrong.push(`${row.id}: ${key} is not text`);
        for (const key of ["os", "screenName", "screenOn", "seenAt", "changedAt", "enrolledAt"]) if (row[key] !== null && typeof row[key] !== "string") wrong.push(`${row.id}: ${key} is neither text nor empty`);
        if (row.version.have !== null && !/^[0-9A-Za-z.+-]{1,32}$/.test(row.version.have)) wrong.push(`${row.id}: version is not a version`);
        for (const x of row.displays) {
          if (typeof x.name !== "string") wrong.push(`${row.id}: a display's name is not text`);
          for (const key of ["width", "height"]) if (!Number.isInteger(x[key]) || x[key] < 0 || x[key] > 100000) wrong.push(`${row.id}: a display's ${key} is ${JSON.stringify(x[key])}, not a size`);
          for (const key of ["primary", "internal"]) if (typeof x[key] !== "boolean") wrong.push(`${row.id}: a display's ${key} is not yes or no`);
        }
        if (typeof row.update.waiting !== "boolean") wrong.push(`${row.id}: update.waiting is not yes or no`);
        if (row.error && typeof row.error.text !== "string") wrong.push(`${row.id}: the error is not text`);
        for (const h of row.history) {
          if (typeof h.reason !== "string" && h.reason !== null) wrong.push(`${row.id}: a history reason is not text`);
          if (!Array.isArray(h.displays) || h.displays.some((n) => typeof n !== "string")) wrong.push(`${row.id}: a history line's displays are not names`);
        }
      }
    }

    // (b) straight into the page, as if the board file itself had been tampered with:
    // the page escapes what it is given, whatever wrote the file.
    try {
      const raw = renderHivePage({
        repoId: `a'b</script>${IMG(60)}`,
        repoName: IMG(61),
        now,
        hasBlueprint: true,
        hive: {
          at: IMG(62),
          ready: true,
          source: IMG(63),
          silentAfter: IMG(64),
          silentUntil: TAG(65),
          current: { program: { ok: true, version: IMG(66) }, web: { ok: false, error: TAG(67), appVersion: IMG(68), buildStamp: IMG(69) } },
          counts: { devices: IMG(70), churches: IMG(71), red: IMG(72) },
          devices: [
            {
              id: IMG(73),
              church: IMG(74),
              kind: "constructor",
              name: TAG(75),
              os: IMG(76),
              version: { have: IMG(77), current: IMG(78), state: "behind" },
              update: { waiting: true, version: IMG(79) },
              displays: [{ name: IMG(80), width: IMG(81), height: IMG(82) }],
              screenOn: IMG(83),
              screenName: IMG(84),
              presence: "constructor",
              seenAt: IMG(85),
              changedAt: IMG(86),
              enrolledAt: IMG(87),
              error: { text: TAG(88), at: IMG(89) },
              reds: [IMG(90)],
              notes: [TAG(91)],
              red: IMG(92),
              history: [{ at: IMG(93), reason: "update", program: IMG(94), displays: [IMG(95)], screenOn: IMG(96), error: IMG(97) }, { at: IMG(98), reason: "__proto__", program: IMG(99), displays: IMG(100), screenOn: null, error: null }],
            },
            { church: "wrong kinds", displays: IMG(101), history: IMG(102), reds: IMG(103), notes: 7, version: IMG(104), update: IMG(105), error: IMG(106) },
            // Valid JSON that String() cannot print: it must come out as nothing, not as a crash.
            { church: { toString: IMG(108) }, name: { toString: IMG(109) }, os: { valueOf: IMG(110) }, displays: [{ name: { toString: IMG(111) }, width: 1920, height: 1080 }] },
            IMG(107),
            null,
          ],
        },
      });
      unsafe(raw, "tampered board file");
      if (/native code/.test(raw)) wrong.push("tampered board file: a word like 'constructor' was looked up as a label and printed a function");
    } catch (e) {
      wrong.push(`a tampered board file took the page down: ${e && e.message}`);
    }
    assert.deepStrictEqual(wrong, [], "a hostile card must reach the page as harmless text");
  }

  // ---- the run itself, on throwaway repos: no network, no database.
  const os = require("os");
  const run = (cwd, args) => spawnSync(process.execPath, [__filename, ...args], { cwd, encoding: "utf8", windowsHide: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hive-book-"));
  try {
    // A repo that declares no hive: not applicable, exit 0, nothing written.
    const bare = path.join(tmp, "bare");
    fs.mkdirSync(bare, { recursive: true });
    let p = run(bare, ["--json"]);
    assert.strictEqual(p.status, 0, p.stderr);
    assert.strictEqual(JSON.parse(p.stdout).applicable, false);
    assert.ok(!fs.existsSync(path.join(bare, ".claude/agent-context/hive.json")), "not applicable must write nothing");

    // A repo that declares one. The book and "current" come from files, as a proof run does.
    const repo = path.join(tmp, "repo");
    fs.mkdirSync(path.join(repo, "tools/factory"), { recursive: true });
    fs.writeFileSync(path.join(repo, "tools/factory/hive.source.json"), JSON.stringify({ book: { rpc: "hive_book" }, current: {}, silentAfter: "45m", silentUntil: "6h" }));
    const bookFile = path.join(tmp, "book.json");
    const currentFile = path.join(tmp, "current.json");
    fs.writeFileSync(bookFile, JSON.stringify([dev(card({ program: "1.17.2" }), 0, { checked_in_at: new Date().toISOString() })]));
    fs.writeFileSync(currentFile, JSON.stringify(current));
    const proof = ["--from-json", bookFile, "--current-json", currentFile];
    const out = path.join(repo, ".claude/agent-context/hive.json");

    const git = (args) => spawnSync("git", args, { cwd: repo, encoding: "utf8", windowsHide: true });
    if (git(["init", "-q"]).status === 0) {
      // Not ignored: REFUSED, exit 2, nothing written - the file holds churches' devices.
      p = run(repo, [...proof, "--json"]);
      assert.strictEqual(p.status, 2, "an unignored hive.json must be refused");
      assert.ok(/REFUSED/.test(p.stderr));
      assert.ok(!fs.existsSync(out), "a refused run must write nothing");
      fs.writeFileSync(path.join(repo, ".gitignore"), ".claude/agent-context/hive.json\n");
    }

    // --dry computes and writes nothing.
    p = run(repo, [...proof, "--dry", "--json"]);
    assert.strictEqual(p.status, 0, p.stderr);
    assert.strictEqual(JSON.parse(p.stdout).counts.red, 1);
    assert.ok(!fs.existsSync(out), "--dry must write nothing");

    // The real run writes the file the board reads.
    p = run(repo, proof);
    assert.strictEqual(p.status, 0, p.stderr);
    const written = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.strictEqual(written.ready, true);
    assert.strictEqual(written.devices[0].version.state, "behind");
    assert.ok(/a proof, not the live book/.test(written.source));

    // No key for the live book: exit 2, and it says nothing was read.
    p = spawnSync(process.execPath, [__filename, "--dry", "--current-json", currentFile], { cwd: repo, encoding: "utf8", windowsHide: true, env: { PATH: process.env.PATH } });
    assert.strictEqual(p.status, 2, "no key must be exit 2");
    assert.ok(/Nothing was read/.test(p.stderr));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log("hive-book self-test: all passed");
}

// ---------------------------------------------------------------------------
// the run
// ---------------------------------------------------------------------------

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : null;
}

/** The shared checkout: this root, or the one a linked worktree hangs off. Keys live there. */
function mainRoot(start) {
  const dotGit = path.join(start, ".git");
  try {
    if (fs.statSync(dotGit).isDirectory()) return start;
    const m = fs.readFileSync(dotGit, "utf8").match(/gitdir:\s*(.+)\s*$/m);
    if (m) {
      const gitdir = path.resolve(start, m[1].trim()).replace(/\\/g, "/");
      const idx = gitdir.lastIndexOf("/.git/");
      if (idx > 0) return gitdir.slice(0, idx);
    }
  } catch {
    /* not a checkout this can read */
  }
  return start;
}

function envOf(root, files) {
  const out = {};
  for (const base of [root, mainRoot(root)]) {
    for (const f of files) {
      const p = path.join(base, f);
      if (!fs.existsSync(p)) continue;
      for (const line of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
        if (m && !out[m[1]]) out[m[1]] = m[2].replace(/^["']|["']$/g, "").trim();
      }
    }
  }
  return out;
}

async function fetchText(url, ms) {
  const sep = url.includes("?") ? "&" : "?";
  // Cache-busted: "current" read from a cached copy is yesterday's current.
  const res = await fetch(`${url}${sep}cb=${Date.now()}`, { signal: AbortSignal.timeout(ms), headers: { "cache-control": "no-cache" } });
  if (!res.ok) throw new Error(`answered ${res.status}`);
  return res.text();
}

async function readCurrent(decl, ms) {
  const out = { web: { ok: false, url: null, appVersion: null, buildStamp: null, error: null }, program: { ok: false, url: null, version: null, error: null } };
  const web = decl && decl.web && decl.web.url;
  const program = decl && decl.program && decl.program.url;
  out.web.url = web || null;
  out.program.url = program || null;
  if (web) {
    try {
      // A file fetched from the web is read like the book: text, or nothing.
      const j = JSON.parse(await fetchText(web, ms));
      out.web.appVersion = isObj(j) ? text(j.appVersion, 40) : null;
      out.web.buildStamp = isObj(j) ? text(j.buildStamp, 60) : null;
      out.web.ok = !!(out.web.appVersion || out.web.buildStamp);
      if (!out.web.ok) out.web.error = "the version file names no build";
    } catch (e) {
      out.web.error = String((e && e.message) || e);
    }
  } else out.web.error = "the repo declares no published build";
  if (program) {
    try {
      out.program.version = versionFromYaml(await fetchText(program, ms));
      out.program.ok = !!out.program.version;
      if (!out.program.ok) out.program.error = "the release feed names no version";
    } catch (e) {
      out.program.error = String((e && e.message) || e);
    }
  } else out.program.error = "the repo declares no program release feed";
  return out;
}

async function main() {
  const ROOT = process.cwd();
  const argv = process.argv.slice(2);
  const JSON_OUT = argv.includes("--json");
  const DRY = argv.includes("--dry");
  const DECL = path.join(ROOT, "tools/factory/hive.source.json");
  const OUT = arg("--out") ? path.resolve(arg("--out")) : path.join(ROOT, ".claude/agent-context/hive.json");
  const repo = path.basename(mainRoot(ROOT));
  const at = new Date().toISOString();

  const finish = (result, code) => {
    if (!DRY && result.applicable !== false && code !== 2) {
      try {
        fs.mkdirSync(path.dirname(OUT), { recursive: true });
        fs.writeFileSync(OUT, JSON.stringify(result, null, 2) + "\n", "utf8");
      } catch (e) {
        console.error(`hive-book: could not write ${OUT}: ${e.message}`);
        process.exit(1);
      }
    }
    if (JSON_OUT) console.log(JSON.stringify(result, null, 2));
    else {
      const c = result.counts || {};
      console.log(
        result.applicable === false
          ? `hive-book: NOT APPLICABLE - ${result.note}`
          : `hive-book: ${result.ready ? `${c.devices} device(s) in ${c.churches} church(es), ${c.red} red, ${c.neverCheckedIn} never checked in` : `NOT READY - ${result.note}`}${DRY ? " (dry: nothing written)" : ""}`,
      );
    }
    process.exit(code);
  };

  if (!fs.existsSync(DECL)) {
    return finish({ at, repo, applicable: false, note: "this repo declares no hive (tools/factory/hive.source.json)" }, 0);
  }
  let decl;
  try {
    decl = JSON.parse(fs.readFileSync(DECL, "utf8").replace(BOM_RE, ""));
  } catch (e) {
    console.error(`hive-book: tools/factory/hive.source.json does not parse: ${e.message}`);
    process.exit(1);
  }

  // The file holds other people's devices. Never write it where git would take it.
  if (!DRY && !arg("--out")) {
    const ig = spawnSync("git", ["check-ignore", "-q", OUT], { cwd: ROOT, windowsHide: true });
    if (ig.status === 1) {
      console.error(`hive-book: REFUSED - ${path.relative(ROOT, OUT)} is not ignored by git, and it holds churches' devices. Add it to .gitignore.`);
      process.exit(2);
    }
  }

  const opts = { now: Date.now(), silentAfterMs: durMs(decl.silentAfter, 45 * MS.m), silentUntilMs: durMs(decl.silentUntil, 6 * MS.h) };
  const base = { at, repo, applicable: true, silentAfter: decl.silentAfter || "45m", silentUntil: decl.silentUntil || "6h" };

  let current;
  if (arg("--current-json")) current = JSON.parse(fs.readFileSync(arg("--current-json"), "utf8"));
  else current = await readCurrent(decl.current, 8000);

  // ---- the book
  let book = null;
  let source = null;
  if (arg("--from-json")) {
    book = JSON.parse(fs.readFileSync(arg("--from-json"), "utf8"));
    source = `file ${path.basename(arg("--from-json"))} (a proof, not the live book)`;
  } else {
    const b = decl.book || {};
    const env = { ...envOf(ROOT, b.envFiles || [".env.master"]), ...process.env };
    const pick = (names) => (names || []).map((n) => env[n]).find((v) => v && String(v).trim());
    const url = String(pick(b.urlEnv) || "").replace(/\/+$/, "");
    const key = pick(b.keyEnv);
    if (!b.rpc || !url || !key) {
      console.error("hive-book: no database address or key for the book (tools/factory/hive.source.json names where they are read from). Nothing was read.");
      process.exit(2);
    }
    let res;
    try {
      res = await fetch(`${url}/rest/v1/rpc/${encodeURIComponent(b.rpc)}`, {
        method: "POST",
        headers: { apikey: key, Authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify(b.args || {}),
        signal: AbortSignal.timeout(15000),
      });
    } catch (e) {
      console.error(`hive-book: the database did not answer: ${(e && e.message) || e}`);
      process.exit(1);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      if (res.status === 404 && /PGRST202/.test(text)) {
        // The door is not in the database yet. A waiting state, written down so the screen can say it.
        return finish(
          { ...base, ready: false, note: "The book is not in the database yet: its database change has been written and is waiting to be run.", current, counts: { devices: 0, churches: 0, red: 0, neverCheckedIn: 0 }, devices: [] },
          0,
        );
      }
      console.error(`hive-book: the database answered ${res.status}: ${text.slice(0, 200)}`);
      process.exit(1);
    }
    book = await res.json();
    source = `${b.rpc} (the live book)`;
  }

  const judged = judgeBook(book, current, opts);
  return finish({ ...base, ready: true, source, current, ...judged }, 0);
}

if (require.main === module) {
  if (process.argv.includes("--self-test")) selfTest();
  else
    main().catch((e) => {
      console.error(`hive-book: ${(e && e.stack) || e}`);
      process.exit(1);
    });
}
