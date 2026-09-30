import assert from "node:assert/strict";
import { test } from "node:test";
import { mungeCwd, parseRecord, parseRecords } from "../dist/index.js";

const base = { uuid: "u1", parentUuid: null, sessionId: "s1", session_id: "session_01ABC", timestamp: "2026-09-29T10:00:00.000Z", cwd: "/Users/x/app", gitBranch: "main", version: "2.1.251", isSidechain: false };

test("parseRecord: user prompt string becomes one text block", () => {
  const r = parseRecord(JSON.stringify({ ...base, type: "user", message: { role: "user", content: "hello" } }));
  assert.ok(r);
  assert.equal(r.type, "user");
  assert.equal(r.cloudSessionId, "session_01ABC");
  assert.deepEqual(r.blocks, [{ type: "text", text: "hello" }]);
  assert.equal(r.toolUseResult, null);
});

test("parseRecord: assistant tool_use keeps the full input", () => {
  const input = { file_path: "/Users/x/app/a.ts", old_string: "a", new_string: "b", replace_all: false };
  const r = parseRecord(JSON.stringify({ ...base, type: "assistant", message: { model: "claude-x", content: [{ type: "text", text: "Editing." }, { type: "tool_use", id: "t1", name: "Edit", input }] } }));
  assert.ok(r);
  assert.equal(r.model, "claude-x");
  assert.deepEqual(r.blocks[1], { type: "tool_use", id: "t1", name: "Edit", input });
});

test("parseRecord: tool_result user record exposes toolUseResult and flattened content", () => {
  const rec = { ...base, type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "ok" }], is_error: false }] }, toolUseResult: { filePath: "/Users/x/app/a.ts", originalFile: "a", structuredPatch: [] } };
  const r = parseRecord(JSON.stringify(rec));
  assert.ok(r);
  assert.deepEqual(r.blocks, [{ type: "tool_result", toolUseId: "t1", content: "ok", isError: false }]);
  assert.equal(r.toolUseResult?.originalFile, "a");
});

test("parseRecord: bookkeeping, attachment and system records pass through", () => {
  const a = parseRecord(JSON.stringify({ ...base, type: "attachment", attachment: { type: "skill_listing", names: ["x"] } }));
  assert.equal(a?.attachment?.type, "skill_listing");
  const s = parseRecord(JSON.stringify({ ...base, type: "system", subtype: "compact_boundary", compactMetadata: { trigger: "auto" } }));
  assert.equal(s?.subtype, "compact_boundary");
  assert.equal((s?.raw.compactMetadata as { trigger: string }).trigger, "auto");
  const m = parseRecord(JSON.stringify({ type: "last-prompt", lastPrompt: "x" }));
  assert.equal(m?.type, "last-prompt");
  assert.equal(m?.ts, null);
});

test("parseRecord: garbage and non-objects yield null; parseRecords skips them", () => {
  assert.equal(parseRecord("{not json"), null);
  assert.equal(parseRecord("42"), null);
  const recs = parseRecords(`${JSON.stringify({ type: "user", message: "hi" })}\n\nnope\n${JSON.stringify({ type: "mode" })}\n`);
  assert.deepEqual(recs.map((r) => r.type), ["user", "mode"]);
});

test("mungeCwd matches Claude Code's project directory naming", () => {
  assert.equal(mungeCwd("/Users/mvolz/_git/bip"), "-Users-mvolz--git-bip");
});
