import "server-only";
import type { AiProvider } from "@leadflow/db";

export const PROVIDERS: Record<AiProvider, { label: string; keyPrefix: string; docsUrl: string; keysUrl: string }> = {
  OPENROUTER: {
    label: "OpenRouter",
    keyPrefix: "sk-or-",
    docsUrl: "https://openrouter.ai/models",
    keysUrl: "https://openrouter.ai/settings/keys",
  },
  GEMINI: {
    label: "Google Gemini",
    keyPrefix: "AI",
    docsUrl: "https://ai.google.dev/gemini-api/docs/models",
    keysUrl: "https://aistudio.google.com/apikey",
  },
  OPENCODE: {
    label: "OpenCode Zen",
    keyPrefix: "sk-",
    docsUrl: "https://opencode.ai/docs/zen/",
    keysUrl: "https://opencode.ai/auth",
  },
};

/** OpenCode Zen's OpenAI-compatible gateway; the agents service uses the same base URL. */
export const OPENCODE_BASE_URL = "https://opencode.ai/inference/openai/v1";

/** OpenRouter's OpenAI-compatible API; the agents service uses the same base URL. */
export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

export type TestResult = { ok: boolean; message: string; models: string[] };

/** Turns provider HTTP errors into messages a non-developer can act on. */
export function explainProviderError(provider: AiProvider, status: number, body: string): string {
  const name = PROVIDERS[provider].label;
  const lower = body.toLowerCase();
  if (status === 401 || lower.includes("invalid api key") || lower.includes("api_key_invalid"))
    return `Your ${name} key is invalid. Check that you copied the whole key.`;
  if (status === 403) return `Your ${name} key doesn't have permission for this (403).`;
  if (status === 402 || lower.includes("insufficient_quota") || lower.includes("credit balance"))
    return `Your ${name} account is out of credit. Add billing/credits on the provider's site.`;
  if (status === 429) return `${name} rate limit hit, or the account is out of credit. Wait a minute or check billing.`;
  if (status >= 500) return `${name} is having problems right now (${status}). Try again shortly.`;
  return `${name} returned an error (${status}).`;
}

/**
 * Validates a key by listing models (a free call on every provider) and returns
 * the chat-capable model ids, so the user can pick current names instead of guessing.
 */
export async function testProviderKey(provider: AiProvider, apiKey: string): Promise<TestResult> {
  const signal = AbortSignal.timeout(15_000);
  let res: Response;
  try {
    if (provider === "OPENROUTER") {
      // Its model list is public, so the key is checked with /key (401 for a bad one); models are listed after.
      res = await fetch(`${OPENROUTER_BASE_URL}/key`, { headers: { Authorization: `Bearer ${apiKey}` }, signal });
    } else if (provider === "GEMINI") {
      res = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", {
        headers: { "x-goog-api-key": apiKey },
        signal,
      });
    } else {
      // OpenCode: listing works without a key but returns 401 for a bad one, so this still validates it.
      res = await fetch(`${OPENCODE_BASE_URL}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal });
    }
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    return {
      ok: false,
      message: timedOut ? "Connection timed out after 15s." : `Couldn't reach ${PROVIDERS[provider].label}. Check your internet connection.`,
      models: [],
    };
  }

  const text = await res.text();
  if (!res.ok) return { ok: false, message: explainProviderError(provider, res.status, text), models: [] };

  let models: string[] = [];
  try {
    if (provider === "OPENROUTER") {
      // Only models that can take tools: every agent asks for structured output through tool calling.
      const list = await fetch(`${OPENROUTER_BASE_URL}/models`, { signal: AbortSignal.timeout(15_000) }).then((r) => r.json());
      models = (list.data ?? [])
        .filter((m: { supported_parameters?: string[] }) => m.supported_parameters?.includes("tools"))
        .map((m: { id: string }) => m.id);
      models.sort().reverse();
      return { ok: true, message: `Connected. ${models.length} models with tool support available.`, models };
    }
    const json = JSON.parse(text);
    if (provider === "GEMINI") {
      models = (json.models ?? [])
        .filter((m: { supportedGenerationMethods?: string[] }) => m.supportedGenerationMethods?.includes("generateContent"))
        .map((m: { name: string }) => m.name.replace(/^models\//, ""));
    } else {
      // OpenCode
      models = (json.data ?? []).filter((m: { type?: string }) => !m.type || m.type === "chat").map((m: { id: string }) => m.id);
    }
  } catch {
    // Listing parsed badly but the key worked — still a success.
  }
  models.sort().reverse();
  return { ok: true, message: `Connected. ${models.length} models available.`, models };
}
