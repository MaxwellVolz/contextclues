// Types shared by the parser and its consumers.

/** The bucket a transcript record lands in for context accounting. */
export type EvidenceCategory =
  | "user_message"
  | "assistant_message"
  | "tool_result"
  | "injected_context"
  | "summary"
  | "system_event"
  | "meta";
