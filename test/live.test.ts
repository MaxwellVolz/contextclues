// Session tracking: the registry sync, the startup scan and the file watcher that
// feed the collector, against an on-disk layout like the CLI's.

import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { at, tempDir, userLine, writeFile, writeTranscript } from "./helpers.ts";

const root = tempDir("live");
const claude = join(root, "claude");
process.env.CONTEXTCLUES_DATA_DIR = join(root, "data");
process.env.CONTEXTCLUES_CLAUDE_DIR = claude;

const { Collector } = await import("../lib/collector.ts");
const { getDb } = await import("../lib/db.ts");

// A pid that is certainly alive (us) and one that is certainly not.
const LIVE_PID = process.pid;
const DEAD_PID = 999_999;

function register(pid: number, sessionId: string, fields: Record<string, unknown> = {}): void {
  writeFile(
    join(claude, "sessions", `${pid}.json`),
    JSON.stringify({ pid, sessionId, cwd: "/proj", kind: "interactive", status: "busy", ...fields }),
  );
}

function transcript(sessionId: string, lines: string[], project = "-proj"): string {
  return writeTranscript(join(claude, "projects", project, `${sessionId}.jsonl`), lines);
}

test("only a real registry change is announced, or /api/cases would refetch forever", () => {
  const collector = new Collector();
  let announced = 0;
  collector.bus.on("registry", () => announced++);

  register(LIVE_PID, "l-registry", { status: "busy" });
  collector.refreshRegistry();
  assert.equal(announced, 1, "a new session");
  collector.refreshRegistry();
  collector.refreshRegistry();
  assert.equal(announced, 1, "nothing changed");

  register(LIVE_PID, "l-registry", { status: "busy", updatedAt: 1_700_000_000_000 });
  collector.refreshRegistry();
  assert.equal(announced, 1, "a newer timestamp alone is not a change");

  register(LIVE_PID, "l-registry", { status: "idle" });
  collector.refreshRegistry();
  collector.refreshRegistry();
  assert.equal(announced, 2, "a status change, once");
});

test("a registry entry whose process is gone is not live", () => {
  getDb().upsertSession({ session_id: "l-dead", pid: DEAD_PID, live: 1 });
  register(DEAD_PID, "l-dead");
  new Collector().refreshRegistry();
  assert.equal(getDb().getSession("l-dead")!.live, 0);
});

test("a session known only by id is found on disk and ingested", () => {
  const collector = new Collector();
  assert.equal(collector.ensureTracked("l-nowhere"), false, "no transcript, nothing to track");
  assert.equal(getDb().getSession("l-nowhere"), undefined);

  const path = transcript("l-byid", [userLine("a", { uuid: "u1", ts: at(0) })], "-elsewhere");
  assert.equal(collector.ensureTracked("l-byid"), true);
  assert.equal(getDb().getSession("l-byid")!.transcript_path, path);
  assert.equal(getDb().eventsForSession("l-byid").length, 1);
});

test("a process that moves to a new session leaves only that one live", () => {
  const collector = new Collector();
  register(LIVE_PID, "l-before");
  transcript("l-before", [userLine("a", { uuid: "u1", ts: at(0) })]);
  collector.refreshRegistry();
  assert.equal(getDb().getSession("l-before")!.live, 1);

  // The registry has one file per pid, so the new session id replaces the old one.
  register(LIVE_PID, "l-after");
  transcript("l-after", [userLine("b", { uuid: "u1", ts: at(1) })]);
  collector.refreshRegistry();
  assert.equal(getDb().getSession("l-after")!.live, 1);
  assert.equal(getDb().getSession("l-before")!.live, 0);
});

test("a closed session found only by its transcript is listed with its cwd and recency", () => {
  const db = getDb();
  for (let i = 0; i < 31; i++) {
    db.upsertSession({ session_id: `l-older-${i}`, updated_at: 1000 + i, transcript_path: `/t/${i}` });
    db.upsertSession({ session_id: `l-pathless-${i}`, updated_at: Date.now() });
  }
  const path = transcript("l-cold", [userLine("a", { uuid: "u1", ts: at(0), cwd: "/work/cold" })]);
  new Collector().trackSession("l-cold", path);

  const row = db.listSessions(30).find((s) => s.session_id === "l-cold");
  assert.ok(row, "not pushed off the list by older or unusable rows");
  assert.equal(row.cwd, "/work/cold");
  assert.equal(row.updated_at, Math.round(statSync(path).mtimeMs));
});

test("a session already live at startup is watched, not just polled", async (t) => {
  register(LIVE_PID, "l-startup");
  const path = transcript("l-startup", [userLine("a", { uuid: "u1", ts: at(0) })]);

  const collector = new Collector();
  t.after(async () => {
    await collector["transcriptWatcher"]?.close();
    await collector["sessionsWatcher"]?.close();
  });
  collector.start();
  assert.equal(getDb().eventsForSession("l-startup").length, 1, "ingested on start");

  // Let the watcher take its first look at the file, then append.
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const updated = new Promise<string>((resolve, reject) => {
    collector.bus.once("update", resolve);
    // Well under the 15s registry poll, which would eventually hide a missing watch.
    setTimeout(() => reject(new Error("no update event")), 8000).unref();
  });
  appendFileSync(path, userLine("b", { uuid: "u2", ts: at(1) }) + "\n", "utf8");

  assert.equal(await updated, "l-startup");
  assert.equal(getDb().eventsForSession("l-startup").length, 2);
});
