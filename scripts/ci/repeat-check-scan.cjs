#!/usr/bin/env node
// Repeat-check scan (I83 in Telechurch, brought here by I85, 2026-12-15) - a
// timer that asks a server on a clock. One copy per repo: the Telechurch copy
// is tools/checks/repeat-check-scan.cjs; keep the rule text in step.
//
// Operator, 2026-12-15: "We need to also make sure our building habits don't go
// down expensive routes, like the phone check for example that could have been
// mitigated with the open line wake up on demand and the rooms. I think i had
// already outlawed repeat checks for this reason." He had (P5, 2026-09-05):
// "operator rejects always-on timers; use a throttled RPC fired from real user
// paths". The rule lived in the precedents and nothing enforced it, so the
// texting phone asked the server every 8 seconds for months: ~10,000 calls a
// day, half of every server function call Telechurch made.
//
// What it finds: a setInterval, a self-rescheduling setTimeout, or a sleep loop
// whose body (the next lines) reaches a server - fetch, supabase .rpc/.from/
// .functions.invoke, HttpClient, an edge function URL. Each is one spot.
//
// The cheaper ways, in order: an open line that is told (realtime broadcast,
// the rooms' sockets, a wake like the phone's); a check fired by what a person
// does; a timer only while the person is looking (a visible screen) and slow.
//
// A spot is allowed when its line, or the line above, carries
//   // repeat-check-ok: <why this has to ask on a clock, and how often>
// Spots already in the code on 2026-12-15 are listed in
// repeat-check-baseline.json; the gate refuses only NEW ones, and the list
// shrinks as they are moved to open lines (the belt carries them).
//
//   node tools/checks/repeat-check-scan.cjs            list every spot
//   node tools/checks/repeat-check-scan.cjs --gate     fail on a spot not in the baseline and not marked
//   node tools/checks/repeat-check-scan.cjs --write-baseline
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
// The Script Factory (I85, coordinator 2026-12-15): the texting phone's app,
// the clock and board server, the machines, the TypeScript core and its
// scripts. The clock itself (engine/schedule.cjs) is the one sanctioned timer
// and is on the baseline, like every spot found on day one.
const DIRS = ["alliance-android-sms-bridge", "engine", "machines", "src", "scripts", "alliance-hub-scripts"];
const EXT = /\.(ts|js|mjs|cjs|java|kt)$/;
const SKIP = /(\.spec\.|\.test\.|\.d\.ts$|node_modules|\/dist\/|\/build\/)/;
const BASELINE = path.join(__dirname, "repeat-check-baseline.json");
const WINDOW = 25;

