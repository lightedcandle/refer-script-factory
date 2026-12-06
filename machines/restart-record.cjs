#!/usr/bin/env node
/**
 * RESTART RECORD - where "a restart is survivable" is read from.
 *
 * LIBRARY, with a self-test. Used by autonomy-check.cjs.
 *
 * host-restart is a HOST station. Exactly one repo declares it (Telechurch,
 * tools/factory/host-restart.trigger.json), and it writes host-restart.json into
 * that repo's belt folder. autonomy-check is UNIVERSAL: it runs in every wired
 * repo. Reading only the repo it runs in left every other repo - the factory
 * itself included - reporting "host-restart has never run" on a host where it
 * runs on schedule. Found 2026-12-05 at the MSI -> Mac cut-over; the MSI had the
 * same blind spot, so it was never a Mac fault.
 *
 * So the record is looked for in this repo first, then in the repo the
 * ecosystem map says declares the host-restart station - the same map, the same
 * "active" test and the same trigger discovery the scheduler uses to fan out, so
 * this can never find a station the scheduler does not tick.
 *
 * AND A RECORD IS ONLY EVIDENCE ABOUT THIS MACHINE AT THIS BOOT. The cut-over
 * copied the MSI's record across with RESUMABLE ok in it. Read without the two
 * tests below it would have passed the Mac on the Windows box's word. A record
 * from another host, or from before this boot, is reported as exactly that and
 * never as a pass - an unknown counts as unmet, as everywhere in autonomy-check.
 *
 *   node machines/restart-record.cjs --self-test
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { discoverTriggers } = require("./triggers.cjs");

const FILE = "host-restart.json";
const STATION = "host-restart";
// A boot instant read twice drifts by the time between the reads and by clock
// steps at boot (NTP). Five minutes is far inside the shortest real gap between
// two boots and far outside any drift.
const BOOT_SLACK_MS = 5 * 60 * 1000;

const readJson = (p) => {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
};

// The scheduler's own order: the env the launchd plist sets, then the MSI path.
function ecosystemMapPath(env = process.env) {
  return [env.REFER_ECOSYSTEM_MAP, "E:/e2e-bridge/governance/ecosystem-map.json"].filter(Boolean).find((p) => fs.existsSync(p)) || null;
}

// Repos the map lists as active, present on this host, that declare the station.
function stationRepos(mapPath) {
  if (!mapPath) return [];
  const map = readJson(mapPath);
  const repos = (map && map.repos) || [];
  return repos.filter(
    (r) => r && r.path && r.status === "active" && fs.existsSync(r.path) && discoverTriggers(r.path).some((t) => t.id === STATION),
  );
}

// "Calvins-Mini.lan" and "calvins-mini" are one machine; the domain suffix
// comes and goes with the network it booted on.
const shortHost = (h) => String(h || "").toLowerCase().split(".")[0];

/**
 * Returns { record, source, why, stale }.
 *   record  the parsed host-restart.json, or null
 *   source  the repo folder it came from (null when it is this repo's own)
 *   why     when record is null: why there is none
 *   stale   when record is set but is not evidence here: why not (else null)
 */
function findRestartRecord({ ctx, mapPath, hostname = os.hostname(), bootMs = Date.now() - os.uptime() * 1000 }) {
  let record = readJson(path.join(ctx, FILE));
  let source = null;

  if (!record) {
    const found = stationRepos(mapPath)
      .map((r) => ({ repo: r, rec: readJson(path.join(r.path, ".claude/agent-context", FILE)) }))
      .filter((x) => x.rec)
      .sort((a, b) => (Date.parse(b.rec.checkedAt) || 0) - (Date.parse(a.rec.checkedAt) || 0))[0];
    if (!found) {
      const why = !mapPath
        ? "host-restart has never run here, and no ecosystem map was found to say which repo runs it"
        : stationRepos(mapPath).length
          ? `host-restart has never run (declared in ${stationRepos(mapPath).map((r) => r.repo_id || r.path).join(", ")}, no record yet)`
          : "host-restart has never run - no active repo in the ecosystem map declares it";
      return { record: null, source: null, why, stale: null };
    }
    record = found.rec;
    source = found.repo.repo_id || found.repo.path;
  }

  let stale = null;
  if (!record.host) stale = "the record does not say which machine wrote it";
  else if (shortHost(record.host) !== shortHost(hostname)) stale = `the record is from ${record.host}, not this machine (${hostname})`;
  else if (!Date.parse(record.bootedAt)) stale = "the record does not say which boot it was written in";
  else if (Math.abs(Date.parse(record.bootedAt) - bootMs) > BOOT_SLACK_MS)
    stale = `the record is from the boot of ${record.bootedAt}, not this one (${new Date(bootMs).toISOString()}) - host-restart has not run since this boot`;

  return { record, source, why: null, stale };
}

module.exports = { findRestartRecord, ecosystemMapPath, stationRepos, BOOT_SLACK_MS };

// ---- self-test --------------------------------------------------------------

