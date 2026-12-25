// An index written by an older parser is derived data: it is emptied and rebuilt.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { tempDir } from "./helpers.ts";

const data = join(tempDir("index-version"), "data");
process.env.CONTEXTCLUES_DATA_DIR = data;

const { getDb } = await import("../lib/db.ts");

test("an index from before versioning is emptied, on disk too, but keeps its sessions", () => {
  const { constructor: Db } = getDb() as unknown as { constructor: new (dir: string) => ReturnType<typeof getDb> };
  const dir = join(data, "old");
  mkdirSync(dir, { recursive: true });

  // Lay the current schema down, then make it look like an unversioned index.
  const secret = "hunter2" + "-unredacted-preview";
  const first = new Db(dir);
  first.upsertSession({ session_id: "v-old", cwd: "/proj", transcript_path: "/t/v-old.jsonl" });
  first.upsertToolUse({
    toolUseId: "t1", sessionId: "v-old", lineNo: 1, ts: null, name: "Read", filePath: null, inputPreview: secret,
  });
  first.setIngestState("v-old", "/t/v-old.jsonl", 100, 1);
  first.db.exec("PRAGMA user_version = 0");
  first.db.close();

  const reopened = new Db(dir);
  assert.deepEqual(reopened.toolUsesForSession("v-old"), []);
  assert.equal(reopened.getIngestState("v-old"), undefined, "so the transcript is read from the top");
  assert.equal(reopened.getSession("v-old")!.cwd, "/proj");
  for (const f of readdirSync(dir)) {
    assert.ok(!readFileSync(join(dir, f)).includes(secret), `old preview still readable in ${f}`);
  }

  // A current index is left alone.
  reopened.setIngestState("v-old", "/t/v-old.jsonl", 50, 1);
  reopened.db.close();
  const again = new Db(dir);
  assert.equal(again.getIngestState("v-old")!.byte_offset, 50);
  again.db.close();
});
