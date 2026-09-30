// Typed, lossless view of one transcript JSONL record. parseTranscriptLine
// (transcript.ts) reduces records to previews and token estimates for the
// dashboard; consumers that need the content itself (full prompts, tool
// inputs, tool results with before/after file states) use parseRecord.
// Field names follow DISCOVERY.md; anything unexpected is passed through in
// `raw` rather than dropped.

export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; toolUseId: string; content: string; isError: boolean }
  | { type: "image" }
  | { type: "other"; blockType: string };

export interface TranscriptRecord {
  /** `user`, `assistant`, `system`, `attachment`, or a CLI bookkeeping type. */
  type: string;
  uuid: string | null;
  parentUuid: string | null;
  /** ISO-8601 timestamp, when present. */
  ts: string | null;
  sessionId: string | null;
  /** The claude.ai session id (`session_01…`) when the record carries one; differs from sessionId. */
  cloudSessionId: string | null;
  cwd: string | null;
  gitBranch: string | null;
  version: string | null;
  isSidechain: boolean;
  isCompactSummary: boolean;
  /** For user/assistant records: the message content as blocks (a plain string prompt becomes one text block). */
  blocks: ContentBlock[];
  /** For assistant records. */
  model: string | null;
  /** Structured tool result attached to a tool_result user record (Bash stdout, Edit originalFile, ...). */
  toolUseResult: Record<string, unknown> | null;
  /** For attachment records. */
  attachment: Record<string, unknown> | null;
  /** For system records. */
  subtype: string | null;
  raw: Record<string, unknown>;
}

function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function blocksOf(content: unknown): ContentBlock[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (!Array.isArray(content)) return [];
  const out: ContentBlock[] = [];
  for (const b of content) {
    if (b == null || typeof b !== "object") continue;
    const r = b as Record<string, unknown>;
    switch (r.type) {
      case "text":
        if (typeof r.text === "string") out.push({ type: "text", text: r.text });
        break;
      case "thinking":
        out.push({ type: "thinking", thinking: typeof r.thinking === "string" ? r.thinking : "" });
        break;
      case "tool_use":
        out.push({
          type: "tool_use",
          id: str(r.id) ?? "",
          name: str(r.name) ?? "",
          input: r.input && typeof r.input === "object" ? (r.input as Record<string, unknown>) : {},
        });
        break;
      case "tool_result": {
        const c = r.content;
        const text =
          typeof c === "string"
            ? c
            : Array.isArray(c)
              ? c.map((x) => (x && typeof x === "object" && typeof (x as { text?: unknown }).text === "string" ? (x as { text: string }).text : "")).join("\n")
              : "";
        out.push({ type: "tool_result", toolUseId: str(r.tool_use_id) ?? "", content: text, isError: r.is_error === true });
        break;
      }
      case "image":
        out.push({ type: "image" });
        break;
      default:
        out.push({ type: "other", blockType: str(r.type) ?? "unknown" });
    }
  }
  return out;
}

export function parseRecord(line: string): TranscriptRecord | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (raw == null || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const message = r.message && typeof r.message === "object" ? (r.message as Record<string, unknown>) : null;
  return {
    type: str(r.type) ?? "unknown",
    uuid: str(r.uuid),
    parentUuid: str(r.parentUuid),
    ts: str(r.timestamp),
    sessionId: str(r.sessionId),
    cloudSessionId: str(r.session_id),
    cwd: str(r.cwd),
    gitBranch: str(r.gitBranch),
    version: str(r.version),
    isSidechain: r.isSidechain === true,
    isCompactSummary: r.isCompactSummary === true,
    blocks: message ? blocksOf(message.content) : [],
    model: message ? str(message.model) : null,
    toolUseResult: r.toolUseResult && typeof r.toolUseResult === "object" ? (r.toolUseResult as Record<string, unknown>) : null,
    attachment: r.attachment && typeof r.attachment === "object" ? (r.attachment as Record<string, unknown>) : null,
    subtype: str(r.subtype),
    raw: r,
  };
}

/** Parse a whole JSONL file's text; unparseable lines are skipped. */
export function parseRecords(text: string): TranscriptRecord[] {
  const out: TranscriptRecord[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const rec = parseRecord(line);
    if (rec) out.push(rec);
  }
  return out;
}

/** The project directory name Claude Code derives from a cwd: every non-alphanumeric byte becomes "-". */
export function mungeCwd(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, "-");
}
