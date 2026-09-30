import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveClues } from "../lib/clues.ts";
import type { Meter } from "../lib/types.ts";

// Parser, estimate and redaction cases live in packages/transcript/test.

function meterAt(pct: number): Meter {
  const max = 200_000;
  return {
    contextTokens: Math.round((pct / 100) * max),
    observedAt: new Date().toISOString(),
    maxTokens: max,
    maxTokensConfidence: "assumed",
    pct,
    model: "claude-fable-5",
    usageBreakdown: null,
    estTokensSinceObserved: 0,
    budgetTokensLeft: null,
    confidence: "observed",
  };
}

test("clue engine: pressure, duplicate reads, compaction", () => {
  const clues = deriveClues({
    meter: meterAt(88),
    evidence: [],
    toolUses: [
      { tool_use_id: "1", session_id: "s", line_no: 1, ts: null, name: "Read", file_path: "/a.ts", input_preview: "", result_chars: 4000, result_line_no: 2 },
      { tool_use_id: "2", session_id: "s", line_no: 3, ts: null, name: "Read", file_path: "/a.ts", input_preview: "", result_chars: 4000, result_line_no: 4 },
      { tool_use_id: "3", session_id: "s", line_no: 5, ts: null, name: "Read", file_path: "/a.ts", input_preview: "", result_chars: 4000, result_line_no: 6 },
    ],
    tools: [],
    compactions: [{ lineNo: 10, trigger: "auto", preTokens: 998375, postTokens: 34405 }],
    compactedOutCount: 42,
  });
  assert.ok(clues.some((c) => c.id === "pressure" && c.severity === "warning"));
  const dup = clues.find((c) => c.id.startsWith("dupfile-"));
  assert.ok(dup);
  assert.match(dup!.title, /loaded 3 times/);
  const compact = clues.find((c) => c.id.startsWith("compact-"));
  assert.ok(compact);
  assert.match(compact!.title, /replaced 42 earlier records/);
});