const TIMER = /\bsetInterval\s*\(|\bscheduleAtFixedRate\b|\bwhile\s*\(\s*(true|running|!stopped|this\.running)\b|\binterval\s*\(\s*\d/;
const RESCHEDULE = /\bsetTimeout\s*\(\s*(this\.)?(\w+)\b/;
// An injected service, store or client call counts too: in the screens the
// server is almost always one step away, behind this.someService.load().
const SERVICE = /this\.\w*(Service|Api|Repo|Repository|Store|Client|Gateway|svc|api|repo|store|client)\.\w+\s*\(/;
const NETWORK = /\bfetch\s*\(|\.rpc\s*\(|\.from\s*\(\s*['"`]|functions\.invoke|\.invoke\s*\(\s*['"`]|this\.http\.|httpClient\.|\/functions\/v1\/|HttpURLConnection|OkHttpClient|\.newCall\(|edgeFn\w*\(|callFunction\w*\(/;
const OK = /repeat-check-ok:/;
const DEF = /^\s*(?:(?:private|public|protected|static|async|export|function)\s+)*(?:function\s+)?(\w+)\s*\([^)]*\)\s*(?::[^{]*)?\{\s*$|^\s*(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?\(/;

/** Does a timer's body reach a server - directly, or through one call to a
 *  function or method defined in the same file? */
function reaches(body, lines) {
  if (NETWORK.test(body) || SERVICE.test(body)) return true;
  const names = new Set();
  for (const m of body.matchAll(/(?:this\.|\b)(\w+)\s*\(/g)) names.add(m[1]);
  for (const name of names) {
    if (/^(setInterval|setTimeout|clearInterval|clearTimeout|if|for|while|switch|return|catch|function|Date|Math|console)$/.test(name)) continue;
    for (let j = 0; j < lines.length; j++) {
      const def = lines[j].match(DEF);
      if (def && (def[1] || def[2]) === name) {
        const fn = lines.slice(j, j + 40).join("\n");
        if (NETWORK.test(fn) || SERVICE.test(fn)) return true;
      }
    }
  }
  return false;
}

function* files(dir) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (SKIP.test(rel + (e.isDirectory() ? "/" : ""))) continue;
    if (e.isDirectory()) yield* files(rel);
    else if (EXT.test(e.name)) yield rel;
  }
}

/** Pure: one file's text -> its spots. */
function scanText(rel, text) {
  const lines = text.split("\n");
  const spots = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(\/\/|\*|#)/.test(line)) continue;
    let kind = null;
    if (TIMER.test(line)) kind = "timer";
    else {
      // a setTimeout that calls the function it sits in = a clock
      const m = line.match(RESCHEDULE);
      if (m) {
        const name = m[2];
        // only when the nearest function definition above is that same name
        for (let j = i - 1; j >= Math.max(0, i - 60); j--) {
          const def = lines[j].match(DEF);
          if (def) {
            if ((def[1] || def[2]) === name) kind = "reschedule";
            break;
          }
        }
      }
    }
    if (!kind) continue;
    const body = lines.slice(i, i + WINDOW).join("\n");
    if (!reaches(body, lines)) continue;
    const marked = OK.test(line) || (i > 0 && OK.test(lines[i - 1]));
    spots.push({ file: rel, line: i + 1, kind, marked, text: line.trim().slice(0, 140) });
  }
  return spots;
}

function scan() {
  const out = [];
  for (const d of DIRS) for (const f of files(d)) out.push(...scanText(f, fs.readFileSync(path.join(ROOT, f), "utf8")));
  return out;
}

// A baseline entry is file + the trimmed line text (line numbers drift).
const keyOf = (s) => `${s.file}::${s.text}`;

function main() {
  const spots = scan();
  if (process.argv.includes("--write-baseline")) {
    const keys = [...new Set(spots.filter((s) => !s.marked).map(keyOf))].sort();
    fs.writeFileSync(
      BASELINE,
      JSON.stringify(
        {
          _what: "Timers that asked a server on a clock when the repeat-check gate began (2026-12-15, I83). Each is owed a move to an open line or a person's action, or a repeat-check-ok mark saying why it must poll. Remove an entry when its spot is fixed.",
          spots: keys,
        },
        null,
        2,
      ) + "\n",
    );
    console.log(`repeat-check: baseline written, ${keys.length} spot(s)`);
    return;
  }
  const base = fs.existsSync(BASELINE) ? new Set(JSON.parse(fs.readFileSync(BASELINE, "utf8")).spots) : new Set();
  const fresh = spots.filter((s) => !s.marked && !base.has(keyOf(s)));
  if (process.argv.includes("--gate")) {
    if (fresh.length) {
      console.error(
        `repeat-check: ${fresh.length} new timer(s) asking a server on a clock (P5, operator 2026-12-15). ` +
          "Use an open line that is told (realtime broadcast / the rooms / a wake) or a person's action; " +
          "if it truly must poll, mark the line '// repeat-check-ok: <why, how often>'.",
      );
      for (const s of fresh) console.error(`  ${s.file}:${s.line}  ${s.text}`);
      process.exitCode = 1;
      return;
    }
    console.log(`repeat-check: no new clock-driven server checks (${spots.length} known, ${base.size} on the baseline)`);
    return;
  }
  for (const s of spots) console.log(`${s.marked ? "ok " : base.has(keyOf(s)) ? "old" : "NEW"}  ${s.file}:${s.line}  ${s.text}`);
  console.log(`repeat-check: ${spots.length} spot(s)`);
}

module.exports = { scanText };
if (require.main === module) main();
