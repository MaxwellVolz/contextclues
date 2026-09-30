// Public API of contextclues-transcript: a read-only parser for Claude Code's
// on-disk session registry and transcript JSONL. See README.md and DISCOVERY.md.

export { parseTranscriptLine } from "./transcript.js";
export type {
  NormalizedEvent,
  EventExtra,
  ToolUseRef,
  UsageObserved,
  CompactObserved,
} from "./transcript.js";

export { claudeDir, readSessionRegistry, findTranscript, listRecentTranscripts } from "./registry.js";
export type { RegistryEntry, RecentTranscript } from "./registry.js";

export { estimateTokens, contextWindowForModel, formatTokens } from "./estimate.js";
export type { WindowInfo } from "./estimate.js";

export { redact, redactedPreview } from "./redact.js";

export type { EvidenceCategory } from "./types.js";

export { parseRecord, parseRecords, mungeCwd } from "./record.js";
export type { TranscriptRecord, ContentBlock } from "./record.js";
