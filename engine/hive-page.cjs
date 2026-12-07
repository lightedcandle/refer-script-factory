/**
 * THE HIVE PAGE - every device that uses a product, one row each.
 *
 * Telechurch PLAN-TELECHURCH-HIVE-001 step 2. Operator, 2026-12-06: "we can
 * even setup a screen on the script factory to keep track of all the devices
 * in the hive."
 *
 * This file only DRAWS. The rows come from `<repo>/.claude/agent-context/
 * hive.json`, which machines/hive-book.cjs writes from the product's own book
 * of devices; nothing here reads a database, judges a device or invents a
 * row. A device is red because the machine said so, and the page prints the
 * machine's own reason beside it.
 *
 * One row per device: church, kind, version against the current one,
 * displays, where the church screen is, last seen, last error. Red rows
 * first. A row opens to show how its card changed, each change with its time,
 * so "the TV was there at 10:33 and gone at 10:40" can be read afterwards.
 *
 * Every time on the page is Eastern, his time, whatever the machine's clock
 * is set to.
 */
"use strict";

/**
 * NOTHING THIS PAGE IS HANDED IS TRUSTED - not the board file, not a number in
 * it. The machine that writes the file cleans every card (hive-book.cjs,
 * readCard), and this page escapes everything anyway, so a hole in one is not a
 * hole in the board. Review finding, 2026-12-06: a display's width holding
 * markup was printed here without esc(), on the one page that will later list
 * members' phones by name.
 *
 * THE RULE FOR THIS FILE: a `${...}` that reaches the page is one of three
 * things - esc(value); the result of a function in this file whose own pieces
 * are escaped; or a constant written here. Never a bare value from `hive`,
 * `opts` or a device, however much it looks like a number.
 */
const esc = (s) =>
  // Only text, numbers and yes/no are ever printed. Anything else (an object, a
  // list, a function) prints as nothing: String() on a stranger's object can
  // run or throw.
  (typeof s === "string" ? s : typeof s === "number" || typeof s === "boolean" ? String(s) : "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const obj = (v) => (isObj(v) ? v : {});
const list = (v) => (Array.isArray(v) ? v : []);
/** A count or a size: a real, finite, non-negative number, else 0. */
const num = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : 0);
/** A label looked up by a word from the file: only the table's own words, never "constructor". */
const own = (table, key) => (typeof key === "string" && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null);

const MONO = "'JetBrains Mono',ui-monospace,monospace";
const ZONE = "America/New_York";

/** "10:33 AM" today, "Sun 10:33 AM" this week, "Nov 29, 10:33 AM" before. */
function when(iso, now) {
  const t = typeof iso === "string" ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "";
  const day = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" }).format(t);
  if (day(t) === day(now)) return time;
  if (now - t < 6 * 864e5) return `${new Intl.DateTimeFormat("en-US", { timeZone: ZONE, weekday: "short" }).format(t)} ${time}`;
  return `${new Intl.DateTimeFormat("en-US", { timeZone: ZONE, month: "short", day: "numeric" }).format(t)}, ${time}`;
}

/** "5 min ago", "3 h ago", "2 days ago". */
function ago(iso, now) {
  const t = typeof iso === "string" ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "";
  const m = Math.max(0, Math.round((now - t) / 6e4));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
}

const KIND = { computer: "Church computer", stick: "TV stick", screen: "Live screen", phone: "Phone", node: "Live-updates node" };
const REASON = { start: "started", displays: "displays changed", screen: "church screen changed", update: "update", error: "error", online: "back online", "still-here": "still here" };

function toggle(repoId, repoName, hasBlueprint) {
  const q = encodeURIComponent(repoId);
  return `<div class="mode" role="group" aria-label="board mode">
    <a href="/?repo=${q}" title="the factory board for ${esc(repoName)}">FACTORY</a>
    ${hasBlueprint ? `<a href="/blueprint?repo=${q}" title="how ${esc(repoName)} is wired">BLUEPRINT</a>` : ""}
    <span class="on" aria-current="page">HIVE</span>
  </div>`;
}