if (require.main === module && process.argv.includes("--self-test")) {
  const assert = require("assert");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "restart-record-"));
  const BOOT = Date.parse("2026-12-06T01:25:03Z");
  const HOST = "Calvins-Mini.lan";
  const mkRepo = (name, { declares = false, record = null } = {}) => {
    const root = path.join(tmp, name);
    fs.mkdirSync(path.join(root, ".claude/agent-context"), { recursive: true });
    fs.mkdirSync(path.join(root, "tools/factory"), { recursive: true });
    if (declares) fs.writeFileSync(path.join(root, "tools/factory/host-restart.trigger.json"), JSON.stringify({ id: STATION, run: "noop", every: "1h" }));
    if (record) fs.writeFileSync(path.join(root, ".claude/agent-context", FILE), JSON.stringify(record));
    return root;
  };
  const rec = (o = {}) => ({ checkedAt: "2026-12-06T01:38:12Z", host: HOST, bootedAt: "2026-12-06T01:25:03Z", conditions: [{ name: "RESUMABLE", ok: true, why: "proven this boot" }], ...o });
  const writeMap = (repos) => {
    const p = path.join(tmp, `map-${Math.random().toString(36).slice(2)}.json`);
    fs.writeFileSync(p, JSON.stringify({ repos }));
    return p;
  };
  let n = 0;
  const t = (name, fn) => {
    fn();
    n++;
    console.log(`  ok  ${name}`);
  };
  try {
    const factory = mkRepo("factory");
    const tc = mkRepo("telechurch", { declares: true, record: rec() });
    const other = mkRepo("other", { record: rec({ checkedAt: "2026-12-06T02:00:00Z" }) }); // has a record but declares nothing
    const ctx = (root) => path.join(root, ".claude/agent-context");
    const map = writeMap([
      { repo_id: "factory", path: factory, status: "active" },
      { repo_id: "telechurch", path: tc, status: "active" },
      { repo_id: "other", path: other, status: "active" },
    ]);

    t("own record wins and is fresh", () => {
      const r = findRestartRecord({ ctx: ctx(tc), mapPath: map, hostname: HOST, bootMs: BOOT });
      assert.equal(r.source, null);
      assert.equal(r.stale, null);
      assert.ok(r.record);
    });
    t("no own record: read from the repo that declares the station, not from one that merely has a file", () => {
      const r = findRestartRecord({ ctx: ctx(factory), mapPath: map, hostname: HOST, bootMs: BOOT });
      assert.equal(r.source, "telechurch");
      assert.equal(r.stale, null);
    });
    t("host compared without the domain suffix", () => {
      assert.equal(findRestartRecord({ ctx: ctx(factory), mapPath: map, hostname: "calvins-mini", bootMs: BOOT }).stale, null);
    });
    t("a record from another machine is stale, never a pass", () => {
      const r = findRestartRecord({ ctx: ctx(factory), mapPath: map, hostname: "MSI", bootMs: BOOT });
      assert.match(r.stale, /not this machine/);
    });
    t("a record from an earlier boot is stale", () => {
      const r = findRestartRecord({ ctx: ctx(factory), mapPath: map, hostname: HOST, bootMs: BOOT + 3600e3 });
      assert.match(r.stale, /not this one/);
    });
    t("boot read a minute off still matches", () => {
      assert.equal(findRestartRecord({ ctx: ctx(factory), mapPath: map, hostname: HOST, bootMs: BOOT + 60e3 }).stale, null);
    });
    t("a record that names no host or no boot is stale", () => {
      const a = mkRepo("nohost", { record: rec({ host: undefined }) });
      assert.match(findRestartRecord({ ctx: ctx(a), mapPath: null, hostname: HOST, bootMs: BOOT }).stale, /which machine/);
      const b = mkRepo("noboot", { record: rec({ bootedAt: undefined }) });
      assert.match(findRestartRecord({ ctx: ctx(b), mapPath: null, hostname: HOST, bootMs: BOOT }).stale, /which boot/);
    });
    t("an inactive repo is not consulted", () => {
      const m = writeMap([{ repo_id: "telechurch", path: tc, status: "inactive" }]);
      const r = findRestartRecord({ ctx: ctx(factory), mapPath: m, hostname: HOST, bootMs: BOOT });
      assert.equal(r.record, null);
      assert.match(r.why, /no active repo/);
    });
    t("declared but never run says so", () => {
      const empty = mkRepo("declared-only", { declares: true });
      const m = writeMap([{ repo_id: "declared-only", path: empty, status: "active" }]);
      assert.match(findRestartRecord({ ctx: ctx(factory), mapPath: m, hostname: HOST, bootMs: BOOT }).why, /declared in declared-only/);
    });
    t("no map: never run here, and says why it could not look further", () => {
      assert.match(findRestartRecord({ ctx: ctx(factory), mapPath: null, hostname: HOST, bootMs: BOOT }).why, /no ecosystem map/);
    });
    t("two declaring repos: the newest record is read", () => {
      const older = mkRepo("older", { declares: true, record: rec({ checkedAt: "2026-12-06T01:30:00Z", host: "older-host" }) });
      const m = writeMap([
        { repo_id: "older", path: older, status: "active" },
        { repo_id: "telechurch", path: tc, status: "active" },
      ]);
      assert.equal(findRestartRecord({ ctx: ctx(factory), mapPath: m, hostname: HOST, bootMs: BOOT }).source, "telechurch");
    });
    console.log(`restart-record self-test: all passed (${n})`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
