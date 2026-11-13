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
  GEMINI: "gemini-3.1-flash-lite",
  OPENCODE: "big-pickle",
  // OpenRouter ids are "<vendor>/<model>"; ":free" models cost nothing.
  // Fastest free model with tool calling + images in a Nov 2026 test (11-20 s for an email sequence).
  OPENROUTER: "particle-ai/particle-1:free",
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
