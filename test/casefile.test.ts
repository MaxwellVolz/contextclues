// End-to-end coverage of the case-file assembly: real transcript lines, through the
// real ingest path, into the payload the API serves.

import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { join } from "node:path";

import {
  assistantLine,
  at,
  attachmentLine,
  compactBoundaryLine,
  compactSummaryLine,
  tempDir,
  toolResultLine,
  userLine,
  writeTranscript,
} from "./helpers.ts";

// Both must be set before anything calls getDb() / claudeDir().
const root = tempDir("casefile");
process.env.CONTEXTCLUES_DATA_DIR = join(root, "data");
process.env.CONTEXTCLUES_CLAUDE_DIR = join(root, "claude");

const { buildCaseFile } = await import("../lib/casefile.ts");
const { Collector } = await import("../lib/collector.ts");
const { getDb } = await import("../lib/db.ts");

/** Write a transcript, register the session, and run the real incremental ingest. */
function ingest(sessionId: string, lines: string[]): void {
  const path = join(root, "transcripts", `${sessionId}.jsonl`);
  writeTranscript(path, lines);
  getDb().upsertSession({ session_id: sessionId, cwd: null, transcript_path: path });
  new Collector().ingest(sessionId, path);
}

/**
 * A session that exercises every inclusion branch: a preserved record, a dropped
 * record, the boundary itself, the replacement summary, a meta record and a sidechain.
 */
function compactedSession(sessionId: string): void {
  ingest(sessionId, [
    userLine("investigate the parser", { uuid: "u1", ts: at(0) }),
    assistantLine({
      uuid: "a1",
      ts: at(1),
      text: "Reading it.",
      model: "claude-opus-5",
      usage: { input: 5, cacheRead: 10_000, cacheCreation: 500, output: 100 },
      toolUses: [{ id: "toolu_1", name: "Read", input: { file_path: "/src/parser.ts" } }],
    }),
    toolResultLine("toolu_1", "x".repeat(4000), { uuid: "r1", ts: at(2) }),
    attachmentLine(
      "total_tokens_reminder",
      { text: "<total_tokens>1,234,567 tokens left</total_tokens>" },
      { uuid: "at1", ts: at(3) },
    ),
    compactBoundaryLine({
      uuid: "c1",
      ts: at(4),
      preTokens: 900_000,
      postTokens: 40_000,
      preservedUuids: ["u1"],
    }),
    compactSummaryLine("Summary of the work so far.", { uuid: "s1", ts: at(5) }),
    assistantLine({
      uuid: "a2",
      ts: at(6),
      text: "Done.",
      model: "claude-opus-5",
      usage: { input: 20, cacheRead: 40_000, cacheCreation: 1000, output: 300 },
    }),
    JSON.stringify({ type: "file-history-snapshot", uuid: "m1", timestamp: at(7) }),
    assistantLine({
      uuid: "a3",
      ts: at(8),
      text: "subagent turn",
      model: "claude-opus-5",
      isSidechain: true,
      usage: { input: 9, cacheRead: 999_999, output: 1 },
    }),
  ]);
}

test("unknown session ids yield null rather than an empty case file", () => {
  assert.equal(buildCaseFile("no-such-session"), null);
});

// ---------- meter ----------

test("meter reads the last main-chain usage record, ignoring sidechains", () => {
  compactedSession("s-meter");
  const cf = buildCaseFile("s-meter")!;
  assert.ok(cf);
  // a2, not the much larger sidechain turn a3 that follows it.
  assert.equal(cf.meter.contextTokens, 20 + 40_000 + 1000 + 300);
  assert.deepEqual(cf.meter.usageBreakdown, {
    input: 20,
    cacheRead: 40_000,
    cacheCreation: 1000,
    output: 300,
  });
  assert.equal(cf.meter.observedAt, at(6));
  assert.equal(cf.meter.confidence, "observed");
});

test("meter divides by the model's window and picks up the session token budget", () => {
  compactedSession("s-meter2");
  const cf = buildCaseFile("s-meter2")!;
  assert.equal(cf.meter.model, "claude-opus-5", "model is captured from the transcript");
  assert.equal(cf.meter.maxTokens, 1_000_000);
  assert.equal(cf.meter.maxTokensConfidence, "assumed");
  assert.ok(Math.abs(cf.meter.pct! - (41_320 / 1_000_000) * 100) < 1e-9);
  assert.equal(cf.meter.budgetTokensLeft, 1_234_567, "comma-separated figure is parsed");
});