function versionCell(d) {
  const v = obj(d.version);
  if (v.state === "never") return `<span class="faint">not reported</span>`;
  const have = esc(v.have) || "?";
  if (v.state === "behind") return `<span class="bad">${have}</span><small>behind &middot; current ${esc(v.current)}</small>`;
  if (v.state === "current") return `<span class="good">${have}</span><small>current</small>`;
  if (v.state === "ahead") return `<span>${have}</span><small>newer than released ${esc(v.current)}</small>`;
  if (v.state === "store") return `<span>${have}</span><small>Microsoft Store copy</small>`;
  return `<span>${have}</span><small class="warn">current release not read</small>`;
}

function displaysCell(d) {
  const shown = list(d.displays).filter(isObj);
  if (!shown.length) return `<span class="faint">not reported</span>`;
  // The width and height are numbers by the time they are printed (num), and
  // escaped as well: this line is where a stranger's markup once got through.
  const lines = shown.map((x) => `${esc(x.name)}${num(x.width) ? ` <small class="inline">${esc(num(x.width))}&times;${esc(num(x.height))}</small>` : ""}`).join("<br>");
  return `<span>${esc(shown.length)} display${shown.length === 1 ? "" : "s"}</span><div class="sub">${lines}</div>`;
}

function screenCell(d) {
  if (d.presence === "never") return `<span class="faint">not reported</span>`;
  if (!esc(d.screenOn)) return `<span class="faint">not showing</span>`;
  const onPanel = d.screenOn === "built-in panel";
  return `<span class="${onPanel ? "bad" : "good"}">${esc(d.screenOn)}</span>${esc(d.screenName) ? `<small>${esc(d.screenName)}</small>` : ""}`;
}

const PRESENCE = { showing: "showing now", quiet: "went quiet", off: "switched off", idle: "nothing showing" };

function seenCell(d, now) {
  if (d.presence === "never") return `<span class="faint">never</span>`;
  const label = own(PRESENCE, d.presence) || "";
  return `<span class="${d.presence === "quiet" ? "bad" : d.presence === "showing" ? "good" : ""}">${esc(when(d.seenAt, now))}</span><small>${esc(ago(d.seenAt, now))}${label ? ` &middot; ${esc(label)}` : ""}</small>`;
}

function errorCell(d, now) {
  const e = obj(d.error);
  if (!esc(e.text)) return `<span class="faint">none</span>`;
  return `<span class="err" title="${esc(e.text)}">${esc(e.text)}</span>${when(e.at, now) ? `<small>${esc(when(e.at, now))}</small>` : ""}`;
}

/**
 * What one history line says happened, read from the line itself and the one
 * before it in time (`older`), so the screen says "church screen closed" and
 * not "opened, closed or moved". Where the two lines do not settle it, the
 * device's own word for the reason stands.
 */
function whatHappened(h, older) {
  // The words here are this file's own. A reason that is not one of them is
  // said as "changed", never printed as the device spelled it.
  const said = own(REASON, h.reason) || "changed";
  if (h.reason === "screen") {
    const was = older ? esc(older.screenOn) : "";
    const is = esc(h.screenOn);
    if (is && !was) return "church screen opened";
    if (!is && (was || !older)) return "church screen closed";
    if (is && was && is !== was) return "church screen moved";
    return "church screen changed";
  }
  if (h.reason === "displays" && older) {
    const n = list(h.displays).length - list(older.displays).length;
    if (n > 0) return "a display was plugged in";
    if (n < 0) return "a display was unplugged";
  }
  // Returned as plain text and escaped where it is printed (historyRows).
  if (h.reason === "update" && older && typeof h.program === "string" && typeof older.program === "string" && h.program && older.program && h.program !== older.program) return `updated from ${older.program}`;
  return said;
}

function historyRows(d, now) {
  const lines = list(d.history).filter(isObj);
  if (!lines.length) return `<p class="faint">No changes kept yet.</p>`;
  return `<table class="hist"><thead><tr><th>When</th><th>What happened</th><th>Program</th><th>Displays</th><th>Church screen on</th><th>Error</th></tr></thead><tbody>${lines
    .map((h, i) => {
      const names = list(h.displays)
        .map((n) => esc(n))
        .filter(Boolean);
      return `<tr>
        <td class="mono">${esc(when(h.at, now))}</td>
        <td>${esc(whatHappened(h, lines[i + 1] || null))}</td>
        <td class="mono">${esc(h.program)}</td>
        <td>${names.length ? names.join(", ") : `<span class="faint">none</span>`}</td>
        <td>${esc(h.screenOn) ? esc(h.screenOn) : `<span class="faint">not showing</span>`}</td>
        <td>${esc(h.error)}</td>
      </tr>`;
    })
    .join("")}</tbody></table>`;
}

