import "server-only";
import { AgentsError } from "@/lib/ai/agents-client";

/** An error whose message was written for users and is safe to return from an API. */
export class PublicError extends Error {}

/**
 * Message to show for an error: our own user-facing messages pass through; anything else (database,
 * library, network internals) is logged and replaced by `fallback` so internals never leak.
 */
export function publicMessage(err: unknown, fallback: string, logTag = "[api]"): string {
  if (err instanceof PublicError || err instanceof AgentsError) return err.message;
  console.error(logTag, err);
  return fallback;
}