test("meter falls back to estimates when no usage has been observed", () => {
  ingest("s-nousage", [userLine("hello", { uuid: "u1", ts: at(0) })]);
  const cf = buildCaseFile("s-nousage")!;
  assert.equal(cf.meter.contextTokens, null);
  assert.equal(cf.meter.pct, null);
  assert.equal(cf.meter.confidence, "estimated");
  assert.ok(cf.meter.estTokensSinceObserved > 0, "everything counts as since-observed");
  assert.ok(cf.clues.some((c) => c.id === "no-usage"));
});

test("an unrecognized model yields a null window and says so, rather than guessing", () => {
  ingest("s-unknown-model", [
    assistantLine({ uuid: "a1", ts: at(0), text: "hi", model: "some-other-llm", usage: { input: 10 } }),
  ]);
  const cf = buildCaseFile("s-unknown-model")!;
  assert.equal(cf.meter.maxTokens, null);
  assert.equal(cf.meter.pct, null);
  assert.ok(cf.notes.some((n) => /window unknown/i.test(n)));
});

test("observed usage above the table's window overrides the table instead of reporting >100%", () => {
  ingest("s-bigger-window", [
    assistantLine({
      uuid: "a1",
      ts: at(0),
      text: "hi",
      model: "claude-haiku-4-5", // table says 200K
      usage: { input: 10, cacheRead: 300_000 },
    }),
  ]);
  const cf = buildCaseFile("s-bigger-window")!;
  assert.equal(cf.meter.maxTokens, 1_000_000);
  assert.equal(cf.meter.maxTokensConfidence, "inferred");
  assert.ok(cf.meter.pct! < 100);
  assert.ok(cf.notes.some((n) => /evidently has a larger one/.test(n)));
});

test("a synthetic record mid-session is not a request and does not disturb the meter", () => {
  const turn = (n: number, tokens: number) =>
    assistantLine({ uuid: `a${n}`, ts: at(n), text: "ok", model: "claude-opus-5", usage: { input: tokens } });
  ingest("s-synthetic", [
    turn(1, 400_000),
    turn(2, 401_000),
    turn(3, 402_000),
    assistantLine({ uuid: "x1", ts: at(4), text: "interrupted", model: "<synthetic>", usage: { input: 0 } }),
  ]);
  const paused = buildCaseFile("s-synthetic")!;
  assert.equal(paused.meter.contextTokens, 402_000);
  assert.equal(paused.meter.model, "claude-opus-5");
  assert.equal(paused.meter.maxTokens, 1_000_000);
  assert.ok(!paused.activity.some((a) => /context at 0 tokens/.test(a.title)));

  appendFileSync(join(root, "transcripts", "s-synthetic.jsonl"), turn(5, 403_000) + "\n");
  new Collector().ingest("s-synthetic", join(root, "transcripts", "s-synthetic.jsonl"));
  const resumed = buildCaseFile("s-synthetic")!;
  assert.equal(resumed.trajectory.totalTurns, 4);
  assert.equal(resumed.trajectory.burnRatePerTurn, 1000, "no 0-to-full jump counted as growth");
});

test("right after a compaction the meter shows the compacted size, not the old one", () => {
  ingest("s-just-compacted", [
    assistantLine({ uuid: "a1", ts: at(0), text: "big", model: "claude-opus-5", usage: { input: 900_000 } }),
    compactBoundaryLine({ uuid: "c1", ts: at(1), preTokens: 900_000, postTokens: 40_000 }),
    compactSummaryLine("s".repeat(4000), { uuid: "s1", ts: at(2) }),
    userLine("next", { uuid: "u1", ts: at(3) }),
  ]);
  const cf = buildCaseFile("s-just-compacted")!;
  assert.equal(cf.meter.contextTokens, 40_000);
  assert.equal(cf.meter.pct, 4);
  assert.equal(cf.meter.observedAt, at(1));
  assert.equal(cf.meter.confidence, "observed");
  assert.equal(cf.meter.usageBreakdown, null, "the old request's breakdown no longer applies");
  assert.equal(cf.meter.estTokensSinceObserved, 1, "only the new prompt; the summary is in the 40k");
  assert.ok(!cf.clues.some((c) => /% full/.test(c.title)), "no pressure warning");
  assert.ok(cf.composition.find((c) => c.key === "overhead")!.estTokens < 40_000);
});