/** `i` is this file's own counter (the row's place in the list), never a value from the board file. */
function deviceRows(d, now, i) {
  const red = d.red === true;
  const update = obj(d.update);
  const why = [...list(d.reds).map((x) => `<li class="bad">${esc(x)}</li>`), ...list(d.notes).map((x) => `<li>${esc(x)}</li>`)].join("");
  return `<tr class="dev${red ? " red" : ""}" data-row="${esc(num(i))}" tabindex="0" aria-expanded="false" title="click to see how this device's card changed">
      <td><span class="dot${red ? " on" : ""}" aria-hidden="true"></span><strong>${esc(d.church)}</strong></td>
      <td>${esc(own(KIND, d.kind) || "Device")}<small>${esc(d.name)}</small></td>
      <td class="mono">${versionCell(d)}${update.waiting === true ? `<small class="warn">update ${esc(update.version)} waiting to install</small>` : ""}</td>
      <td>${displaysCell(d)}</td>
      <td>${screenCell(d)}</td>
      <td class="mono">${seenCell(d, now)}</td>
      <td>${errorCell(d, now)}</td>
    </tr>
    <tr class="more" data-more="${esc(num(i))}" hidden><td colspan="7">
      ${why ? `<ul class="why">${why}</ul>` : ""}
      <div class="facts mono">${esc(d.os) ? `${esc(d.os)} &middot; ` : ""}${when(d.changedAt, now) ? `card last changed ${esc(when(d.changedAt, now))}` : "no card yet"}${when(d.enrolledAt, now) ? ` &middot; recorded by its church ${esc(when(d.enrolledAt, now))}` : ""}</div>
      ${historyRows(d, now)}
    </td></tr>`;
}

/**
 * opts: { repoId, repoName, hive?: object, error?: string, hasBlueprint?: boolean, now?: number }
 */
