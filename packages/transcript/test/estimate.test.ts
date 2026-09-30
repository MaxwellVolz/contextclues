import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateTokens, formatTokens } from "../dist/index.js";

test("estimateTokens uses chars/4 rounded up", () => {
  assert.equal(estimateTokens(0), 0);
  assert.equal(estimateTokens(4), 1);
  assert.equal(estimateTokens(5), 2);
  assert.equal(estimateTokens(-10), 0);
});

// Full window-table coverage lives in the app's test/trajectory.test.ts. This case previously
// asserted a 200k default, which was the bug: every current model is 1M.

test("formatTokens", () => {
  assert.equal(formatTokens(998_375), "998k");
  assert.equal(formatTokens(1_500_000), "1.50M");
  assert.equal(formatTokens(999), "999");
  assert.equal(formatTokens(null), "—");
});