// ---------- inclusion ----------

test("inclusion: preserved, dropped, summary, meta and sidechain each get their own verdict", () => {
  compactedSession("s-incl");
  const cf = buildCaseFile("s-incl")!;
  const byUuid = new Map(cf.evidence.map((e) => [e.uuid, e]));

  assert.equal(byUuid.get("u1")!.inclusion, "assumed-included");
  assert.match(byUuid.get("u1")!.inclusionReason, /preserved/i);

  assert.equal(byUuid.get("r1")!.inclusion, "compacted-out");
  assert.match(byUuid.get("r1")!.inclusionReason, /Dropped by the compaction/);

  assert.equal(byUuid.get("s1")!.inclusion, "assumed-included");
  assert.equal(byUuid.get("s1")!.category, "summary");

  assert.equal(byUuid.get("a2")!.inclusion, "assumed-included");

  assert.equal(byUuid.get("m1")!.inclusion, "not-sent");
  assert.equal(byUuid.get("m1")!.category, "meta");
  assert.equal(byUuid.get("m1")!.estTokens, 0);

  assert.equal(byUuid.get("a3")!.inclusion, "not-sent");
  assert.match(byUuid.get("a3")!.inclusionReason, /sidechain/i);
});

test("only the latest compaction's summary is still in context", () => {
  ingest("s-twice", [
    userLine("start", { uuid: "u1", ts: at(0) }),
    compactBoundaryLine({ uuid: "c1", ts: at(1) }),
    compactSummaryLine("x".repeat(40_000), { uuid: "s1", ts: at(2) }),
    userLine("more", { uuid: "u2", ts: at(3) }),
    compactBoundaryLine({ uuid: "c2", ts: at(4) }),
    compactSummaryLine("y".repeat(40_000), { uuid: "s2", ts: at(5) }),
  ]);
  const cf = buildCaseFile("s-twice")!;
  const byUuid = new Map(cf.evidence.map((e) => [e.uuid, e]));
  assert.equal(byUuid.get("s1")!.inclusion, "compacted-out");
  assert.equal(byUuid.get("s2")!.inclusion, "assumed-included");
  const slice = cf.composition.find((c) => c.key === "summary")!;
  assert.deepEqual([slice.count, slice.estTokens], [1, 10_000]);
});

// ---------- composition ----------

test("composition aggregates included evidence and infers the unaccounted remainder", () => {
  compactedSession("s-comp");
  const cf = buildCaseFile("s-comp")!;
  const keys = cf.composition.map((c) => c.key);

  assert.ok(keys.includes("user_message"));
  assert.ok(keys.includes("summary"));
  assert.ok(!keys.includes("meta"), "meta is never part of the prompt");
  assert.ok(
    !cf.composition.some((c) => c.key === "tool_result"),
    "the compacted-out tool result must not be counted as in-context",
  );

  const overhead = cf.composition.find((c) => c.key === "overhead")!;
  assert.ok(overhead, "system prompt / tool schemas appear as the inferred remainder");
  assert.equal(overhead.confidence, "inferred");
  const accounted = cf.composition.filter((c) => c.key !== "overhead").reduce((s, c) => s + c.estTokens, 0);
  assert.equal(accounted + overhead.estTokens, cf.meter.contextTokens);

  // Measured categories rank by size; the inferred remainder is pinned last.
  assert.equal(cf.composition.at(-1)!.key, "overhead");
  const measured = cf.composition.filter((c) => c.key !== "overhead").map((c) => c.estTokens);
  assert.deepEqual([...measured].sort((a, b) => b - a), measured, "largest first");
});