function renderHivePage(opts) {
  const repoId = typeof opts.repoId === "string" ? opts.repoId : "";
  const repoName = typeof opts.repoName === "string" ? opts.repoName : "";
  const hive = isObj(opts.hive) ? opts.hive : null;
  const now = typeof opts.now === "number" && Number.isFinite(opts.now) ? opts.now : Date.now();
  const cur = obj(hive && hive.current);
  const given = obj(hive && hive.counts);
  // Counts are printed as numbers (num) and escaped, like every other value.
  const counts = { devices: num(given.devices), churches: num(given.churches), red: num(given.red) };
  const readAt = hive && typeof hive.at === "string" ? Date.parse(hive.at) : NaN;
  const stale = Number.isFinite(readAt) && Math.round((now - readAt) / 6e4) > 20;
  const devices = hive ? list(hive.devices).filter(isObj) : [];

  let body;
  if (opts.error) body = `<div class="empty"><h2>The Hive cannot be drawn</h2><p>${esc(opts.error)}</p></div>`;
  else if (!hive) body = `<div class="empty"><h2>Nothing read yet</h2><p>The station that reads the book of devices has not run for ${esc(repoName)}. It runs on the factory's own clock.</p></div>`;
  else if (hive.ready === false) body = `<div class="empty"><h2>The book is not open yet</h2><p>${esc(hive.note)}</p></div>`;
  else if (!devices.length)
    body = `<div class="empty"><h2>No devices in the book yet</h2><p>A church computer appears here once its church has recorded it (a leader opens the Control Room on it once) and its program is new enough to check in.</p></div>`;
  else
    body = `<table class="hive">
      <thead><tr><th>Church</th><th>Device</th><th>Version</th><th>Displays</th><th>Church screen on</th><th>Last seen</th><th>Last error</th></tr></thead>
      <tbody>${devices.map((d, i) => deviceRows(d, now, i)).join("")}</tbody>
    </table>`;

  const program = obj(cur.program);
  const web = obj(cur.web);
  const programOk = program.ok === true;
  const webOk = web.ok === true;
  // The one value this page writes into its own script. JSON.stringify makes it
  // a script string whatever it holds (encodeURIComponent alone leaves ' as it
  // is), and "<" is spelled out so no text can close the script tag.
  const hiveJsonUrl = JSON.stringify(`/hive.json?repo=${encodeURIComponent(repoId)}`).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Hive - ${esc(repoName)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;600&family=Space+Grotesk:wght@400;500;600&display=swap" rel="stylesheet">
<style>
  :root { --bg: oklch(0.15 0.012 70); --panel: oklch(0.185 0.012 70); --panel2: oklch(0.21 0.012 70); --line: oklch(0.30 0.012 70);
          --text: oklch(0.95 0.008 85); --muted: oklch(0.70 0.01 80); --faint: oklch(0.52 0.01 80);
          --red: oklch(0.72 0.17 25); --redbg: oklch(0.24 0.06 25); --green: oklch(0.80 0.13 150); --amber: oklch(0.82 0.12 80); }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: var(--bg); color: var(--text); font-family: 'Space Grotesk', system-ui, sans-serif; }
  .mono { font-family: ${MONO}; }
  header { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 28px; padding: 22px 28px 16px; border-bottom: 1px solid var(--line); }
  .who { display: flex; flex-direction: column; gap: 3px; min-width: 260px; }
  .eyebrow { font-family: ${MONO}; font-size: 12px; letter-spacing: 0.16em; color: var(--muted); }
  .repo { font-size: 30px; font-weight: 600; letter-spacing: -0.02em; line-height: 1.05; }
  .mode { display: flex; margin-top: 8px; max-width: 360px; border: 1px solid var(--line); border-radius: 4px; overflow: hidden; font-family: ${MONO}; font-size: 12px; letter-spacing: 0.08em; }
  .mode > * { flex: 1; display: flex; align-items: center; justify-content: center; padding: 5px 10px; text-decoration: none; color: oklch(0.74 0.09 230); background: oklch(0.16 0.012 70); border-left: 1px solid var(--line); }
  .mode > *:first-child { border-left: 0; }
  .mode .on { background: oklch(0.24 0.012 70); color: oklch(0.92 0.01 85); }
  .tiles { display: flex; flex-wrap: wrap; gap: 12px; }
  .tile { background: var(--panel); border: 1px solid var(--line); border-radius: 6px; padding: 10px 16px; min-width: 132px; }
  .tile b { display: block; font-size: 26px; font-weight: 600; line-height: 1.1; }
  .tile span { font-family: ${MONO}; font-size: 11px; letter-spacing: 0.1em; color: var(--muted); text-transform: uppercase; }
  .tile.red b { color: var(--red); }
  .tile small { display: block; font-family: ${MONO}; font-size: 11px; color: var(--faint); margin-top: 2px; }
  .tile .warn, small.warn { color: var(--amber); }
  main { padding: 20px 28px 60px; }
  .read { font-family: ${MONO}; font-size: 12px; color: var(--muted); margin: 0 0 14px; }
  .read.stale { color: var(--amber); }
  table.hive { width: 100%; border-collapse: collapse; font-size: 15px; }
  table.hive th { text-align: left; font-family: ${MONO}; font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--muted); font-weight: 400; padding: 8px 12px; border-bottom: 1px solid var(--line); }
  /* overflow-wrap: a device's long unbroken text wraps inside its own cell, so one
     card can never push the other rows' columns off the screen. */
  table.hive td { padding: 12px; border-bottom: 1px solid var(--line); vertical-align: top; overflow-wrap: anywhere; }
  tr.dev { cursor: pointer; }
  tr.dev:hover td, tr.dev:focus td { background: var(--panel); outline: none; }
  tr.dev.red td { background: var(--redbg); }
  tr.dev.red td:first-child { box-shadow: inset 4px 0 0 var(--red); }
  td small { display: block; font-size: 12px; color: var(--muted); margin-top: 3px; }
  td small.inline { display: inline; margin: 0; color: var(--faint); }
  td .sub { font-size: 12.5px; color: var(--muted); margin-top: 3px; line-height: 1.45; }
  .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; background: var(--green); margin-right: 9px; vertical-align: 1px; }
  .dot.on { background: var(--red); }
  .bad { color: var(--red); font-weight: 600; }
  .good { color: var(--green); }
  .faint { color: var(--faint); }
  .err { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; max-width: 320px; font-size: 13px; }
  tr.more td { background: var(--panel); padding: 14px 18px 18px 34px; }
  ul.why { margin: 0 0 10px; padding: 0 0 0 18px; font-size: 14px; }
  ul.why li { margin: 2px 0; }
  .facts { font-size: 12px; color: var(--muted); margin-bottom: 10px; }
  table.hist { border-collapse: collapse; font-size: 13px; width: 100%; }
  table.hist th { text-align: left; font-family: ${MONO}; font-size: 10.5px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--faint); font-weight: 400; padding: 5px 10px 5px 0; }
  table.hist td { padding: 5px 10px 5px 0; border: 0; border-top: 1px solid var(--line); background: transparent; }
  .empty { max-width: 640px; margin: 60px auto; text-align: center; color: var(--muted); }
  .empty h2 { color: var(--text); font-weight: 600; margin: 0 0 8px; }
  .legend { font-size: 13px; color: var(--muted); margin: 18px 0 0; line-height: 1.6; }
  .legend b { color: var(--red); }
