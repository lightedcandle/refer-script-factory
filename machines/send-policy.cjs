#!/usr/bin/env node
/**
 * SEND POLICY - may this job be sent out again, and to whom first?
 *
 * Used by intake-worker.cjs. Reads the belt; writes nothing.
 *
 * Operator, 2026-12-14, choosing "Yes, connect the belt" on a card that said:
 * "Website and server jobs go to the chain first and fall back to a full
 * session. A job refused twice stops being resent and is listed instead."
 *
 * WHY. From 2026-12-11 to 2026-12-14 this door started 86 sessions and not one
 * closed its job: each was refused the commands it needed to save its work, the
 * job stayed open, and the door - which asks only "is somebody on it now?" -
 * sent it again. One job went out eighteen times.
 *
 * THREE RULES.
 *
 *   TWICE     two sessions sent on a job, both ended, the job still open: it is
 *             held and listed (.claude/agent-context/belt-held.json), not sent.
 *             A session that died because the ACCOUNT was out of usage says
 *             nothing about the job and is not counted.
 *   ONE JOB   a watcher files the same fault again each day under a new id
 *             ("...-again-2026-12-14", "no-window-20261209"). Counting by id
 *             would give every refiling two more sessions. jobKey() strips the
 *             date, so the count follows the fault.
 *   A PROOF   when the last PROBE_AFTER sessions that ended all left their jobs
 *             open, the fault is in the sessions and not in the jobs. Then one
 *             session goes out per PROBE_EVERY_MS until one closes its job.
 *             Without it, two hundred waiting jobs would each still cost two.
 *
 * TO SEND A HELD JOB AGAIN, put a record on the belt whose `subject` is its id
 * and which carries `"resend": true`. Only what was sent after it is counted.
 *
 *   node machines/send-policy.cjs --self-test
 */
"use strict";
const fs = require("fs");
const path = require("path");

const MAX_SENT = 2;
const PROBE_AFTER = 6;
const CREDIT_MS = 5 * 60 * 1000;
const PROBE_EVERY_MS = 6 * 60 * 60 * 1000;

/** The fault a job is about, whatever day it was filed. */
function jobKey(id) {
  return String(id || "")
    .replace(/-again-\d{4}-\d{2}-\d{2}$/, "")
    .replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, "");
}

const isLease = (session) => /^lease:/.test(String(session || ""));

/** Did this session end on the account's own usage limit rather than on the job? */
function endedOnLimit(session, limitRe, projects) {
  try {
    for (const d of fs.readdirSync(projects)) {
      const f = path.join(projects, d, `${session}.jsonl`);
      if (!fs.existsSync(f)) continue;
      const lines = fs.readFileSync(f, "utf8").trim().split("\n").slice(-12);
      return lines.some((l) => /"isApiErrorMessage"\s*:\s*true/.test(l) && limitRe.test(l));
    }
  } catch {
    /* no transcript to read: the dispatch stands as sent */
  }
  return false;
}

/** When this session last wrote to its transcript, or null. */
function endedAt(session, projects) {
  try {
    for (const d of fs.readdirSync(projects)) {
      const f = path.join(projects, d, `${session}.jsonl`);
      if (fs.existsSync(f)) return fs.statSync(f).mtimeMs;
    }
  } catch {
    /* unknown */
  }
  return null;
}

/**
 * @param records  the belt, oldest first
 * @param o.isDone(record)      is this belt item finished
 * @param o.alive(session)      is this session still working
 * @param o.onLimit(session)    did the account end it
 * @param o.closedAt(record)    when the belt item was finished (ms, null: unknown)
 * @param o.endedAt(session)    when the session last did anything (ms, null: unknown)
 */
function sendPolicy(records, o) {
  const byId = new Map();
  for (const r of records) if (r.id) byId.set(String(r.id), r);
  let sent = new Map();
  const ended = [];
  let lastSentAt = 0;
  for (const r of records) {
    if (r.resend === true && r.subject) {
      sent.delete(jobKey(r.subject));
      continue;
    }
    const d = r.dispatch;
    if (!d || d.via !== "auto" || r.source !== "intake-worker" || isLease(d.session)) continue;
    const at = Date.parse(d.at || r.run || "") || 0;
    lastSentAt = Math.max(lastSentAt, at);
    const item = byId.get(String(r.subject));
    if (item && o.isDone(item)) {
      // Credit only for a job closed while the session was on it. On 2026-12-14
      // seven false alarms were closed by hand and read as seven sessions that
      // had finished, which opened every seat.
      const closed = o.closedAt ? o.closedAt(item) : null;
      const until = (o.endedAt && o.endedAt(d.session)) || at + 60 * 60 * 1000;
      if (!o.closedAt || (closed && closed >= at && closed <= until + CREDIT_MS)) ended.push({ at, finished: true });
      continue;
    }
    if (o.alive(d.session) || o.onLimit(d.session)) continue;
    ended.push({ at, finished: false });
    const k = jobKey(r.subject);
    sent.set(k, [...(sent.get(k) || []), { session: d.session, at: d.at || r.run || null }]);
  }
  ended.sort((a, b) => a.at - b.at);
  const last = ended.slice(-PROBE_AFTER);
  const nothingFinishes = last.length === PROBE_AFTER && last.every((e) => !e.finished);
  return {
    sentFor: (id) => sent.get(jobKey(id)) || [],
    held: (id) => (sent.get(jobKey(id)) || []).length >= MAX_SENT,
    nothingFinishes,
    /** How many full sessions may start now, out of the seats that are free. */
    seats(room, now) {
      if (!nothingFinishes) return room;
      return now - lastSentAt >= PROBE_EVERY_MS ? Math.min(1, room) : 0;
    },
    nextProbeAt: nothingFinishes ? lastSentAt + PROBE_EVERY_MS : null,
  };
}