test("composition reports rather than hides estimates that exceed the observed total", () => {
  // A huge tool result with a tiny observed window: chars/4 must overshoot.
  ingest("s-over", [
    assistantLine({
      uuid: "a1",
      ts: at(0),
      model: "claude-opus-5",
      text: "reading",
      usage: { input: 100 },
      toolUses: [{ id: "toolu_1", name: "Read", input: { file_path: "/big.txt" } }],
    }),
    toolResultLine("toolu_1", "y".repeat(200_000), { uuid: "r1", ts: at(1) }),
  ]);
  const cf = buildCaseFile("s-over")!;
  assert.ok(!cf.composition.some((c) => c.key === "overhead"), "no negative overhead slice");
  assert.ok(cf.notes.some((n) => /exceed the observed total/.test(n)));
});

// ---------- trajectory ----------

test("trajectory keeps one point per usage-bearing request and marks the compaction", () => {
  compactedSession("s-traj");
  const cf = buildCaseFile("s-traj")!;
  assert.equal(cf.trajectory.totalTurns, 2, "a1 and a2; the sidechain turn is excluded");
  assert.equal(cf.trajectory.turns[0].contextTokens, 5 + 10_000 + 500 + 100);
  assert.equal(cf.trajectory.turns[0].afterCompaction, false);
  assert.equal(cf.trajectory.turns[1].afterCompaction, true, "a2 follows the boundary");
  assert.deepEqual(cf.trajectory.turns.map((t) => t.n), [1, 2]);
});

test("a request written as one record per content block is one turn", () => {
  const lines: string[] = [compactBoundaryLine({ uuid: "c0", ts: at(0) })];
  for (let n = 1; n <= 4; n++) {
    const common = { id: `msg_${n}`, model: "claude-opus-5", usage: { input: 100_000 + n * 1000 } };
    lines.push(
      assistantLine({ ...common, uuid: `t${n}`, ts: at(n), text: "thinking aloud" }),
      assistantLine({ ...common, uuid: `x${n}`, ts: at(n), toolUses: [{ id: `toolu_s${n}a`, name: "Read" }] }),
      // A fast tool can finish before the request's next block is written.
      toolResultLine(`toolu_s${n}a`, "ok", { uuid: `r${n}`, ts: at(n) }),
      assistantLine({ ...common, uuid: `y${n}`, ts: at(n), toolUses: [{ id: `toolu_s${n}b`, name: "Read" }] }),
    );
  }
  ingest("s-split", lines);
  const cf = buildCaseFile("s-split")!;

  assert.equal(cf.trajectory.totalTurns, 4);
  assert.deepEqual(cf.trajectory.turns.map((t) => t.n), [1, 2, 3, 4]);
  assert.deepEqual(cf.trajectory.turns.map((t) => t.afterCompaction), [true, false, false, false]);
  assert.equal(cf.trajectory.burnRatePerTurn, 1000);

  assert.equal(cf.activity.filter((a) => a.kind === "assistant_reply").length, 4);
  assert.equal(cf.activity.filter((a) => a.kind === "file_read").length, 8, "every tool call is still listed");
});

// ---------- tools ----------

test("tool registry ranks observed use above configuration above the static built-in list", () => {
  ingest("s-tools", [
    attachmentLine("deferred_tools_delta", {
      addedNames: ["WebFetch", "mcp__linear__list_issues"],
      removedNames: [],
    }),
    attachmentLine("skill_listing", { names: ["brainstorming"] }),
    assistantLine({
      uuid: "a1",
      ts: at(1),
      model: "claude-opus-5",
      usage: { input: 10 },
      toolUses: [
        { id: "toolu_1", name: "Read", input: { file_path: "/a.ts" } },
        { id: "toolu_2", name: "mcp__linear__list_issues", input: {} },
      ],
    }),
    assistantLine({
      uuid: "a2",
      ts: at(2),
      model: "claude-opus-5",
      usage: { input: 20 },
      toolUses: [{ id: "toolu_3", name: "Read", input: { file_path: "/b.ts" } }],
    }),
  ]);
  const cf = buildCaseFile("s-tools")!;
  const byName = new Map(cf.tools.map((t) => [t.name, t]));

  const read = byName.get("Read")!;
  assert.equal(read.status, "used");
  assert.equal(read.useCount, 2);
  assert.equal(read.lastUsedAt, at(2));

  // A deferred tool that was then actually called must read as used, with its real provider.
  const mcp = byName.get("mcp__linear__list_issues")!;
  assert.equal(mcp.status, "used");
  assert.equal(mcp.provider, 'MCP server "linear"');

  // Listed but never invoked.
  assert.equal(byName.get("skill:brainstorming")!.status, "active");
  assert.equal(byName.get("WebFetch")!.status, "deferred", "deferred beats the assumed built-in");
  assert.equal(byName.get("Grep")!.status, "assumed");

  const rank = ["used", "active", "deferred", "configured", "assumed"];
  const positions = cf.tools.map((t) => rank.indexOf(t.status));
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, "sorted by signal strength");
});

