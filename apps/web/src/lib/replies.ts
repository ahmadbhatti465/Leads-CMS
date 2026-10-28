/** What happens automatically when a reply is classified (pure, unit-tested). */

export const REPLY_LABELS = [
  "INTERESTED",
  "MEETING_REQUEST",
  "QUESTION",
  "NOT_NOW",
  "NOT_INTERESTED",
  "UNSUBSCRIBE",
  "OUT_OF_OFFICE",
] as const;
export type ReplyLabel = (typeof REPLY_LABELS)[number];

export const REPLY_LABEL_TEXT: Record<ReplyLabel, string> = {
  INTERESTED: "Interested",
  MEETING_REQUEST: "Meeting request",
  QUESTION: "Question",
  NOT_NOW: "Not now",
  NOT_INTERESTED: "Not interested",
  UNSUBSCRIBE: "Unsubscribe",
  OUT_OF_OFFICE: "Out of office",
};

export type ReplyPlan = {
  /** Pipeline stage key to move to (only moves forward, except to "lost"). */
  stageKey: "replied" | "lost" | null;
  /** Sequences: every reply pauses them; some replies stop them for good. */
  sequence: "pause" | "stop";
  addToDoNotContact: boolean;
  /** Create a "remind me later" task this many days out. */
  remindInDays: number | null;
  /** Create a task to answer them, using the suggested response as the draft. */
  replyTask: boolean;
};

export function planForReply(label: ReplyLabel, remindInDays?: number | null): ReplyPlan {
  switch (label) {
    case "INTERESTED":
    case "MEETING_REQUEST":
    case "QUESTION":
      return { stageKey: "replied", sequence: "stop", addToDoNotContact: false, remindInDays: null, replyTask: true };
    case "NOT_NOW":
      return { stageKey: "replied", sequence: "stop", addToDoNotContact: false, remindInDays: clampDays(remindInDays, 60), replyTask: true };
    case "OUT_OF_OFFICE":
      // Keep the sequence paused and check back when they're back.
      return { stageKey: null, sequence: "pause", addToDoNotContact: false, remindInDays: clampDays(remindInDays, 7), replyTask: false };
    case "NOT_INTERESTED":
      return { stageKey: "lost", sequence: "stop", addToDoNotContact: false, remindInDays: null, replyTask: true };
    case "UNSUBSCRIBE":
      return { stageKey: "lost", sequence: "stop", addToDoNotContact: true, remindInDays: null, replyTask: false };
  }
}

function clampDays(days: number | null | undefined, fallback: number) {
  if (!days || !Number.isFinite(days)) return fallback;
  return Math.min(365, Math.max(1, Math.round(days)));
}
