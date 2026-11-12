/** Defaults shared by the seed script and first-run setup. */

export const DEFAULT_STAGES = [
  { key: "new", name: "New", color: "#64748b" },
  { key: "researched", name: "Researched", color: "#0ea5e9" },
  { key: "contacted", name: "Contacted", color: "#6366f1" },
  { key: "replied", name: "Replied", color: "#a855f7" },
  { key: "call_booked", name: "Call Booked", color: "#f59e0b" },
  { key: "proposal_sent", name: "Proposal Sent", color: "#f97316" },
  { key: "won", name: "Won", color: "#22c55e", isWon: true },
  { key: "lost", name: "Lost", color: "#ef4444", isLost: true },
] as const;

/**
 * Editable defaults — model names change often, so the user can override them in
 * Settings → AI Providers, and "Test connection" lists the models their key can use.
 */
export const DEFAULT_MODELS = {
  OPENAI: "gpt-5.5",
  GEMINI: "gemini-3.1-flash-lite",
  ANTHROPIC: "claude-sonnet-5-5",
  OPENCODE: "big-pickle",
} as const;

export const AGENT_NAMES = [
  "research",
  "audit",
  "social",
  "script_writer",
  "followup",
  "reply_classifier",
] as const;
export type AgentName = (typeof AGENT_NAMES)[number];