test("a missing ~/.claude.json is surfaced as a note, not silently a smaller registry", () => {
  compactedSession("s-confignote");
  const cf = buildCaseFile("s-confignote")!;
  assert.ok(cf.notes.some((n) => /MCP configuration unknown/.test(n)));
});

// ---------- activity ----------

test("activity is newest-first and separates file reads, tool calls and compactions", () => {
  compactedSession("s-act");
  const cf = buildCaseFile("s-act")!;
  const kinds = cf.activity.map((a) => a.kind);

  assert.ok(kinds.includes("file_read"), "a Read call is its own kind");
  assert.ok(kinds.includes("tool_result"));
  assert.ok(kinds.includes("compaction"));
  assert.ok(kinds.includes("user_prompt"));
  assert.ok(!cf.activity.some((a) => a.detail?.includes("subagent turn")), "sidechains excluded");

  const times = cf.activity.filter((a) => a.ts).map((a) => Date.parse(a.ts!));
  assert.deepEqual([...times].sort((a, b) => b - a), times, "newest first");
});

test("activity order within a turn, and the cap at the newest 150", () => {
  const lines = [
    userLine("go", { uuid: "u0", ts: at(0) }),
    assistantLine({
      uuid: "a1",
      ts: at(1),
      text: "two calls",
      model: "claude-opus-5",
      usage: { input: 100 },
      toolUses: [
        { id: "toolu_o1", name: "Read", input: { file_path: "/a.ts" } },
        { id: "toolu_o2", name: "Bash", input: { command: "ls" } },
      ],
    }),
  ];
  ingest("s-order", lines);
  assert.deepEqual(
    buildCaseFile("s-order")!.activity.map((a) => a.id.slice("s-order:".length)),
    ["2:turn", "2:toolu_o2", "2:toolu_o1", "1"],
    "newest first: the turn total, then its calls from last to first",
  );

  // 149 newer prompts leave room for exactly one entry of the turn.
  for (let i = 0; i < 149; i++) lines.push(userLine(`msg ${i}`, { uuid: `m${i}`, ts: at(2 + i) }));
  ingest("s-order-cap", lines.map((l) => l.replaceAll("toolu_o", "toolu_c")));
  const ids = buildCaseFile("s-order-cap")!.activity.map((a) => a.id.slice("s-order-cap:".length));
  assert.equal(ids.length, 150);
  assert.equal(ids[0], "151");
  assert.equal(ids.at(-1), "2:turn");
});

// ---------- evidence cap ----------

test("very long sessions transport the newest window and say how much was cut", () => {
  const lines: string[] = [];
  for (let i = 0; i < 830; i++) lines.push(userLine(`msg ${i}`, { uuid: `u${i}`, ts: at(i) }));
  ingest("s-cap", lines);
  const cf = buildCaseFile("s-cap")!;

  assert.equal(cf.evidence.length, 800);
  assert.equal(cf.evidence.at(-1)!.uuid, "u829", "the newest entry is kept");
  assert.equal(cf.case.eventCount, 830, "the count still reports the whole session");
  assert.ok(cf.notes.some((n) => /most recent 800 of 830/.test(n)));
});

// ---------- case summary ----------

test("the case summary carries the session identity through unchanged", () => {
  compactedSession("s-summary");
  const cf = buildCaseFile("s-summary")!;
  assert.equal(cf.case.sessionId, "s-summary");
  assert.equal(cf.case.eventCount, 9);
  assert.equal(cf.case.model, "claude-opus-5");
  assert.ok(cf.case.transcriptPath?.endsWith("s-summary.jsonl"));
  assert.ok(!Number.isNaN(Date.parse(cf.generatedAt)));
});
