#!/usr/bin/env node
/**
 * THE MONITOR SNAPSHOT - the whole factory at a glance, for the operator's phone.
 *
 * UNIVERSAL MACHINE. Runs against the repo it is invoked in (process.cwd()):
 * that repo says WHERE the snapshot goes. What the snapshot SAYS is read from
 * every active repo in the ecosystem map, because the phone shows one factory,
 * not one repo (Telechurch, the Script Factory and Jamaica Eats side by side).
 *
 * I13S2, 2026-12-11. Operator, 2026-12-10 5:42 PM ET, grading the first phone
 * board: the phone is a MONITOR "for at-a-glance understanding" - a stock
 * ticker, a GPS route, a wall of security cameras - visually dense, and not
 * mainly a place to take actions. 10:18 PM the same night, of the v3 design:
 * "Yes i love this live information layout better."
 *
 * The phone cannot reach the Mac, so the Mac pushes. Every minute the board
 * server (engine/serve-tracker.cjs) runs this with --push --by board, and the
 * five-minute clock runs it with --by clock as the backstop, so a dead board
 * server shows on the phone as "the board stopped" and not as silence.
 *
 * WHAT IT READS, all on this host, all read-only:
 *   each repo's belt            .claude/agent-context/findings.jsonl  (kind.cjs decides what is open)
 *   each repo's clock state     .claude/agent-context/schedule-state.json
 *   the checker's receipts      .claude/agent-context/aperture-receipts.jsonl (whichever repo keeps them)
 *   who is working a card       session-life.cjs (a transcript written lately, or a lease)
 *
 * WHERE IT GOES. The repo declares its sink in tools/factory/monitor.source.json:
 *
 *     { "table": "factory_monitor_now", "envFiles": [".env.master"],
 *       "urlEnv": ["SUPABASE_URL"], "keyEnv": ["SUPABASE_SERVICE_ROLE_KEY"] }
 *
 * One row, slot 'now', written over each minute (never a new row per minute,
 * so it cannot grow). The key is read from the shared checkout's env file on
 * the operator's own machine, as hive-book reads it, and goes nowhere but the
 * database's own address. A repo with no such file has no monitor feed: --push
 * reports NOT APPLICABLE and exits 0 (P13).
 *
 * WHAT IS IN IT (version 1) - counts and short titles, never evidence text,
 * never a path on this machine, never anything shaped like a key:
 *   ticker    on the belt, building, done today, merged today, went live, stuck
 *   hours     belt steps per hour for the last 24 hours, and yesterday's to the same minute
 *   stations  how many pieces sit at In, Sorted, Build, Check, Merge, Live
 *   route     up to eight pieces of work and where each is on that road
 *   repos     one tile per repo
 *   lights    the clocks that matter most, each on time / late / failing
 *   feed      the newest fifteen things that happened
 *
 *   node machines/monitor-snapshot.cjs                print the snapshot
 *   node machines/monitor-snapshot.cjs --push [--by board|clock]
 *   node machines/monitor-snapshot.cjs --self-test
 *
 * WHAT IT DOES NOT PROVE: that the phone shows it (the page says how old the
 * snapshot is, and goes red when it is old), or that "went live" means a
 * person saw it - it means a follow clock ran cleanly after the merge
 * (Telechurch), or the merge itself (the Script Factory, where saving is
 * deploying). Jamaica Eats asks before every deploy, so it never counts live.
 */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = process.cwd();
const KIND = require("./kind.cjs");
const LIFE = (() => {
  try {
    return require("./session-life.cjs");
  } catch {
    return null;
  }
})();

const HOUR = 3600 * 1000;
const MIN = 60 * 1000;
const ZONE = "America/New_York";
const BOM = /^\uFEFF/;

// ---- small readers -----------------------------------------------------------