</style>
</head>
<body data-hive-at="${esc(hive ? hive.at : "")}">
<header>
  <div class="who">
    <span class="eyebrow">LIVING FACTORY</span>
    <span class="repo">${esc(repoName)} Hive</span>
    ${toggle(repoId, repoName, !!opts.hasBlueprint)}
  </div>
  <div class="tiles">
    <div class="tile"><b>${esc(counts.devices)}</b><span>devices</span><small>${esc(counts.churches)} church${counts.churches === 1 ? "" : "es"}</small></div>
    <div class="tile${counts.red ? " red" : ""}"><b>${esc(counts.red)}</b><span>need a look</span><small>behind, quiet or on a laptop panel</small></div>
    <div class="tile"><b>${(programOk && esc(program.version)) || "?"}</b><span>current program</span><small class="${programOk ? "" : "warn"}">${programOk ? "from the release feed" : esc(program.error) || "not read"}</small></div>
    <div class="tile"><b>${(webOk && esc(web.appVersion)) || "?"}</b><span>published site</span><small class="${webOk ? "" : "warn"}">${webOk ? esc(web.buildStamp) : esc(web.error) || "not read"}</small></div>
  </div>
</header>
<main>
  ${Number.isFinite(readAt) ? `<p class="read${stale ? " stale" : ""}">Book read ${esc(when(hive.at, now))} Eastern (${esc(ago(hive.at, now))})${stale ? " - older than it should be: the station reads every few minutes" : ""}${esc(hive.source) ? ` &middot; ${esc(hive.source)}` : ""}</p>` : ""}
  ${body}
  ${hive && hive.ready !== false && devices.length ? `<p class="legend"><b>Red</b> means one of three things: the device runs an older program than the current release; its screen was showing and it has said nothing for ${esc(hive.silentAfter) || "45m"} (after ${esc(hive.silentUntil) || "6h"} it reads as switched off); or the church screen is open on the laptop's own panel instead of a TV. Click a row to see how its card changed.</p>` : ""}
</main>
<script>
(function () {
  document.querySelectorAll('tr.dev').forEach(function (row) {
    function flip() {
      var more = document.querySelector('tr.more[data-more="' + row.getAttribute('data-row') + '"]');
      if (!more) return;
      more.hidden = !more.hidden;
      row.setAttribute('aria-expanded', String(!more.hidden));
    }
    row.addEventListener('click', flip);
    row.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
  });
  // Reload only when the station has written a newer reading, and never while a row is open.
  var at = document.body.getAttribute('data-hive-at');
  setInterval(function () {
    if (document.querySelector('tr.more:not([hidden])')) return;
    fetch(${hiveJsonUrl}, { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (j && j.at && j.at !== at) location.reload(); })
      .catch(function () {});
  }, 30000);
})();
</script>
</body>
</html>`;
}

module.exports = { renderHivePage };
