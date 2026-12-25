# contextclues-transcript

A read-only parser for Claude Code's on-disk session data: the live session registry
and the append-only transcript JSONL. It is the parsing core of
[ContextClues](https://github.com/MaxwellVolz/contextclues), published on its own so
other tools can read Claude Code sessions without writing a second parser.

Zero runtime dependencies. Node 22.13 or newer. ESM only.

```sh
npm install contextclues-transcript
```

## What it parses

Claude Code keeps two things this package reads, both under `~/.claude` by default:

| Path | What it is |
|---|---|
| `sessions/<pid>.json` | One file per running (or recently exited) CLI process: pid, session id, cwd, version, kind, status. |
| `projects/<munged-cwd>/<sessionId>.jsonl` | The full transcript, one JSON record per line: user prompts, assistant turns with API usage, tool results, injected context, compaction boundaries, CLI bookkeeping. |

Every field the parser relies on was verified against real files. The record types,
their fields, and what can and cannot be known about context usage are documented in
[DISCOVERY.md](https://github.com/MaxwellVolz/contextclues/blob/main/DISCOVERY.md) at the
repository root. Unknown record shapes never throw: they come back as a `meta` event with
a labeled preview, so a new CLI version degrades to "visible but not counted" rather than
crashing the caller.

Nothing here writes. Claude's files are only ever opened for reading.

## Two levels of parsing

- `parseTranscriptLine(line, lineNo)` reduces a record to what the dashboard needs:
  category, size, a redacted 280-character preview, tool-use references, usage.
- `parseRecord(line)` / `parseRecords(text)` keep the content: full prompt text,
  assistant text, `tool_use` inputs, `tool_result` output, and the structured
  `toolUseResult` (Bash stdout/stderr, Edit/Write `originalFile` and
  `structuredPatch`, Agent ids). Use this when you need what was said and done,
  not how much of the context it occupied. `mungeCwd(cwd)` gives the project
  directory name Claude Code derives from a working directory.

## Public API

```ts
import {
  // transcript lines
  parseTranscriptLine, parseRecord, parseRecords,
  // session discovery
  claudeDir, readSessionRegistry, findTranscript, listRecentTranscripts, mungeCwd,
  // helpers
  estimateTokens, contextWindowForModel, formatTokens, redact, redactedPreview,
} from "contextclues-transcript";

import type {
  TranscriptRecord, ContentBlock, NormalizedEvent, EventExtra, ToolUseRef, UsageObserved, CompactObserved,
  EvidenceCategory, RegistryEntry, RecentTranscript, WindowInfo,
} from "contextclues-transcript";
```

**`parseTranscriptLine(raw, lineNo)`** turns one JSONL line into a `NormalizedEvent`, or
`null` if the line is not a JSON object. Each event carries:

- `category`: `user_message`, `assistant_message`, `tool_result`, `injected_context`,
  `summary` (a compaction summary), `system_event`, or `meta` (CLI bookkeeping, never sent
  to the model).
- `chars` and `estTokens`: the content size and a chars/4 estimate. Thinking blocks are
  excluded; they are not part of the context.
- `preview`: a whitespace-collapsed, secret-redacted excerpt, safe to store or display.
- `toolUses`: each `tool_use` block in an assistant turn, with the file path pulled out of
  the input when there is one.
- `extra`: what the record observed directly. `usage` (input, cache read, cache creation,
  output tokens), `model` and `messageId` on assistant turns (one API request is written as
  a record per content block, all with the same `messageId` and `usage`); `compact` (trigger, pre/post token counts,
  preserved uuids) on compaction boundaries; `budgetTokensLeft`, `skillNames`,
  `toolsAdded`/`toolsRemoved` on the attachments that carry them.

**`readSessionRegistry()`** lists every `sessions/<pid>.json`, with `alive` set from a
signal-0 liveness check on the pid. **`findTranscript(sessionId)`** locates the transcript
by filename across every project directory, so the CLI's path-munging scheme is never
reimplemented; if several match, the most recently modified wins. **`listRecentTranscripts(hours = 24)`** returns transcripts modified within
the window, newest first.

**`estimateTokens(chars)`** is the chars/4 heuristic. **`contextWindowForModel(id)`** maps a
model id to an assumed context window, or `null` when the id is unrecognized.
**`formatTokens(n)`** renders `998k`, `1.50M`, `—`. **`redact(text)`** scrubs API keys,
tokens, private keys, URL credentials and secret-looking assignments;
**`redactedPreview(text, max = 280)`** redacts, collapses whitespace and clamps.

The helpers are also available from `contextclues-transcript/estimate`, which imports no
Node built-ins and is safe in browser bundles.

### Example

Sum the observed context of a live session's last assistant turn:

```ts
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { findTranscript, parseTranscriptLine, readSessionRegistry } from "contextclues-transcript";

const live = readSessionRegistry().find((s) => s.alive);
if (!live) throw new Error("no running Claude Code session");

const path = findTranscript(live.sessionId);
if (!path) throw new Error(`no transcript for ${live.sessionId}`);

let lineNo = 0;
let lastUsage: { input: number; cacheRead: number; cacheCreation: number; output: number } | undefined;
for await (const line of createInterface({ input: createReadStream(path) })) {
  const ev = parseTranscriptLine(line, ++lineNo);
  if (ev?.category === "assistant_message" && !ev.isSidechain && ev.extra.usage) {
    lastUsage = ev.extra.usage;
  }
}

if (lastUsage) {
  const { input, cacheRead, cacheCreation, output } = lastUsage;
  console.log(`context: ${input + cacheRead + cacheCreation + output} tokens`);
}
```

## Overriding the Claude directory

Discovery looks in `~/.claude`. Two environment variables change that, checked in order:

1. `CONTEXTCLUES_CLAUDE_DIR`, kept for compatibility with existing ContextClues setups.
2. `CLAUDE_DIR`, the generic name for any other tool.

The first one that is set wins. Tests use this to point the parser at a temp directory.

## Development

This package lives in the ContextClues monorepo under `packages/transcript` and is
consumed by the app through an npm workspace link.

```sh
npm run build   # tsc -> dist/
npm test        # builds, then runs test/*.test.ts against dist/
```

MIT, Maxwell Volz.