const readJson = (p, d = null) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8").replace(BOM, ""));
  } catch {
    return d;
  }
};
const readLines = (p) => {
  try {
    return fs
      .readFileSync(p, "utf8")
      .replace(BOM, "")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
};
const at = (r) => Date.parse((r && (r.run || r.at)) || "") || 0;

// A line on a phone, never a paragraph and never a credential.
const SECRETISH = /(sk|rk)_(live|test)_|whsec_|eyJ[A-Za-z0-9_-]{20,}\.|service_role|\/Users\/|[A-Z]:[\\/]/;
function short(s, n = 70) {
  let t = String(s || "")
    .replace(/\s+/g, " ")
    .replace(/[`*_]/g, "")
    .trim();
  if (SECRETISH.test(t)) t = t.replace(/\S*(sk|rk)_(live|test)_\S*|\S*whsec_\S*|eyJ\S*|\/Users\/\S*|[A-Z]:[\\/]\S*/g, "…");
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
}

/** Midnight in Atlanta, as an instant, for the day holding `now`. */
function dayStart(now, zone = ZONE) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(now))
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  const offset = asUtc - Math.floor(now / 1000) * 1000; // zone ahead of UTC by this much
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day) - offset;
}

// ---- which repos ----------------------------------------------------------------

function mapPath(env = process.env) {
  return [env.REFER_ECOSYSTEM_MAP, path.join(os.homedir(), "dev/e2e-bridge/governance/ecosystem-map.json"), "E:/e2e-bridge/governance/ecosystem-map.json"]
    .filter(Boolean)
    .find((p) => fs.existsSync(p)) || null;
}

const NICE = { telechurch: "Telechurch", "refer-script-factory": "Script Factory", "jamaica-eats": "Jamaica Eats" };
// How a merge reaches people, per repo (CLAUDE.md of each): Telechurch follows
// main by its clocks, the factory is live when saved, Jamaica Eats asks first.
const PUBLISH = { telechurch: "clock", "refer-script-factory": "merge", "jamaica-eats": "asks" };
// A receipt names its repository by slug; the map names it by id.
const SLUG_TO_ID = { "telechurch-e2e": "telechurch", "refer-script-factory": "refer-script-factory", jamaicaeats: "jamaica-eats" };

function subjects(env = process.env) {
  const out = [];
  const mp = mapPath(env);
  const map = mp ? readJson(mp, {}) : {};
  for (const r of (map && map.repos) || []) {
    if (!r || !r.repo_id || !r.path || r.status !== "active") continue;
    if (!fs.existsSync(path.join(r.path, ".claude/agent-context/findings.jsonl"))) continue;
    out.push({ id: String(r.repo_id), name: NICE[r.repo_id] || String(r.name || r.repo_id), root: r.path });
  }
  if (!out.some((s) => path.resolve(s.root) === path.resolve(ROOT))) {
    const base = path.basename(ROOT);
    const id = Object.keys(NICE).find((k) => base.toLowerCase().includes(k.split("-")[0])) || base;
    out.unshift({ id, name: NICE[id] || base, root: ROOT });
  }
  return out;
}

// A receipt names its repository by slug; one that names none was written by
// the checker of the repo whose folder keeps the receipts (r.home).
function receiptRepo(r) {
  const low = String(String(r.repo || "").split("/").pop() || "").toLowerCase();
  if (!low) return r.home || "";
  return SLUG_TO_ID[low] || Object.entries(SLUG_TO_ID).find(([k]) => low.startsWith(k.split("-")[0]))?.[1] || low;
}

// ---- the lights: the clocks a glance needs ----------------------------------------

const LIGHTS = [
  ["pages-follow", "Screens clock"],
  ["edge-follow", "Server clock"],
  ["pr-check", "Checker"],
  ["intent-drain", "Intent door"],
  ["owner-texts", "Text line"],
  ["pulse", "Belt pulse"],
  ["error-rate", "Error watch"],
];

// WHAT A LIGHT MEANS (I6S15, operator 2026-12-11: "Edit the board and
// indicators so it doesn't give you the wrong impression"):
//   ok        ran on time and finished cleanly
//   findings  ran on time and reported things to do (exit 1, no crash): amber
//   retrying  broke once - one hiccup is not a failure: amber
//   failing   broke twice or more in a row, or did not run at all: red
//   late      has not run for well past its interval: amber
// Red means broken, never "has a backlog". The engine records lastOutcome and
// faultStreak; a clock state written before it did is read from its exit code
// (1 = findings, anything else = failing).
function clockState(s, now) {
  if (!s || !s.lastRunAt) return { state: "never", ago: null };
  const every = Number(s.intervalMs) || 5 * MIN;
  const ago = now - Number(s.lastRunAt);
  const said = s.lastSaid ? String(s.lastSaid) : null;
  const outcome = s.lastOutcome || (s.lastExit == null ? "broken" : s.lastExit === 0 ? "ok" : s.lastExit === 1 ? "findings" : "broken");
  const streak = s.lastOutcome ? Number(s.faultStreak) || 0 : outcome === "broken" ? 2 : 0;
  if (outcome === "broken") return { state: streak >= 2 ? "failing" : "retrying", ago, said };
  if (ago > every * 2.5 + 10 * MIN) return { state: "late", ago, said };
  return { state: outcome === "findings" ? "findings" : "ok", ago, said };
}

// ---- the snapshot ----------------------------------------------------------------

/**
 * Pure: everything the phone shows, from what was read. `repos` is
 * [{id, name, records, schedule}], `receipts` the checker's lines,
 * `alive(session, root)` says whether a card's worker is still on it.
 */
function buildSnapshot({ repos, receipts = [], now = Date.now(), alive = () => false, by = "print", board = null, perRepo = true }) {
  const today = dayStart(now);
  const yStart = dayStart(today - 12 * HOUR);
  const hours = Array.from({ length: 24 }, () => 0);
  const hourStart = Math.floor(now / HOUR) * HOUR;
  let stepsToday = 0;
  let stepsYesterdaySoFar = 0;
  const route = [];
  const feed = [];
  const tiles = [];
  // toSort: open decisions the factory raised. Under his working agreement
  // (2026-12-10) Claude sorts them and only what is genuinely his reaches him,
  // so they are NOT "waiting on you". waitingOnYou keeps the same number for
  // readers written before this; new readers show toSort.
  const ticker = { onBelt: 0, newToday: 0, building: 0, doneToday: 0, doneYesterdaySoFar: 0, mergedToday: 0, liveToday: 0, stuck: 0, waitingOnYou: 0, toSort: 0 };
  const stations = { in: 0, sorted: 0, build: 0, check: 0, merge: 0, live: 0 };
  const clocks = { total: 0, late: 0, failing: 0, findings: 0, retrying: 0 };
  const lights = new Map();
  const followRanAt = {};

  for (const repo of repos) {
    const records = repo.records || [];
    const IX = KIND.beltIndex(records);
    const trig = (repo.schedule && (repo.schedule.triggers || repo.schedule.stations)) || {};
    let lastStep = 0;

    for (const r of records) {
      const t = at(r);
      if (t > lastStep) lastStep = t;
      if (t >= today && t <= now) stepsToday++;
      if (t >= yStart && t < yStart + (now - today)) stepsYesterdaySoFar++;
      const h = Math.floor((hourStart - Math.floor(t / HOUR) * HOUR) / HOUR);
      if (h >= 0 && h < 24) hours[23 - h]++;
    }

    // Who holds each card: the newest dispatch stamp naming it.
    const dispatchFor = new Map();
    for (const r of records) if (r.subject && r.dispatch && r.dispatch.session) dispatchFor.set(String(r.subject), r.dispatch);

    const contracts = records.filter((r) => IX.isOpenContract(r));
    const deposits = records.filter((r) => IX.isAwaitingTriage(r));
    const decisions = records.filter((r) => IX.isOpenDecision(r));
    let building = 0;
    let sorted = 0;
    let stuckWork = 0;
    for (const c of contracts) {
      const d = dispatchFor.get(String(c.id));
      const live = d ? !!alive(d.session, repo.root) : false;
      if (live) building++;
      else sorted++;
      if (d && !live && now - (Date.parse(d.at || "") || 0) < 3 * 24 * HOUR) stuckWork++;
      route.push({ title: short(c.title || c.claim || c.subject, 48), repo: repo.id, station: live ? "build" : "sorted", flag: d && !live ? "stuck" : "ok", t: d ? Date.parse(d.at || "") || at(c) : at(c), weight: live ? 4 : 1 });
    }
    for (const dp of deposits.slice(-3)) route.push({ title: short(dp.title || dp.claim || dp.subject, 48), repo: repo.id, station: "in", flag: "ok", t: at(dp), weight: 0 });

    // Done: a closer written today names a record that is now finished.
    const closedToday = new Set();
    const closedYesterday = new Set();
    for (const r of records) {
      if (!IX.isCloser(r)) continue;
      const t = at(r);
      if (t >= today && t <= now) closedToday.add(String(r.subject));
      else if (t >= yStart && t < yStart + (now - today)) closedYesterday.add(String(r.subject));
    }
    const newToday = contracts.filter((c) => at(c) >= today).length;

    ticker.onBelt += contracts.length;
    ticker.newToday += newToday;
    ticker.building += building;
    ticker.doneToday += closedToday.size;
    ticker.doneYesterdaySoFar += closedYesterday.size;
    ticker.waitingOnYou += decisions.length;
    ticker.toSort += decisions.length;
    stations.in += deposits.length;
    stations.sorted += sorted;
    stations.build += building;

    // Clocks.
    for (const [id, s] of Object.entries(trig)) {
      const st = clockState(s, now);
      clocks.total++;
      if (st.state === "late") clocks.late++;
      if (st.state === "failing") clocks.failing++;
      if (st.state === "findings") clocks.findings++;
      if (st.state === "retrying") clocks.retrying++;
      const want = LIGHTS.find(([lid]) => lid === id);
      if (want && !lights.has(id)) lights.set(id, { id, name: want[1], state: st.state, agoMin: st.ago == null ? null : Math.round(st.ago / MIN), ...(st.state !== "ok" && st.said ? { said: short(st.said, 90) } : {}) });
      if ((id === "pages-follow" || id === "edge-follow") && s && s.lastRunAt && !s.lastExit) followRanAt[repo.id] = Math.max(followRanAt[repo.id] || 0, Number(s.lastRunAt));
    }
    ticker.stuck += stuckWork;

    // Newest things, as a phone line each.
    for (const r of records.slice(-40)) {
      const t = at(r);
      if (!t) continue;
      let tag = null;
      let text = r.title || r.claim || r.subject;
      if (IX.isCloser(r)) {
        tag = "DONE";
        text = `${r.subject}`;
        const closed = records.find((x) => String(x.id) === String(r.subject));
        if (closed) text = closed.title || closed.claim || r.subject;
      } else if (r.dispatch) {
        tag = "BUILD";
        text = `${r.dispatch.label || r.subject} taken up`;
      } else if (IX.isAnnotation(r)) continue;
      else {
        const k = IX.kindOf(r);
        tag = k === "contract" ? "IN" : k === "decision" ? "YOURS" : k === "note" ? "NOTE" : "FOUND";
      }
      feed.push({ t, tag, repo: repo.id, text: short(text, 80) });
    }

    tiles.push({ id: repo.id, name: repo.name, open: contracts.length, building, doneToday: closedToday.size, stepsLastHour: records.filter((r) => now - at(r) < HOUR).length, lastStepMin: lastStep ? Math.round((now - lastStep) / MIN) : null, mergedToday: 0, liveToday: 0, publish: PUBLISH[repo.id] || "asks" });
  }

  // The checker's receipts: what is in line, what merged, what went live.
  // Every receipt is also a step on the chart (I13S2, 2026-12-11): the chart
  // read the belt alone, and a belt reset that morning blanked 22 hours of a
  // working factory. The checker's own record keeps the day honest.
  const latestByPr = new Map();
  for (const r of receipts) {
    const t = at(r);
    if (t >= today && t <= now) stepsToday++;
    if (t >= yStart && t < yStart + (now - today)) stepsYesterdaySoFar++;
    const h = Math.floor((hourStart - Math.floor(t / HOUR) * HOUR) / HOUR);
    if (h >= 0 && h < 24) hours[23 - h]++;
    const key = `${receiptRepo(r)}#${r.pr}`;
    const prev = latestByPr.get(key);
    if (!prev || t >= at(prev)) latestByPr.set(key, r);
  }
  for (const r of latestByPr.values()) {
    const t = at(r);
    const repoId = receiptRepo(r);
    const tile = tiles.find((x) => x.id === repoId);
    const merged = /^merged/.test(String(r.merge || ""));
    const label = short(`${r.lineage ? "" : ""}${r.title || `#${r.pr}`}`, 48);
    if (merged && t >= today) {
      const how = PUBLISH[repoId] || "asks";
      const live = how === "merge" || (how === "clock" && (followRanAt[repoId] || 0) > t);
      ticker.mergedToday++;
      stations.merge += live ? 0 : 1;
      if (live) {
        ticker.liveToday++;
        stations.live++;
      }
      if (tile) {
        tile.mergedToday++;
        if (live) tile.liveToday++;
      }
      route.push({ title: label, repo: repoId, station: live ? "live" : "merge", flag: "ok", t, weight: live ? 2 : 3 });
      feed.push({ t, tag: "MERGE", repo: repoId, text: short(r.title || `#${r.pr}`, 80) });
    } else if (!merged && now - t < 24 * HOUR) {
      const failed = r.verdict === "failure" || r.verdict === "error";
      stations.check++;
      route.push({ title: label, repo: repoId, station: "check", flag: failed ? "stuck" : "ok", t, weight: 5 });
      feed.push({ t, tag: failed ? "CHECK ✗" : "CHECK", repo: repoId, text: short(r.title || `#${r.pr}`, 80) });
    }
  }

  // Eight pieces: those moving first (being checked, being built), then the
  // newest landing, then the newest waiting. Newest first inside each.
  route.sort((a, b) => b.weight - a.weight || b.t - a.t);
  const seen = new Set();
  const pieces = [];
  for (const p of route) {
    const k = `${p.repo}:${p.title}`;
    if (seen.has(k)) continue;
    seen.add(k);
    pieces.push({ title: p.title, repo: p.repo, station: p.station, flag: p.flag });
    if (pieces.length >= 8) break;
  }

  // A tile per repo with something to show (open work, a merge today, or a
  // step this week), busiest first, at most six: a phone row holds three.
  const shown = tiles
    .filter((x) => x.open || x.building || x.mergedToday || (x.lastStepMin != null && x.lastStepMin < 7 * 24 * 60))
    .sort((a, b) => b.building - a.building || b.mergedToday - a.mergedToday || b.open - a.open)
    .slice(0, 6);
  feed.sort((a, b) => b.t - a.t);
  const lightList = LIGHTS.map(([id, name]) => lights.get(id) || { id, name, state: "absent", agoMin: null });
  lightList.push(board ? { id: "board", name: "Mac board", state: "ok", agoMin: Math.round((now - board.since) / MIN) } : { id: "board", name: "Mac board", state: by === "clock" ? "late" : "absent", agoMin: null });

  // ONE REPO AT A TIME (I13S2, operator 2026-12-11: "some type of a drop down,
  // so that I know what I'm looking at, if I'm looking at all boards or ...
  // the telechurch board"). The same picture for each repo that has a tile, so
  // the phone can switch without asking the Mac again. Clocks stay whole.
  const byRepo = {};
  if (perRepo && repos.length > 1) {
    for (const tile of shown) {
      const repo = repos.find((x) => x.id === tile.id);
      if (!repo) continue;
      const one = buildSnapshot({ repos: [repo], receipts: receipts.filter((r) => receiptRepo(r) === repo.id), now, alive, by, board, perRepo: false });
      byRepo[repo.id] = { ticker: one.ticker, steps: one.steps, stations: one.stations, route: one.route, feed: one.feed.slice(0, 10), clocks: one.clocks };
    }
  }

  return {
    v: 1,
    at: new Date(now).toISOString(),
    by,
    host: os.platform() === "darwin" ? "Mac" : os.platform() === "win32" ? "Windows" : os.platform(),
    zone: ZONE,
    ticker,
    steps: { today: stepsToday, yesterdaySoFar: stepsYesterdaySoFar, hours, hourEndsAt: new Date(hourStart + HOUR).toISOString() },
    stations,
    route: pieces,
    repos: shown,
    clocks,
    lights: lightList,
    feed: feed.slice(0, 15).map((f) => ({ at: new Date(f.t).toISOString(), tag: f.tag, repo: f.repo, text: f.text })),
    byRepo,
  };
}

/** Reads this host and builds. */
function snapshotHere({ by = "print", now = Date.now(), env = process.env } = {}) {
  const subs = subjects(env);
  const repos = subs.map((s) => ({ ...s, records: readLines(path.join(s.root, ".claude/agent-context/findings.jsonl")), schedule: readJson(path.join(s.root, ".claude/agent-context/schedule-state.json"), {}) }));
  const receipts = [];
  for (const s of subs) receipts.push(...readLines(path.join(s.root, ".claude/agent-context/aperture-receipts.jsonl")).filter((r) => now - at(r) < 36 * HOUR).map((r) => ({ ...r, home: s.id })));
  const aliveCache = new Map();
  const alive = (session, root) => {
    if (!LIFE) return false;
    const k = `${root}|${session}`;
    if (!aliveCache.has(k)) {
      let v = false;
      try {
        const life = LIFE.sessionLife(session, root, 30 * MIN);
        v = !!(life && life.alive);
      } catch {
        v = false;
      }
      aliveCache.set(k, v);
    }
    return aliveCache.get(k);
  };
  const since = Number(env.MONITOR_BOARD_SINCE) || 0;
  return buildSnapshot({ repos, receipts, now, alive, by, board: by === "board" && since ? { since } : null });
}

// ---- the push ------------------------------------------------------------------

function envOf(root, files) {
  const out = {};
  const bases = [root];
  try {
    const g = fs.readFileSync(path.join(root, ".git"), "utf8").match(/gitdir:\s*(.+)\s*$/m);
    if (g) {
      const gd = path.resolve(root, g[1].trim()).replace(/\\/g, "/");
      const i = gd.lastIndexOf("/.git/");
      if (i > 0) bases.push(gd.slice(0, i));
    }
  } catch {
    /* a real .git folder, or none: root is the shared checkout */
  }
  for (const base of bases)
    for (const f of files) {
      const p = path.join(base, f);
      if (!fs.existsSync(p)) continue;
      for (const line of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
        if (m && !out[m[1]]) out[m[1]] = m[2].replace(/^["']|["']$/g, "").trim();
      }
    }
  return out;
}

async function push(snapshot, root = ROOT) {
  const decl = readJson(path.join(root, "tools/factory/monitor.source.json"));
  if (!decl) return { status: "not-applicable", why: `${path.basename(root)} declares no monitor feed (tools/factory/monitor.source.json)` };
  const env = { ...envOf(root, decl.envFiles || [".env.master"]), ...process.env };
  const url = String((decl.urlEnv || ["SUPABASE_URL"]).map((k) => env[k]).find(Boolean) || "").replace(/\/+$/, "");
  const key = (decl.keyEnv || ["SUPABASE_SERVICE_ROLE_KEY"]).map((k) => env[k]).find(Boolean);
  if (!url || !key) return { status: "no-keys", why: "no database address or service key on this host" };
  const body = JSON.stringify(snapshot);
  if (SECRETISH.test(body.replace(/"(at|hourEndsAt)":"[^"]*"/g, ""))) return { status: "refused", why: "the snapshot carried something shaped like a key or a machine path; nothing was sent" };
  const res = await fetch(`${url}/rest/v1/${decl.table || "factory_monitor_now"}?on_conflict=slot`, {
    method: "POST",
    headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json", prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ slot: "now", snapshot, pushed_at: snapshot.at, pushed_by: snapshot.by, host: snapshot.host }),
    signal: AbortSignal.timeout(20000),
  });
  if (res.status === 404 || res.status === 400) return { status: "no-table", why: `the database has no ${decl.table || "factory_monitor_now"} yet (HTTP ${res.status})` };
  if (!res.ok) return { status: "failed", why: `HTTP ${res.status}` };
  return { status: "pushed", bytes: body.length };
}

// ---- self-test -------------------------------------------------------------------

function selfTest() {
  const assert = require("assert");
  const now = Date.parse("2026-12-11T15:30:00Z"); // 10:30 AM in Atlanta
  assert.strictEqual(new Date(dayStart(now)).toISOString(), "2026-12-11T05:00:00.000Z", "midnight in Atlanta, winter");
  assert.strictEqual(new Date(dayStart(Date.parse("2026-07-01T12:00:00Z"))).toISOString(), "2026-07-01T04:00:00.000Z", "midnight in Atlanta, summer");
  const iso = (ms) => new Date(ms).toISOString();
  const records = [
    { id: "c-open", run: iso(now - 2 * HOUR), kind: "contract", title: "I13S2: Build the phone factory monitor", triggers: "contract:body" },
    { id: "c-held", run: iso(now - 30 * HOUR), kind: "contract", title: "Old work taken and dropped", triggers: "contract:mind" },
    { id: "c-done", run: iso(now - 26 * HOUR), kind: "contract", title: "Windows share", triggers: "contract:body" },
    { id: "close-done", run: iso(now - HOUR), subject: "c-done", triggers: "terminal:closed" },
    { id: "d-open", run: iso(now - 10 * MIN), kind: "deposit", claim: "A clock was late at /Users/someone/dev/x", triggers: "contract:body" },
    { id: "q-his", run: iso(now - 3 * HOUR), kind: "decision", claim: "Should pastors get this app too?", triggers: "operator" },
    { id: "disp-1", run: iso(now - 90 * MIN), subject: "c-open", dispatch: { session: "s-alive", label: "I13S2", at: iso(now - 90 * MIN) }, triggers: "terminal:recorded" },
    { id: "disp-2", run: iso(now - 20 * HOUR), subject: "c-held", dispatch: { session: "s-dead", label: "T9", at: iso(now - 20 * HOUR) }, triggers: "terminal:recorded" },
  ];
  const schedule = { triggers: { "pages-follow": { lastRunAt: now - 40 * MIN, intervalMs: 10 * MIN, lastExit: 0 }, "edge-follow": { lastRunAt: now - 4 * MIN, intervalMs: 10 * MIN, lastExit: 0 }, "pr-check": { lastRunAt: now - 3 * MIN, intervalMs: 5 * MIN, lastExit: 1 } } };
  const receipts = [
    { at: iso(now - 2 * HOUR), repo: "lightedcandle/telechurch-e2e", pr: 10, title: "I9 poster merged early", verdict: "success", merge: "merged" },
    { at: iso(now - 2 * MIN), repo: "lightedcandle/telechurch-e2e", pr: 11, title: "I22 panels merged late", verdict: "success", merge: "merged" },
    { at: iso(now - 5 * MIN), repo: "lightedcandle/telechurch-e2e", pr: 12, title: "I30 group calls", verdict: "pending" },
    { at: iso(now - 30 * MIN), repo: "lightedcandle/refer-script-factory", pr: 5, title: "factory change", verdict: "success", merge: "merged" },
    { at: iso(now - 40 * MIN), repo: "lightedcandle/Telechurch-E2E", pr: 13, title: "named in capitals", verdict: "success", merge: "merged" },
    { at: iso(now - 50 * MIN), pr: 14, title: "named by nobody", verdict: "success", merge: "merged", home: "telechurch" },
  ];
  const s = buildSnapshot({
    repos: [
      { id: "telechurch", name: "Telechurch", root: "/t", records, schedule },
      { id: "refer-script-factory", name: "Script Factory", root: "/f", records: [], schedule: {} },
      { id: "quiet-repo", name: "Quiet", root: "/q", records: [], schedule: {} },
    ],
    receipts,
    now,
    alive: (sess) => sess === "s-alive",
    by: "board",
    board: { since: now - 9 * HOUR },
  });
  assert.strictEqual(s.ticker.onBelt, 2, "two open contracts");
  assert.strictEqual(s.ticker.building, 1, "one worked by a live session");
  assert.strictEqual(s.ticker.stuck, 1, "one taken by a session that went quiet");
  assert.strictEqual(s.ticker.doneToday, 1);
  assert.strictEqual(s.ticker.waitingOnYou, 1);
  assert.strictEqual(s.ticker.mergedToday, 5);
  assert.strictEqual(s.ticker.liveToday, 4, "the earlier Telechurch merges (a follow clock ran after them) and the factory merge");
  assert.deepStrictEqual(s.stations, { in: 1, sorted: 1, build: 1, check: 1, merge: 1, live: 4 });
  assert.strictEqual(s.repos.find((r) => r.id === "telechurch").mergedToday, 4, "every Telechurch receipt counts on its tile, however it names the repo");
  assert.ok(!s.repos.some((r) => r.id === "quiet-repo"), "a repo with nothing to show has no tile");
  assert.ok(s.steps.today >= receipts.length, "every checker receipt is a step on the chart, so a belt reset cannot blank the day");
  assert.ok(s.byRepo.telechurch && s.byRepo["refer-script-factory"], "one picture per repo with a tile");
  assert.strictEqual(s.byRepo.telechurch.ticker.mergedToday + s.byRepo["refer-script-factory"].ticker.mergedToday, s.ticker.mergedToday, "the repos add up to the whole");
  assert.strictEqual(s.byRepo["refer-script-factory"].ticker.onBelt, 0);
  assert.strictEqual(s.route[0].station, "check", "what is moving comes first");
  assert.ok(s.route.length <= 8);
  assert.strictEqual(s.lights.find((l) => l.id === "pr-check").state, "findings", "exit 1 is a station reporting findings, not a broken one");
  const cs = (st) => clockState({ lastRunAt: now - MIN, intervalMs: 5 * MIN, ...st }, now).state;
  assert.strictEqual(cs({ lastExit: 2 }), "failing", "an old record with exit 2 is broken");
  assert.strictEqual(cs({ lastExit: 2, lastOutcome: "broken", faultStreak: 1 }), "retrying", "one hiccup is not a failure");
  assert.strictEqual(cs({ lastExit: 2, lastOutcome: "broken", faultStreak: 2 }), "failing", "twice in a row is");
  assert.strictEqual(cs({ lastExit: 1, lastOutcome: "findings", faultStreak: 0 }), "findings");
  assert.strictEqual(cs({ lastExit: 0, lastOutcome: "ok" }), "ok");
  assert.strictEqual(clockState({ lastRunAt: now - 60 * MIN, intervalMs: 5 * MIN, lastExit: 1, lastOutcome: "findings" }, now).state, "late", "late outranks findings");
  assert.strictEqual(s.clocks.failing, 0, "nothing in the fixture is broken");
  assert.strictEqual(s.lights.find((l) => l.id === "pages-follow").state, "late", "40 minutes on a 10-minute clock");
  assert.strictEqual(s.lights.find((l) => l.id === "board").state, "ok");
  assert.strictEqual(s.steps.hours.length, 24);
  const inDay = (r) => at(r) <= now && at(r) >= Math.floor(now / HOUR) * HOUR - 23 * HOUR;
  assert.strictEqual(s.steps.hours.reduce((a, b) => a + b, 0), records.filter(inDay).length + receipts.filter(inDay).length, "belt lines and checker receipts, the last 24 hours");
  const text = JSON.stringify(s);
  assert.ok(!/\/Users\//.test(text), "no machine path leaves this host");
  assert.ok(s.feed.length > 0 && s.feed.length <= 15);
  // And against whatever repo this runs in, the live readers must not throw.
  const here = snapshotHere({ by: "print" });
  assert.strictEqual(here.v, 1);
  console.log("monitor-snapshot self-test: all passed");
}

// ---- main ----------------------------------------------------------------------

if (require.main === module) {
  const argv = process.argv.slice(2);
  const opt = (n, d) => {
    const i = argv.indexOf(n);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
  };
  if (argv.includes("--self-test")) {
    selfTest();
  } else if (argv.includes("--push")) {
    const by = opt("--by", "clock");
    const snap = snapshotHere({ by });
    push(snap)
      .then((r) => {
        console.log(`monitor-snapshot: ${r.status}${r.why ? ` - ${r.why}` : ""}${r.bytes ? ` (${r.bytes} bytes)` : ""}`);
        process.exit(r.status === "failed" || r.status === "refused" ? 1 : 0);
      })
      .catch((e) => {
        console.log(`monitor-snapshot: failed - ${(e && e.message) || e}`);
        process.exit(1);
      });
  } else {
    console.log(JSON.stringify(snapshotHere({ by: "print" }), null, 2));
  }
}

module.exports = { buildSnapshot, snapshotHere, dayStart, push, short };