module.exports = { sendPolicy, jobKey, endedOnLimit, endedAt, MAX_SENT, PROBE_AFTER, PROBE_EVERY_MS };

if (require.main === module) {
  if (!process.argv.includes("--self-test")) {
    console.error("send-policy: a library for intake-worker.cjs; run it with --self-test");
    process.exit(2);
  }
  let bad = 0;
  const check = (name, ok) => {
    console.log(`  ${ok ? "ok  " : "FAIL"} ${name}`);
    if (!ok) bad++;
  };
  let n = 0;
  const T0 = Date.parse("2026-12-14T00:00:00Z");
  const sent = (subject, session, h = n++) => ({ subject, source: "intake-worker", dispatch: { session, via: "auto", at: new Date(T0 + h * 3600000).toISOString() } });
  const job = (id) => ({ id, kind: "contract" });
  const run = (recs, over = {}) => sendPolicy(recs, { isDone: (r) => !!r.done, alive: () => false, onLimit: () => false, ...over });

  check("one fault keeps one key across refilings", jobKey("layout-x-af19-again-2026-12-14") === "layout-x-af19" && jobKey("no-window-20261209") === jobKey("no-window-20261214"));
  check("a name with no date is left alone", jobKey("intent-i15s2-a-video-590b2d79") === "intent-i15s2-a-video-590b2d79");
  check("sent once and unfinished may go again", !run([job("a"), sent("a", "s1")]).held("a"));
  check("sent twice and unfinished is held", run([job("a"), sent("a", "s1"), sent("a", "s2")]).held("a"));
  check("the same fault refiled tomorrow is held too", run([job("a-again-2026-12-13"), sent("a-again-2026-12-13", "s1"), sent("a-again-2026-12-13", "s2"), job("a-again-2026-12-14")]).held("a-again-2026-12-14"));
  check("a session still working is not a refusal", !run([job("a"), sent("a", "s1"), sent("a", "s2")], { alive: (s) => s === "s2" }).held("a"));
  check("a session the account ended is not a refusal", !run([job("a"), sent("a", "s1"), sent("a", "s2")], { onLimit: (s) => s === "s1" }).held("a"));
  check("a chain run is a lease and never counts as a session", !run([job("a"), sent("a", "lease:chain@2026-12-14T00:00Z"), sent("a", "lease:chain@2026-12-14T01:00Z")]).held("a"));
  check("resend starts the count again", !run([job("a"), sent("a", "s1"), sent("a", "s2"), { subject: "a", resend: true }]).held("a"));
  const six = ["a", "b", "c", "d", "e", "f"].flatMap((x, i) => [job(x), sent(x, `s${i}`, i)]);
  check("six unfinished in a row shuts the seats", run(six).nothingFinishes && run(six).seats(3, T0 + 6 * 3600000) === 0);
  check("one proof goes out after the wait", run(six).seats(3, T0 + 12 * 3600000) === 1);
  check("no seat is invented when the Mac is full", run(six).seats(0, T0 + 12 * 3600000) === 0);
  check("one finished job opens every seat", run([...six, { ...job("g"), done: true }, sent("g", "s9", 7)]).seats(3, T0 + 8 * 3600000) === 3);
  const byHand = { closedAt: () => T0 + 50 * 3600000, endedAt: () => T0 + 7.5 * 3600000 };
  check("a job closed later by somebody else is no credit to the session", run([...six, { ...job("g"), done: true }, sent("g", "s9", 7)], byHand).nothingFinishes);
  check("a job closed while the session worked is", !run([...six, { ...job("g"), done: true }, sent("g", "s9", 7)], { ...byHand, closedAt: () => T0 + 7.2 * 3600000 }).nothingFinishes);
  console.log(bad ? `send-policy: ${bad} FAILED` : "send-policy: self-test passed");
  process.exit(bad ? 1 : 0);
}
